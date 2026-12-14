"""Unit tests kiểm thử các bản vá cứng hóa AI Proctoring (Head Pose, Camera Cover, dHash, Cooldown, Sliding Window, IDOR)."""
import base64
import json
import math
import os
import sys
from unittest.mock import patch

import cv2
import numpy as np
import pytest
from fastapi import HTTPException

backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

# Đảm bảo import đúng detector trong backend/ai_workers
import importlib.util

_det_spec = importlib.util.spec_from_file_location(
    "backend_ai_detector", os.path.join(backend_dir, "ai_workers", "detector.py")
)
_det_mod = importlib.util.module_from_spec(_det_spec)
_det_spec.loader.exec_module(_det_mod)
BackendDetector = _det_mod.AIProctorDetector


def _make_scene(mean: float, texture: float, seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    h, w = 480, 640
    img = np.zeros((h, w), np.float32)
    for _ in range(25):
        x, y = int(rng.integers(0, w)), int(rng.integers(0, h))
        cv2.rectangle(
            img,
            (x, y),
            (x + int(rng.integers(20, 200)), y + int(rng.integers(20, 200))),
            float(rng.uniform(-1, 1)),
            -1,
        )
    img = img * texture + mean + rng.normal(0, 3, img.shape)
    return cv2.cvtColor(np.clip(img, 0, 255).astype(np.uint8), cv2.COLOR_GRAY2BGR)


def _make_blur_cover(bgr, noise: float = 2.0, seed: int = 1) -> np.ndarray:
    rng = np.random.default_rng(seed)
    img = np.full((480, 640, 3), bgr, np.float32) + rng.normal(0, noise, (480, 640, 3))
    img = cv2.GaussianBlur(img, (0, 0), 25)
    return np.clip(img, 0, 255).astype(np.uint8)


def test_camera_quality_distinguishes_covered_vs_dark_room():
    # 1. Tắt camera (đen tuyệt đối) -> off
    r_off = BackendDetector.check_illumination_and_quality(np.zeros((480, 640, 3), np.uint8))
    assert r_off["camera_status"] == "off"
    assert r_off["is_camera_off"] is True

    # 2. Phòng tối hợp lệ vẫn rõ chi tiết (mean ~ 22, lap cao) -> normal (không phạt oan)
    r_dark_ok = BackendDetector.check_illumination_and_quality(_make_scene(22, 18))
    assert r_dark_ok["camera_status"] == "normal"
    assert r_dark_ok["is_camera_covered"] is False

    # 3. Che camera bằng tay / giấy trắng / băng dính (sáng nhưng mờ phẳng) -> covered
    for cover_bgr in [(80, 110, 160), (200, 200, 205), (60, 60, 60)]:
        r_cov = BackendDetector.check_illumination_and_quality(_make_blur_cover(cover_bgr))
        assert r_cov["camera_status"] == "covered"
        assert r_cov["is_camera_covered"] is True

    # 4. Che 1/2 ống kính -> covered
    half = _make_scene(120, 60)
    half[:, :320] = _make_blur_cover((70, 90, 140))[:, :320]
    r_half = BackendDetector.check_illumination_and_quality(half)
    assert r_half["camera_status"] == "covered"
    assert r_half["is_partial_covered"] is True


def test_head_pose_no_180_flip():
    det = BackendDetector(enable_yolo=False)
    h, w = 480, 640
    # Mô hình 3D gốc (Y-up) chiếu sang tọa độ ảnh (Y-down) như camera thật
    model_yup = np.array(
        [
            (0.0, 0.0, 0.0),
            (0.0, -330.0, -65.0),
            (-225.0, 170.0, -135.0),
            (225.0, 170.0, -135.0),
            (-150.0, -150.0, -125.0),
            (150.0, -150.0, -125.0),
        ],
        dtype=np.float64,
    )
    idxs = [1, 152, 33, 263, 61, 291]

    class _LM:
        def __init__(self, x, y):
            self.x, self.y = x, y

    def _synth(yaw_deg: float, pitch_deg: float):
        ry, rp = math.radians(yaw_deg), math.radians(pitch_deg)
        Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]])
        Rx = np.array([[1, 0, 0], [0, math.cos(rp), -math.sin(rp)], [0, math.sin(rp), math.cos(rp)]])
        pts3 = (Ry @ Rx @ model_yup.T).T
        pts3[:, 1] *= -1
        pts3[:, 2] = -pts3[:, 2] + 1500.0
        pts2 = np.stack([w * pts3[:, 0] / pts3[:, 2] + w / 2, w * pts3[:, 1] / pts3[:, 2] + h / 2], axis=1)
        lms = [_LM(0.5, 0.5) for _ in range(478)]
        for idx, (px, py) in zip(idxs, pts2):
            lms[idx] = _LM(px / w, py / h)
        return lms

    # Nhìn thẳng: pitch ~ 0, yaw ~ 0 (không bị lật 180°)
    p0, y0, _ = det.estimate_head_pose(_synth(0, 0), (h, w))
    assert abs(p0) < 2.0 and abs(y0) < 2.0

    # Quay phải 30°
    p30, y30, _ = det.estimate_head_pose(_synth(30, 0), (h, w))
    assert abs(y30 - 30.0) < 2.0 and abs(p30) < 2.0

    # Cúi xuống -30° -> pitch âm để is_looking_down nhận đúng
    pd, yd, _ = det.estimate_head_pose(_synth(0, -30), (h, w))
    assert abs(pd - (-30.0)) < 2.0 and abs(yd) < 2.0


