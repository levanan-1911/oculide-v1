"""Bộ kiểm thử hồi quy bảo mật cho các lỗ hổng P0/P1/P2/P3 đã khắc phục trong Oculide-v1."""
import base64
import json
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import jwt
import pytest
from fastapi.testclient import TestClient

from core.config import settings
from core.rate_limit import (
    _extract_authenticated_user_id as rl_extract_user_id,
    _extract_ip as rl_extract_ip,
)
from core.security import (
    create_access_token,
    create_refresh_token,
    verify_password,
)
from main import app
from services.docker_sandbox_service import DockerSandboxService
from services.email_service import EmailService
from services.session_manager import SessionManager

client = TestClient(app)


def _hdr(user_id: int, role: str, username: str = "u", session_id: str | None = None) -> dict:
    payload = {"user_id": user_id, "role": role, "username": username}
    if session_id:
        payload["sessionId"] = session_id
    return {"Authorization": f"Bearer {create_access_token(payload)}"}


ADMIN_HDR = _hdr(1, "admin", "admin")
INSTRUCTOR_HDR = _hdr(2, "instructor", "instructor")
STUDENT_HDR = _hdr(3, "student", "student")
ATTACKER_HDR = _hdr(999, "student", "attacker_test")


@pytest.fixture(autouse=True)
def _mock_synthetic_security_users(monkeypatch):
    """Đảm bảo 4 user giả lập (1, 2, 3, 999) hoạt động nhất quán cả khi chạy có hoặc không có SQL Server thật."""
    import database.user_db as user_db

    users = {
        1: {"user_id": 1, "username": "admin", "role": "admin", "email": "admin@oculide.local", "full_name": "Admin Test", "is_active": True},
        2: {"user_id": 2, "username": "instructor", "role": "instructor", "email": "instructor@oculide.local", "full_name": "Instructor Test", "is_active": True},
        3: {"user_id": 3, "username": "student", "role": "student", "email": "student@oculide.local", "full_name": "Student Test", "is_active": True},
        999: {"user_id": 999, "username": "attacker_test", "role": "student", "email": "attacker@oculide.local", "full_name": "Attacker Test", "is_active": True},
    }
    monkeypatch.setattr(user_db, "get_user_by_id", lambda uid: users.get(int(uid)) if uid is not None else None)
    monkeypatch.setattr(user_db, "get_user_lockout_state", lambda uid: {"failed_login_attempts": 0, "locked_until": None})
    monkeypatch.setattr(user_db, "reset_user_lockout", lambda uid: True)


# ─── CRIT-01: Sandbox fail-closed & env sanitization ───────────────────────────
def test_crit01_sandbox_fails_closed_without_docker(monkeypatch):
    svc = DockerSandboxService.__new__(DockerSandboxService)
    svc.docker_client = None
    monkeypatch.setattr(settings, "ALLOW_UNSAFE_LOCAL_SUBPROCESS", False)

    with pytest.raises(RuntimeError, match="Docker Sandbox"):
        svc.execute_code("print(1)", "python")


def test_crit01_sandbox_no_silent_fallback_on_docker_error(monkeypatch):
    svc = DockerSandboxService.__new__(DockerSandboxService)
    svc.docker_client = MagicMock()
    monkeypatch.setattr(settings, "ALLOW_UNSAFE_LOCAL_SUBPROCESS", True)
    monkeypatch.setattr(svc, "_run_in_docker", MagicMock(side_effect=RuntimeError("ImageNotFound")))
    sub_mock = MagicMock()
    monkeypatch.setattr(svc, "_run_in_subprocess", sub_mock)

    with pytest.raises(RuntimeError, match="ImageNotFound"):
        svc.execute_code("print(1)", "python")
    sub_mock.assert_not_called()


def test_crit01_sandbox_rejects_oversized_input_and_strips_secrets(monkeypatch):
    svc = DockerSandboxService.__new__(DockerSandboxService)
    svc.docker_client = None
    with pytest.raises(ValueError):
        svc.execute_code("a" * (svc.MAX_CODE_BYTES + 1), "python")

    monkeypatch.setenv("JWT_SECRET_KEY", "super-secret-value")
    monkeypatch.setenv("DATABASE_PASSWORD", "super-db-secret")
    safe_env = svc._build_safe_subprocess_env()
    assert "JWT_SECRET_KEY" not in safe_env
    assert "DATABASE_PASSWORD" not in safe_env


