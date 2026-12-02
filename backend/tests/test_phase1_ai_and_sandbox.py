"""Phase 1 tests: remaining 9_AI_Proctoring_Risk, 13_UT_AI_Vision, and 10_Sandbox_Infra_Domain cases."""
import base64
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import MagicMock, patch

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai_workers.detector import AIProctorDetector
from celery_app import celery_app
from core.security import create_access_token
from main import app
from schemas.violation import AIViolationHookRequest, ViolationCreateRequest
from services.docker_sandbox_service import DockerSandboxService
from tasks import ai_proctoring_tasks

client = TestClient(app)


def _auth(user_id: int, role: str, username: str) -> dict:
    return {"Authorization": f"Bearer {create_access_token({'user_id': user_id, 'role': role, 'username': username})}"}


@pytest.fixture(autouse=True)
def _mock_users(monkeypatch):
    import database.user_db as user_db

    users = {
        1: {"user_id": 1, "username": "admin", "role": "admin", "email": "admin@oculide.local", "full_name": "Admin", "is_active": True},
        2: {"user_id": 2, "username": "instructor", "role": "instructor", "email": "inst@oculide.local", "full_name": "Instructor", "is_active": True},
        3: {"user_id": 3, "username": "student", "role": "student", "email": "stu@oculide.local", "full_name": "Student", "is_active": True},
    }
    monkeypatch.setattr(user_db, "get_user_by_id", lambda uid: users.get(int(uid)) if uid is not None else None)
    monkeypatch.setattr(user_db, "get_user_lockout_state", lambda uid: {"failed_login_attempts": 0, "locked_until": None})


def _ai_res(**kw):
    d = {
        "success": True,
        "face_detected": True,
        "face_count": 1,
        "looking_at_screen": True,
        "head_on_screen": True,
        "head_pose": {"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
        "gaze": {"gaze_direction": "center", "is_deviated": False},
        "liveness": {"ear": 0.3, "eyes_closed": False},
        "lighting": {"camera_status": "normal", "is_camera_off": False, "is_camera_covered": False},
        "detected_objects": [],
        "violations": [],
        "confidence_score": 0.95,
        "method": "mediapipe_facemesh",
        "dhash": "0123456789abcdef",
    }
    d.update(kw)
    return d


# ─── 13_UT_AI_Vision: UT_AI_021 & UT_AI_022 ──────────────────────────────────
def test_ut_ai_021_low_webcam_calibration_still_catches_yaw():
    """UT_AI_021: After calibrating at low webcam pitch=-18 deg, yaw=+38 deg still triggers looking_away."""
    ai_proctoring_tasks._LOCAL_SESSION_STATE.clear()
    sample_img = np.random.randint(60, 180, (240, 320, 3), dtype=np.uint8)
    _, buf = cv2.imencode(".jpg", sample_img)
    b64 = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")

    cal_res = _ai_res(head_pose={"yaw": 0.0, "pitch": -18.0, "roll": 0.0}, looking_at_screen=True, head_on_screen=True)
    yaw_res = _ai_res(head_pose={"yaw": 38.0, "pitch": -18.0, "roll": 0.0}, looking_at_screen=False, head_on_screen=False, violations=["looking_away"])

    created = []
    t_now = [1000.0]
    det = MagicMock()
    det.process_frame.return_value = cal_res

    with patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=None), \
         patch("tasks.ai_proctoring_tasks._save_snapshot_image", return_value="/uploads/snapshots/test.jpg"), \
         patch("tasks.ai_proctoring_tasks.create_snapshot"), \
         patch("tasks.ai_proctoring_tasks.time.time", side_effect=lambda: t_now[0]), \
         patch.object(ai_proctoring_tasks, "proctor_detector", det), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **kw: created.append(kw) or {"violation_id": len(created)}), \
         patch("database.violation_db.get_session_risk_score", return_value={"risk_score": 2, "should_lock": False}), \
         patch("tasks.ai_proctoring_tasks.create_system_log"):
        for i in range(3):
            t_now[0] = 1000.0 + i * 2.0
            ai_proctoring_tasks.analyze_frame.run(session_id=9501, room_id=50, student_id=3, snapshot_data=b64)

        det.process_frame.return_value = yaw_res
        t_now[0] = 1010.0
        ai_proctoring_tasks.analyze_frame.run(session_id=9501, room_id=50, student_id=3, snapshot_data=b64)
        t_now[0] = 1019.0  # > 7s dwell
        ai_proctoring_tasks.analyze_frame.run(session_id=9501, room_id=50, student_id=3, snapshot_data=b64)

    assert any(v["violation_type"] == "looking_away" for v in created)


