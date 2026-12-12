"""Unit & contract tests for P0/P1 exam operations fixes (template assign, import order, late approval, live camera exemption)."""
from datetime import datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi.testclient import TestClient

from core.security import create_access_token
from main import app
from schemas.room import RoomTemplateAssignRequest

client = TestClient(app)


def _hdr(user_id: int, role: str, username: str = "u") -> dict:
    tok = create_access_token({"user_id": user_id, "role": role, "username": username})
    return {"Authorization": f"Bearer {tok}"}


INSTRUCTOR_HDR = _hdr(2, "instructor", "instructor")
STUDENT_HDR = _hdr(3, "student", "student")


def test_p0_template_assign_request_accepts_int_code_and_empty():
    assert RoomTemplateAssignRequest(template_id=12).template_id == 12
    assert RoomTemplateAssignRequest(templateId="DE_LAB_01").template_id == "DE_LAB_01"
    assert RoomTemplateAssignRequest(template_id="").template_id is None
    assert RoomTemplateAssignRequest(template_id="null").template_id is None


def test_p0_assign_room_template_by_code_resolves_template_code():
    fake_room = {"room_id": 10, "room_code": "ROOM10", "instructor_id": 2}
    fake_tpl = {"template_id": 77, "type": "lab", "instructor_id": 2}
    updated_room = {**fake_room, "template_id": 77}

    with patch("api.rooms.get_room_by_code", return_value=fake_room), \
         patch("database.template_db.get_template_detail", return_value=fake_tpl), \
         patch("api.rooms.update_room", return_value=updated_room) as mock_update:
        res = client.patch(
            "/api/v1/rooms/by-code/ROOM10/template",
            json={"template_id": "DE_LAB_77"},
            headers=INSTRUCTOR_HDR,
        )
        assert res.status_code == 200
        assert res.json()["success"] is True
        mock_update.assert_called_once_with(10, template_id=77)


def test_p0_preserve_import_order_in_class_and_lobby_queries():
    from database.classes_db import get_class_enrolled_students
    from database.room_db import get_room_lobby_details

    captured_sql = []

    class _FakeCursor:
        description = [("enrollment_id",)]

        def execute(self, sql, params=()):
            captured_sql.append(sql)

        def fetchall(self):
            return []

        def fetchone(self):
            return (1,)

        def close(self):
            pass

    class _FakeConn:
        def cursor(self):
            return _FakeCursor()

        def close(self):
            pass

    with patch("database.classes_db.get_db_connection", return_value=_FakeConn()):
        get_class_enrolled_students(1)
    assert any("ORDER BY svl.enrollment_id ASC" in s for s in captured_sql)

    captured_sql.clear()

    class _LobbyCursor:
        def __init__(self):
            self.step = 0
            self.description = []

        def execute(self, sql, params=()):
            captured_sql.append(sql)
            self.step += 1
            if self.step == 1:
                self.description = [
                    ("room_id",), ("room_code",), ("room_name",), ("room_type",), ("session_type",),
                    ("instructor_id",), ("description",), ("start_time",), ("end_time",),
                    ("duration_minutes",), ("max_attempts",), ("is_active",), ("passcode",),
                    ("livekit_room_name",), ("class_id",), ("class_code",), ("class_name",),
                    ("course_name",), ("template_id",), ("template_title",), ("template_code",),
                    ("proctoring_config",), ("status",), ("created_at",), ("updated_at",),
                ]
            else:
                self.description = [
                    ("student_id",), ("user_id",), ("student_name",), ("student_email",),
                    ("status",), ("joined_at",), ("camera_ready",),
                ]

        def fetchone(self):
            return (
                10, "R10", "Room 10", "exam", "MIDTERM", 2, "", datetime.now(),
                datetime.now() + timedelta(hours=1), 60, 1, 1, "1234", "lk",
                5, "CS101", "CS101", "CS101", 1, "Tpl", "T1", "{}", "waiting",
                datetime.now(), datetime.now(),
            )

        def fetchall(self):
            return []

        def close(self):
            pass

    class _LobbyConn:
        def cursor(self):
            return _LobbyCursor()

        def close(self):
            pass

    with patch("database.room_db.get_db_connection", return_value=_LobbyConn()):
        get_room_lobby_details("R10")
    assert any("ORDER BY svl.enrollment_id ASC" in s for s in captured_sql)
    assert any("WHEN pl.status = 'pending_late' THEN 'pending_late'" in s for s in captured_sql)