# ─── CRIT-02: No hardcoded live secrets in docker-compose.yml ──────────────────
def test_crit02_docker_compose_has_no_hardcoded_secrets_or_backend_docker_sock():
    compose_path = Path(__file__).resolve().parents[2] / "docker-compose.yml"
    content = compose_path.read_text(encoding="utf-8")

    assert "APIYsZcXomYALVS" not in content
    assert "zrljvmnyvrkxsjlc" not in content
    assert "YourStrong@Passw0rd" not in content
    assert "oculide-secret-key-change-in-production" not in content
    assert "--requirepass" in content
    assert "127.0.0.1:1433:1433" in content
    assert "127.0.0.1:6379:6379" in content

    backend_block = content.split("  # ─── Backend API")[1].split("  # ─── Celery Worker — Code Grading")[0]
    assert "/var/run/docker.sock" not in backend_block


# ─── CRIT-03: Public self-registration cannot escalate to instructor/admin ────
def test_crit03_register_blocks_instructor_and_admin_roles():
    for forbidden_role in ("instructor", "admin"):
        res = client.post(
            "/api/v1/auth/register",
            json={
                "username": f"escalate_{forbidden_role}",
                "email": f"escalate_{forbidden_role}@school.edu.vn",
                "password": "StrongPassword123!",
                "full_name": "Attacker",
                "role": forbidden_role,
            },
        )
        assert res.status_code == 422


# ─── CRIT-04: Snapshot URL validation blocks XSS & non-image payloads ─────────
def test_crit04_violation_snapshot_rejects_xss_and_invalid_bytes(tmp_path, monkeypatch):
    from api.violations import _persist_snapshot_if_base64

    monkeypatch.setenv("UPLOADS_DIR", str(tmp_path))

    assert _persist_snapshot_if_base64(1, 3, '<img src=x onerror=alert(1)>') is None
    assert _persist_snapshot_if_base64(1, 3, "javascript:alert(1)") is None
    assert _persist_snapshot_if_base64(1, 3, "https://evil.example/a.jpg") is None
    assert _persist_snapshot_if_base64(1, 3, "/uploads/snapshots/../../.env") is None

    fake_b64 = "data:image/jpeg;base64," + base64.b64encode(b"<script>alert(1)</script>").decode()
    assert _persist_snapshot_if_base64(1, 3, fake_b64) is None

    valid_jpg = b"\xff\xd8\xff\xe0" + b"\x00" * 32
    valid_b64 = "data:image/jpeg;base64," + base64.b64encode(valid_jpg).decode()
    saved = _persist_snapshot_if_base64(1, 3, valid_b64)
    assert saved is not None and saved.startswith("/uploads/snapshots/vio_s1_u3_") and saved.endswith(".jpg")


# ─── CRIT-05: Exam leakage, passcode redaction, self-unlock, hidden TC leak ───
def test_crit05_student_blocked_from_templates_and_unstarted_exams():
    assert client.get("/api/v1/rooms/templates", headers=STUDENT_HDR).status_code == 403
    assert client.get("/api/v1/templates/1", headers=STUDENT_HDR).status_code == 403

    now = datetime.now()
    unstarted_room = {
        "room_id": 10,
        "room_code": "FIN01",
        "room_name": "Thi cuoi ky",
        "room_type": "exam",
        "instructor_id": 2,
        "is_active": True,
        "status": "chua_mo",
        "passcode": "999999",
        "start_time": now + timedelta(hours=1),
        "end_time": now + timedelta(hours=2),
        "duration_minutes": 60,
        "max_attempts": 1,
        "created_at": now,
        "updated_at": now,
    }

    with patch("api.rooms.get_room_by_id", return_value=unstarted_room), \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.get_student_exam_session", return_value=None), \
         patch("database.enrollment_db.is_student_enrolled", return_value=True):
        assert client.get("/api/v1/rooms/10/exam-content", headers=STUDENT_HDR).status_code == 403

    with patch("api.rooms.get_rooms_for_student", return_value=[unstarted_room]):
        res = client.get("/api/v1/rooms", headers=STUDENT_HDR)
        assert res.status_code == 200
        assert res.json()[0]["passcode"] is None