def test_ut_ai_022_independent_cooldowns_per_violation_type():
    """UT_AI_022: phone_detected cooldown does not block multiple_faces 2 seconds later."""
    ai_proctoring_tasks._LOCAL_SESSION_STATE.clear()
    sample_img = np.random.randint(60, 180, (240, 320, 3), dtype=np.uint8)
    _, buf = cv2.imencode(".jpg", sample_img)
    b64 = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")

    phone_res = _ai_res(violations=["phone_detected"], detected_objects=[{"class_name": "cell phone", "confidence": 0.55}])
    multi_res = _ai_res(face_count=2, confidence_score=0.3, violations=["multiple_faces"])

    created = []
    t_now = [2000.0]
    det = MagicMock()

    with patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=None), \
         patch("tasks.ai_proctoring_tasks._save_snapshot_image", return_value="/uploads/snapshots/test.jpg"), \
         patch("tasks.ai_proctoring_tasks.create_snapshot"), \
         patch("tasks.ai_proctoring_tasks.time.time", side_effect=lambda: t_now[0]), \
         patch.object(ai_proctoring_tasks, "proctor_detector", det), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **kw: created.append(kw) or {"violation_id": len(created)}), \
         patch("database.violation_db.get_session_risk_score", return_value={"risk_score": 6, "should_lock": False}), \
         patch("tasks.ai_proctoring_tasks.create_system_log"):
        det.process_frame.return_value = phone_res
        t_now[0] = 2008.0
        ai_proctoring_tasks.analyze_frame.run(session_id=9502, room_id=50, student_id=3, snapshot_data=b64)
        t_now[0] = 2010.0
        ai_proctoring_tasks.analyze_frame.run(session_id=9502, room_id=50, student_id=3, snapshot_data=b64)

        det.process_frame.return_value = multi_res
        for dt in (2011.0, 2011.5, 2012.0):
            t_now[0] = dt
            ai_proctoring_tasks.analyze_frame.run(session_id=9502, room_id=50, student_id=3, snapshot_data=b64)

    vtypes = [v["violation_type"] for v in created]
    assert "phone_detected" in vtypes
    assert "multiple_faces" in vtypes


# ─── 9_AI_Proctoring_Risk: TC_AI_019..024, 026, 027 ──────────────────────────
def test_tc_ai_019_020_027_schemas_and_stats():
    with pytest.raises(ValidationError):
        AIViolationHookRequest(session_id=1, student_id=3, room_id=1, violation_type="phone_detected", confidence=-0.01)
    with pytest.raises(ValidationError):
        AIViolationHookRequest(session_id=1, student_id=3, room_id=1, violation_type="phone_detected", confidence=1.01)
    assert AIViolationHookRequest(session_id=1, student_id=3, room_id=1, violation_type="phone_detected", confidence=0.0).confidence == 0.0
    assert AIViolationHookRequest(session_id=1, student_id=3, room_id=1, violation_type="phone_detected", confidence=1.0).confidence == 1.0

    assert ViolationCreateRequest(session_id=1, violation_type="inactive_30s", severity="low").violation_type == "inactive_30s"
    assert ViolationCreateRequest(session_id=1, violation_type="time_exceeded", severity="medium").violation_type == "time_exceeded"

    inst_hdr = _auth(2, "instructor", "instructor")
    mock_stats = [
        {
            "violation_type": "tab_switch",
            "severity": "medium",
            "violation_count": 3,
            "first_occurrence": "2026-12-02T09:00:00",
            "last_occurrence": "2026-12-02T09:05:00",
        }
    ]
    with patch("api.violations.verify_room_access"), \
         patch("api.violations.get_student_violation_stats", return_value=mock_stats):
        res = client.get("/api/v1/violations/room/1/stats?student_id=3", headers=inst_hdr)
        assert res.status_code == 200
        assert res.json()[0]["violation_count"] == 3


def test_tc_ai_021_022_023_026_detector_fallbacks_finger_cover_and_snapshot_save():
    det = AIProctorDetector(enable_yolo=False)
    assert det.yolo_model is None

    det.face_mesh = None
    blank = np.full((240, 320, 3), 120, dtype=np.uint8)
    res_haar = det.process_frame(blank)
    assert "face_count" in res_haar and res_haar["face_count"] == 0

    finger = np.zeros((240, 320, 3), dtype=np.uint8)
    finger[:, :] = (30, 55, 165)
    q = det.check_illumination_and_quality(finger)
    assert q["camera_status"] == "covered" and q["is_camera_covered"] is True

    _, buf = cv2.imencode(".jpg", finger)
    b64 = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")
    saved_url = ai_proctoring_tasks._save_snapshot_image(77, 3, b64)
    assert saved_url and saved_url.startswith("/uploads/snapshots/")
    saved_file = Path(__file__).resolve().parents[1] / saved_url.lstrip("/")
    try:
        assert saved_file.exists() and saved_file.stat().st_size > 0
    finally:
        if saved_file.exists():
            saved_file.unlink()


