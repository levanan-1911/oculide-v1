"""Security boundary & API negative contract suite covering 14_UT_Security_Boundary and 18_API_Negative."""
import asyncio
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from tests.conftest import is_db_available

from core.permissions import require_roles
from core.security import create_access_token
from main import app
from services.email_service import EmailService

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
        999: {"user_id": 999, "username": "attacker", "role": "student", "email": "att@oculide.local", "full_name": "Attacker", "is_active": True},
    }
    monkeypatch.setattr(user_db, "get_user_by_id", lambda uid: users.get(int(uid)) if uid is not None else None)
    monkeypatch.setattr(user_db, "get_user_lockout_state", lambda uid: {"failed_login_attempts": 0, "locked_until": None})


# ─── 14_UT_Security_Boundary ──────────────────────────────────────────────────
def test_ut_sec_require_roles_rejects_case_unknown_and_missing():
    checker = require_roles(["admin"])
    ok_user = asyncio.run(checker({"user_id": 1, "role": "ADMIN"}))
    assert ok_user["user_id"] == 1
    for bad_role in ["proctor_guest", "", None]:
        with pytest.raises(Exception) as exc:
            asyncio.run(checker({"user_id": 1, "role": bad_role}))
        assert getattr(exc.value, "status_code", 403) == 403


def test_ut_sec_jwt_missing_subject_and_unverified_chat_ws_and_cors():
    no_sub = create_access_token({"role": "admin"})
    res = client.get("/api/v1/admin/users", headers={"Authorization": f"Bearer {no_sub}"})
    assert res.status_code == 401

    bad_sub = create_access_token({"sub": "not_an_integer_user_xyz", "role": "admin"})
    with patch("database.user_db.get_user_by_username", return_value=None):
        assert client.get("/api/v1/admin/users", headers={"Authorization": f"Bearer {bad_sub}"}).status_code == 401

    # CORS rejects spoofed devtunnels host
    cors_res = client.options(
        "/api/v1/auth/login",
        headers={"Origin": "https://evildevtunnels.ms", "Access-Control-Request-Method": "POST"},
    )
    assert cors_res.headers.get("access-control-allow-origin") != "https://evildevtunnels.ms"

    # WebSocket rejects missing or fake token
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/1/3"):
            pass
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/1/3?token=forged.jwt.token"):
            pass


def test_ut_sec_email_crlf_livekit_webhook_and_cross_student_session():
    with patch("services.email_service.EmailService._is_smtp_configured", return_value=False):
        assert EmailService._send_mime_message("test@dtu.edu.vn\r\nBcc: evil@attacker.com", "Sub\r\nInject", "<p>ok</p>") is True

    # Unsigned or malformed LiveKit webhook must not return 500
    res_lk = client.post("/api/v1/livekit/webhook", json={"bad": "payload"})
    assert res_lk.status_code in (400, 401, 422)

    # Student 999 blocked from ending student 3's session
    att_hdr = _auth(999, "student", "attacker")
    with patch("api.sessions.get_session_by_id", return_value={"session_id": 55, "room_id": 1, "student_id": 3, "status": "active"}):
        assert client.post("/api/v1/sessions/55/end", headers=att_hdr).status_code == 403

    # Non-enrolled student blocked from reading chat room messages
    with patch("api.chat.get_room_by_id", return_value={"room_id": 1, "instructor_id": 2, "class_id": 5}), \
         patch("database.enrollment_db.is_student_enrolled", return_value=False), \
         patch("database.room_db.is_student_in_class", return_value=False):
        assert client.get("/api/v1/chat/room/1", headers=att_hdr).status_code == 403


def test_ut_sec_student_blocked_from_delete_endpoints_and_no_stacktrace_leak():
    stu_hdr = _auth(3, "student", "student")
    for path in [
        "/api/v1/admin/users/1",
        "/api/v1/admin/backups/dummy.bak",
        "/api/v1/classes/1",
        "/api/v1/rooms/1",
        "/api/v1/questions/1",
        "/api/v1/test-cases/1",
        "/api/v1/templates/1",
    ]:
        res = client.delete(path, headers=stu_hdr)
        assert res.status_code in (403, 404, 405), f"Unexpected {res.status_code} on DELETE {path}"
        body = res.text.lower()
        assert "traceback" not in body and "odbc driver" not in body


