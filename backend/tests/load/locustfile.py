"""
Oculide 1.0 — Locust Performance, Load & Stress Testing Suite
=============================================================
Simulates realistic multi-role traffic against the Oculide FastAPI backend:
  - PublicHealthUser      : Health probes (/health, /liveness, /readiness, /system/public-config)
  - StudentExamUser       : Login, rooms, exam content, Monaco IDE auto-save drafts,
                            sandbox code execution (/submissions/run), LiveKit token request
  - InstructorProctorUser : Room dashboard, Panoptic monitoring metrics, violations, scoreboard
  - AdminSystemUser       : Admin dashboard overview, users pagination, schedules, audit logs, health

Environment Variables (optional overrides):
  OCULIDE_HOST              Default: http://localhost:8000
  OCULIDE_STUDENT_USER      Default: student
  OCULIDE_STUDENT_PASS      Default: admin123
  OCULIDE_INSTRUCTOR_USER   Default: instructor
  OCULIDE_INSTRUCTOR_PASS   Default: admin123
  OCULIDE_ADMIN_USER        Default: admin
  OCULIDE_ADMIN_PASS        Default: admin123
  OCULIDE_ROOM_ID           Optional: target Room ID (auto-discovered if omitted)
  OCULIDE_SESSION_ID        Optional: active ExamSession ID for draft auto-save
  OCULIDE_QUESTION_ID       Optional: Question ID for draft auto-save
  OCULIDE_SLA_P95_MS        Default: 1000 (ms) for CI SLA gate
  OCULIDE_SLA_FAIL_RATIO    Default: 0.01 (1%) for CI SLA gate

Quick Run Examples:
  # 1. Interactive Web UI (http://localhost:8089)
  locust -f backend/tests/load/locustfile.py --host http://localhost:8000

  # 2. Normal 40-Student Exam Room Load Test (Headless + HTML Report)
  locust -f backend/tests/load/locustfile.py --host http://localhost:8000 \
         --headless -u 50 -r 5 -t 3m --html backend/tests/load/report_load_50u.html

  # 3. Stress / Spike Test (150 concurrent users, excluding heavy Docker sandbox)
  locust -f backend/tests/load/locustfile.py --host http://localhost:8000 \
         --headless -u 150 -r 20 -t 2m --exclude-tags sandbox \
         --html backend/tests/load/report_stress_150u.html
"""

import logging
import os
import random
import threading
from typing import Dict, Optional

import requests as _requests
from locust import HttpUser, between, events, tag, task

logger = logging.getLogger("oculide.locust")

API_PREFIX = "/api/v1"

STUDENT_USER = os.getenv("OCULIDE_STUDENT_USER", "student")
STUDENT_PASS = os.getenv("OCULIDE_STUDENT_PASS", "admin123")
INSTRUCTOR_USER = os.getenv("OCULIDE_INSTRUCTOR_USER", "instructor")
INSTRUCTOR_PASS = os.getenv("OCULIDE_INSTRUCTOR_PASS", "admin123")
ADMIN_USER = os.getenv("OCULIDE_ADMIN_USER", "admin")
ADMIN_PASS = os.getenv("OCULIDE_ADMIN_PASS", "admin123")

ENV_ROOM_ID = os.getenv("OCULIDE_ROOM_ID")
ENV_SESSION_ID = os.getenv("OCULIDE_SESSION_ID")
ENV_QUESTION_ID = os.getenv("OCULIDE_QUESTION_ID")

SLA_P95_MS = float(os.getenv("OCULIDE_SLA_P95_MS", "1000"))
SLA_FAIL_RATIO = float(os.getenv("OCULIDE_SLA_FAIL_RATIO", "0.01"))

_ROLE_LOCK = threading.Lock()
_ROLE_HEADERS: Dict[str, Dict[str, str]] = {}


def _login_and_get_headers(client, username: str, password: str, role_label: str) -> Optional[Dict[str, str]]:
    """Authenticate via POST /api/v1/auth/login and return Bearer Authorization headers."""
    with client.post(
        f"{API_PREFIX}/auth/login",
        json={"username": username, "password": password},
        name=f"[Auth] POST /auth/login ({role_label})",
        catch_response=True,
    ) as resp:
        if resp.status_code == 200:
            data = resp.json()
            token = data.get("access_token")
            if token:
                resp.success()
                return {"Authorization": f"Bearer {token}"}
            resp.failure("Missing access_token in login response")
        elif resp.status_code in (409, 423, 429):
            # Single-session lock or rate-limited during multi-user test
            resp.failure(f"Auth throttled/locked ({resp.status_code})")
        else:
            resp.failure(f"Login failed for {role_label}: HTTP {resp.status_code}")
    return None


