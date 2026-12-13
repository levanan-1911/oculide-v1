"""Unit tests kiểm tra giá trị biên Backend Schemas, Services và AI Vision Proctoring (12_UT_Backend & 13_UT_AI_Vision)."""
import base64
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai_workers.detector import AIProctorDetector
from core.config import Settings
from database.room_db import get_current_vn_time
from database.violation_db import SEVERITY_RISK_WEIGHTS, LOCK_RISK_THRESHOLD
from main import app
from schemas.classes import ClassCreateRequest
from schemas.question import QuestionCreateRequest, TestCaseUpdateRequest
from schemas.room import RoomCreateRequest
from schemas.submission import CodeRunRequest, SubmissionCreateRequest, _clean_language
from schemas.user import UserProfileUpdateRequest
from services.backup_service import BackupService
from services.docker_sandbox_service import DockerSandboxService
from services.host_metrics import get_real_host_metrics
from services.ide_behavior_service import (
    analyze_ide_telemetry,
    compute_code_similarity,
    find_room_plagiarism_pairs,
    normalize_code_tokens,
)
from services.livekit_service import LiveKitService
from services.system_settings_manager import SystemSettingsManager, is_email_domain_allowed
from tasks import ai_proctoring_tasks

client = TestClient(app)


# ─── 12_UT_Backend: Schema & Boundary Value Analysis ──────────────────────────
def test_ut_be_language_normalizer_and_submission_boundaries():
    assert _clean_language("Python 3.11") == "python"
    assert _clean_language("PY") == "python"
    assert _clean_language("JavaScript") == "cpp"
    assert _clean_language("Java 17") == "java"
    assert _clean_language("  C++20 ") == "cpp"
    assert _clean_language("c") == "c"
    assert _clean_language(123) == "cpp"

    with pytest.raises(ValidationError):
        SubmissionCreateRequest(room_id=1, question_id=1, code_content="", language="python")
    with pytest.raises(ValidationError):
        SubmissionCreateRequest(room_id=1, question_id=1, code_content="x", attempt_number=0)
    with pytest.raises(ValidationError):
        CodeRunRequest(code_content="", language="python")

    ok = SubmissionCreateRequest(room_id=1, question_id=1, code_content="x", language="python", attempt_number=1)
    assert ok.code_content == "x" and ok.attempt_number == 1


def test_ut_be_room_class_question_user_schema_boundaries():
    now = datetime(2026, 12, 1, 9, 0, 0)
    with pytest.raises(ValidationError):
        RoomCreateRequest(
            room_code="AB", room_name="Test", start_time=now, end_time=now + timedelta(hours=1), duration_minutes=60
        )
    with pytest.raises(ValidationError):
        RoomCreateRequest(
            room_code="ABC123456", room_name="Test", start_time=now, end_time=now + timedelta(hours=1), duration_minutes=60
        )
    with pytest.raises(ValidationError):
        RoomCreateRequest(
            room_code="ABC123", room_name="Test", start_time=now, end_time=now + timedelta(hours=1), duration_minutes=0, passcode="123456789"
        )
    with pytest.raises(ValidationError):
        RoomCreateRequest(
            room_code="ABC123", room_name="Test", room_type="invalid", start_time=now, end_time=now + timedelta(hours=1), duration_minutes=60
        )
    with pytest.raises(ValidationError):
        RoomCreateRequest(
            room_code="ABC123", room_name="Test", session_type="QUIZ", start_time=now, end_time=now + timedelta(hours=1), duration_minutes=60
        )

    assert ClassCreateRequest(class_code="CS", class_name="Lap trinh", credit_hours=30).credit_hours == 2
    assert ClassCreateRequest(class_code="CS", class_name="Lap trinh", credit_hours=45).credit_hours == 3
    assert ClassCreateRequest(class_code="CS", class_name="Lap trinh", credit_hours=300).credit_hours == 20
    with pytest.raises(ValidationError):
        ClassCreateRequest(class_code="CS", class_name="Lap trinh", credit_hours=21)
    with pytest.raises(ValidationError):
        ClassCreateRequest(class_code="CS", class_name="Lap trinh", credit_hours=315)
    with pytest.raises(ValidationError):
        ClassCreateRequest(class_code="C", class_name="Lap trinh", total_sessions=0)
    with pytest.raises(ValidationError):
        ClassCreateRequest(class_code="CS", class_name="Lap trinh", total_sessions=101)

    with pytest.raises(ValidationError):
        QuestionCreateRequest(room_id=1, question_order=0, question_title="Q", question_description="D", max_points=0)
    tc_none = TestCaseUpdateRequest()
    assert tc_none.input_data is None and tc_none.points is None

    with pytest.raises(ValidationError):
        UserProfileUpdateRequest(full_name="A", email="bad-email", student_id="S" * 21)