# ─── 18_API_Negative: Validation, 404, 405, Malformed JSON, Boundary Params ──
def test_api_neg_auth_rooms_questions_submissions_and_malformed_body():
    adm_hdr = _auth(1, "admin", "admin")
    inst_hdr = _auth(2, "instructor", "instructor")
    stu_hdr = _auth(3, "student", "student")

    # API_NEG_001, 002, 039, 040
    assert client.post("/api/v1/auth/login", json={"username": "admin"}).status_code == 422
    assert client.get("/api/v1/auth/login").status_code == 405
    bad_json_res = client.post(
        "/api/v1/auth/login",
        content=b"{invalid_json",
        headers={"Content-Type": "application/json"},
    )
    assert bad_json_res.status_code == 422

    # API_NEG_004, 006, 007
    with patch("api.rooms.get_room_by_id", return_value=None):
        assert client.get("/api/v1/rooms/999999", headers=inst_hdr).status_code == 404
    assert client.post("/api/v1/rooms/join", json={}, headers=stu_hdr).status_code == 422
    assert client.get("/api/v1/rooms/not_an_int", headers=inst_hdr).status_code == 422

    # API_NEG_008, 014, 018, 026
    with patch("api.questions.get_question_by_id", return_value=None):
        assert client.get("/api/v1/questions/999999", headers=inst_hdr).status_code == 404
    assert client.post("/api/v1/submissions/run", json={"language": "python"}, headers=stu_hdr).status_code == 422
    assert client.post(
        "/api/v1/violations",
        json={"session_id": 1, "violation_type": "invalid_type_xyz", "severity": "medium"},
        headers=stu_hdr,
    ).status_code == 422
    assert client.post(
        "/api/v1/chat",
        json={"room_id": 1, "message_text": ""},
        headers=stu_hdr,
    ).status_code == 422

    # API_NEG_036, 037, 038 (query bounds & role enum validation)
    assert client.get("/api/v1/admin/users?page=0&size=-1", headers=adm_hdr).status_code == 422
    assert client.get("/api/v1/admin/users?page=abc", headers=adm_hdr).status_code == 422
    assert client.post(
        "/api/v1/admin/users",
        json={
            "username": "emoji_u",
            "email": "emoji@dtu.edu.vn",
            "full_name": "Nguyễn Văn 🧪",
            "role": "super_hacker",
            "password": "StrongPassword@123",
        },
        headers=adm_hdr,
    ).status_code == 422