def test_dhash_tolerant_to_minor_noise():
    base = _make_scene(120, 60, seed=42)
    rng = np.random.default_rng(7)
    noisy = np.clip(base.astype(np.int16) + rng.integers(-2, 3, base.shape), 0, 255).astype(np.uint8)
    other = _make_scene(120, 60, seed=99)

    h_base = BackendDetector.compute_dhash(base)
    h_noisy = BackendDetector.compute_dhash(noisy)
    h_other = BackendDetector.compute_dhash(other)

    assert BackendDetector.dhash_hamming_distance(h_base, h_noisy) <= 2
    assert BackendDetector.dhash_hamming_distance(h_base, h_other) > 10


def test_temporal_cooldown_and_sliding_window():
    from tasks.ai_proctoring_tasks import analyze_frame, _LOCAL_SESSION_STATE

    _LOCAL_SESSION_STATE.clear()
    recorded = []

    def _base_res(**kw):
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

    with patch("tasks.ai_proctoring_tasks._save_snapshot_image", return_value="/uploads/test.jpg"), \
         patch("tasks.ai_proctoring_tasks.create_snapshot"), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **k: recorded.append(k)), \
         patch("tasks.ai_proctoring_tasks.create_system_log"), \
         patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=None):

        # 1. Tắt cam 12s (3 frame camera_off) -> chỉ ghi ĐÚNG 1 vi phạm camera_blocked (không spam 4 lần)
        t = 1000.0
        for i in range(3):
            res_off = _base_res(
                face_detected=False,
                face_count=0,
                looking_at_screen=False,
                lighting={"camera_status": "off", "is_camera_off": True, "is_camera_covered": True},
            )
            with patch("time.time", return_value=t), \
                 patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=res_off):
                analyze_frame(1, 10, 501, "black_b64", False, "camera_off")
            t += 4.0
        assert [v["violation_type"] for v in recorded] == ["camera_blocked"]

        # 2. YOLO phone 41% trong 3 frame -> xác nhận ở frame 2, cooldown chặn frame 3 -> chỉ 1 vi phạm
        _LOCAL_SESSION_STATE.clear()
        recorded.clear()
        t = 2000.0
        for i in range(3):
            res_phone = _base_res(
                detected_objects=[{"class_name": "cell phone", "confidence": 0.41}],
                dhash=f"{i:016x}",
            )
            with patch("time.time", return_value=t), \
                 patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=res_phone):
                analyze_frame(1, 10, 502, f"f{i}", False, "periodic")
            t += 4.0
        assert [v["violation_type"] for v in recorded] == ["phone_detected"]

        # 3. Người thứ 2 xuất hiện chập chờn (2, 1, 2, 1, 2) -> sliding window 3/5 bắt được
        _LOCAL_SESSION_STATE.clear()
        recorded.clear()
        t = 3000.0
        for i, fc in enumerate([2, 1, 2, 1, 2]):
            res_mf = _base_res(face_count=fc, dhash=f"{(i + 1) * 1234567:016x}")
            with patch("time.time", return_value=t), \
                 patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=res_mf):
                analyze_frame(1, 10, 503, f"mf{i}", False, "periodic")
            t += 2.0
        assert [v["violation_type"] for v in recorded] == ["multiple_faces"]


def test_violations_idor_blocked_for_other_student():
    from api.violations import log_violation, ingest_ai_violation_event, analyze_webcam_snapshot
    from schemas.violation import ViolationCreateRequest, AIViolationHookRequest, SnapshotAnalyzeRequest

    attacker = {"user_id": 999, "role": "student"}
    victim_session = {"session_id": 77, "room_id": 1, "student_id": 123, "started_at": None}

    def _exec_sync(coro):
        try:
            coro.send(None)
        except StopIteration as stop:
            return stop.value
        finally:
            coro.close()

    with patch("api.violations.get_session_by_id", return_value=victim_session):
        with pytest.raises(HTTPException) as exc1:
            _exec_sync(
                log_violation(
                    ViolationCreateRequest(session_id=77, violation_type="tab_switch", severity="high"),
                    current_user=attacker,
                )
            )
        assert exc1.value.status_code == 403

        with pytest.raises(HTTPException) as exc2:
            _exec_sync(
                analyze_webcam_snapshot(
                    SnapshotAnalyzeRequest(session_id=77, snapshot_data="abc"),
                    current_user=attacker,
                )
            )
        assert exc2.value.status_code == 403

    with pytest.raises(HTTPException) as exc3:
        _exec_sync(
            ingest_ai_violation_event(
                AIViolationHookRequest(room_id=1, student_id=123, violation_type="phone_detected"),
                current_user=attacker,
            )
        )
    assert exc3.value.status_code == 403