def test_ut_be_sandbox_compare_ide_telemetry_and_plagiarism_edges():
    assert DockerSandboxService.normalize_output(None) == ""
    assert DockerSandboxService.normalize_output("\r\n\r\n") == ""
    assert DockerSandboxService.normalize_output(" a \t\r\n b  \n\n") == "a\n b"

    assert DockerSandboxService.compare_output("1.00009", "1.0") is True
    assert DockerSandboxService.compare_output("1.00011", "1.0") is False
    assert DockerSandboxService.compare_output("1e5", "100000") is True
    assert DockerSandboxService.compare_output("inf", "inf") is True
    assert DockerSandboxService.compare_output("nan", "nan") is True
    assert DockerSandboxService.compare_output("1 2", "1 2 3") is False

    # IDE telemetry boundaries (delta=119 vs 120, elapsed=0/10/10.1, negative delta)
    assert analyze_ide_telemetry(0, 119, 2.0, 0)["is_suspicious_burst"] is False
    assert analyze_ide_telemetry(0, 120, 10.0, 29)["is_suspicious_burst"] is True
    assert analyze_ide_telemetry(0, 120, 10.0, 30)["is_suspicious_burst"] is False
    assert analyze_ide_telemetry(0, 200, 10.1, 0)["is_suspicious_burst"] is False
    neg_tel = analyze_ide_telemetry(600, 100, -5.0, -3)
    assert neg_tel["delta_chars"] == 0 and neg_tel["is_suspicious_burst"] is False

    assert normalize_code_tokens("   ", "python") == []
    assert isinstance(normalize_code_tokens("def broken(:\n    pass", "python"), list)
    assert compute_code_similarity("x=1", "x=1", "python") == 0.0
    assert find_room_plagiarism_pairs([]) == []
    assert find_room_plagiarism_pairs([{"student_id": 1, "question_id": 1, "code_content": "print(1)", "language": "python"}]) == []


