"""
Oculide-v1: Script Đánh Giá & Tạo Tập Kiểm Thử Con Người / Khuôn Mặt (Colab & Local Ready)
==========================================================================================
Giải thích kiến trúc dự án:
- Lớp `person` (người nói chung trong khung hình): Được huấn luyện / đánh giá trực tiếp bằng YOLOv8
  cùng với 5 lớp vật thể cấm trong `prepare_exam_dataset.py` + `train_exam_yolo.py` (`0: person`).
- Các tác vụ sinh trắc học & hành vi con người còn lại trong `backend/ai_workers/detector.py` dùng
  các mô hình pre-trained chuyên dụng (KHÔNG train lại từ đầu như YOLO):
  1. YuNet (`face_detection_yunet_2023mar.onnx`) + MediaPipe FaceMesh (478 điểm mốc):
     Phát hiện khuôn mặt, đếm nhiều mặt, ước lượng hướng quay đầu (Pitch/Yaw/Roll), ánh mắt, nháy mắt.
  2. SFace (`face_recognition_sface_2021dec.onnx`):
     Trích xuất vector đặc trưng & đối chiếu 1:1 (`FACE_SIMILARITY_THRESHOLD = 0.36`).
  3. OpenCV Illumination & Laplacian:
     Phát hiện tắt camera, che toàn bộ/nửa camera, phòng quá tối hoặc bị lóa.

Script này giúp:
1. Tải & xuất tập kiểm thử đối chiếu khuôn mặt chuẩn quốc tế LFW (`fetch_lfw_pairs`, ảnh 250x250 màu)
   để đo Accuracy, Precision, Recall (TAR), F1, FAR, FRR cho YuNet + SFace + dải ngưỡng 0.25..0.55.
2. Tạo ảnh ghép 2 khuôn mặt (multi-face) và khung hình 1 khuôn mặt để kiểm thử `detect_faces` + `detect_people`.
3. Đánh giá khả năng phát hiện người (`person`) và khuôn mặt trên tập `dataset/images/test` của Open Images V7.
4. Kiểm thử chất lượng camera (tắt camera, che toàn phần, che nửa ống kính, lóa sáng, ánh sáng chuẩn).

Chạy nhanh trên Google Colab:
  !python scripts/evaluate_human_proctoring.py --lfw-pairs 200 --save-lfw-dir ./dataset/human_lfw_test --dataset-dir ./dataset
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from ai_workers.detector import AIProctorDetector, FACE_SIMILARITY_THRESHOLD  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("EvaluateHumanProctoring")

DEFAULT_THRESHOLDS: List[float] = [0.25, 0.30, 0.33, 0.36, 0.40, 0.45, 0.50, 0.55]


def _lfw_image_to_bgr(arr: np.ndarray) -> np.ndarray:
    """Chuyển ảnh RGB/Grayscale từ sklearn LFW (float [0,1] hoặc [0,255] / uint8) sang BGR uint8."""
    img = np.asarray(arr)
    if img.dtype.kind == "f" and float(np.max(img)) <= 1.0 + 1e-6:
        img = img * 255.0
    img_u8 = np.clip(img, 0, 255).astype(np.uint8)
    if img_u8.ndim == 2:
        return cv2.cvtColor(img_u8, cv2.COLOR_GRAY2BGR)
    if img_u8.shape[2] == 1:
        return cv2.cvtColor(img_u8[:, :, 0], cv2.COLOR_GRAY2BGR)
    return cv2.cvtColor(img_u8, cv2.COLOR_RGB2BGR)


def make_single_face_canvas(face_bgr: np.ndarray, width: int = 640, height: int = 480) -> np.ndarray:
    """Đặt 1 ảnh khuôn mặt vào giữa khung webcam 640x480 có nền trung tính rõ nét."""
    canvas = np.full((height, width, 3), (200, 200, 200), dtype=np.uint8)
    # Thêm vài đường viền nhẹ ở góc để đảm bảo bộ kiểm tra Laplacian không hiểu nhầm là ảnh mờ phẳng
    cv2.rectangle(canvas, (16, 16), (width - 16, height - 16), (170, 170, 170), 2)
    face_resized = cv2.resize(face_bgr, (240, 240), interpolation=cv2.INTER_LINEAR)
    x0 = (width - 240) // 2
    y0 = (height - 240) // 2
    canvas[y0 : y0 + 240, x0 : x0 + 240] = face_resized
    return canvas


def make_multi_face_composite(
    face_a_bgr: np.ndarray,
    face_b_bgr: np.ndarray,
    width: int = 640,
    height: int = 480,
) -> np.ndarray:
    """Ghép 2 khuôn mặt khác nhau cạnh nhau trên khung 640x480 để kiểm thử multi-face / multi-person."""
    canvas = np.full((height, width, 3), (205, 205, 205), dtype=np.uint8)
    cv2.rectangle(canvas, (16, 16), (width - 16, height - 16), (175, 175, 175), 2)
    a_resized = cv2.resize(face_a_bgr, (210, 210), interpolation=cv2.INTER_LINEAR)
    b_resized = cv2.resize(face_b_bgr, (210, 210), interpolation=cv2.INTER_LINEAR)
    y0 = (height - 210) // 2
    canvas[y0 : y0 + 210, 55:265] = a_resized
    canvas[y0 : y0 + 210, 375:585] = b_resized
    return canvas


def compute_binary_verification_metrics(
    y_true: Sequence[int],
    scores: Sequence[Optional[float]],
    threshold: float = FACE_SIMILARITY_THRESHOLD,
) -> Dict[str, Any]:
    """Tính TP/FP/TN/FN, Accuracy, Precision, Recall (TAR), F1, FAR, FRR cho đối chiếu khuôn mặt 1:1."""
    if len(y_true) != len(scores):
        raise ValueError("y_true và scores phải có cùng độ dài.")

    total_pairs = len(y_true)
    tp = fp = tn = fn = 0
    same_scores: List[float] = []
    diff_scores: List[float] = []

    for label, score in zip(y_true, scores):
        if score is None:
            continue
        lbl = 1 if int(label) == 1 else 0
        sc = float(score)
        if lbl == 1:
            same_scores.append(sc)
        else:
            diff_scores.append(sc)

        pred = 1 if sc >= threshold else 0
        if lbl == 1 and pred == 1:
            tp += 1
        elif lbl == 0 and pred == 1:
            fp += 1
        elif lbl == 0 and pred == 0:
            tn += 1
        else:
            fn += 1

    detected_pairs = tp + fp + tn + fn
    failed_pairs = total_pairs - detected_pairs
    detection_rate = detected_pairs / total_pairs if total_pairs > 0 else 0.0
    accuracy = (tp + tn) / detected_pairs if detected_pairs > 0 else 0.0
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    far = fp / (fp + tn) if (fp + tn) > 0 else 0.0
    frr = fn / (fn + tp) if (fn + tp) > 0 else 0.0

    return {
        "threshold": round(float(threshold), 4),
        "total_pairs": total_pairs,
        "detected_pairs": detected_pairs,
        "failed_pairs": failed_pairs,
        "detection_rate": round(detection_rate, 4),
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "accuracy": round(accuracy, 4),
        "precision": round(precision, 4),
        "recall_tar": round(recall, 4),
        "f1": round(f1, 4),
        "far": round(far, 4),
        "frr": round(frr, 4),
        "same_mean_score": round(float(np.mean(same_scores)), 4) if same_scores else None,
        "diff_mean_score": round(float(np.mean(diff_scores)), 4) if diff_scores else None,
    }


def sweep_thresholds(
    y_true: Sequence[int],
    scores: Sequence[Optional[float]],
    thresholds: Optional[Sequence[float]] = None,
) -> List[Dict[str, Any]]:
    """Quét dải ngưỡng cosine similarity để kiểm tra sự đánh đổi FAR/FRR quanh 0.36."""
    t_list = list(thresholds) if thresholds is not None else list(DEFAULT_THRESHOLDS)
    return [compute_binary_verification_metrics(y_true, scores, threshold=t) for t in t_list]


def load_lfw_face_pairs(
    max_pairs: int = 200,
    data_home: Optional[Path] = None,
    save_dir: Optional[Path] = None,
) -> Tuple[List[Tuple[np.ndarray, np.ndarray, int]], Optional[str]]:
    """
    Tải tập cặp ảnh khuôn mặt LFW (`subset='test'`, 250x250 RGB) và cân bằng 50% cùng người / 50% khác người.
    Nếu `save_dir` được truyền, lưu ảnh + pairs_manifest.csv để người dùng có thể tải về kiểm thử offline.
    """
    try:
        from sklearn.datasets import fetch_lfw_pairs
    except Exception as exc:
        return [], f"Thiếu scikit-learn để tải LFW ({exc}). Cài bằng: pip install scikit-learn"

    try:
        lfw = fetch_lfw_pairs(
            subset="test",
            data_home=str(data_home) if data_home is not None else None,
            slice_=(slice(0, 250), slice(0, 250)),
            resize=1.0,
            color=True,
            download_if_missing=True,
        )
    except Exception as exc:
        return [], f"Không thể tải tập LFW test pairs ({exc})"

    pairs_arr = lfw.pairs
    targets = lfw.target
    pos_indices = [int(i) for i, t in enumerate(targets) if int(t) == 1]
    neg_indices = [int(i) for i, t in enumerate(targets) if int(t) == 0]

    half = max(1, max_pairs // 2)
    selected_pos = pos_indices[:half]
    selected_neg = neg_indices[: max(1, max_pairs - len(selected_pos))]

    # Xen kẽ 1 cặp cùng người - 1 cặp khác người
    ordered_indices: List[int] = []
    for p_idx, n_idx in zip(selected_pos, selected_neg):
        ordered_indices.extend([p_idx, n_idx])
    if len(selected_pos) > len(selected_neg):
        ordered_indices.extend(selected_pos[len(selected_neg) :])
    elif len(selected_neg) > len(selected_pos):
        ordered_indices.extend(selected_neg[len(selected_pos) :])

    loaded: List[Tuple[np.ndarray, np.ndarray, int]] = []
    manifest_rows: List[List[Any]] = []
    if save_dir is not None:
        (save_dir / "same").mkdir(parents=True, exist_ok=True)
        (save_dir / "diff").mkdir(parents=True, exist_ok=True)

    for out_idx, raw_idx in enumerate(ordered_indices):
        img_a_bgr = _lfw_image_to_bgr(pairs_arr[raw_idx, 0])
        img_b_bgr = _lfw_image_to_bgr(pairs_arr[raw_idx, 1])
        label = 1 if int(targets[raw_idx]) == 1 else 0
        loaded.append((img_a_bgr, img_b_bgr, label))

        if save_dir is not None:
            sub = "same" if label == 1 else "diff"
            rel_a = f"{sub}/pair_{out_idx:04d}_a.jpg"
            rel_b = f"{sub}/pair_{out_idx:04d}_b.jpg"
            cv2.imwrite(str(save_dir / rel_a), img_a_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
            cv2.imwrite(str(save_dir / rel_b), img_b_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
            manifest_rows.append([out_idx, label, sub, rel_a, rel_b])

    if save_dir is not None:
        with (save_dir / "pairs_manifest.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["pair_id", "label", "label_name", "img_a", "img_b"])
            writer.writerows(manifest_rows)
        logger.info("Đã xuất %d cặp ảnh LFW tại: %s", len(loaded), save_dir)

    return loaded, None


def evaluate_lfw_and_multiface(
    detector: AIProctorDetector,
    pairs: List[Tuple[np.ndarray, np.ndarray, int]],
    threshold: float = FACE_SIMILARITY_THRESHOLD,
    max_multiface: int = 25,
) -> Dict[str, Any]:
    """Đánh giá YuNet + SFace 1:1 trên LFW và kiểm thử đa khuôn mặt / đa người trên ảnh ghép 2 người."""
    y_true: List[int] = []
    scores: List[Optional[float]] = []
    failure_reasons: Counter = Counter()
    embed_latencies_ms: List[float] = []
    single_faces_pool: List[np.ndarray] = []
    neg_pairs_pool: List[Tuple[np.ndarray, np.ndarray]] = []

    for img_a, img_b, label in pairs:
        y_true.append(label)
        t0 = time.perf_counter()
        res_a = detector.extract_face_embedding(img_a, min_face_size=40, min_score=0.72)
        res_b = detector.extract_face_embedding(img_b, min_face_size=40, min_score=0.72)
        embed_latencies_ms.append((time.perf_counter() - t0) * 500.0)  # trung bình mỗi ảnh

        if not res_a.get("ok"):
            failure_reasons[str(res_a.get("reason") or "unknown")] += 1
        if not res_b.get("ok"):
            failure_reasons[str(res_b.get("reason") or "unknown")] += 1

        if res_a.get("ok") and res_b.get("ok"):
            sim = AIProctorDetector.compare_face_embeddings(res_a.get("embedding"), res_b.get("embedding"))
            scores.append(sim)
            if len(single_faces_pool) < max_multiface:
                single_faces_pool.append(img_a)
            if label == 0 and len(neg_pairs_pool) < max_multiface:
                neg_pairs_pool.append((img_a, img_b))
        else:
            scores.append(None)

    metrics_at_prod = compute_binary_verification_metrics(y_true, scores, threshold=threshold)
    threshold_curve = sweep_thresholds(y_true, scores)

    # Kiểm thử 1 mặt vs ghép 2 mặt
    single_face_ok = 0
    for face_img in single_faces_pool:
        canvas1 = make_single_face_canvas(face_img)
        res1 = detector.detect_faces(canvas1)
        if res1.get("face_detected") and res1.get("face_count", 0) == 1:
            single_face_ok += 1

    multi_face_ok = 0
    multi_people_yolo_ok = 0
    has_yolo = (detector.custom_yolo_model is not None) or (detector.yolo_model is not None)
    for face_a, face_b in neg_pairs_pool:
        canvas2 = make_multi_face_composite(face_a, face_b)
        res2 = detector.detect_faces(canvas2)
        if res2.get("face_count", 0) >= 2:
            multi_face_ok += 1
        if has_yolo and len(detector.detect_people(canvas2)) >= 2:
            multi_people_yolo_ok += 1

    return {
        "lfw_1to1_verification": {
            "production_threshold": threshold,
            "metrics": metrics_at_prod,
            "failure_reasons": dict(failure_reasons),
            "mean_embed_latency_ms_per_face": round(float(np.mean(embed_latencies_ms)), 2) if embed_latencies_ms else None,
            "threshold_sweep": threshold_curve,
        },
        "single_vs_multi_face_composite": {
            "single_face_tested": len(single_faces_pool),
            "single_face_exact_1_rate": round(single_face_ok / len(single_faces_pool), 4) if single_faces_pool else None,
            "multi_face_tested": len(neg_pairs_pool),
            "multi_face_detected_rate": round(multi_face_ok / len(neg_pairs_pool), 4) if neg_pairs_pool else None,
            "multi_people_yolo_rate": round(multi_people_yolo_ok / len(neg_pairs_pool), 4) if (neg_pairs_pool and has_yolo) else None,
        },
    }


def build_camera_quality_cases() -> List[Tuple[str, np.ndarray, Dict[str, Any]]]:
    """Tạo bộ mẫu tổng hợp kiểm thử tắt camera, che camera toàn phần, che nửa camera, lóa sáng và ánh sáng chuẩn."""
    h, w = 480, 640

    # 1. Tắt camera (đen kịt)
    black = np.zeros((h, w, 3), dtype=np.uint8)

    # 2. Che ống kính toàn phần (ngón tay / giấy phẳng mờ đều, std < 11.5 và lap < 18)
    covered_patch = np.full((h, w, 3), (125, 138, 160), dtype=np.uint8)
    covered_blur = cv2.GaussianBlur(covered_patch, (31, 31), 0)

    # 3. Che một nửa ống kính (nửa trái đen/phẳng tuyệt đối, nửa phải chi tiết rõ nét, không chạm biên w//2)
    half_covered = np.zeros((h, w, 3), dtype=np.uint8)
    for x in range(w // 2 + 12, w - 12, 24):
        cv2.rectangle(half_covered, (x, 20), (min(w - 1, x + 12), h - 20), (190, 190, 190), -1)
    for y in range(20, h - 20, 24):
        cv2.line(half_covered, (w // 2 + 12, y), (w - 1, y), (70, 70, 70), 2)

    # 4. Cháy sáng / lóa gắt có biên cạnh (mean_brightness > 230, not is_uniform_covered)
    overexposed = np.full((h, w, 3), 252, dtype=np.uint8)
    for x in range(40, w - 40, 80):
        cv2.rectangle(overexposed, (x, 60), (x + 25, h - 60), (165, 165, 165), -1)

    # 5. Ánh sáng phòng thi chuẩn có chi tiết rõ nét
    normal = np.full((h, w, 3), (135, 135, 135), dtype=np.uint8)
    for x in range(40, w - 40, 48):
        for y in range(40, h - 40, 48):
            color = (75, 75, 75) if ((x // 48 + y // 48) % 2 == 0) else (195, 195, 195)
            cv2.rectangle(normal, (x, y), (x + 36, y + 36), color, -1)

    return [
        ("camera_off_black", black, {"camera_status": "off", "is_camera_off": True, "is_camera_covered": True}),
        ("camera_covered_uniform", covered_blur, {"camera_status": "covered", "is_camera_off": False, "is_camera_covered": True}),
        ("camera_partial_half_covered", half_covered, {"camera_status": "covered", "is_camera_covered": True, "is_partial_covered": True}),
        ("camera_overexposed_glare", overexposed, {"camera_status": "overexposed", "is_overexposed": True}),
        ("camera_normal_clean", normal, {"camera_status": "normal", "lighting_ok": True, "is_camera_covered": False}),
    ]


def evaluate_camera_quality() -> Dict[str, Any]:
    """Chạy kiểm thử chất lượng camera qua `AIProctorDetector.check_illumination_and_quality`."""
    cases = build_camera_quality_cases()
    results: Dict[str, Any] = {}
    passed = 0
    for name, frame, expected in cases:
        actual = AIProctorDetector.check_illumination_and_quality(frame)
        ok = all(actual.get(k) == v for k, v in expected.items())
        if ok:
            passed += 1
        results[name] = {
            "passed": ok,
            "expected": expected,
            "actual": actual,
        }
    return {
        "total_cases": len(cases),
        "passed_cases": passed,
        "all_passed": passed == len(cases),
        "cases": results,
    }


def evaluate_person_test_split(
    detector: AIProctorDetector,
    dataset_dir: Path,
    max_images: int = 80,
) -> Dict[str, Any]:
    """Đánh giá detect_people (YOLO person) và detect_faces (YuNet/MediaPipe) trên ảnh chứa lớp 0 (person) trong tập test."""
    images_dir = dataset_dir / "images" / "test"
    labels_dir = dataset_dir / "labels" / "test"
    if not images_dir.exists() or not labels_dir.exists():
        return {"skipped": True, "reason": f"Chưa có {images_dir} hoặc {labels_dir}"}

    person_samples: List[Tuple[Path, int]] = []
    for img_path in sorted(images_dir.glob("*.jpg")):
        lbl_path = labels_dir / f"{img_path.stem}.txt"
        if not lbl_path.exists():
            continue
        gt_person_boxes = 0
        for line in lbl_path.read_text(encoding="utf-8").splitlines():
            parts = line.strip().split()
            if parts and parts[0] == "0":
                gt_person_boxes += 1
        if gt_person_boxes > 0:
            person_samples.append((img_path, gt_person_boxes))
        if len(person_samples) >= max_images:
            break

    if not person_samples:
        return {"skipped": True, "reason": "Không tìm thấy ảnh test nào có nhãn class 0 (person)."}

    has_yolo = (detector.custom_yolo_model is not None) or (detector.yolo_model is not None)
    yolo_hit_any = 0
    gt_multi_count = 0
    yolo_hit_multi = 0
    face_hit_any = 0
    people_latencies_ms: List[float] = []
    face_latencies_ms: List[float] = []

    for img_path, gt_count in person_samples:
        frame = cv2.imread(str(img_path))
        if frame is None:
            continue

        if has_yolo:
            t0 = time.perf_counter()
            people = detector.detect_people(frame)
            people_latencies_ms.append((time.perf_counter() - t0) * 1000.0)
            if len(people) >= 1:
                yolo_hit_any += 1
            if gt_count >= 2:
                gt_multi_count += 1
                if len(people) >= 2:
                    yolo_hit_multi += 1

        t1 = time.perf_counter()
        face_res = detector.detect_faces(frame)
        face_latencies_ms.append((time.perf_counter() - t1) * 1000.0)
        if face_res.get("face_detected"):
            face_hit_any += 1

    evaluated = len(face_latencies_ms)
    return {
        "skipped": False,
        "images_evaluated": evaluated,
        "yolo_available": has_yolo,
        "yolo_person_image_recall": round(yolo_hit_any / evaluated, 4) if (has_yolo and evaluated) else None,
        "gt_multi_person_images": gt_multi_count,
        "yolo_multi_person_recall": round(yolo_hit_multi / gt_multi_count, 4) if (has_yolo and gt_multi_count) else None,
        "face_detected_rate_on_person_imgs": round(face_hit_any / evaluated, 4) if evaluated else None,
        "mean_detect_people_ms": round(float(np.mean(people_latencies_ms)), 2) if people_latencies_ms else None,
        "mean_detect_faces_ms": round(float(np.mean(face_latencies_ms)), 2) if face_latencies_ms else None,
    }


def run_evaluation(args: argparse.Namespace) -> Dict[str, Any]:
    """Điều phối đánh giá toàn bộ nhánh con người / khuôn mặt của Oculide-v1."""
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    detector = AIProctorDetector(
        yolo_model_name=args.yolo_model,
        enable_yolo=not args.no_yolo,
        custom_yolo_model_name=args.custom_yolo,
    )

    logger.info("=== 1. Kiểm thử chất lượng camera (Tắt / Che / Lóa / Chuẩn) ===")
    cam_summary = evaluate_camera_quality()
    logger.info("Camera sanity checks: %d/%d đạt", cam_summary["passed_cases"], cam_summary["total_cases"])

    logger.info("=== 2. Kiểm thử lớp `person` & khuôn mặt trên tập test Open Images ===")
    person_summary = evaluate_person_test_split(
        detector=detector,
        dataset_dir=Path(args.dataset_dir).resolve(),
        max_images=args.max_person_images,
    )
    if person_summary.get("skipped"):
        logger.info("Bỏ qua person test split: %s", person_summary.get("reason"))
    else:
        logger.info(
            "Open Images Person Test (%d ảnh): YOLO person recall=%.4f | Multi-person recall=%s | Face detected=%.4f",
            person_summary["images_evaluated"],
            person_summary["yolo_person_image_recall"] or 0.0,
            person_summary["yolo_multi_person_recall"],
            person_summary["face_detected_rate_on_person_imgs"] or 0.0,
        )

    lfw_summary: Dict[str, Any] = {"skipped": True}
    if not args.skip_lfw:
        logger.info("=== 3. Kiểm thử xác thực khuôn mặt 1:1 YuNet + SFace trên LFW (%d cặp) ===", args.lfw_pairs)
        save_lfw_path = Path(args.save_lfw_dir).resolve() if args.save_lfw_dir else None
        data_home = output_dir / "lfw_cache"
        pairs, err = load_lfw_face_pairs(
            max_pairs=args.lfw_pairs,
            data_home=data_home,
            save_dir=save_lfw_path,
        )
        if err:
            logger.warning("Không chạy được LFW benchmark: %s", err)
            lfw_summary = {"skipped": True, "reason": err}
        else:
            lfw_summary = evaluate_lfw_and_multiface(
                detector=detector,
                pairs=pairs,
                threshold=args.threshold,
                max_multiface=args.max_multiface,
            )
            lfw_summary["skipped"] = False
            m = lfw_summary["lfw_1to1_verification"]["metrics"]
            mf = lfw_summary["single_vs_multi_face_composite"]
            logger.info(
                "LFW 1:1 (thresh=%.2f): DetRate=%.4f | Acc=%.4f | F1=%.4f | FAR=%.4f | FRR=%.4f",
                args.threshold,
                m["detection_rate"],
                m["accuracy"],
                m["f1"],
                m["far"],
                m["frr"],
            )
            logger.info(
                "Single vs Multi-face composite: Single1Rate=%s | MultiFaceRate=%s | MultiYoloRate=%s",
                mf["single_face_exact_1_rate"],
                mf["multi_face_detected_rate"],
                mf["multi_people_yolo_rate"],
            )

    summary = {
        "models_loaded": {
            "yunet": detector.yunet_detector is not None,
            "sface": detector.sface_recognizer is not None,
            "mediapipe_facemesh": detector.face_mesh is not None,
            "yolo_coco": detector.yolo_model is not None,
            "yolo_custom": detector.custom_yolo_model is not None,
        },
        "camera_quality_sanity": cam_summary,
        "openimages_person_test": person_summary,
        "lfw_human_verification": lfw_summary,
    }

    out_file = output_dir / "human_evaluation_summary.json"
    out_file.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    logger.info("Đã lưu báo cáo đánh giá con người / khuôn mặt tại: %s", out_file)
    return summary


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Đánh giá toàn diện nhánh nhận diện con người, khuôn mặt 1:1, đa người và camera của Oculide-v1"
    )
    parser.add_argument("--dataset-dir", type=str, default="./dataset", help="Thư mục dataset YOLO (chứa images/test)")
    parser.add_argument("--output-dir", type=str, default="./oculide_human_eval", help="Thư mục xuất báo cáo JSON & cache")
    parser.add_argument("--custom-yolo", type=str, default="best.pt", help="Đường dẫn hoặc tên tệp trọng số best.pt")
    parser.add_argument("--yolo-model", type=str, default="yolov8n.pt", help="Mô hình YOLO mặc định fallback")
    parser.add_argument("--no-yolo", action="store_true", help="Chỉ test YuNet/SFace/MediaPipe/OpenCV, không nạp YOLO")
    parser.add_argument("--lfw-pairs", type=int, default=200, help="Số cặp ảnh LFW (mặc định 200: 100 cùng người + 100 khác người)")
    parser.add_argument("--threshold", type=float, default=FACE_SIMILARITY_THRESHOLD, help="Ngưỡng cosine SFace (mặc định 0.36)")
    parser.add_argument("--max-multiface", type=int, default=25, help="Số ảnh ghép 2 mặt kiểm thử multi-face")
    parser.add_argument("--max-person-images", type=int, default=80, help="Số ảnh tập test Open Images có nhãn person tối đa để đo")
    parser.add_argument("--save-lfw-dir", type=str, default="", help="Nếu truyền, lưu cặp ảnh LFW ra thư mục này kèm pairs_manifest.csv")
    parser.add_argument("--skip-lfw", action="store_true", help="Bỏ qua bước tải/đánh giá LFW")
    return parser


def main() -> None:
    parser = build_arg_parser()
    args = parser.parse_args()
    run_evaluation(args)


if __name__ == "__main__":
    main()