def test_crit05_student_cannot_self_unlock_locked_session():
    locked_session = {
        "session_id": 55,
        "room_id": 10,
        "student_id": 3,
        "status": "locked",
        "started_at": datetime.now(),
    }
    with patch("api.sessions.get_session_by_id", return_value=locked_session), \
         patch("api.sessions.update_session_status") as mock_upd:
        res = client.patch("/api/v1/sessions/55/status", json={"status": "active"}, headers=STUDENT_HDR)
        assert res.status_code == 403
        mock_upd.assert_not_called()

    active_session = {**locked_session, "status": "active"}
    with patch("api.sessions.get_session_by_id", return_value=active_session), \
         patch("api.sessions.update_session_status") as mock_upd:
        res = client.patch("/api/v1/sessions/55/status", json={"status": "locked"}, headers=STUDENT_HDR)
        assert res.status_code == 200
        mock_upd.assert_called_once_with(55, "locked")


# ─── CRIT-06 & HIGH-04: LiveKit token least-privilege & webhook signature ─────
def test_crit06_livekit_student_cannot_subscribe_and_unenrolled_blocked():
    room = {
        "room_id": 10,
        "room_code": "EXAM10",
        "room_name": "Exam",
        "instructor_id": 2,
        "duration_minutes": 60,
        "livekit_room_name": "room_EXAM10",
    }
    with patch("api.livekit.get_room_by_id", return_value=room), \
         patch("api.livekit.is_student_enrolled", return_value=False):
        assert client.post("/api/v1/livekit/tokens", json={"room_id": 10}, headers=STUDENT_HDR).status_code == 403

    with patch("api.livekit.get_room_by_id", return_value=room), \
         patch("api.livekit.is_student_enrolled", return_value=True), \
         patch("api.livekit.get_student_exam_session", return_value=None), \
         patch("api.livekit.save_livekit_token", return_value=None):
        res = client.post("/api/v1/livekit/tokens", json={"room_id": 10}, headers=STUDENT_HDR)
        assert res.status_code == 200
        lk_token = res.json()["token"]
        decoded = jwt.decode(lk_token, options={"verify_signature": False})
        video_grants = decoded.get("video", {})
        assert video_grants.get("canPublish") is True
        assert video_grants.get("canSubscribe") is False


def test_high04_livekit_webhook_rejects_unsigned_requests():
    res = client.post("/api/v1/livekit/webhook", json={"event": "participant_joined", "room": {"name": "room_X"}})
    assert res.status_code == 401


# ─── HIGH-01: Protected /uploads/snapshots ────────────────────────────────────
def test_high01_snapshots_require_auth_and_ownership(tmp_path, monkeypatch):
    import main as main_mod

    snap_dir = tmp_path / "snapshots"
    snap_dir.mkdir(parents=True, exist_ok=True)
    snap_file = snap_dir / "snap_s1_u3_test.jpg"
    snap_file.write_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 16)
    monkeypatch.setattr(main_mod, "uploads_dir", str(tmp_path))

    # 1. Anonymous -> 401
    assert client.get("/uploads/snapshots/snap_s1_u3_test.jpg").status_code == 401
    # 2. Other student -> 403
    assert client.get("/uploads/snapshots/snap_s1_u3_test.jpg", headers=ATTACKER_HDR).status_code == 403
    # 3. Owner student -> 200
    res_own = client.get("/uploads/snapshots/snap_s1_u3_test.jpg", headers=STUDENT_HDR)
    assert res_own.status_code == 200
    assert res_own.headers.get("x-content-type-options") == "nosniff"


# ─── HIGH-02: WebSocket rejects refresh token & spoofed broadcast types ───────
def test_high02_websocket_rejects_refresh_token_and_arbitrary_broadcast():
    refresh = create_refresh_token({"user_id": 3, "role": "student", "username": "student"})
    with pytest.raises(Exception):
        with client.websocket_connect(f"/ws/10/3?token={refresh}"):
            pass

    access = create_access_token({"user_id": 3, "role": "student", "username": "student"})
    sample_room = {"room_id": 10, "class_id": None, "instructor_id": 2}
    with patch("main.get_room_by_id", return_value=sample_room), \
         patch("main.is_student_enrolled", return_value=True):
        with client.websocket_connect(f"/ws/10/3?token={access}") as ws:
            # Consume initial status_update broadcast
            first = json.loads(ws.receive_text())
            assert first["type"] == "status_update"
            # Attempt spoofed ROOM_ENDED broadcast
            ws.send_text(json.dumps({"type": "ROOM_ENDED", "room_id": 10}))
            reply = json.loads(ws.receive_text())
            assert reply["type"] == "error"