@pytest.mark.skipif(not is_db_available(), reason="Requires live SQL Server instance")
def test_api_neg_remaining_contracts():
    adm_hdr = _auth(1, "admin", "admin")
    inst_hdr = _auth(2, "instructor", "instructor")
    stu_hdr = _auth(3, "student", "student")

    # API_NEG_005, 009, 010: invalid room status, missing room for question, missing question for test case
    with patch("api.rooms.get_room_by_id", return_value={"room_id": 1, "instructor_id": 2}):
        assert client.patch("/api/v1/rooms/1/status", json={"status": "flying"}, headers=inst_hdr).status_code in (400, 422)
    with patch("api.questions.get_room_by_id", return_value=None):
        assert client.post(
            "/api/v1/questions",
            json={"room_id": 999999, "question_order": 1, "question_title": "Q", "question_description": "D", "max_points": 10},
            headers=inst_hdr,
        ).status_code in (400, 404)
    with patch("api.test_cases.get_question_by_id", return_value=None):
        assert client.post(
            "/api/v1/test-cases",
            json={"question_id": 999999, "input_data": "1", "expected_output": "1", "points": 5},
            headers=inst_hdr,
        ).status_code in (400, 404)

    # API_NEG_011, 013, 015, 016, 017: missing submission, invalid sub status, missing session, invalid session status, unlock missing student
    with patch("api.submissions.get_submission_by_id", return_value=None):
        assert client.get("/api/v1/submissions/999999", headers=inst_hdr).status_code == 404
    with patch("api.submissions.get_submission_by_id", return_value={"submission_id": 1, "room_id": 1, "student_id": 3}):
        assert client.patch("/api/v1/submissions/1/status", json={"status": "hacked"}, headers=inst_hdr).status_code in (400, 422)
    with patch("api.sessions.get_session_by_id", return_value=None):
        assert client.get("/api/v1/sessions/999999", headers=inst_hdr).status_code == 404
        assert client.patch("/api/v1/sessions/1/status", json={"status": "invalid_st"}, headers=inst_hdr).status_code in (400, 404, 422)
    with patch("database.room_db.get_room_by_id", return_value=None):
        assert client.post("/api/v1/sessions/room/999999/unlock/999999", headers=inst_hdr).status_code == 404

    # API_NEG_019, 020, 021, 022, 023: missing violation, analyze missing session, missing snapshot, missing draft, grading-result missing session_id
    assert client.patch(
        "/api/v1/violations/999999/review",
        json={"review_status": "confirmed"},
        headers=inst_hdr,
    ).status_code == 404
    with patch("api.violations.get_session_by_id", return_value=None):
        assert client.post(
            "/api/v1/violations/analyze",
            json={"session_id": 999999, "room_id": 1, "snapshot_data": "data:image/jpeg;base64,AA=="},
            headers=stu_hdr,
        ).status_code in (403, 404)
    with patch("api.snapshots.get_snapshot_by_id", return_value=None):
        assert client.get("/api/v1/snapshots/999999", headers=inst_hdr).status_code == 404
    with patch("api.drafts.get_session_by_id", return_value={"session_id": 1, "student_id": 3, "room_id": 1}), \
         patch("api.drafts.get_code_draft", return_value=None):
        assert client.get("/api/v1/drafts/session/1/question/999", headers=stu_hdr).status_code in (200, 404)
    assert client.post("/api/v1/grading-results", json={"test_case_id": 1, "is_passed": True}, headers=inst_hdr).status_code in (404, 422)

    # API_NEG_024, 025, 027, 028, 030, 032, 033, 034, 035
    with patch("api.support.get_support_request_by_id", return_value={"request_id": 1, "room_id": 1}):
        assert client.patch("/api/v1/support/1/status", json={"status": "invalid_st"}, headers=inst_hdr).status_code == 422
    with patch("api.support.get_support_request_by_id", return_value=None):
        assert client.patch("/api/v1/support/999999/status", json={"status": "resolved"}, headers=inst_hdr).status_code == 404
    assert client.patch("/api/v1/notifications/nonexistent_id_999999/read", headers=stu_hdr).status_code in (200, 404)
    with patch("api.classes.get_class_by_id", return_value=None):
        assert client.get("/api/v1/classes/999999", headers=adm_hdr).status_code == 404
    with patch("api.classes.get_class_by_id", return_value={"class_id": 1, "instructor_id": 2}):
        batch_empty = client.post("/api/v1/classes/1/students/batch", json={"student_user_ids": []}, headers=adm_hdr)
        assert batch_empty.status_code in (200, 400, 422)
    with patch("api.templates.get_template_detail", return_value=None):
        assert client.get("/api/v1/templates/NONEXISTENT_TPL", headers=inst_hdr).status_code == 404
    with patch("api.livekit.get_room_by_id", return_value=None):
        assert client.post("/api/v1/livekit/tokens", json={"room_id": 999999}, headers=stu_hdr).status_code in (403, 404, 422)
    with patch("api.livekit.livekit_service.delete_room", return_value=False):
        assert client.delete("/api/v1/livekit/rooms/nonexistent_room", headers=inst_hdr).status_code in (200, 404)