def test_typing_exemption_capped_and_extended_screen_and_fail_closed():
    from tasks.ai_proctoring_tasks import analyze_frame, _LOCAL_SESSION_STATE
    from api.violations import analyze_webcam_snapshot
    from schemas.violation import SnapshotAnalyzeRequest

    _LOCAL_SESSION_STATE.clear()
    recorded = []

    def _base_res(**kw):
        d = {
            "success": True,
            "face_detected": True,
            "face_count": 1,
            "looking_at_screen": False,
            "head_on_screen": False,
            "head_pose": {"pitch": -20.0, "yaw": 0.0, "roll": 0.0},
            "gaze": {"gaze_direction": "center", "is_deviated": False},
            "liveness": {"ear": 0.3, "eyes_closed": False},
            "lighting": {"camera_status": "normal", "is_camera_off": False, "is_camera_covered": False},
            "detected_objects": [],
            "violations": [],
            "confidence_score": 0.90,
            "method": "mediapipe_facemesh",
            "dhash": "abcdef0123456789",
        }
        d.update(kw)
        return d

    with patch("tasks.ai_proctoring_tasks._save_snapshot_image", return_value="/uploads/test.jpg"), \
         patch("tasks.ai_proctoring_tasks.create_snapshot"), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **k: recorded.append(k)), \
         patch("tasks.ai_proctoring_tasks.create_system_log"), \
         patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=None):

        # B4: Hiệu chỉnh góc nhìn thẳng (3 frame pitch=0), sau đó giả mạo is_typing=True cúi xuống -20° liên tục -> vẫn bị phạt looking_away
        t = 5000.0
        for i in range(3):
            res_cal = _base_res(
                looking_at_screen=True,
                head_on_screen=True,
                head_pose={"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
                dhash=f"{(i + 1) * 11111:016x}",
            )
            with patch("time.time", return_value=t), \
                 patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=res_cal):
                analyze_frame(1, 10, 601, f"cal{i}", False, "periodic")
            t += 4.0

        for i in range(10):  # 0..36s cúi xuống -25° kèm is_typing=True (vượt 15s miễn trừ + 15s dwell)
            res = _base_res(
                head_pose={"pitch": -25.0, "yaw": 0.0, "roll": 0.0},
                dhash=f"{(i + 10) * 11111:016x}",
            )
            with patch("time.time", return_value=t), \
                 patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=res):
                analyze_frame(1, 10, 601, f"t{i}", True, "periodic")
            t += 4.0
        assert "looking_away" in [v["violation_type"] for v in recorded]

        # B9: extended_screen event ghi nhận suspicious_object
        _LOCAL_SESSION_STATE.clear()
        recorded.clear()
        with patch("time.time", return_value=6000.0), \
             patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=_base_res(looking_at_screen=True)):
            analyze_frame(1, 10, 602, "ext", False, "extended_screen")
        assert [v["violation_type"] for v in recorded] == ["suspicious_object"]

    # B10: Celery/Redis lỗi -> trả HTTP 503 (fail-closed) thay vì 202 accepted
    def _exec_sync(coro):
        try:
            coro.send(None)
        except StopIteration as stop:
            return stop.value
        finally:
            coro.close()

    student = {"user_id": 10, "role": "student"}
    session = {"session_id": 603, "room_id": 1, "student_id": 10}
    with patch("api.violations.get_session_by_id", return_value=session), \
         patch("api.violations.get_room_by_id", return_value={"room_id": 1, "room_type": "exam"}), \
         patch("api.violations.create_system_log"), \
         patch("celery_app.celery_app.send_task", side_effect=RuntimeError("Redis down")):
        resp = _exec_sync(
            analyze_webcam_snapshot(
                SnapshotAnalyzeRequest(session_id=603, snapshot_data="abc"),
                current_user=student,
            )
        )
        assert resp.status_code == 503


def test_risk_engine_weights_and_threshold():
    from database.violation_db import compute_risk_score_from_items, LOCK_RISK_THRESHOLD

    items = [
        {"severity": "low", "review_status": "pending"},       # +0
        {"severity": "medium", "review_status": "pending"},    # +2
        {"severity": "high", "review_status": "confirmed"},    # +4
        {"severity": "critical", "review_status": "rejected"}, # +0 (bị bác bỏ)
    ]
    score = compute_risk_score_from_items(items)
    assert score == 6
    assert score < LOCK_RISK_THRESHOLD

    items.append({"severity": "high", "review_status": "pending"})  # +4 -> 10 (chưa khóa)
    assert compute_risk_score_from_items(items) == 10
    assert compute_risk_score_from_items(items) < LOCK_RISK_THRESHOLD

    # Chỉ đạt ngưỡng khóa khi nhiều vi phạm nghiêm trọng cộng dồn >= LOCK_RISK_THRESHOLD (20)
    items.extend([
        {"severity": "critical", "review_status": "pending"},  # +6 -> 16
        {"severity": "high", "review_status": "pending"},      # +4 -> 20
    ])
    assert compute_risk_score_from_items(items) == 20
    assert compute_risk_score_from_items(items) >= LOCK_RISK_THRESHOLD


def test_personal_calibration_and_snapshot_db_throttling():
    from tasks.ai_proctoring_tasks import analyze_frame, _LOCAL_SESSION_STATE

    _LOCAL_SESSION_STATE.clear()
    snap_calls = []
    recorded = []

    def _pose_res(pitch, yaw, idx):
        return {
            "success": True,
            "face_detected": True,
            "face_count": 1,
            "looking_at_screen": True,
            "head_on_screen": True,
            "head_pose": {"pitch": pitch, "yaw": yaw, "roll": 0.0},
            "gaze": {"gaze_direction": "center", "is_deviated": False},
            "liveness": {"ear": 0.3, "eyes_closed": False},
            "lighting": {"camera_status": "normal", "is_camera_off": False, "is_camera_covered": False},
            "detected_objects": [],
            "violations": [],
            "confidence_score": 0.95,
            "method": "mediapipe_facemesh",
            "dhash": f"{(idx + 50) * 99991:016x}",
        }

    with patch("tasks.ai_proctoring_tasks._save_snapshot_image", return_value="/uploads/test.jpg"), \
         patch("tasks.ai_proctoring_tasks.create_snapshot", side_effect=lambda **k: snap_calls.append(k)), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **k: recorded.append(k)), \
         patch("tasks.ai_proctoring_tasks.create_system_log"), \
         patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=None):

        # Webcam đặt thấp: tư thế nhìn thẳng của thí sinh là pitch=-18, yaw=8
        t = 100.0
        for i in range(5):  # 0..16s bình thường
            with patch("time.time", return_value=t), \
                 patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=_pose_res(-18.0, 8.0, i)):
                out = analyze_frame(1, 10, 701, f"cal{i}", False, "periodic")
            t += 4.0

        assert out["calibrated"] is True
        assert out["looking_at_screen"] is True
        assert len(recorded) == 0
        # Chỉ lưu snapshot DB khi có vi phạm được xác nhận
        assert len(snap_calls) == 0