# ─── HIGH-03: Session & Refresh Token Revocation / Rotation ──────────────────
def test_high03_logout_and_refresh_rotation_revoke_tokens():
    sess = SessionManager.create_session(3, device_info="TestBrowser")
    sid = sess["activeSessionId"]
    tok_data = {"user_id": 3, "role": "student", "username": "student", "sessionId": sid}
    access = create_access_token(tok_data)
    refresh = create_refresh_token(tok_data)

    # Logout revokes access token + session
    res_out = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {access}"})
    assert res_out.status_code == 200
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"}).status_code == 401

    # Old refresh token fails because session was cleared
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 401

    # Test refresh token rotation (second reuse must fail)
    sess2 = SessionManager.create_session(3, device_info="TestBrowser2")
    tok_data2 = {"user_id": 3, "role": "student", "username": "student", "sessionId": sess2["activeSessionId"]}
    refresh2 = create_refresh_token(tok_data2)
    mock_user = {
        "user_id": 3,
        "username": "student",
        "email": "student@school.edu.vn",
        "full_name": "Student",
        "role": "student",
        "is_active": True,
    }
    with patch("api.auth.get_user_by_id", return_value=mock_user):
        r1 = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh2})
        assert r1.status_code == 200
        r2 = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh2})
        assert r2.status_code == 401
    SessionManager.clear_session(3)


# ─── HIGH-08, MED-01, MED-02, MED-05, MED-06 ─────────────────────────────────
def test_med02_no_plaintext_password_fallback():
    assert verify_password("plaintext123", "plaintext123") is False
    assert verify_password("", "") is False


def test_med01_rate_limit_ignores_spoofed_headers_from_untrusted_peer():
    fake_req = SimpleNamespace(
        client=SimpleNamespace(host="203.0.113.50"),
        headers={"cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8"},
    )
    assert rl_extract_ip(fake_req) == "203.0.113.50"


def test_med05_forgot_password_uniform_response_prevents_enumeration():
    with patch("api.auth.get_user_by_email", return_value=None):
        res = client.post("/api/v1/auth/forgot-password", json={"email": "nobody@school.edu.vn"})
        assert res.status_code == 200


def test_high08_reset_token_is_sha256_hashed_in_db():
    from database.user_db import _hash_reset_token

    raw = "my-secret-reset-token-123"
    digest = _hash_reset_token(raw)
    assert digest != raw
    assert len(digest) == 64


def test_med06_email_service_escapes_html_injection():
    captured = {}

    def fake_send(to_email, subject, html_body):
        captured["html"] = html_body
        return True

    with patch.object(EmailService, "_send_mime_message", side_effect=fake_send):
        EmailService.send_password_reset_email(
            to_email="user@school.edu.vn",
            reset_token="tok",
            full_name='<script>alert("xss")</script>',
        )
    assert "<script>" not in captured["html"]
    assert "&lt;script&gt;" in captured["html"]


def test_rate_limit_trusts_docker_bridge_cidr_and_rejects_untrusted_ip():
    docker_proxy_req = SimpleNamespace(
        client=SimpleNamespace(host="172.20.0.2"),
        headers={"cf-connecting-ip": "198.51.100.24", "x-forwarded-for": "198.51.100.25"},
    )
    assert rl_extract_ip(docker_proxy_req) == "198.51.100.24"

    xff_proxy_req = SimpleNamespace(
        client=SimpleNamespace(host="172.20.0.2"),
        headers={"x-forwarded-for": "198.51.100.25, 172.20.0.2"},
    )
    assert rl_extract_ip(xff_proxy_req) == "198.51.100.25"

    untrusted_req = SimpleNamespace(
        client=SimpleNamespace(host="203.0.113.50"),
        headers={"cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8"},
    )
    assert rl_extract_ip(untrusted_req) == "203.0.113.50"


def test_rate_limit_extracts_user_id_from_access_token_header_or_cookie():
    access_tok = create_access_token({"user_id": 42, "role": "instructor", "username": "gv"})
    refresh_tok = create_refresh_token({"user_id": 42, "role": "instructor", "username": "gv"})

    header_req = SimpleNamespace(headers={"authorization": f"Bearer {access_tok}"}, cookies={})
    assert rl_extract_user_id(header_req) == 42

    cookie_req = SimpleNamespace(headers={}, cookies={"oculide_token": access_tok})
    assert rl_extract_user_id(cookie_req) == 42

    refresh_req = SimpleNamespace(headers={"authorization": f"Bearer {refresh_tok}"}, cookies={})
    assert rl_extract_user_id(refresh_req) is None

    invalid_req = SimpleNamespace(headers={"authorization": "Bearer invalid.jwt.token"}, cookies={})
    assert rl_extract_user_id(invalid_req) is None


