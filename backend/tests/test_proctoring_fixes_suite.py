"""Unit & integration tests covering:
1. Default lock threshold = 3 & immediate lock on 1:1 unfamiliar face (face_mismatch)
2. 2+ faces warn normally (multiple_faces) without triggering impostor lock
3. Camera-exempt (broken camera) students skip biometric check & AI face mismatch
4. Scoreboard ranking by violation count (#1 = highest violation count)
5. Session tab-warned persistence & IDOR guard
"""
from contextlib import contextmanager
from datetime import datetime
from unittest.mock import MagicMock, patch
import numpy as np
from fastapi.testclient import TestClient

from core.security import create_access_token
from main import app

client = TestClient(app)


def _hdr(user_id: int, role: str, username: str = "u") -> dict:
    tok = create_access_token({"user_id": user_id, "role": role, "username": username})
    return {"Authorization": f"Bearer {tok}"}


STUDENT_HDR = _hdr(3, "student", "student")
INSTRUCTOR_HDR = _hdr(2, "instructor", "instructor")
ATTACKER_HDR = _hdr(999, "student", "attacker_test")


def test_face_embedding_comparison_and_verify_face_enrollment():
    from ai_workers.detector import AIProctorDetector
    from services.face_baseline_service import _LOCAL_BASELINE_BY_SESSION, _LOCAL_BASELINE_BY_ROOM_USER

    emb_a = [1.0] + [0.0] * 127
    emb_a_noisy = [0.92, 0.39] + [0.0] * 126
    emb_b = [0.0, 1.0] + [0.0] * 126

    sim_same = AIProctorDetector.compare_face_embeddings(emb_a, emb_a_noisy)
    sim_diff = AIProctorDetector.compare_face_embeddings(emb_a, emb_b)
    assert sim_same is not None and sim_same >= 0.36
    assert sim_diff is not None and sim_diff < 0.36

    _LOCAL_BASELINE_BY_SESSION.clear()
    _LOCAL_BASELINE_BY_ROOM_USER.clear()

    fake_task = MagicMock()
    # 1. Blurry/side face -> verify-face rejects even when face_count == 1
    fake_task.get.return_value = {
        "success": True,
        "face_count": 1,
        "person_count": 1,
        "person_boxes": [{"x": 20, "y": 10, "w": 60, "h": 80, "confidence": 0.9}],
        "is_camera_off": False,
        "is_camera_covered": False,
        "lighting_ok": True,
        "face_embedding": None,
        "face_quality_ok": False,
        "face_quality_message": "Khuôn mặt chưa nhìn thẳng chính diện.",
    }
    with patch("celery_app.celery_app.send_task", return_value=fake_task):
        bad_res = client.post(
            "/api/v1/violations/verify-face",
            json={"snapshot_data": "data:image/jpeg;base64," + ("A" * 80), "room_id": 88, "enroll": True},
            headers=STUDENT_HDR,
        )
        assert bad_res.status_code == 200
        assert bad_res.json()["verified"] is False

    # 2. Valid frontal face -> enrolls embedding cleanly in baseline service
    fake_task.get.return_value = {
        "success": True,
        "face_count": 1,
        "person_count": 1,
        "person_boxes": [{"x": 20, "y": 10, "w": 60, "h": 80, "confidence": 0.95}],
        "is_camera_off": False,
        "is_camera_covered": False,
        "lighting_ok": True,
        "face_embedding": emb_a,
        "face_quality_ok": True,
    }
    with patch("celery_app.celery_app.send_task", return_value=fake_task), \
         patch("api.violations.get_sessions_by_student", return_value=[]), \
         patch("api.violations._persist_snapshot_if_base64", return_value="/uploads/snapshots/base_88.jpg"), \
         patch("services.face_baseline_service._get_sync_redis", return_value=None):
        ok_res = client.post(
            "/api/v1/violations/verify-face",
            json={"snapshot_data": "data:image/jpeg;base64," + ("A" * 80), "room_id": 88, "enroll": True},
            headers=STUDENT_HDR,
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["verified"] is True
        assert body["baseline_enrolled"] is True
        assert "88:3" in _LOCAL_BASELINE_BY_ROOM_USER
        assert _LOCAL_BASELINE_BY_ROOM_USER["88:3"]["embedding"] == emb_a


def test_analyze_frame_requires_consecutive_frames_for_face_mismatch_and_warns_first():
    from tasks import ai_proctoring_tasks
    from tasks.ai_proctoring_tasks import _LOCAL_SESSION_STATE
    from services.face_baseline_service import store_face_baseline, _LOCAL_BASELINE_BY_SESSION

    sid = 771122
    _LOCAL_SESSION_STATE.pop(sid, None)
    _LOCAL_BASELINE_BY_SESSION.pop(sid, None)

    legit_emb = [1.0] + [0.0] * 127
    impostor_emb = [0.0, 1.0] + [0.0] * 126
    with patch("services.face_baseline_service._get_sync_redis", return_value=None), \
         patch("services.face_baseline_service.save_session_face_baseline", return_value=True):
        store_face_baseline(student_id=3, embedding=legit_emb, baseline_face_url="/uploads/snapshots/base.jpg", room_id=50, session_id=sid)

    fake_redis = MagicMock()
    fake_redis.set.return_value = True
    fake_redis.get.return_value = None
    published = []
    fake_redis.publish.side_effect = lambda ch, payload: published.append((ch, payload))

    recorded = []

    def _fake_create_violation(**kwargs):
        recorded.append(kwargs)
        return {
            "violation_id": 900 + len(recorded),
            "detected_at": datetime.now(),
            "session_locked": len(recorded) >= 3,
        }

    try:
        # Case A: Same verified student -> 0 violations
        same_res = {
            "success": True,
            "face_detected": True,
            "face_count": 1,
            "looking_at_screen": True,
            "head_on_screen": True,
            "head_pose": {"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
            "gaze": {"gaze_direction": "center", "is_deviated": False},
            "lighting": {"is_camera_off": False, "is_camera_covered": False, "is_too_dark": False, "is_overexposed": False},
            "liveness": {"ear": 0.3, "eyes_closed": False},
            "detected_objects": [],
            "violations": [],
            "confidence_score": 0.95,
            "method": "opencv_yunet",
            "face_embedding": [0.96, 0.28] + [0.0] * 126,
            "face_is_frontal": True,
        }
        with patch.object(ai_proctoring_tasks, "_get_redis_client", return_value=fake_redis), \
             patch.object(ai_proctoring_tasks.proctor_detector, "process_frame", return_value=same_res), \
             patch.object(ai_proctoring_tasks, "create_violation", side_effect=_fake_create_violation), \
             patch.object(ai_proctoring_tasks, "create_snapshot"), \
             patch.object(ai_proctoring_tasks, "_save_snapshot_image", return_value="/uploads/snapshots/evi.jpg"):
            res_same = ai_proctoring_tasks.analyze_frame.run(
                room_id=50, student_id=3, session_id=sid, snapshot_data="b64_same",
                proctoring_config={"requireCamera": True, "aiFaceDetection": True}
            )
            assert res_same["violations_count"] == 0
            assert len(recorded) == 0

        # Case B: 2 faces appear -> warns normally via multiple_faces (after dwell/history), NEVER triggers face_mismatch lock
        two_faces_res = {
            **same_res,
            "face_count": 2,
            "face_embedding": None,
        }
        with patch.object(ai_proctoring_tasks, "_get_redis_client", return_value=fake_redis), \
             patch.object(ai_proctoring_tasks.proctor_detector, "process_frame", return_value=two_faces_res), \
             patch.object(ai_proctoring_tasks, "create_violation", side_effect=_fake_create_violation), \
             patch.object(ai_proctoring_tasks, "create_snapshot"), \
             patch.object(ai_proctoring_tasks, "_save_snapshot_image", return_value="/uploads/snapshots/mf.jpg"):
            for _ in range(3):
                ai_proctoring_tasks.analyze_frame.run(
                    room_id=50, student_id=3, session_id=sid, snapshot_data="b64_2faces",
                    proctoring_config={"requireCamera": True, "aiFaceDetection": True}
                )
        assert any(v["violation_type"] == "multiple_faces" for v in recorded)
        assert not any(v["violation_type"] == "face_mismatch" for v in recorded)

        # Case C: 1 unfamiliar face -> frame 1 sends proctor_reminder only; frame 2 confirms face_mismatch warning without premature lock
        recorded.clear()
        published.clear()
        stranger_res = {
            **same_res,
            "face_count": 1,
            "face_embedding": impostor_emb,
            "face_is_frontal": True,
            "face_asym_ratio": 0.12,
        }
        with patch.object(ai_proctoring_tasks, "_get_redis_client", return_value=fake_redis), \
             patch.object(ai_proctoring_tasks.proctor_detector, "process_frame", return_value=stranger_res), \
             patch.object(ai_proctoring_tasks, "create_violation", side_effect=_fake_create_violation), \
             patch.object(ai_proctoring_tasks, "create_snapshot"), \
             patch.object(ai_proctoring_tasks, "_save_snapshot_image", return_value="/uploads/snapshots/impostor.jpg"):
            res_frame1 = ai_proctoring_tasks.analyze_frame.run(
                room_id=50, student_id=3, session_id=sid, snapshot_data="b64_impostor_1",
                proctoring_config={"requireCamera": True, "aiFaceDetection": True}
            )
            assert res_frame1["attention_status"] == "warning"
            assert len(recorded) == 0
            assert any('"type": "proctor_reminder"' in p[1] for p in published)

            res_stranger = ai_proctoring_tasks.analyze_frame.run(
                room_id=50, student_id=3, session_id=sid, snapshot_data="b64_impostor_2",
                proctoring_config={"requireCamera": True, "aiFaceDetection": True}
            )
            assert res_stranger["attention_status"] == "violation"
            assert res_stranger["snapshot_url"] == "/uploads/snapshots/impostor.jpg"
        assert len(recorded) == 1
        assert recorded[0]["violation_type"] == "face_mismatch"
        assert recorded[0]["severity"] == "critical"
        assert recorded[0]["snapshot_url"] == "/uploads/snapshots/impostor.jpg"
        assert not any('"type": "session_locked"' in p[1] for p in published)

        # Case D: Broken camera (cameraExempt=True) -> skips face_mismatch completely
        recorded.clear()
        with patch.object(ai_proctoring_tasks, "_get_redis_client", return_value=fake_redis), \
             patch.object(ai_proctoring_tasks.proctor_detector, "process_frame", return_value=stranger_res), \
             patch.object(ai_proctoring_tasks, "create_violation", side_effect=_fake_create_violation), \
             patch.object(ai_proctoring_tasks, "create_snapshot"), \
             patch.object(ai_proctoring_tasks, "_save_snapshot_image", return_value="/uploads/snapshots/ignored.jpg"):
            res_exempt = ai_proctoring_tasks.analyze_frame.run(
                room_id=50, student_id=3, session_id=sid, snapshot_data="b64_impostor",
                proctoring_config={
                    "requireCamera": True,
                    "aiFaceDetection": True,
                    "studentOverrides": {"3": {"cameraExempt": True}},
                }
            )
            assert res_exempt["violations_count"] == 0
            assert len(recorded) == 0
    finally:
        _LOCAL_SESSION_STATE.pop(sid, None)
        _LOCAL_BASELINE_BY_SESSION.pop(sid, None)


def test_exam_content_gate_and_camera_exempt_bypass():
    room_exam = {
        "room_id": 91,
        "room_code": "BIO91",
        "room_name": "Exam Biometric",
        "room_type": "exam",
        "instructor_id": 2,
        "is_active": True,
        "status": "dang_dien_ra",
        "proctoring_config": '{"requireCamera": true, "aiFaceDetection": true}',
    }
    unverified_sess = {"session_id": 9001, "status": "active", "face_verified_at": None}

    with patch("api.rooms.get_room_by_id", return_value=room_exam), \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.verify_student_room_access"), \
         patch("api.rooms.get_student_exam_session", return_value=unverified_sess), \
         patch("services.face_baseline_service.attach_pending_baseline_to_session", return_value=None):
        res_blocked = client.get("/api/v1/rooms/91/exam-content", headers=STUDENT_HDR)
        assert res_blocked.status_code == 403
        assert res_blocked.json()["detail"]["code"] == "FACE_VERIFICATION_REQUIRED"

    # Camera-exempt student (broken camera) MUST be allowed to enter without face_verified_at
    exempt_room = {
        **room_exam,
        "proctoring_config": '{"requireCamera": true, "aiFaceDetection": true, "studentOverrides": {"3": {"cameraExempt": true}}}',
    }
    with patch("api.rooms.get_room_by_id", return_value=exempt_room), \
         patch("api.rooms.is_student_already_submitted", return_value=False), \
         patch("api.rooms.verify_student_room_access"), \
         patch("api.rooms.get_student_exam_session", return_value=unverified_sess), \
         patch("api.rooms.get_exam_content_for_room", return_value={"room_id": 91, "questions": []}):
        res_ok = client.get("/api/v1/rooms/91/exam-content", headers=STUDENT_HDR)
        assert res_ok.status_code == 200


def test_default_lock_threshold_3_and_face_mismatch_respects_threshold():
    from database.violation_db import create_violation

    def _run_vio_case(raw_cfg, violation_type, effective_count, risk_score):
        executed_sql = []

        class _FakeCursor:
            def execute(self, sql, params=None):
                executed_sql.append(sql)

            def fetchone(self):
                last = executed_sql[-1]
                if "FROM ExamSessions s" in last:
                    return (55, "exam", raw_cfg, None)
                if "INSERT INTO Violations" in last:
                    return (999, 10, 3, violation_type, "medium", "desc", None, datetime.now(), False, "pending", None, None)
                if "FROM Violations" in last:
                    return (risk_score, effective_count)
                return None

            def close(self):
                pass

        class _FakeConn:
            def cursor(self):
                return _FakeCursor()

            def commit(self):
                pass

            def close(self):
                pass

        with patch("database.session_db.ensure_session_proctoring_columns"), \
             patch("database.violation_db.get_db_connection", return_value=_FakeConn()):
            res = create_violation(10, 3, violation_type, "medium", "desc")
        locked = any("UPDATE ExamSessions SET status = 'locked'" in q for q in executed_sql)
        return locked, res.get("session_locked")

    # 2 violations with default threshold 3 -> NOT locked
    assert _run_vio_case("{}", "tab_switch", 2, 4) == (False, False)
    # 1 or 2 face_mismatch violations with default threshold 3 -> NOT locked prematurely
    assert _run_vio_case("{}", "face_mismatch", 1, 6) == (False, False)
    assert _run_vio_case("{}", "face_mismatch", 2, 12) == (False, False)
    # 3 violations with default threshold 3 -> LOCKED (for both tab_switch and face_mismatch)
    assert _run_vio_case("{}", "tab_switch", 3, 6) == (True, True)
    assert _run_vio_case("{}", "face_mismatch", 3, 18) == (True, True)
    # Broken-camera override -> face_mismatch never locks below threshold
    assert _run_vio_case('{"studentOverrides": {"3": {"cameraExempt": true}}}', "face_mismatch", 1, 6) == (False, False)


def test_scoreboard_violation_ranking():
    from database import scoreboard_db

    fake_cursor = MagicMock()
    fake_cursor.fetchone.return_value = (10.0, 1)
    fake_cursor.description = [
        ("student_id",),
        ("username",),
        ("student_name",),
        ("student_code",),
        ("total_score",),
        ("solved_questions",),
        ("total_submissions",),
        ("last_submission_time",),
        ("violation_count",),
        ("confirmed_violation_count",),
        ("pending_violation_count",),
        ("risk_score",),
    ]
    fake_cursor.fetchall.return_value = [
        (101, "sv1", "SV A", "SE01", 10.0, 1, 1, "2026-12-12T10:00:00", 1, 0, 1, 2),
        (102, "sv2", "SV B", "SE02", 8.0, 1, 2, "2026-12-12T10:05:00", 4, 2, 2, 16),
        (103, "sv3", "SV C", "SE03", 9.0, 1, 1, "2026-12-12T10:02:00", 0, 0, 0, 0),
    ]

    @contextmanager
    def _fake_cursor(commit=False):
        yield fake_cursor

    with patch.object(scoreboard_db, "get_db_cursor", _fake_cursor):
        board_desc = scoreboard_db.get_room_scoreboard(99, sort_by="violations_desc")

    assert [row["student_id"] for row in board_desc] == [102, 101, 103]
    assert board_desc[0]["violation_rank"] == 1
    assert board_desc[1]["violation_rank"] == 2
    assert board_desc[2]["violation_rank"] is None


def test_tab_warned_endpoint_idor():
    with patch("api.sessions.get_session_by_id", return_value={"session_id": 500, "room_id": 10, "student_id": 3}), \
         patch("api.sessions.mark_session_tab_warned", return_value=True) as mock_mark:
        ok_res = client.post("/api/v1/sessions/500/tab-warned", headers=STUDENT_HDR)
        assert ok_res.status_code == 200
        assert ok_res.json()["tab_warned"] is True
        mock_mark.assert_called_once_with(500)

        bad_res = client.post("/api/v1/sessions/500/tab-warned", headers=ATTACKER_HDR)
        assert bad_res.status_code == 403


def test_late_device_check_creates_pending_late_and_unlock_preserves_late():
    from unittest.mock import AsyncMock
    running_room = {
        "room_id": 60,
        "room_code": "LATE60",
        "room_name": "Late Entry Room",
        "room_type": "exam",
        "instructor_id": 2,
        "class_id": None,
        "is_active": True,
        "status": "dang_dien_ra",
        "max_attempts": 2,
    }

    with patch("api.rooms.get_room_by_id", return_value=running_room), \
         patch("api.rooms.verify_student_room_access"), \
         patch("api.rooms.save_student_device_check", return_value={"success": True, "session_id": 601}) as mock_dc, \
         patch("api.rooms.upsert_student_lobby_session") as mock_lobby_upsert, \
         patch("services.face_baseline_service.attach_pending_baseline_to_session", return_value=None):
        res_dc = client.post(
            "/api/v1/rooms/60/device-check",
            json={"camera_ready": True, "mic_ready": True, "network_latency_ms": 20},
            headers=STUDENT_HDR,
        )
        assert res_dc.status_code == 200
        assert mock_dc.call_args.kwargs["pending_late"] is True
        mock_lobby_upsert.assert_not_called()

    # Existing pending_late session (created by device-check) still broadcasts late_entry_request on POST /sessions
    pending_sess = {
        "session_id": 601,
        "room_id": 60,
        "student_id": 3,
        "started_at": datetime.now(),
        "ended_at": None,
        "ip_address": "127.0.0.1",
        "user_agent": "pytest",
        "browser_fingerprint": None,
        "status": "pending_late",
        "is_late": True,
    }
    with patch("api.sessions.get_room_by_id", return_value=running_room), \
         patch("api.sessions.get_sessions_by_student", return_value=[pending_sess]), \
         patch("api.sessions._enrich_session_biometric_state", return_value=pending_sess), \
         patch("websocket.connection_manager.manager.broadcast_json", new_callable=AsyncMock) as mock_ws:
        res_start = client.post("/api/v1/sessions", json={"room_id": 60}, headers=STUDENT_HDR)
        assert res_start.status_code == 201
        assert res_start.json()["status"] == "pending_late"
        assert res_start.json()["is_late"] is True
        mock_ws.assert_awaited_once()
        assert mock_ws.call_args.args[1]["type"] == "late_entry_request"

    # Unlocking a locked session that entered late restores status='late' (never resets to 'active')
    locked_late_sess = {**pending_sess, "status": "locked", "is_late": True}
    with patch("api.sessions.verify_room_access", return_value=running_room), \
         patch("api.sessions.get_sessions_by_student", return_value=[locked_late_sess]), \
         patch("api.sessions.update_session_status") as mock_upd, \
         patch("api.sessions.record_session_unlock") as mock_rec_unlock, \
         patch("services.face_baseline_service._get_sync_redis", return_value=None), \
         patch("websocket.connection_manager.manager.send_personal_message", new_callable=AsyncMock) as mock_pm, \
         patch("websocket.connection_manager.manager.broadcast_json", new_callable=AsyncMock) as mock_bc:
        res_unlock = client.post("/api/v1/sessions/room/60/unlock/3", headers=INSTRUCTOR_HDR)
        assert res_unlock.status_code == 200
        mock_upd.assert_called_once_with(601, "late")
        mock_rec_unlock.assert_called_once_with(601)
        assert mock_bc.call_args.args[1]["is_late"] is True
        assert mock_bc.call_args.args[1]["status"] == "late"
        mock_pm.assert_awaited_once()

    # Verify save_student_device_check(..., pending_late=True) creates a 'pending_late' row with is_late=1
    from database.room_db import save_student_device_check
    captured_sql = []

    class _FakeDevCursor:
        def __init__(self):
            self._last_sql = ""

        def execute(self, sql, params=()):
            self._last_sql = sql
            captured_sql.append((sql, params))

        def fetchone(self):
            if "SELECT TOP 1 session_id, status FROM ExamSessions" in self._last_sql:
                return None
            if "INSERT INTO ExamSessions" in self._last_sql:
                return (777,)
            return None

        def close(self):
            pass

    class _FakeDevConn:
        def cursor(self):
            return _FakeDevCursor()

        def commit(self):
            pass

        def close(self):
            pass

    with patch("database.room_db.get_db_connection", return_value=_FakeDevConn()), \
         patch("database.session_db.ensure_session_proctoring_columns", return_value=True):
        dc_res = save_student_device_check(
            room_id=60,
            student_id=3,
            camera_ready=True,
            mic_ready=True,
            pending_late=True,
        )
    assert dc_res["session_id"] == 777
    insert_calls = [(sql, params) for sql, params in captured_sql if "INSERT INTO ExamSessions" in sql]
    assert len(insert_calls) == 1
    assert "'pending_late'" in repr(insert_calls[0][1])
    assert insert_calls[0][1][4] == "pending_late"
    assert insert_calls[0][1][5] == 1


def test_rooms_summary_deduplicates_students_across_rooms():
    from database.room_db import get_rooms_student_summary

    queries = []

    class _FakeSummaryCursor:
        def __init__(self):
            self._idx = 0

        def execute(self, sql, params=()):
            queries.append((sql, params))

        def fetchone(self):
            self._idx += 1
            return (26,) if self._idx == 1 else (1,)

        def close(self):
            pass

    class _FakeSummaryConn:
        def cursor(self):
            return _FakeSummaryCursor()

        def close(self):
            pass

    with patch("database.room_db.get_db_connection", return_value=_FakeSummaryConn()):
        summary = get_rooms_student_summary(instructor_id=2, room_type="exam")
    assert summary == {"unique_enrolled_students": 26, "unique_classes": 1}
    assert len(queries) == 2
    assert "COUNT(DISTINCT s.student_id)" in queries[0][0]
    assert queries[0][1] == (2, "exam", 2, "exam")
    assert "COUNT(DISTINCT p.class_id)" in queries[1][0]
    assert queries[1][1] == (2, "exam")

    with patch("api.rooms.get_rooms_student_summary", return_value={"unique_enrolled_students": 26, "unique_classes": 1}) as mock_sum:
        res_student = client.get("/api/v1/rooms/summary", headers=STUDENT_HDR)
        assert res_student.status_code == 403
        res_inst = client.get("/api/v1/rooms/summary", headers=INSTRUCTOR_HDR)
        assert res_inst.status_code == 200
        assert res_inst.json() == {"unique_enrolled_students": 26, "unique_classes": 1}
        mock_sum.assert_called_once_with(instructor_id=2, room_type=None)


def test_no_face_gt_5s_emits_proctor_reminder_and_device_check_truncates():
    from tasks.ai_proctoring_tasks import analyze_frame, _LOCAL_SESSION_STATE
    from database.room_db import save_student_device_check

    sid = 99502
    _LOCAL_SESSION_STATE.pop(sid, None)
    published_msgs = []

    class _FakeRedis:
        def set(self, *args, **kwargs):
            return True

        def get(self, key):
            return None

        def publish(self, channel, payload):
            published_msgs.append((channel, payload))

        def close(self):
            pass

    no_face_result = {
        "success": True,
        "face_detected": False,
        "face_count": 0,
        "looking_at_screen": False,
        "head_on_screen": False,
        "head_pose": {"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
        "gaze": {"gaze_direction": "center", "horizontal_ratio": 0.5, "is_deviated": False},
        "liveness": {"ear": None, "eyes_closed": True},
        "lighting": {
            "is_camera_off": False,
            "is_camera_covered": False,
            "camera_status": "normal",
            "is_too_dark": False,
            "is_overexposed": False,
        },
        "detected_objects": [],
        "violations": [{"type": "no_face_detected", "severity": "medium", "description": "Không có mặt"}],
        "confidence_score": 0.65,
        "method": "none",
        "dhash": "aaaaaaaaaaaaaaaa",
        "face_embedding": None,
    }

    try:
        with patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=_FakeRedis()), \
             patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=no_face_result), \
             patch("tasks.ai_proctoring_tasks.create_snapshot"), \
             patch("tasks.ai_proctoring_tasks.create_violation", return_value={"violation_id": 1}), \
             patch("tasks.ai_proctoring_tasks.time.time", side_effect=[1000.0, 1005.5]):
            analyze_frame(99, 3, sid, "dummy_b64", False, "periodic", {"aiFaceDetection": True, "requireCamera": True})
            res2 = analyze_frame(99, 3, sid, "dummy_b64", False, "periodic", {"aiFaceDetection": True, "requireCamera": True})
        assert res2["attention_status"] == "warning"
        assert any('"type": "proctor_reminder"' in payload for _, payload in published_msgs)
    finally:
        _LOCAL_SESSION_STATE.pop(sid, None)

    captured_params = []

    class _FakeDCur:
        def execute(self, sql, params=()):
            if "INSERT INTO DeviceChecks" in sql:
                captured_params.append(params)

        def fetchone(self):
            return None

        def close(self):
            pass

    class _FakeDConn:
        def cursor(self):
            return _FakeDCur()

        def commit(self):
            pass

        def close(self):
            pass

    long_ua = "Mozilla/5.0 " + ("X" * 160)
    long_os = "Windows_NT_" + ("Y" * 120)
    with patch("database.room_db.upsert_student_lobby_session", return_value=777), \
         patch("database.room_db.get_db_connection", return_value=_FakeDConn()):
        res_dc = save_student_device_check(
            room_id=99,
            student_id=3,
            camera_ready=True,
            mic_ready=True,
            os_info=long_os,
            browser_info=long_ua,
        )
    assert res_dc["success"] is True
    assert len(captured_params) == 1
    assert len(captured_params[0][5]) <= 100
    assert len(captured_params[0][6]) <= 100