def test_ide_telemetry_and_ast_plagiarism():
    from services.ide_behavior_service import (
        analyze_ide_telemetry,
        compute_code_similarity,
        find_room_plagiarism_pairs,
    )

    burst = analyze_ide_telemetry(prev_len=20, curr_len=280, elapsed_sec=2.0, keystroke_count=3)
    assert burst["is_suspicious_burst"] is True

    normal = analyze_ide_telemetry(prev_len=20, curr_len=280, elapsed_sec=45.0, keystroke_count=240)
    assert normal["is_suspicious_burst"] is False

    py_a = "def solve(arr):\n    total = 0\n    for x in arr:\n        if x > 0:\n            total += x\n    return total\n"
    py_b = "def calc(nums):\n    ans = 0\n    for item in nums:\n        if item > 0:\n            ans += item\n    return ans\n"
    py_diff = "def fib(n):\n    return n if n <= 1 else fib(n-1) + fib(n-2)\n"

    assert compute_code_similarity(py_a, py_b, "python") >= 0.85
    assert compute_code_similarity(py_a, py_diff, "python") < 0.75

    subs = [
        {"submission_id": 1, "student_id": 11, "student_name": "A", "question_id": 5, "language": "python", "code_content": py_a},
        {"submission_id": 2, "student_id": 12, "student_name": "B", "question_id": 5, "language": "python", "code_content": py_b},
        {"submission_id": 3, "student_id": 13, "student_name": "C", "question_id": 5, "language": "python", "code_content": py_diff},
    ]
    pairs = find_room_plagiarism_pairs(subs, threshold=0.78)
    assert len(pairs) == 1
    assert {pairs[0]["student_a_id"], pairs[0]["student_b_id"]} == {11, 12}


def test_no_face_detected_soft_reminder_before_violation():
    from tasks.ai_proctoring_tasks import analyze_frame, _LOCAL_SESSION_STATE

    _LOCAL_SESSION_STATE.clear()
    recorded = []
    published = []

    class _FakeRedis:
        def __init__(self):
            self.store = {}

        def get(self, k):
            return self.store.get(k)

        def set(self, k, v, **kw):
            self.store[k] = v
            return True

        def publish(self, channel, payload):
            published.append((channel, json.loads(payload)))
            return 1

        def close(self):
            pass

    no_face_res = {
        "success": True,
        "face_detected": False,
        "face_count": 0,
        "looking_at_screen": False,
        "head_on_screen": False,
        "head_pose": None,
        "gaze": None,
        "liveness": None,
        "lighting": {"camera_status": "normal", "is_camera_off": False, "is_camera_covered": False},
        "detected_objects": [],
        "violations": [],
        "confidence_score": 0.9,
        "method": "mediapipe_facemesh",
        "dhash": "abcdef1234567890",
    }

    with patch("tasks.ai_proctoring_tasks._save_snapshot_image", return_value="/uploads/nf.jpg"), \
         patch("tasks.ai_proctoring_tasks.create_snapshot"), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **k: recorded.append(k)), \
         patch("tasks.ai_proctoring_tasks.create_system_log"), \
         patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=_FakeRedis()), \
         patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=no_face_res):

        with patch("time.time", return_value=100.0):
            out0 = analyze_frame(1, 10, 801, "nf0", False, "periodic")
        assert len(recorded) == 0

        with patch("time.time", return_value=105.0):
            out1 = analyze_frame(1, 10, 801, "nf1", False, "periodic")
        assert out1["attention_status"] == "warning"
        assert len(recorded) == 0
        assert sum(1 for _, msg in published if msg.get("type") == "proctor_reminder") == 1

        # Frame liên tiếp ngay sau đó (t=107.0s < 20s cooldown) không được spam proctor_reminder lặp lại
        with patch("time.time", return_value=107.0):
            analyze_frame(1, 10, 801, "nf_spam_guard", False, "periodic")
        assert sum(1 for _, msg in published if msg.get("type") == "proctor_reminder") == 1

        with patch("time.time", return_value=113.0):
            out2 = analyze_frame(1, 10, 801, "nf2", False, "periodic")
        assert out2["attention_status"] == "violation"
        assert [v["violation_type"] for v in recorded] == ["no_face_detected"]
        assert recorded[0]["severity"] == "medium"


def test_create_violation_respects_room_autolock_policy():
    from database.violation_db import create_violation, LOCK_RISK_THRESHOLD

    def _run_case(room_type, raw_cfg):
        executed_sql = []

        class _FakeCursor:
            def execute(self, sql, params=None):
                executed_sql.append(sql)

            def fetchone(self):
                last = executed_sql[-1]
                if "FROM ExamSessions s" in last:
                    return (55, room_type, raw_cfg)
                if "INSERT INTO Violations" in last:
                    return (901, 10, 20, "copy_paste", "high", "test", None, "2026-01-01T00:00:00", False, "pending", None, None)
                if "FROM Violations" in last:
                    return (LOCK_RISK_THRESHOLD,)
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

        with patch("database.violation_db.get_db_connection", return_value=_FakeConn()):
            create_violation(10, 20, "copy_paste", "high", "test")
        return any("UPDATE ExamSessions SET status = 'locked'" in q for q in executed_sql)

    assert _run_case("lab", '{"autoLock": true}') is True  # explicit override allowed
    assert _run_case("lab", "{}") is False                 # lab default never auto-locks
    assert _run_case("exam", '{"autoLock": false}') is False
    assert _run_case("exam", '{"maxTabSwitches": 999}') is False
    assert _run_case("exam", '{"autoLock": true, "maxTabSwitches": 5}') is True