def test_p1_late_entry_requires_instructor_approval_and_unblocks_exam():
    now = datetime.now()
    running_room = {
        "room_id": 25,
        "room_code": "LATE25",
        "room_name": "Midterm",
        "room_type": "exam",
        "instructor_id": 2,
        "class_id": None,
        "is_active": True,
        "status": "dang_dien_ra",
        "max_attempts": 2,
        "start_time": now - timedelta(minutes=10),
        "end_time": now + timedelta(minutes=50),
    }

    # 1. Student joins late -> creates pending_late session & broadcasts late_entry_request
    created_sess = {
        "session_id": 501,
        "room_id": 25,
        "student_id": 3,
        "started_at": now,
        "ended_at": None,
        "ip_address": "127.0.0.1",
        "user_agent": "pytest",
        "browser_fingerprint": None,
        "status": "pending_late",
    }

    with patch("api.sessions.get_room_by_id", return_value=running_room), \
         patch("api.sessions.get_sessions_by_student", return_value=[]), \
         patch("api.sessions.verify_student_room_access"), \
         patch("api.sessions.create_session", return_value=created_sess), \
         patch("websocket.connection_manager.manager.broadcast_json", new_callable=AsyncMock) as mock_ws:
        res = client.post("/api/v1/sessions", json={"room_id": 25}, headers=STUDENT_HDR)
        assert res.status_code == 201
        assert res.json()["status"] == "pending_late"
        mock_ws.assert_awaited_once()
        assert mock_ws.call_args.args[1]["type"] == "late_entry_request"

    # 2. Student cannot load exam content while pending_late
    with patch("api.rooms.get_room_by_id", return_value=running_room), \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.get_student_exam_session", return_value={"session_id": 501, "status": "pending_late"}):
        res_content = client.get("/api/v1/rooms/25/exam-content", headers=STUDENT_HDR)
        assert res_content.status_code == 403
        assert res_content.json()["detail"]["code"] == "LATE_APPROVAL_PENDING"

    # 3. Instructor approves late entry -> status becomes 'late' & WS notifies student
    with patch("api.sessions.verify_room_access", return_value=running_room), \
         patch("api.sessions.get_sessions_by_student", return_value=[{"session_id": 501, "status": "pending_late"}]), \
         patch("api.sessions.update_session_status") as mock_upd, \
         patch("websocket.connection_manager.manager.send_personal_message", new_callable=AsyncMock) as mock_pm, \
         patch("websocket.connection_manager.manager.broadcast_json", new_callable=AsyncMock) as mock_bc:
        res_app = client.post(
            "/api/v1/sessions/room/25/late-approval/3",
            json={"action": "approve"},
            headers=INSTRUCTOR_HDR,
        )
        assert res_app.status_code == 200
        assert res_app.json()["status"] == "late"
        mock_upd.assert_called_once_with(501, "late")
        mock_pm.assert_awaited_once()
        mock_bc.assert_awaited_once()