def test_ut_be_settings_metrics_vn_time_livekit_backup_and_readiness(tmp_path, monkeypatch):
    assert Settings.parse_debug("true") is True
    assert Settings.parse_debug("1") is True
    assert Settings.parse_debug("yes") is True
    assert Settings.parse_debug("false") is False
    assert Settings.parse_debug("0") is False
    assert is_email_domain_allowed("user@evil-dtu.edu.vn", "@dtu.edu.vn") is False

    vn_now = get_current_vn_time()
    utc_plus_7 = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=7)
    assert vn_now.tzinfo is None and abs((vn_now - utc_plus_7).total_seconds()) < 5

    monkeypatch.setattr("services.livekit_service.settings.LIVEKIT_URL", "wss://lk.example.com")
    lk = LiveKitService()
    assert lk.base_url == "https://lk.example.com"
    with patch("services.livekit_service.AccessToken", None), patch("services.livekit_service.VideoGrants", None):
        assert lk._generate_admin_token("room_1") == "simulated_livekit_admin_token"

    metrics = get_real_host_metrics()
    assert metrics["ram_total_mb"] > 0 and metrics["disk_total_gb"] > 0

    # Corrupt settings file recovery
    bad_file = tmp_path / "system_settings.json"
    bad_file.write_text("{broken json", encoding="utf-8")
    monkeypatch.setattr(SystemSettingsManager, "_cached_settings", None)
    monkeypatch.setattr("services.system_settings_manager.SETTINGS_DIR", tmp_path)
    monkeypatch.setattr("services.system_settings_manager.SETTINGS_FILE", bad_file)
    recovered = SystemSettingsManager.get_settings(force_reload=True)
    assert recovered.max_code_file_size_mb == 2

    # cleanup_old_backups keeps N newest .bak and ignores non-bak system files
    import services.backup_service as bk_mod
    monkeypatch.setattr(bk_mod, "BACKUPS_DIR", tmp_path)
    (tmp_path / "README.txt").write_text("keep me")
    for idx in range(5):
        p = tmp_path / f"oculide_db_manual_2026120{idx}_010000.bak"
        p.write_bytes(b"BAK")
    res_clean = BackupService.cleanup_expired_backups(retention_days=365, max_copies=2)
    assert res_clean["deleted_count"] == 3
    assert (tmp_path / "README.txt").exists()

    with patch("core.database.ping_database", return_value={"status": "up"}):
        assert client.get("/health/readiness").status_code == 200
    with patch("core.database.ping_database", return_value={"status": "down", "error": "down"}):
        assert client.get("/health/readiness").status_code == 503

    # UT_BE_020: allocate_test_case_points zero division guard & largest-remainder exact sum
    from services.grading_service import allocate_test_case_points

    assert allocate_test_case_points([], 10.0) == []
    assert allocate_test_case_points([{"points": 0}, {"points": 0}], 0.0) == [0.0, 0.0]
    alloc = allocate_test_case_points([{"points": 1}, {"points": 1}, {"points": 1}], 10.0)
    assert round(sum(alloc), 2) == 10.00


# ─── 13_UT_AI_Vision: AI Detector, Calibration, Risk & Fallbacks ─────────────
def test_ut_ai_decode_and_quality_boundaries():
    det = AIProctorDetector(enable_yolo=False)
    assert det.decode_image(None) is None
    assert det.decode_image(b"") is None
    assert det.decode_image("not_base64_@@@") is None

    px = np.full((1, 1, 3), 128, dtype=np.uint8)
    ok_enc, buf = cv2.imencode(".png", px)
    assert ok_enc
    b64_raw = base64.b64encode(buf.tobytes()).decode("ascii")
    decoded = det.decode_image(b64_raw)
    assert decoded is not None and decoded.shape[:2] == (1, 1)

    # 4 channels RGBA & grayscale 1 channel
    rgba = np.full((24, 24, 4), 200, dtype=np.uint8)
    _, buf_rgba = cv2.imencode(".png", rgba)
    assert det.decode_image(buf_rgba.tobytes()).shape == (24, 24, 3)

    # 4-side partial occlusion & glare boundary
    for slice_fn in [
        lambda f: f[:, :160].__setitem__(slice(None), 0),
        lambda f: f[:, 160:].__setitem__(slice(None), 0),
        lambda f: f[:120, :].__setitem__(slice(None), 0),
        lambda f: f[120:, :].__setitem__(slice(None), 0),
    ]:
        frame = np.random.randint(80, 180, (240, 320, 3), dtype=np.uint8)
        slice_fn(frame)
        q = det.check_illumination_and_quality(frame)
        assert isinstance(q["is_camera_covered"], bool)

    glare = np.random.randint(242, 255, (240, 320, 3), dtype=np.uint8)
    q_glare = det.check_illumination_and_quality(glare)
    assert q_glare["mean_brightness"] > 240
    assert q_glare["camera_status"] in ("overexposed", "covered")