def test_ide_telemetry_warns_first_before_recording_violation():
    import asyncio
    from api.submissions import report_ide_telemetry, IDETelemetryRequest, _IDE_BURST_WARNED_SESSIONS

    session_id = 998877
    _IDE_BURST_WARNED_SESSIONS.pop(session_id, None)
    recorded = []
    fake_session = {"session_id": session_id, "room_id": 5, "student_id": 42}
    fake_room = {"room_id": 5, "room_type": "exam"}
    student = {"user_id": 42, "role": "student"}
    payload = IDETelemetryRequest(session_id=session_id, prev_len=10, curr_len=260, elapsed_sec=1.5, keystroke_count=2)

    try:
        with patch("api.submissions.get_session_by_id", return_value=fake_session), \
             patch("api.submissions.get_room_by_id", return_value=fake_room), \
             patch("api.submissions.create_violation", side_effect=lambda **k: recorded.append(k)):
            res1 = asyncio.run(report_ide_telemetry(payload, current_user=student))
            assert res1["is_suspicious_burst"] is True
            assert res1.get("warning_only") is True
            assert len(recorded) == 0

            res2 = asyncio.run(report_ide_telemetry(payload, current_user=student))
            assert res2["is_suspicious_burst"] is True
            assert "warning_only" not in res2
            assert len(recorded) == 1
            assert recorded[0]["violation_type"] == "copy_paste"
            assert recorded[0]["severity"] == "medium"
    finally:
        _IDE_BURST_WARNED_SESSIONS.pop(session_id, None)


def test_custom_yolo_earphone_and_smartwatch_detection():
    from types import SimpleNamespace

    det = BackendDetector(enable_yolo=False)

    class _Scalar:
        def __init__(self, v):
            self._v = v

        def item(self):
            return self._v

    class _Xyxy:
        def __init__(self, coords):
            self._coords = coords

        def tolist(self):
            return self._coords

    class _FakeBox:
        def __init__(self, cls_id, conf, coords):
            self.cls = [_Scalar(cls_id)]
            self.conf = [_Scalar(conf)]
            self.xyxy = [_Xyxy(coords)]

    class _FakeCustomYolo:
        names = {
            0: "person",
            1: "cell_phone",
            2: "earphone",
            3: "smartwatch",
            4: "book",
            5: "laptop",
        }

        def predict(self, frame, **kwargs):
            all_boxes = [
                _FakeBox(0, 0.91, [120, 40, 420, 460]),   # person -> ignored in prohibited objects, returned by detect_people
                _FakeBox(2, 0.72, [20, 20, 80, 80]),     # earphone -> suspicious_object (NOT phone_detected)
                _FakeBox(3, 0.65, [100, 50, 150, 110]),  # smartwatch -> suspicious_object
                _FakeBox(5, 0.80, [0, 0, 639, 479]),     # full-frame laptop background (>85%) -> ignored
            ]
            cls_filter = kwargs.get("classes")
            if cls_filter is not None:
                all_boxes = [b for b in all_boxes if b.cls[0].item() in cls_filter]
            return [SimpleNamespace(boxes=all_boxes)]

    det.custom_yolo_model = _FakeCustomYolo()
    scene = _make_scene(120, 50, seed=11)
    with patch.object(det, "detect_faces", return_value={"face_detected": True, "face_count": 1, "looking_at_screen": True, "head_on_screen": True, "head_pose": {"pitch": 0, "yaw": 0, "roll": 0}, "method": "mediapipe_facemesh"}), \
         patch.object(det, "extract_face_embedding", return_value={}):
        res = det.process_frame(scene)

    detected_names = [o["class_name"] for o in res["detected_objects"]]
    assert detected_names == ["earphone", "smartwatch"]
    vtypes = [v["type"] for v in res["violations"]]
    assert vtypes == ["suspicious_object", "suspicious_object"]
    assert all(v["severity"] == "high" for v in res["violations"])

    people = det.detect_people(scene)
    assert len(people) == 1
    assert people[0]["confidence"] == 0.91

    # Khi đồng thời có cả yolov8n.pt (COCO) và best.pt (custom), detect_people ưu tiên yolov8n.pt vì recall person cao hơn
    class _FakeCocoYolo:
        names = {0: "person"}

        def predict(self, frame, **kwargs):
            return [SimpleNamespace(boxes=[_FakeBox(0, 0.88, [60, 40, 260, 440])])]

    det.yolo_model = _FakeCocoYolo()
    people_coco_first = det.detect_people(scene)
    assert len(people_coco_first) == 1
    assert people_coco_first[0]["confidence"] == 0.88