def _get_or_login_headers(client, username: str, password: str, role_label: str) -> Optional[Dict[str, str]]:
    """Share one valid authenticated session per demo role across VUs (avoids Strict Single-Session 409)."""
    with _ROLE_LOCK:
        cached = _ROLE_HEADERS.get(role_label)
        if cached:
            return cached
        hdr = _login_and_get_headers(client, username, password, role_label)
        if hdr:
            _ROLE_HEADERS[role_label] = hdr
        return hdr


class PublicHealthUser(HttpUser):
    """Simulates infrastructure health probes, reverse-proxy checks, and pre-login config fetches."""

    weight = 1
    wait_time = between(2, 5)

    @tag("health", "smoke")
    @task(3)
    def health_liveness(self):
        self.client.get("/health/liveness", name="[Health] GET /health/liveness")

    @tag("health", "smoke")
    @task(2)
    def health_readiness(self):
        self.client.get("/health/readiness", name="[Health] GET /health/readiness")

    @tag("health", "smoke")
    @task(2)
    def public_system_config(self):
        self.client.get(
            f"{API_PREFIX}/system/public-config",
            name="[Public] GET /system/public-config",
        )

    @tag("health")
    @task(1)
    def client_ip_check(self):
        self.client.get(f"{API_PREFIX}/auth/my-ip", name="[Public] GET /auth/my-ip")