def test_p1_live_proctoring_config_and_camera_exemption_skips_ai():
    fake_room = {
        "room_id": 30,
        "room_code": "CFG30",
        "instructor_id": 2,
        "room_type": "exam",
        "proctoring_config": '{"requireCamera": true, "lockdownFullscreen": true}',
    }

    with patch("api.rooms.verify_room_access", return_value=fake_room), \
         patch("api.rooms.update_room") as mock_upd, \
         patch("api.rooms.manager.send_personal_message", new_callable=AsyncMock) as mock_pm, \
         patch("api.rooms.manager.broadcast_json", new_callable=AsyncMock) as mock_bc:
        res = client.patch(
            "/api/v1/rooms/30/proctoring-config",
            json={"student_id": 3, "camera_exempt": True, "reason": "Hư webcam"},
            headers=INSTRUCTOR_HDR,
        )
        assert res.status_code == 200
        cfg = res.json()["proctoring_config"]
        assert cfg["studentOverrides"]["3"]["cameraExempt"] is True
        mock_upd.assert_called_once()
        mock_pm.assert_awaited_once()
        mock_bc.assert_awaited_once()

    # Exempted student snapshot should be skipped without pushing to Celery AI
    exempt_room = {
        **fake_room,
        "proctoring_config": '{"requireCamera": true, "studentOverrides": {"3": {"cameraExempt": true}}}',
    }
    with patch("api.violations.get_session_by_id", return_value={"session_id": 601, "room_id": 30, "student_id": 3}), \
         patch("api.violations.get_room_by_id", return_value=exempt_room):
        res_ana = client.post(
            "/api/v1/violations/analyze",
            json={"session_id": 601, "snapshot_data": "data:image/jpeg;base64,AAAA"},
            headers=STUDENT_HDR,
        )
        assert res_ana.status_code == 202
        assert res_ana.json()["status"] == "skipped"

        # Camera-related client events must also be skipped for cameraExempt student
        res_cam_off = client.post(
            "/api/v1/violations/analyze",
            json={"session_id": 601, "snapshot_data": "", "client_event": "camera_off"},
            headers=STUDENT_HDR,
        )
        assert res_cam_off.status_code == 202
        assert res_cam_off.json()["status"] == "skipped"

        # Non-camera violation events (tab_switch) must still be queued
        with patch("celery_app.celery_app.send_task") as mock_celery:
            res_tab = client.post(
                "/api/v1/violations/analyze",
                json={"session_id": 601, "snapshot_data": "", "client_event": "tab_switch"},
                headers=STUDENT_HDR,
            )
            assert res_tab.status_code == 202
            assert res_tab.json()["status"] == "queued"
            mock_celery.assert_called_once()