def test_prepare_exam_dataset_helpers_and_notebook_json(tmp_path):
    prep_path = os.path.abspath(os.path.join(backend_dir, "..", "scripts", "prepare_exam_dataset.py"))
    spec = importlib.util.spec_from_file_location("prepare_exam_dataset", prep_path)
    prep = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(prep)

    assert prep._parse_bbox_to_yolo(
        {"XMin": "0.2", "XMax": "0.6", "YMin": "0.1", "YMax": "0.5", "IsDepiction": "0", "IsGroupOf": "0", "IsInside": "0"},
        1,
    ) == (1, 0.4, 0.3, 0.4, 0.4)
    assert prep._parse_bbox_to_yolo(
        {"XMin": "0.2", "XMax": "0.6", "YMin": "0.1", "YMax": "0.5", "IsDepiction": "1", "IsGroupOf": "0", "IsInside": "0"},
        1,
    ) is None
    assert prep._parse_bbox_to_yolo(
        {"XMin": "0.2", "XMax": "0.201", "YMin": "0.1", "YMax": "0.5", "IsDepiction": "0", "IsGroupOf": "0", "IsInside": "0"},
        1,
    ) is None

    yaml_out = prep.create_exam_dataset_yaml(tmp_path / "exam_dataset.yaml", tmp_path / "dataset")
    yaml_text = yaml_out.read_text(encoding="utf-8")
    assert "0: person" in yaml_text
    assert "1: cell_phone" in yaml_text
    assert "2: earphone" in yaml_text
    assert "3: smartwatch" in yaml_text
    assert "4: book" in yaml_text
    assert "5: laptop" in yaml_text
    assert "test: images/test" in yaml_text

    assert prep.OPENIMAGES_SPLIT_URLS["validation"].endswith("/v5/validation-annotations-bbox.csv")
    assert prep.OPENIMAGES_SPLIT_URLS["test"].endswith("/v5/test-annotations-bbox.csv")
    assert prep.OPENIMAGES_SPLIT_URLS["train"].endswith("/v6/oidv6-train-annotations-bbox.csv")

    nb_path = os.path.abspath(os.path.join(backend_dir, "..", "scripts", "oculide_colab_training.ipynb"))
    nb_raw = open(nb_path, encoding="utf-8").read()
    nb_data = json.loads(nb_raw)
    assert nb_data["nbformat"] == 4 and len(nb_data["cells"]) >= 7
    assert "evaluate_human_proctoring.py" in nb_raw


def test_evaluate_human_proctoring_metrics_and_camera_checks(tmp_path):
    eval_path = os.path.abspath(os.path.join(backend_dir, "..", "scripts", "evaluate_human_proctoring.py"))
    spec = importlib.util.spec_from_file_location("evaluate_human_proctoring", eval_path)
    ev = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ev)

    metrics = ev.compute_binary_verification_metrics(
        y_true=[1, 1, 0, 0, 1],
        scores=[0.62, 0.30, 0.41, 0.15, None],
        threshold=0.36,
    )
    assert metrics["total_pairs"] == 5
    assert metrics["detected_pairs"] == 4
    assert metrics["failed_pairs"] == 1
    assert metrics["tp"] == 1 and metrics["fn"] == 1 and metrics["fp"] == 1 and metrics["tn"] == 1
    assert metrics["accuracy"] == 0.5
    assert metrics["far"] == 0.5 and metrics["frr"] == 0.5

    cam_report = ev.evaluate_camera_quality()
    assert cam_report["all_passed"] is True
    assert cam_report["passed_cases"] == 5

    face_dummy = _make_scene(135, 35, seed=7)
    assert ev.make_single_face_canvas(face_dummy).shape == (480, 640, 3)
    assert ev.make_multi_face_composite(face_dummy, face_dummy).shape == (480, 640, 3)

    img_dir = tmp_path / "images" / "test"
    lbl_dir = tmp_path / "labels" / "test"
    img_dir.mkdir(parents=True)
    lbl_dir.mkdir(parents=True)
    cv2.imwrite(str(img_dir / "one.jpg"), face_dummy)
    cv2.imwrite(str(img_dir / "two.jpg"), face_dummy)
    (lbl_dir / "one.txt").write_text("0 0.5 0.5 0.3 0.6\n", encoding="utf-8")
    (lbl_dir / "two.txt").write_text("0 0.3 0.5 0.2 0.5\n0 0.7 0.5 0.2 0.5\n", encoding="utf-8")

    class _FakeDet:
        custom_yolo_model = object()
        yolo_model = None

        def __init__(self):
            self._calls = 0

        def detect_people(self, frame):
            self._calls += 1
            return [{"confidence": 0.9}] if self._calls == 1 else [{"confidence": 0.9}, {"confidence": 0.85}]

        def detect_faces(self, frame):
            return {"face_detected": True, "face_count": 1}

    split_report = ev.evaluate_person_test_split(_FakeDet(), tmp_path, max_images=10)
    assert split_report["skipped"] is False
    assert split_report["images_evaluated"] == 2
    assert split_report["yolo_person_image_recall"] == 1.0
    assert split_report["yolo_multi_person_recall"] == 1.0


def test_extend_exam_room_duration_and_broadcast():
    import asyncio
    from datetime import timedelta
    from unittest.mock import AsyncMock
    from api.rooms import extend_room_duration, _get_current_time
    from schemas.room import RoomExtendRequest

    now_dt = _get_current_time()
    future_end = now_dt + timedelta(minutes=45)
    expected_end = future_end + timedelta(minutes=15)

    fake_exam_room = {
        "room_id": 88,
        "room_code": "EXAM88",
        "room_type": "exam",
        "instructor_id": 9,
        "status": "in_progress",
        "duration_minutes": 60,
        "start_time": now_dt - timedelta(minutes=15),
        "end_time": future_end,
    }
    updated_room = {
        **fake_exam_room,
        "duration_minutes": 75,
        "end_time": expected_end,
    }
    captured = {}

    def _fake_update_room(room_id, **kwargs):
        captured["room_id"] = room_id
        captured["payload"] = kwargs
        return updated_room

    instructor = {"user_id": 9, "role": "instructor", "full_name": "Giảng viên A"}
    mock_broadcast = AsyncMock()

    with patch("api.rooms.get_room_by_id", return_value=fake_exam_room), \
         patch("api.rooms.update_room", side_effect=_fake_update_room), \
         patch("database.system_log_db.create_system_log"), \
         patch("api.rooms.manager.broadcast_json", mock_broadcast):
        res = asyncio.run(
            extend_room_duration(
                88,
                RoomExtendRequest(extend_minutes=15, reason="Sự cố mạng", notify=True),
                current_user=instructor,
            )
        )

    assert captured["room_id"] == 88
    assert captured["payload"]["duration_minutes"] == 75
    assert captured["payload"]["end_time"] == expected_end
    assert res["duration_minutes"] == 75
    mock_broadcast.assert_awaited_once()
    ws_payload = mock_broadcast.call_args.args[1]
    assert ws_payload["type"] == "room_extended"
    assert ws_payload["extend_minutes"] == 15
    assert ws_payload["duration_minutes"] == 75