# ─── 10_Sandbox_Infra_Domain & 14_UT_Security_Boundary (Docker Sandbox) ──────
_SKIP_SANDBOX_CI = pytest.mark.skipif(
    os.getenv("CI", "").lower() == "true" or not DockerSandboxService().docker_available,
    reason="Requires local Docker daemon with pre-pulled sandbox images (skipped on lightweight CI runner)",
)


@_SKIP_SANDBOX_CI
def test_tc_sbx_001_004_java_ac_and_ce():
    svc = DockerSandboxService()
    java_ok = (
        "import java.util.*;\n"
        "public class Main {\n"
        "  public static void main(String[] args) {\n"
        "    Scanner sc = new Scanner(System.in);\n"
        "    int a = sc.nextInt(), b = sc.nextInt();\n"
        "    System.out.println(a + b);\n"
        "  }\n"
        "}\n"
    )
    res_ac = svc.execute_code(code=java_ok, language="java", stdin_data="17 25\n", time_limit=10, memory_limit_mb=128)
    assert res_ac["status"] == "AC", f"Expected Java AC, got {res_ac}"
    assert res_ac["stdout"].strip() == "42"

    java_ce = "public class Main { public static void main(String[] args) { int x = ; } }"
    res_ce = svc.execute_code(code=java_ce, language="java", stdin_data="", time_limit=10, memory_limit_mb=128)
    assert res_ce["status"] == "CE", f"Expected Java CE, got {res_ce}"


@_SKIP_SANDBOX_CI
def test_tc_sbx_002_005_ut_sec_009_018_sandbox_isolation_and_limits():
    svc = DockerSandboxService()

    net_code = "import socket\ns = socket.create_connection(('1.1.1.1', 80), timeout=2)\nprint('CONNECTED')\n"
    res_net = svc.execute_code(code=net_code, language="python", stdin_data="", time_limit=5, memory_limit_mb=128)
    assert res_net["status"] != "AC" and "CONNECTED" not in (res_net.get("stdout") or "")

    shadow_code = "open('/etc/shadow').read()\nprint('LEAKED')\n"
    res_shadow = svc.execute_code(code=shadow_code, language="python", stdin_data="", time_limit=5, memory_limit_mb=128)
    assert res_shadow["status"] != "AC" and "LEAKED" not in (res_shadow.get("stdout") or "")

    mem_code = "a = bytearray(200 * 1024 * 1024)\nprint(len(a))\n"
    res_mem = svc.execute_code(code=mem_code, language="python", stdin_data="", time_limit=5, memory_limit_mb=64)
    assert res_mem["status"] in ("MLE", "RTE", "TLE")

    flood_code = "while True:\n    print('A' * 1000)\n"
    res_flood = svc.execute_code(code=flood_code, language="python", stdin_data="", time_limit=2, memory_limit_mb=128)
    assert res_flood["status"] == "TLE"


@_SKIP_SANDBOX_CI
def test_tc_sbx_007_ten_concurrent_sandbox_runs():
    svc = DockerSandboxService()

    def _run_one(n: int):
        return svc.execute_code(code="x = int(input())\nprint(x * x)\n", language="python", stdin_data=f"{n}\n", time_limit=8, memory_limit_mb=128)

    with ThreadPoolExecutor(max_workers=10) as ex:
        results = list(ex.map(_run_one, range(1, 11)))

    for idx, r in enumerate(results, start=1):
        assert r["status"] == "AC", f"Concurrent run {idx} failed: {r}"
        assert r["stdout"].strip() == str(idx * idx)


def test_tc_inf_006_008_011_celery_beat_and_db_init_scripts():
    sched = celery_app.conf.beat_schedule
    assert "reap-stuck-submissions-every-minute" in sched
    assert "reap-orphaned-containers-every-2-mins" in sched
    assert "auto-close-expired-rooms-every-minute" in sched

    root = Path(__file__).resolve().parents[2]
    init_py = root / "database" / "init_db.py"
    schema_sql = root / "database" / "schema.sql"
    reset_sql = root / "database" / "reset_db.sql"
    assert init_py.exists() and schema_sql.exists() and reset_sql.exists()
    active_sql_lines = [
        line.strip().upper()
        for line in schema_sql.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("--")
    ]
    joined = "\n".join(active_sql_lines)
    assert "DROP DATABASE" not in joined and "DROP TABLE" not in joined
    assert "IF NOT EXISTS" in joined