def test_waiting_room_entry_and_ai_verification_without_room_open():
    from api.rooms import _get_current_time

    # api.rooms sử dụng giờ VN (UTC+7), còn GitHub Actions runner chạy UTC+0; dùng _get_current_time() để test độc lập múi giờ
    now = _get_current_time()
    unopened_room = {
        "room_id": 40,
        "room_code": "WAIT40",
        "room_name": "Phong cho xac thuc AI",
        "room_type": "exam",
        "instructor_id": 2,
        "class_id": 5,
        "is_active": True,
        "status": "chua_mo",
        "passcode": "123456",
        "start_time": now + timedelta(hours=2),
        "end_time": now + timedelta(hours=3),
        "duration_minutes": 60,
        "max_attempts": 1,
        "created_at": now,
        "updated_at": now,
    }

    # 1. Enrolled student with valid passcode can join into waiting room & AI verify BEFORE room is opened
    with patch("api.rooms.get_room_by_code", return_value=unopened_room), \
         patch("api.rooms.get_student_exam_session", return_value=None), \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.is_student_in_class", return_value=True), \
         patch("api.rooms.get_class_metadata", return_value={"class_code": "CS101", "class_name": "CS", "course_name": "DSA"}), \
         patch("api.rooms.is_student_enrolled", return_value=True):
        res_join = client.post(
            "/api/v1/rooms/join",
            json={"room_code": "WAIT40", "passcode": "123456"},
            headers=STUDENT_HDR,
        )
        assert res_join.status_code == 200
        assert res_join.json()["room_code"] == "WAIT40"

        # Wrong passcode still blocked 403
        res_wrong_pin = client.post(
            "/api/v1/rooms/join",
            json={"room_code": "WAIT40", "passcode": "000000"},
            headers=STUDENT_HDR,
        )
        assert res_wrong_pin.status_code == 403

        # Non-enrolled student still blocked 403
        with patch("api.rooms.is_student_in_class", return_value=False):
            res_outsider = client.post(
                "/api/v1/rooms/join",
                json={"room_code": "WAIT40", "passcode": "123456"},
                headers=STUDENT_HDR,
            )
            assert res_outsider.status_code == 403

    # Cancelled/expired room still returns 410
    cancelled_room = {**unopened_room, "status": "da_huy"}
    with patch("api.rooms.get_room_by_code", return_value=cancelled_room):
        res_expired = client.post(
            "/api/v1/rooms/join",
            json={"room_code": "WAIT40", "passcode": "123456"},
            headers=STUDENT_HDR,
        )
        assert res_expired.status_code == 410

    # 2. Student can access lobby info even >15 minutes before start_time
    lobby_data = {
        **unopened_room,
        "attendees": [{"user_id": 3, "student_id": "SV03", "student_name": "SV 03", "student_email": "sv@test.edu", "status": "waiting"}],
    }
    with patch("api.rooms.get_room_lobby_details", return_value=lobby_data), \
         patch("api.rooms.verify_student_room_access"):
        res_lobby = client.get("/api/v1/rooms/lobby/WAIT40", headers=STUDENT_HDR)
        assert res_lobby.status_code == 200
        assert res_lobby.json()["room_code"] == "WAIT40"

    # 3. student-status resolves both room_code and numeric room_id without touching live DB
    with patch("api.rooms.get_room_by_code", return_value=None), \
         patch("api.rooms.get_room_by_id", return_value=unopened_room), \
         patch("api.rooms.update_room_status") as mock_upd_status, \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.get_student_exam_session", return_value=None):
        res_st_id = client.get("/api/v1/rooms/40/student-status", headers=STUDENT_HDR)
        assert res_st_id.status_code == 200
        assert res_st_id.json()["room_code"] == "WAIT40"
        mock_upd_status.assert_not_called()

    # 4. exam-content blocks late student if sess is None on dang_dien_ra room (closes race condition)
    running_room = {
        **unopened_room,
        "status": "dang_dien_ra",
        "start_time": now - timedelta(minutes=10),
        "end_time": now + timedelta(minutes=50),
    }
    with patch("api.rooms.get_room_by_id", return_value=running_room), \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.get_student_exam_session", return_value=None), \
         patch("api.rooms.verify_student_room_access"):
        res_race = client.get("/api/v1/rooms/40/exam-content", headers=STUDENT_HDR)
        assert res_race.status_code == 403
        assert res_race.json()["detail"]["code"] == "LATE_APPROVAL_PENDING"
        assert res_race.json()["detail"]["room_code"] == "WAIT40"


def test_multi_unlock_restores_db_session_and_supports_repeated_lock_unlock():
    fake_room = {"room_id": 50, "room_code": "UNL50", "instructor_id": 2}
    session_state = {"session_id": 701, "room_id": 50, "student_id": 3, "status": "locked"}

    def _update_status(sid, new_status):
        assert sid == 701
        session_state["status"] = new_status
        return True

    with patch("api.sessions.verify_room_access", return_value=fake_room), \
         patch("api.sessions.get_sessions_by_student", side_effect=lambda *a, **kw: [dict(session_state)]), \
         patch("api.sessions.update_session_status", side_effect=_update_status), \
         patch("websocket.connection_manager.manager.send_personal_message", new_callable=AsyncMock) as mock_pm, \
         patch("websocket.connection_manager.manager.broadcast_json", new_callable=AsyncMock):
        # 1st unlock restores DB session back to 'active'
        res_u1 = client.post("/api/v1/sessions/room/50/unlock/3", headers=INSTRUCTOR_HDR)
        assert res_u1.status_code == 200
        assert res_u1.json()["unlocked_sessions"] == 1
        assert session_state["status"] == "active"
        assert mock_pm.await_count == 1

        # 2nd lock by student succeeds because status is 'active' again
        with patch("api.sessions.get_session_by_id", side_effect=lambda sid: dict(session_state)):
            res_l2 = client.patch(
                "/api/v1/sessions/701/status",
                json={"status": "locked"},
                headers=STUDENT_HDR,
            )
            assert res_l2.status_code == 200
            assert session_state["status"] == "locked"

        # 2nd unlock restores DB session back to 'active' again
        res_u2 = client.post("/api/v1/sessions/room/50/unlock/3", headers=INSTRUCTOR_HDR)
        assert res_u2.status_code == 200
        assert res_u2.json()["unlocked_sessions"] == 1
        assert session_state["status"] == "active"
        assert mock_pm.await_count == 2