def test_websocket_individual_announcement_validates_mssv():
    from unittest.mock import AsyncMock
    from fastapi.testclient import TestClient
    import main as backend_main

    personal_mock = AsyncMock()

    def _fake_resolve(room_id, candidate):
        raw = str(candidate or "").strip().upper()
        if room_id == 99 and raw in ("29211159451", "201"):
            return {
                "user_id": 201,
                "student_code": "29211159451",
                "full_name": "Lê Văn An",
            }
        return None

    client = TestClient(backend_main.app)
    with patch("services.session_manager.SessionManager.is_session_valid", return_value=True), \
         patch("services.session_manager.SessionManager.is_jti_revoked", return_value=False), \
         patch("services.session_manager.SessionManager.is_token_issued_before_revocation", return_value=False), \
         patch.object(backend_main, "decode_access_token", return_value={"user_id": 9, "role": "instructor"}), \
         patch(
             "core.permissions._fetch_auth_user_by_id",
             return_value={"user_id": 9, "role": "instructor", "is_active": True, "full_name": "Giảng viên"},
         ), \
         patch("core.permissions.verify_room_access"), \
         patch.object(backend_main, "resolve_student_in_room", side_effect=_fake_resolve), \
         patch.object(backend_main.manager, "send_personal_message", personal_mock):
        with client.websocket_connect("/ws/99/proctor_9?token=valid_tok") as ws:
            # 1. MSSV không tồn tại -> trả error và KHÔNG gửi đi
            ws.send_text(json.dumps({
                "type": "announcement",
                "target_type": "individual",
                "target_id": "INVALID_MSSV",
                "message": "Nhắc nhở",
            }))
            err_msg = json.loads(ws.receive_text())
            assert err_msg["type"] == "error"
            assert "Mã số sinh viên không hợp lệ" in err_msg["message"]
            assert personal_mock.await_count == 0

            # 2. MSSV hợp lệ -> gửi riêng tới đúng user_id (201) và chuẩn hóa target_id
            ws.send_text(json.dumps({
                "type": "announcement",
                "target_type": "individual",
                "target_id": "29211159451",
                "message": "Vui lòng nhìn thẳng camera",
            }))
            # Đồng bộ nhận ping/pong để đảm bảo server xử lý xong tin nhắn phía trên trước khi đóng WS
            ws.send_text(json.dumps({"type": "ping", "timestamp": 12345}))
            pong_msg = json.loads(ws.receive_text())
            assert pong_msg["type"] == "pong"

    assert personal_mock.await_count == 1
    sent_json, sent_room_id, sent_uid = personal_mock.call_args.args
    assert sent_room_id == 99
    assert sent_uid == "201"
    parsed_sent = json.loads(sent_json)
    assert parsed_sent["target_id"] == "29211159451"
    assert parsed_sent["target_user_id"] == "201"


def test_detector_drops_unknown_and_remote_and_applies_stricter_thresholds():
    from types import SimpleNamespace

    det = BackendDetector(enable_yolo=False)

    class _Scalar:
        def __init__(self, v):
            self._v = v

        def item(self):
            return self._v

    class _Xyxy:
        def __init__(self, coords):
            self._coords = coords

        def tolist(self):
            return self._coords

    class _FakeBox:
        def __init__(self, cls_id, conf, coords):
            self.cls = [_Scalar(cls_id)]
            self.conf = [_Scalar(conf)]
            self.xyxy = [_Xyxy(coords)]

    # 1. Custom model: từ chối nhãn lạ ngoài allow-list và lọc ngưỡng thấp của book/laptop/earphone
    class _FakeCustomYolo:
        names = {
            0: "person",
            1: "cell_phone",
            2: "earphone",
            3: "smartwatch",
            4: "book",
            5: "laptop",
            6: "unknown_object",
        }

        def predict(self, frame, **kwargs):
            return [SimpleNamespace(boxes=[
                _FakeBox(6, 0.85, [10, 10, 80, 80]),    # unknown class -> bị bỏ
                _FakeBox(4, 0.52, [20, 20, 140, 120]),  # book < 0.65 -> bị bỏ
                _FakeBox(5, 0.58, [30, 30, 160, 150]),  # laptop < 0.65 -> bị bỏ
                _FakeBox(2, 0.36, [40, 40, 90, 90]),    # earphone < 0.42 -> bị bỏ
                _FakeBox(2, 0.50, [50, 50, 100, 100]),  # earphone >= 0.42 -> giữ
                _FakeBox(1, 0.48, [120, 40, 190, 130]), # cell_phone >= 0.35 -> giữ
            ])]

    det.custom_yolo_model = _FakeCustomYolo()
    scene = _make_scene(120, 50, seed=21)
    objs = det.detect_prohibited_objects(scene)
    assert [o["class_name"] for o in objs] == ["earphone", "cell_phone"]

    # 2. COCO fallback: không còn bắt remote (65) hay book/laptop dưới ngưỡng 0.65
    det.custom_yolo_model = None

    class _FakeCocoObjects:
        names = {65: "remote", 73: "book", 67: "cell phone"}

        def predict(self, frame, **kwargs):
            all_b = [
                _FakeBox(65, 0.90, [10, 10, 90, 90]),
                _FakeBox(73, 0.55, [20, 20, 120, 120]),
                _FakeBox(67, 0.46, [150, 50, 220, 140]),
            ]
            cls_filter = kwargs.get("classes") or []
            return [SimpleNamespace(boxes=[b for b in all_b if b.cls[0].item() in cls_filter])]

    det.yolo_model = _FakeCocoObjects()
    coco_objs = det.detect_prohibited_objects(scene)
    assert [o["class_name"] for o in coco_objs] == ["cell phone"]