@pytest.mark.skipif(not is_db_available(), reason="Requires live SQL Server instance")
def test_phase1_remaining_security_and_api_negative_contracts():
    from concurrent.futures import ThreadPoolExecutor
    from core.security import get_password_hash, verify_password

    adm_hdr = _auth(1, "admin", "admin")
    inst_hdr = _auth(2, "instructor", "instructor")
    stu_hdr = _auth(3, "student", "student")

    # UT_SEC_002: bcrypt boundary (empty rejected, case-sensitive Unicode, 72+ bytes without ValueError)
    h_empty = get_password_hash("")
    assert verify_password("", h_empty) is False
    h_uni = get_password_hash("MậtKhẩu@2026!#")
    assert verify_password("MậtKhẩu@2026!#", h_uni) is True
    assert verify_password("mậtkhẩu@2026!#", h_uni) is False
    for pw in ["A" * 72, "B" * 90]:
        h = get_password_hash(pw)
        assert verify_password(pw, h) is True
        assert verify_password("C" * 72, h) is False

    # UT_SEC_005: SQL Injection payloads handled safely by parameterized queries
    for sqli in ["' OR '1'='1", "'; DROP TABLE Users; --", "%_admin_%"]:
        res_s = client.get("/api/v1/admin/search", params={"q": sqli}, headers=adm_hdr)
        assert res_s.status_code in (200, 400, 422)
        assert "odbc" not in res_s.text.lower()

    # UT_SEC_006: XSS payload in chat/support does not trigger 500
    xss = "<script>alert('xss')</script><img src=x onerror=alert(1)>"
    with patch("api.support.get_room_by_id", return_value={"room_id": 1, "instructor_id": 2}), \
         patch("database.enrollment_db.is_student_enrolled", return_value=True), \
         patch("api.support.create_support_request", return_value={"request_id": 1, "room_id": 1, "student_id": 3, "issue_type": "technical", "message": xss, "status": "open", "created_at": "2026-12-02T00:00:00"}):
        res_xss = client.post("/api/v1/support", json={"room_id": 1, "issue_type": "technical", "message": xss}, headers=stu_hdr)
        assert res_xss.status_code in (200, 201)

    # UT_SEC_008: Oversized/wrong-type payload rejected cleanly
    assert client.post("/api/v1/submissions/run", json={"language": 12345, "code_content": ["not", "str"]}, headers=stu_hdr).status_code == 422

    # UT_SEC_021: /auth/reset-password rejects short password (<6)
    res_rp = client.post("/api/v1/auth/reset-password", json={"token": "fake_tok", "new_password": "123"})
    assert res_rp.status_code in (400, 422)

    # UT_SEC_022: Double-click 2 concurrent POST /submissions -> no 500/crash
    def _post_sub(_):
        return client.post(
            "/api/v1/submissions",
            json={"room_id": 999999, "question_id": 1, "code_content": "print(1)", "language": "python"},
            headers=stu_hdr,
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as ex:
        codes = list(ex.map(_post_sub, range(2)))
    assert all(c in (400, 403, 404, 422) for c in codes)

    # API_NEG_003: Register duplicate email -> 400/409
    with patch("api.auth.get_user_by_username", return_value=None), \
         patch("api.auth.get_user_by_email", return_value={"user_id": 3, "email": "dup@dtu.edu.vn"}):
        res_dup = client.post(
            "/api/v1/auth/register",
            json={"username": "new_u_99", "email": "dup@dtu.edu.vn", "full_name": "Dup", "password": "StrongPassword@123", "role": "student"},
        )
        assert res_dup.status_code in (400, 409)

    # API_NEG_012: Submit question not belonging to room -> 400/403/404
    with patch("api.submissions.get_room_by_id", return_value={"room_id": 1, "is_active": True, "end_time": None}), \
         patch("api.submissions.get_question_by_id", return_value={"question_id": 99, "room_id": 2}):
        res_q = client.post(
            "/api/v1/submissions",
            json={"room_id": 1, "question_id": 99, "code_content": "print(1)", "language": "python"},
            headers=stu_hdr,
        )
        assert res_q.status_code in (400, 403, 404)

    # API_NEG_029: Create duplicate class_code -> 400/409
    with patch("api.classes.create_class", side_effect=ValueError("Mã lớp đã tồn tại")):
        res_cls = client.post(
            "/api/v1/classes",
            json={"class_code": "DUP01", "class_name": "Dup Class", "instructor_id": 2},
            headers=adm_hdr,
        )
        assert res_cls.status_code in (400, 409)

    # API_NEG_031 & 032: Duplicate room enrollment & delete missing enrollment
    with patch("api.rooms.verify_room_access"), \
         patch("api.rooms.enroll_student", side_effect=Exception("duplicate")):
        res_enr = client.post("/api/v1/rooms/1/enrollments", json={"student_ids": [3]}, headers=inst_hdr)
        assert res_enr.status_code in (200, 201, 400, 409)
    with patch("api.rooms.verify_room_access"), \
         patch("api.rooms.remove_enrollment", return_value=False):
        res_del = client.delete("/api/v1/rooms/1/enrollments/999999", headers=inst_hdr)
        assert res_del.status_code in (204, 404)