def test_lobby_query_includes_locked_and_exam_content_returns_session_locked_code():
    from database.room_db import get_room_lobby_details

    captured_sql = []

    class _LockedLobbyCursor:
        def __init__(self):
            self.step = 0
            self.description = []

        def execute(self, sql, params=()):
            captured_sql.append(sql)
            self.step += 1
            if self.step == 1:
                self.description = [
                    ("room_id",), ("room_code",), ("room_name",), ("room_type",), ("session_type",),
                    ("instructor_id",), ("description",), ("start_time",), ("end_time",),
                    ("duration_minutes",), ("max_attempts",), ("is_active",), ("passcode",),
                    ("livekit_room_name",), ("class_id",), ("class_code",), ("class_name",),
                    ("course_name",), ("template_id",), ("template_title",), ("template_code",),
                    ("proctoring_config",), ("status",), ("created_at",), ("updated_at",),
                ]
            else:
                self.description = [
                    ("student_id",), ("user_id",), ("student_name",), ("student_email",),
                    ("status",), ("joined_at",), ("camera_ready",),
                ]

        def fetchone(self):
            now = datetime.now()
            return (
                50, "UNL50", "Room 50", "exam", "MIDTERM", 2, "", now,
                now + timedelta(hours=1), 60, 1, 1, "1234", "lk",
                None, None, None, None, 1, "Tpl", "T1", "{}", "dang_dien_ra",
                now, now,
            )

        def fetchall(self):
            return []

        def close(self):
            pass

    class _LockedLobbyConn:
        def cursor(self):
            return _LockedLobbyCursor()

        def close(self):
            pass

    with patch("database.room_db.get_db_connection", return_value=_LockedLobbyConn()):
        get_room_lobby_details("UNL50")
    assert any("WHEN pl.status IN ('locked', 'bi_khoa') THEN 'locked'" in s for s in captured_sql)

    running_room = {
        "room_id": 50,
        "room_code": "UNL50",
        "room_name": "Midterm",
        "room_type": "exam",
        "instructor_id": 2,
        "is_active": True,
        "status": "dang_dien_ra",
    }
    with patch("api.rooms.get_room_by_id", return_value=running_room), \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.get_student_exam_session", return_value={"session_id": 701, "status": "locked"}):
        res_locked = client.get("/api/v1/rooms/50/exam-content", headers=STUDENT_HDR)
        assert res_locked.status_code == 403
        assert res_locked.json()["detail"]["code"] == "SESSION_LOCKED"


def test_support_camera_exemption_request_broadcasts_json_safe_payload():
    import json

    fake_room = {"room_id": 60, "room_code": "CAM60", "instructor_id": 2, "class_id": 5}
    now = datetime.now()
    created_req = {
        "request_id": 901,
        "room_id": 60,
        "student_id": 3,
        "session_id": None,
        "issue_type": "technical",
        "message": "[Yêu cầu miễn Camera] Không có webcam",
        "status": "open",
        "resolved_by": None,
        "created_at": now,
        "resolved_at": None,
    }

    with patch("api.support.get_room_by_id", return_value=fake_room), \
         patch("api.support.verify_student_room_access"), \
         patch("api.support.create_support_request", return_value=created_req), \
         patch("api.support.manager.broadcast_json", new_callable=AsyncMock) as mock_bc:
        res = client.post(
            "/api/v1/support",
            json={
                "room_id": 60,
                "issue_type": "technical",
                "message": "[Yêu cầu miễn Camera] Không có webcam",
            },
            headers=STUDENT_HDR,
        )
        assert res.status_code == 201
        mock_bc.assert_awaited_once()
        ws_msg = mock_bc.call_args.args[1]
        assert ws_msg["type"] == "support_request_alert"
        # Must be strictly JSON-serializable without custom default=str (matches ConnectionManager.broadcast_json)
        serialized = json.dumps(ws_msg)
        assert "CAM60" in serialized or "technical" in serialized