def test_freeze_frame_and_static_liveness_require_5_minutes():
    from tasks.ai_proctoring_tasks import analyze_frame, _LOCAL_SESSION_STATE

    _LOCAL_SESSION_STATE.clear()
    recorded = []

    def _res_frozen():
        return {
            "success": True,
            "face_detected": True,
            "face_count": 1,
            "looking_at_screen": True,
            "head_on_screen": True,
            "head_pose": {"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
            "gaze": {"gaze_direction": "center", "is_deviated": False},
            "liveness": {"ear": 0.28, "eyes_closed": False},
            "lighting": {"camera_status": "normal", "is_camera_off": False, "is_camera_covered": False},
            "detected_objects": [],
            "violations": [],
            "confidence_score": 0.95,
            "method": "mediapipe_facemesh",
            "dhash": "aaaaaaaaaaaaaaaa",
        }

    with patch("tasks.ai_proctoring_tasks._save_snapshot_image", return_value="/uploads/frozen.jpg"), \
         patch("tasks.ai_proctoring_tasks.create_snapshot"), \
         patch("tasks.ai_proctoring_tasks.create_violation", side_effect=lambda **k: recorded.append(k)), \
         patch("tasks.ai_proctoring_tasks.create_system_log"), \
         patch("tasks.ai_proctoring_tasks._get_redis_client", return_value=None):

        # Frame 0 (t=5000) thiết lập dhash; Frame 1 (t=5030) bắt đầu đếm frozen_frame_start=5030.0.
        # Tại 5329.0 (299s sau Frame 1, > 6 frames giống nhau) vẫn CHƯA được cảnh báo đóng băng/bất động.
        t = 5000.0
        for step in range(9):
            with patch("time.time", return_value=t), \
                 patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=_res_frozen()):
                analyze_frame(1, 10, 601, f"frz{step}", False, "periodic")
            t += 30.0
        with patch("time.time", return_value=5329.0), \
             patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=_res_frozen()):
            analyze_frame(1, 10, 601, "frz_299s", False, "periodic")
        assert recorded == []

        # Đạt mốc >= 300s liên tục (t=5331.0 -> 301s sau Frame 1) -> mới cảnh báo đóng băng màn hình / camera
        with patch("time.time", return_value=5331.0), \
             patch("tasks.ai_proctoring_tasks.proctor_detector.process_frame", return_value=_res_frozen()):
            analyze_frame(1, 10, 601, "frz_final", False, "periodic")

        assert any(v["violation_type"] == "suspicious_object" and "5 phút" in v["description"] for v in recorded)


def test_three_violations_lock_response_and_ai_broadcast():
    import asyncio
    from datetime import datetime
    from unittest.mock import AsyncMock
    from api.violations import log_violation, ingest_ai_violation_event
    from schemas.violation import ViolationCreateRequest, AIViolationHookRequest, ViolationResponse

    fake_sess = {"session_id": 500, "room_id": 16, "student_id": 201, "started_at": datetime.now()}
    fake_room = {"room_id": 16, "room_type": "exam", "instructor_id": 9}
    fake_created = {
        "violation_id": 999,
        "session_id": 500,
        "student_id": 201,
        "violation_type": "tab_switch",
        "severity": "high",
        "description": "Rời cửa sổ lần 3",
        "snapshot_url": None,
        "detected_at": datetime.now(),
        "is_reviewed": False,
        "review_status": "pending",
        "reviewed_by": None,
        "reviewed_at": None,
        "session_locked": True,
        "effective_violations": 3,
        "max_violations_allowed": 3,
    }
    broadcast_mock = AsyncMock()
    student = {"user_id": 201, "role": "student"}
    instructor = {"user_id": 9, "role": "instructor"}

    with patch("api.violations.get_session_by_id", return_value=fake_sess), \
         patch("api.violations.get_room_by_id", return_value=fake_room), \
         patch("api.violations.create_violation", return_value=fake_created), \
         patch("api.violations.manager.broadcast_json", broadcast_mock):
        raw_out = asyncio.run(
            log_violation(
                ViolationCreateRequest(session_id=500, violation_type="tab_switch", severity="high", description="Lần 3"),
                current_user=student,
            )
        )
        validated = ViolationResponse.model_validate(raw_out)
        assert validated.session_locked is True
        assert validated.effective_violations == 3
        assert validated.max_violations_allowed == 3
        assert any(call.args[1].get("type") == "session_locked" for call in broadcast_mock.call_args_list)

    broadcast_mock.reset_mock()
    ai_created = {**fake_created, "violation_type": "phone_detected"}
    with patch("api.violations.verify_room_access"), \
         patch("api.violations.create_violation", return_value=ai_created), \
         patch("api.violations.manager.broadcast_json", broadcast_mock):
        asyncio.run(
            ingest_ai_violation_event(
                AIViolationHookRequest(room_id=16, student_id=201, session_id=500, violation_type="phone_detected", severity="high"),
                current_user=instructor,
            )
        )
        assert any(call.args[1].get("type") == "session_locked" for call in broadcast_mock.call_args_list)