def test_rate_limit_handles_ipv4_mapped_proxy_and_request_context_cidr():
    from api.auth import extract_client_ip
    from core.request_context import extract_request_ip

    mapped_proxy_req = SimpleNamespace(
        client=SimpleNamespace(host="::ffff:172.20.0.2"),
        headers={"cf-connecting-ip": "198.51.100.42", "x-forwarded-for": "198.51.100.43"},
    )
    assert rl_extract_ip(mapped_proxy_req) == "198.51.100.42"
    assert extract_request_ip(mapped_proxy_req) == "198.51.100.42"

    docker_proxy_req = SimpleNamespace(
        client=SimpleNamespace(host="172.20.0.2"),
        headers={"cf-connecting-ip": "198.51.100.24", "x-forwarded-for": "198.51.100.25"},
    )
    assert extract_request_ip(docker_proxy_req) == "198.51.100.24"
    assert extract_client_ip(docker_proxy_req) == "198.51.100.24"


def test_shared_nat_login_30_requests_allowed_and_status_endpoints_exempt():
    with patch("api.auth.get_user_by_username", return_value=None), \
         patch("api.auth.get_user_by_email", return_value=None), \
         patch("api.auth.create_system_log"):
        for idx in range(30):
            res = client.post(
                "/api/v1/auth/login",
                json={"username": f"student_{idx}", "password": "wrong"},
            )
            assert res.status_code == 401

    for _ in range(25):
        r1 = client.get("/api/v1/auth/maintenance-status")
        assert r1.status_code == 200
        r2 = client.get("/api/v1/system/public-config")
        assert r2.status_code == 200


def test_rate_limit_429_headers_contextual_message_and_redis_ttl_recovery():
    import asyncio
    from core import rate_limit

    async def _ok_next(_req):
        return SimpleNamespace(status_code=200)

    # 1. Non-login endpoint hitting memory limit returns Retry-After & non-login message
    with patch.dict(rate_limit.SENSITIVE_PATH_LIMITS, {"/violations/verify-face": (2, 60)}):
        for i in range(2):
            req = SimpleNamespace(
                method="POST",
                url=SimpleNamespace(path="/api/v1/violations/verify-face"),
                client=SimpleNamespace(host="172.20.0.2"),
                headers={"cf-connecting-ip": "198.51.100.99"},
                cookies={},
                app=SimpleNamespace(state=SimpleNamespace(redis_client=None)),
            )
            resp = asyncio.run(rate_limit.rate_limit_middleware(req, _ok_next))
            assert resp.status_code == 200

        blocked_req = SimpleNamespace(
            method="POST",
            url=SimpleNamespace(path="/api/v1/violations/verify-face"),
            client=SimpleNamespace(host="172.20.0.2"),
            headers={"cf-connecting-ip": "198.51.100.99"},
            cookies={},
            app=SimpleNamespace(state=SimpleNamespace(redis_client=None)),
        )
        blocked_resp = asyncio.run(rate_limit.rate_limit_middleware(blocked_req, _ok_next))
        assert blocked_resp.status_code == 429
        assert int(blocked_resp.headers["Retry-After"]) >= 1
        body = json.loads(blocked_resp.body.decode("utf-8"))
        assert body["retry_after_seconds"] >= 1
        assert "đăng nhập quá nhiều lần" not in body["message"]

    # 2. Redis key with missing TTL (-1) gets expire() repaired instead of staying stuck forever
    fake_redis = MagicMock()
    async def _incr(_key):
        return 999
    async def _ttl(_key):
        return -1
    expire_calls = []
    async def _expire(key, seconds):
        expire_calls.append((key, seconds))
        return True
    fake_redis.incr = _incr
    fake_redis.ttl = _ttl
    fake_redis.expire = _expire

    redis_req = SimpleNamespace(
        method="POST",
        url=SimpleNamespace(path="/api/v1/auth/login"),
        client=SimpleNamespace(host="172.20.0.2"),
        headers={"cf-connecting-ip": "198.51.100.88"},
        cookies={},
        app=SimpleNamespace(state=SimpleNamespace(redis_client=fake_redis)),
    )
    redis_resp = asyncio.run(rate_limit.rate_limit_middleware(redis_req, _ok_next))
    assert redis_resp.status_code == 429
    assert int(redis_resp.headers["Retry-After"]) == 60
    assert expire_calls == [("rl:sensitive:/auth/login:198.51.100.88", 60)]