class StudentExamUser(HttpUser):
    """
    Simulates concurrent students participating in an online coding exam or lab session:
      - Fetching rooms, exam content, notifications, and personal violation history
      - Periodic Monaco IDE code draft auto-save
      - Running custom code inside the isolated Docker Sandbox
      - Requesting LiveKit WebRTC tokens for dual webcam + screen streaming
    """

    weight = 8
    wait_time = between(1.5, 4.5)

    def on_start(self):
        self.headers = _get_or_login_headers(self.client, STUDENT_USER, STUDENT_PASS, "student")
        self.room_id: Optional[int] = int(ENV_ROOM_ID) if ENV_ROOM_ID and ENV_ROOM_ID.isdigit() else None
        self.session_id: Optional[int] = int(ENV_SESSION_ID) if ENV_SESSION_ID and ENV_SESSION_ID.isdigit() else None
        self.question_id: Optional[int] = int(ENV_QUESTION_ID) if ENV_QUESTION_ID and ENV_QUESTION_ID.isdigit() else None

        if self.headers and self.room_id is None:
            resp = self.client.get(
                f"{API_PREFIX}/rooms",
                headers=self.headers,
                name="[Student] GET /rooms (init)",
            )
            if resp.status_code == 200:
                rooms = resp.json()
                if isinstance(rooms, list) and rooms:
                    self.room_id = rooms[0].get("room_id")

    @tag("student", "core")
    @task(4)
    def get_profile(self):
        if not self.headers:
            return
        self.client.get(f"{API_PREFIX}/auth/me", headers=self.headers, name="[Student] GET /auth/me")

    @tag("student", "core", "smoke")
    @task(5)
    def list_rooms(self):
        if not self.headers:
            return
        self.client.get(f"{API_PREFIX}/rooms", headers=self.headers, name="[Student] GET /rooms")

    @tag("student", "core")
    @task(3)
    def list_notifications(self):
        if not self.headers:
            return
        self.client.get(
            f"{API_PREFIX}/notifications",
            headers=self.headers,
            name="[Student] GET /notifications",
        )

    @tag("student", "proctoring")
    @task(3)
    def view_my_violations(self):
        if not self.headers:
            return
        self.client.get(
            f"{API_PREFIX}/violations/my",
            headers=self.headers,
            name="[Student] GET /violations/my",
        )

    @tag("student", "exam")
    @task(4)
    def fetch_exam_content(self):
        if not self.headers or not self.room_id:
            return
        with self.client.get(
            f"{API_PREFIX}/rooms/{self.room_id}/exam-content",
            headers=self.headers,
            name="[Student] GET /rooms/{id}/exam-content",
            catch_response=True,
        ) as resp:
            # 200 (active exam) or 403/400 (not enrolled or room not open yet) are valid contract states
            if resp.status_code in (200, 400, 403):
                resp.success()
            else:
                resp.failure(f"Unexpected status {resp.status_code}")

    @tag("student", "ide")
    @task(3)
    def autosave_code_draft(self):
        if not self.headers or not self.session_id or not self.question_id:
            return
        sample_code = (
            f"# Auto-save benchmark #{random.randint(1, 9999)}\n"
            "def solve(n):\n"
            "    return n * (n + 1) // 2\n"
            "print(solve(10))\n"
        )
        with self.client.post(
            f"{API_PREFIX}/drafts",
            headers=self.headers,
            json={
                "session_id": self.session_id,
                "question_id": self.question_id,
                "draft_code": sample_code,
                "language": "python",
            },
            name="[Student] POST /drafts (auto-save)",
            catch_response=True,
        ) as resp:
            if resp.status_code in (200, 400):
                resp.success()
            else:
                resp.failure(f"Draft save failed: HTTP {resp.status_code}")

    @tag("student", "sandbox")
    @task(2)
    def run_sandbox_code(self):
        """Benchmarks the isolated Docker Sandbox code execution endpoint."""
        if not self.headers:
            return
        payload = {
            "code": "a, b = map(int, input().split())\nprint(a + b)\n",
            "language": "python",
            "stdin": "15 27",
        }
        with self.client.post(
            f"{API_PREFIX}/submissions/run",
            headers=self.headers,
            json=payload,
            name="[Sandbox] POST /submissions/run (Python)",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            elif resp.status_code == 429:
                resp.failure("Sandbox rate limited (429)")
            else:
                resp.failure(f"Sandbox run failed: HTTP {resp.status_code}")

    @tag("student", "livekit")
    @task(1)
    def request_livekit_token(self):
        """Benchmarks LiveKit SFU JWT token issuance for dual camera + screen publishing."""
        if not self.headers or not self.room_id:
            return
        with self.client.post(
            f"{API_PREFIX}/livekit/tokens",
            headers=self.headers,
            json={"room_id": self.room_id},
            name="[LiveKit] POST /livekit/tokens",
            catch_response=True,
        ) as resp:
            if resp.status_code in (200, 400, 403, 503):
                resp.success()
            else:
                resp.failure(f"LiveKit token error: HTTP {resp.status_code}")


class InstructorProctorUser(HttpUser):
    """
    Simulates invigilators monitoring an active exam room via the Panoptic Grid View:
      - Polling room dashboard, live scoreboard, violation logs, and AI proctoring metrics
    """

    weight = 2
    wait_time = between(2, 5)

    def on_start(self):
        self.headers = _get_or_login_headers(self.client, INSTRUCTOR_USER, INSTRUCTOR_PASS, "instructor")
        self.room_id: Optional[int] = int(ENV_ROOM_ID) if ENV_ROOM_ID and ENV_ROOM_ID.isdigit() else None

        if self.headers and self.room_id is None:
            resp = self.client.get(
                f"{API_PREFIX}/rooms",
                headers=self.headers,
                name="[Instructor] GET /rooms (init)",
            )
            if resp.status_code == 200:
                rooms = resp.json()
                if isinstance(rooms, list) and rooms:
                    self.room_id = rooms[0].get("room_id")

    @tag("instructor", "monitoring", "smoke")
    @task(4)
    def list_instructor_rooms(self):
        if not self.headers:
            return
        self.client.get(f"{API_PREFIX}/rooms", headers=self.headers, name="[Instructor] GET /rooms")

    @tag("instructor", "monitoring")
    @task(5)
    def poll_room_dashboard(self):
        if not self.headers or not self.room_id:
            return
        self.client.get(
            f"{API_PREFIX}/rooms/{self.room_id}/dashboard",
            headers=self.headers,
            name="[Instructor] GET /rooms/{id}/dashboard",
        )

    @tag("instructor", "monitoring")
    @task(3)
    def poll_room_scoreboard(self):
        if not self.headers or not self.room_id:
            return
        self.client.get(
            f"{API_PREFIX}/rooms/{self.room_id}/scoreboard",
            headers=self.headers,
            name="[Instructor] GET /rooms/{id}/scoreboard",
        )

    @tag("instructor", "proctoring")
    @task(4)
    def poll_room_violations(self):
        if not self.headers or not self.room_id:
            return
        self.client.get(
            f"{API_PREFIX}/violations/room/{self.room_id}",
            headers=self.headers,
            name="[Instructor] GET /violations/room/{id}",
        )

    @tag("instructor", "proctoring")
    @task(2)
    def poll_ai_metrics(self):
        if not self.headers or not self.room_id:
            return
        self.client.get(
            f"{API_PREFIX}/violations/room/{self.room_id}/ai-metrics",
            headers=self.headers,
            name="[Instructor] GET /violations/room/{id}/ai-metrics",
        )


class AdminSystemUser(HttpUser):
    """
    Simulates system administrators performing oversight tasks during peak exam periods:
      - Dashboard KPIs, paginated user management, schedules overview, audit logs, system health
    """

    weight = 1
    wait_time = between(3, 7)

    def on_start(self):
        self.headers = _get_or_login_headers(self.client, ADMIN_USER, ADMIN_PASS, "admin")

    @tag("admin", "core", "smoke")
    @task(3)
    def dashboard_overview(self):
        if not self.headers:
            return
        self.client.get(
            f"{API_PREFIX}/admin/dashboard/overview",
            headers=self.headers,
            name="[Admin] GET /admin/dashboard/overview",
        )

    @tag("admin", "core")
    @task(3)
    def list_users_paginated(self):
        if not self.headers:
            return
        page = random.randint(1, 3)
        self.client.get(
            f"{API_PREFIX}/admin/users?page={page}&size=20",
            headers=self.headers,
            name="[Admin] GET /admin/users",
        )

    @tag("admin", "core")
    @task(2)
    def schedules_overview(self):
        if not self.headers:
            return
        self.client.get(
            f"{API_PREFIX}/admin/schedules/overview",
            headers=self.headers,
            name="[Admin] GET /admin/schedules/overview",
        )

    @tag("admin", "audit")
    @task(2)
    def read_audit_logs(self):
        if not self.headers:
            return
        self.client.get(
            f"{API_PREFIX}/admin/logs?page=1&size=20",
            headers=self.headers,
            name="[Admin] GET /admin/logs",
        )

    @tag("admin", "health")
    @task(1)
    def system_health(self):
        if not self.headers:
            return
        self.client.get(
            f"{API_PREFIX}/admin/system/health",
            headers=self.headers,
            name="[Admin] GET /admin/system/health",
        )


@events.test_stop.add_listener
def cleanup_sessions(environment, **kwargs):
    """Release shared demo sessions cleanly when Locust finishes."""
    host = (environment.host or "").rstrip("/")
    with _ROLE_LOCK:
        for hdr in _ROLE_HEADERS.values():
            if host and hdr:
                try:
                    _requests.post(f"{host}{API_PREFIX}/auth/logout", headers=hdr, timeout=3)
                except Exception:
                    pass
        _ROLE_HEADERS.clear()


@events.quitting.add_listener
def check_sla_thresholds(environment, **kwargs):
    """
    Automated SLA Gate for Headless / CI execution:
      - Fail Ratio must be <= OCULIDE_SLA_FAIL_RATIO (default 1.0%)
      - Aggregate P95 response time must be <= OCULIDE_SLA_P95_MS (default 1000ms)
    """
    total = environment.stats.total
    if total.num_requests == 0:
        return

    fail_ratio = total.fail_ratio
    p95_ms = total.get_response_time_percentile(0.95) or 0.0

    logger.info(
        "Oculide Locust SLA Summary | Requests=%d | Failures=%d (%.2f%%) | Avg=%.1fms | P95=%.1fms | RPS=%.2f",
        total.num_requests,
        total.num_failures,
        fail_ratio * 100.0,
        total.avg_response_time,
        p95_ms,
        total.total_rps,
    )

    if fail_ratio > SLA_FAIL_RATIO:
        logger.error("SLA FAILED: Error rate %.2f%% exceeds limit %.2f%%", fail_ratio * 100.0, SLA_FAIL_RATIO * 100.0)
        environment.process_exit_code = 1
    elif p95_ms > SLA_P95_MS:
        logger.error("SLA FAILED: P95 latency %.1fms exceeds limit %.1fms", p95_ms, SLA_P95_MS)
        environment.process_exit_code = 1