def test_ut_ai_dhash_risk_weights_redis_outage_and_independent_cooldowns(monkeypatch):
    assert ai_proctoring_tasks._dhash_hamming_distance(None, "ffff") == 64
    assert ai_proctoring_tasks._dhash_hamming_distance("", "") == 64
    assert ai_proctoring_tasks._dhash_hamming_distance("zzzz", "0000") == 64
    assert ai_proctoring_tasks._dhash_hamming_distance("0f0f", "0f0f") == 0

    assert LOCK_RISK_THRESHOLD >= 20
    assert SEVERITY_RISK_WEIGHTS["critical"] * 2 + SEVERITY_RISK_WEIGHTS["high"] * 2 == LOCK_RISK_THRESHOLD
    assert SEVERITY_RISK_WEIGHTS["medium"] * 10 == LOCK_RISK_THRESHOLD
    assert SEVERITY_RISK_WEIGHTS["high"] * 2 + SEVERITY_RISK_WEIGHTS["low"] < LOCK_RISK_THRESHOLD

    # Redis outage fallback uses _LOCAL_SESSION_STATE
    failing_redis = MagicMock()
    failing_redis.set.side_effect = ConnectionError("redis down")
    failing_redis.get.side_effect = ConnectionError("redis down")
    state = {"last_alerts": {"phone_detected": 100.0}, "calibrated": True}
    ai_proctoring_tasks._save_session_state(failing_redis, 8881, state)
    loaded = ai_proctoring_tasks._load_session_state(failing_redis, 8881)
    assert loaded["calibrated"] is True
    assert loaded["last_alerts"]["phone_detected"] == 100.0

    # camera_off event with black JPEG records camera_blocked; invalid bytes return failed cleanly
    black_img = np.zeros((240, 320, 3), dtype=np.uint8)
    _, black_buf = cv2.imencode(".jpg", black_img)
    black_b64 = "data:image/jpeg;base64," + base64.b64encode(black_buf.tobytes()).decode("ascii")

    fake_redis = MagicMock()
    fake_redis.incr.return_value = 1
    fake_redis.get.return_value = None
    created = []
    with patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=fake_redis), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **kw: created.append(kw) or {"violation_id": 1}), \
         patch("database.violation_db.get_session_risk_score", return_value={"risk_score": 4, "should_lock": False}), \
         patch("tasks.ai_proctoring_tasks.create_system_log"):
        res_bad = ai_proctoring_tasks.analyze_frame.run(
            session_id=9101,
            room_id=91,
            student_id=3,
            snapshot_data="invalid_image",
            client_event="periodic",
        )
        assert res_bad["status"] == "failed"

        res = ai_proctoring_tasks.analyze_frame.run(
            session_id=9101,
            room_id=91,
            student_id=3,
            snapshot_data=black_b64,
            client_event="camera_off",
        )
        assert res["status"] == "completed"
        assert any(v["violation_type"] == "camera_blocked" for v in created)


def test_scoreboard_returns_total_questions_and_scale10():
    from contextlib import contextmanager
    from database import scoreboard_db

    fake_cursor = MagicMock()
    executed_sqls = []
    fake_cursor.execute.side_effect = lambda sql, *args, **kwargs: executed_sqls.append(sql)
    fake_cursor.fetchone.return_value = (30.0, 3)
    fake_cursor.description = [
        ("student_id",),
        ("username",),
        ("student_name",),
        ("student_code",),
        ("total_score",),
        ("solved_questions",),
        ("total_submissions",),
        ("last_submission_time",),
    ]
    fake_cursor.fetchall.return_value = [
        (201, "anle", "Lê Văn An", "29211159451", 10.0, 1, 2, "2026-12-12T10:00:00"),
        (202, "sv2", "Nguyễn Văn B", "29211159452", 0.0, 0, 0, None),
    ]

    @contextmanager
    def _fake_cursor(commit=False):
        yield fake_cursor

    with patch.object(scoreboard_db, "get_db_cursor", _fake_cursor):
        board = scoreboard_db.get_room_scoreboard(99)

    assert "NULLIF(q_tpl.total_q, 0)" in executed_sqls[0]
    assert len(board) == 2
    assert board[0]["total_questions"] == 3
    assert board[0]["max_room_points"] == 30.0
    assert board[0]["score_scale_10"] == 3.3
    assert board[0]["solved_questions"] == 1
    assert board[1]["total_questions"] == 3
    assert board[1]["score_scale_10"] == 0.0

