"""
Oculide-v1: Script Huấn Luyện & Đánh Giá Mô Hình YOLOv8 Cho Phòng Thi (Google Colab Ready)
========================================================================================
Mục tiêu:
1. Tự động chuẩn bị tập dữ liệu chuẩn YOLO (train / val / test) từ Open Images V7
   cho 6 lớp giám sát phòng thi của Oculide:
     0: person      (Con người - tương thích detect_people / đa người)
     1: cell_phone  (Điện thoại di động)
     2: earphone    (Tai nghe có dây / Bluetooth / AirPods)
     3: smartwatch  (Đồng hồ thông minh)
     4: book        (Sách, tài liệu)
     5: laptop      (Laptop / Màn hình phụ)
2. Đánh giá mô hình baseline hiện có của dự án (`backend/ai_workers/models/yolov8n.pt` COCO)
   trên tập `test` để đo lường thực nghiệm trước huấn luyện.
3. Huấn luyện Transfer Learning (`best.pt`), đánh giá lại trên tập `val` & `test`,
   so sánh Trước vs Sau và xuất ONNX.

Chạy nhanh trên Google Colab (GPU Tesla T4 miễn phí):
  !pip install -q ultralytics requests pillow pyyaml
  !python train_exam_yolo.py --epochs 50 --batch 16 --imgsz 640
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import yaml
except ImportError:
    yaml = None  # type: ignore[assignment]

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from prepare_exam_dataset import (
    EXAM_CLASSES,
    create_exam_dataset_yaml,
    export_dataset_zip,
    prepare_openimages_dataset,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("OculideYOLOTrainer")

# Ánh xạ các lớp COCO mà backend/ai_workers/detector.py đang dùng sang 6 lớp mục tiêu của Oculide
COCO_TO_OCULIDE_MAP: Dict[int, int] = {
    0: 0,   # person -> person (detect_people)
    67: 1,  # cell phone -> cell_phone
    65: 1,  # remote -> cell_phone (detector hiện tại nhóm chung nghi vấn điện thoại)
    73: 4,  # book -> book
    63: 5,  # laptop -> laptop
    62: 5,  # tv/monitor -> laptop (thiết bị hiển thị phụ)
}


def resolve_default_base_model(model_arg: str) -> str:
    """Ưu tiên nạp trọng số yolov8n.pt có sẵn trong backend/ai_workers/models/ nếu tồn tại."""
    if model_arg != "yolov8n.pt":
        return model_arg
    repo_model = PROJECT_ROOT / "backend" / "ai_workers" / "models" / "yolov8n.pt"
    if repo_model.exists():
        return str(repo_model)
    return "yolov8n.pt"


def _dataset_has_images(dataset_dir: Path, split: str = "train") -> bool:
    img_dir = dataset_dir / "images" / split
    if not img_dir.exists():
        return False
    return any(p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp") for p in img_dir.iterdir())


def _compute_iou_xyxy(box_a: List[float], box_b: List[float]) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 0.0 else 0.0


def evaluate_model_on_test_split(
    model_path: str,
    data_yaml: Path,
    split: str = "test",
    conf_thres: float = 0.30,
    iou_thres: float = 0.50,
    is_coco_baseline: bool = False,
    imgsz: int = 640,
) -> Dict[str, Any]:
    """
    Đánh giá nhất quán theo từng lớp (Precision, Recall, F1 tại IoU >= 0.50) trên tập kiểm thử.
    Hỗ trợ đánh giá cả trọng số COCO baseline hiện tại (yolov8n.pt) lẫn trọng số fine-tune (best.pt).
    """
    if yaml is None:
        raise RuntimeError("Thiếu thư viện PyYAML. Hãy cài đặt: pip install pyyaml")
    from PIL import Image
    from ultralytics import YOLO

    cfg = yaml.safe_load(data_yaml.read_text(encoding="utf-8"))
    root_dir = Path(cfg.get("path") or data_yaml.parent)
    if not root_dir.is_absolute():
        root_dir = (data_yaml.parent / root_dir).resolve()
    rel_images = cfg.get(split) or f"images/{split}"
    images_dir = (root_dir / rel_images).resolve()
    labels_dir = Path(str(images_dir).replace(f"{os.sep}images{os.sep}", f"{os.sep}labels{os.sep}"))
    if not labels_dir.exists():
        labels_dir = root_dir / "labels" / split

    image_files = sorted(
        p for p in images_dir.iterdir()
        if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
    ) if images_dir.exists() else []

    if not image_files:
        logger.warning("Không tìm thấy ảnh trong split '%s' tại %s", split, images_dir)
        return {"split": split, "total_images": 0, "per_class": {}, "macro_f1": 0.0}

    model = YOLO(model_path)
    tp = defaultdict(int)
    fp = defaultdict(int)
    fn = defaultdict(int)
    gt_counts = defaultdict(int)

    predict_kwargs: Dict[str, Any] = {
        "conf": conf_thres,
        "imgsz": imgsz,
        "verbose": False,
    }
    if is_coco_baseline:
        predict_kwargs["classes"] = list(COCO_TO_OCULIDE_MAP.keys())

    logger.info(
        "Đang chấm đánh giá '%s' (%s) trên %d ảnh ở split '%s'...",
        model_path,
        "COCO baseline" if is_coco_baseline else "Oculide 5-class",
        len(image_files),
        split,
    )

    for img_path in image_files:
        with Image.open(img_path) as im:
            w, h = im.size

        gt_by_cls: Dict[int, List[List[float]]] = defaultdict(list)
        lbl_path = labels_dir / f"{img_path.stem}.txt"
        if lbl_path.exists():
            for line in lbl_path.read_text(encoding="utf-8").splitlines():
                parts = line.strip().split()
                if len(parts) < 5:
                    continue
                cid = int(float(parts[0]))
                xc, yc, bw, bh = [float(x) for x in parts[1:5]]
                gt_by_cls[cid].append([
                    (xc - bw / 2.0) * w,
                    (yc - bh / 2.0) * h,
                    (xc + bw / 2.0) * w,
                    (yc + bh / 2.0) * h,
                ])
                gt_counts[cid] += 1

        preds_by_cls: Dict[int, List[Tuple[float, List[float]]]] = defaultdict(list)
        results = model.predict(str(img_path), **predict_kwargs)
        for r in results:
            for box in r.boxes:
                raw_cid = int(box.cls[0].item())
                mapped_cid = COCO_TO_OCULIDE_MAP.get(raw_cid) if is_coco_baseline else raw_cid
                if mapped_cid is None or mapped_cid not in range(len(EXAM_CLASSES)):
                    continue
                conf = float(box.conf[0].item())
                xyxy = [float(v) for v in box.xyxy[0].tolist()]
                preds_by_cls[mapped_cid].append((conf, xyxy))

        for cid in range(len(EXAM_CLASSES)):
            gts = gt_by_cls.get(cid, [])
            preds = sorted(preds_by_cls.get(cid, []), key=lambda x: x[0], reverse=True)
            matched_gt = set()
            for _, pbox in preds:
                best_iou = 0.0
                best_idx = -1
                for gi, gbox in enumerate(gts):
                    if gi in matched_gt:
                        continue
                    iou = _compute_iou_xyxy(pbox, gbox)
                    if iou > best_iou:
                        best_iou = iou
                        best_idx = gi
                if best_iou >= iou_thres and best_idx >= 0:
                    matched_gt.add(best_idx)
                    tp[cid] += 1
                else:
                    fp[cid] += 1
            fn[cid] += len(gts) - len(matched_gt)

    per_class: Dict[str, Dict[str, Any]] = {}
    f1_vals: List[float] = []
    for cid, cname in enumerate(EXAM_CLASSES):
        c_tp, c_fp, c_fn = tp[cid], fp[cid], fn[cid]
        prec = c_tp / (c_tp + c_fp) if (c_tp + c_fp) > 0 else 0.0
        rec = c_tp / (c_tp + c_fn) if (c_tp + c_fn) > 0 else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        f1_vals.append(f1)
        per_class[cname] = {
            "gt_boxes": gt_counts[cid],
            "tp": c_tp,
            "fp": c_fp,
            "fn": c_fn,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
            "supported_in_model": (not is_coco_baseline) or (cid in (0, 1, 4, 5)),
        }

    total_tp = sum(tp.values())
    total_fp = sum(fp.values())
    total_fn = sum(fn.values())
    micro_p = total_tp / (total_tp + total_fp) if (total_tp + total_fp) > 0 else 0.0
    micro_r = total_tp / (total_tp + total_fn) if (total_tp + total_fn) > 0 else 0.0
    micro_f1 = (2 * micro_p * micro_r / (micro_p + micro_r)) if (micro_p + micro_r) > 0 else 0.0

    return {
        "model": str(model_path),
        "mode": "coco_baseline" if is_coco_baseline else "custom_6class",
        "split": split,
        "conf_threshold": conf_thres,
        "iou_threshold": iou_thres,
        "total_images": len(image_files),
        "micro_precision": round(micro_p, 4),
        "micro_recall": round(micro_r, 4),
        "micro_f1": round(micro_f1, 4),
        "macro_f1": round(sum(f1_vals) / len(f1_vals), 4) if f1_vals else 0.0,
        "per_class": per_class,
    }


def _print_eval_table(title: str, eval_res: Dict[str, Any]) -> None:
    logger.info("=== %s (split=%s, images=%d) ===", title, eval_res.get("split"), eval_res.get("total_images", 0))
    logger.info(
        "Micro P=%.4f | R=%.4f | F1=%.4f | Macro F1=%.4f",
        eval_res.get("micro_precision", 0.0),
        eval_res.get("micro_recall", 0.0),
        eval_res.get("micro_f1", 0.0),
        eval_res.get("macro_f1", 0.0),
    )
    for cname, stats in eval_res.get("per_class", {}).items():
        note = "" if stats.get("supported_in_model", True) else " [Khong co trong COCO]"
        logger.info(
            "  - %-11s | GT=%4d | TP=%4d FP=%4d FN=%4d | P=%.4f R=%.4f F1=%.4f%s",
            cname,
            stats["gt_boxes"],
            stats["tp"],
            stats["fp"],
            stats["fn"],
            stats["precision"],
            stats["recall"],
            stats["f1"],
            note,
        )


def train_model(
    data_yaml: str = "exam_dataset.yaml",
    base_model: str = "yolov8n.pt",
    epochs: int = 50,
    imgsz: int = 640,
    batch_size: int = 16,
    project_name: str = "oculide_exam_model",
    export_onnx: bool = True,
    eval_baseline: bool = True,
    evaluate_only: bool = False,
) -> Dict[str, Any]:
    try:
        from ultralytics import YOLO
    except ImportError:
        logger.error("Thư viện 'ultralytics' chưa được cài đặt. Hãy chạy: pip install ultralytics")
        return {}

    resolved_model = resolve_default_base_model(base_model)
    yaml_path = Path(data_yaml).resolve()
    summary: Dict[str, Any] = {
        "data_yaml": str(yaml_path),
        "base_model": resolved_model,
    }

    if eval_baseline:
        is_coco = Path(resolved_model).name.startswith("yolov8")
        baseline_eval = evaluate_model_on_test_split(
            model_path=resolved_model,
            data_yaml=yaml_path,
            split="test",
            is_coco_baseline=is_coco,
            imgsz=imgsz,
        )
        _print_eval_table("BASELINE HIỆN CÓ (Trước khi Fine-tune)", baseline_eval)
        summary["baseline_test_eval"] = baseline_eval

    if evaluate_only:
        out_dir = Path(project_name)
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "evaluation_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
        return summary

    out_dir = Path(project_name).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    logger.info("Bắt đầu huấn luyện mô hình dựa trên: %s", resolved_model)
    logger.info("Cấu hình: Epochs=%d, ImageSize=%d, BatchSize=%d", epochs, imgsz, batch_size)

    model = YOLO(resolved_model)
    model.train(
        data=str(yaml_path),
        epochs=epochs,
        imgsz=imgsz,
        batch=batch_size,
        patience=15,
        save=True,
        save_period=10,
        project=str(out_dir),
        name="train_run",
        exist_ok=True,
        verbose=True,
        optimizer="AdamW",
        lr0=0.001,
        lrf=0.01,
        dropout=0.1,
    )
    logger.info("Huấn luyện hoàn tất!")

    val_metrics = model.val(data=str(yaml_path), split="val")
    summary["finetuned_val_ultralytics"] = {
        "map50": round(float(val_metrics.box.map50), 4),
        "map50_95": round(float(val_metrics.box.map), 4),
    }
    logger.info("Kết quả Val  -> mAP50: %.4f | mAP50-95: %.4f", val_metrics.box.map50, val_metrics.box.map)

    test_metrics = model.val(data=str(yaml_path), split="test")
    summary["finetuned_test_ultralytics"] = {
        "map50": round(float(test_metrics.box.map50), 4),
        "map50_95": round(float(test_metrics.box.map), 4),
    }
    logger.info("Kết quả Test -> mAP50: %.4f | mAP50-95: %.4f", test_metrics.box.map50, test_metrics.box.map)

    trainer_save_dir = getattr(getattr(model, "trainer", None), "save_dir", None)
    candidates = [
        (Path(trainer_save_dir) / "weights" / "best.pt") if trainer_save_dir else None,
        out_dir / "train_run" / "weights" / "best.pt",
        out_dir / "train_run" / "weights" / "last.pt",
    ]
    best_pt_path = next((p for p in candidates if p is not None and p.exists()), out_dir / "train_run" / "weights" / "best.pt")
    canonical_best = out_dir / "train_run" / "weights" / "best.pt"
    if best_pt_path.exists() and best_pt_path.resolve() != canonical_best.resolve():
        import shutil
        canonical_best.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(best_pt_path, canonical_best)
        best_pt_path = canonical_best
    if best_pt_path.exists():
        after_eval = evaluate_model_on_test_split(
            model_path=str(best_pt_path),
            data_yaml=yaml_path,
            split="test",
            is_coco_baseline=False,
            imgsz=imgsz,
        )
        _print_eval_table("SAU HUẤN LUYỆN (best.pt trên tập Test)", after_eval)
        summary["finetuned_test_eval"] = after_eval
        summary["best_weights"] = str(best_pt_path.resolve())

    if export_onnx:
        logger.info("Đang xuất mô hình sang định dạng ONNX...")
        best_model = YOLO(str(best_pt_path)) if best_pt_path.exists() else model
        onnx_path = best_model.export(format="onnx", dynamic=False, simplify=True)
        summary["onnx_path"] = str(onnx_path)
        logger.info("Mô hình ONNX đã xuất tại: %s", onnx_path)

    summary_file = out_dir / "evaluation_summary.json"
    summary_file.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    logger.info("Trọng số tối ưu nhất được lưu tại: %s", best_pt_path)
    logger.info("Báo cáo đánh giá chi tiết: %s", summary_file)
    logger.info("Hãy copy file 'best.pt' về: backend/ai_workers/models/best.pt trong dự án Oculide-v1.")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Oculide YOLOv8 Dataset Preparation, Evaluation & Training Script")
    parser.add_argument("--data", type=str, default="exam_dataset.yaml", help="Đường dẫn file data.yaml")
    parser.add_argument("--dataset-dir", type=str, default="./dataset", help="Thư mục gốc chứa images/labels")
    parser.add_argument("--model", type=str, default="yolov8n.pt", help="Trọng số gốc (mặc định dùng backend/ai_workers/models/yolov8n.pt nếu có)")
    parser.add_argument("--epochs", type=int, default=50, help="Số lượt huấn luyện (Epochs)")
    parser.add_argument("--batch", type=int, default=16, help="Kích thước batch")
    parser.add_argument("--imgsz", type=int, default=640, help="Kích thước ảnh")
    parser.add_argument("--create-yaml", action="store_true", help="Chỉ tạo file YAML cấu hình mà không tải ảnh nếu đã có dataset")
    parser.add_argument("--prepare-dataset", action="store_true", help="Chủ động tải và dựng lại bộ train/val/test từ Open Images V7")
    parser.add_argument("--fast-mode", action="store_true", help="Chế độ tải nhanh (~90MB CSV từ Open Images validation+test)")
    parser.add_argument("--train-per-class", type=int, default=200, help="Số ảnh/lớp cho tập train")
    parser.add_argument("--val-per-class", type=int, default=60, help="Số ảnh/lớp cho tập val")
    parser.add_argument("--test-per-class", type=int, default=60, help="Số ảnh/lớp cho tập test")
    parser.add_argument("--workers", type=int, default=16, help="Số luồng tải ảnh song song")
    parser.add_argument("--skip-baseline-eval", action="store_true", help="Bỏ qua bước chấm baseline yolov8n.pt trước huấn luyện")
    parser.add_argument("--evaluate-only", action="store_true", help="Chỉ chuẩn bị tập kiểm thử và đánh giá mô hình hiện có, không huấn luyện")
    parser.add_argument("--no-onnx", action="store_true", help="Không xuất file ONNX sau huấn luyện")
    parser.add_argument("--export-dataset-zip", type=str, default="", help="Nén tập dữ liệu ra file .zip (VD: oculide_dataset.zip)")

    args = parser.parse_args()
    dataset_root = Path(args.dataset_dir)

    if args.prepare_dataset or (not args.create_yaml and not _dataset_has_images(dataset_root, "train")):
        prepare_openimages_dataset(
            output_dir=dataset_root,
            yaml_path=args.data,
            train_per_class=args.train_per_class,
            val_per_class=args.val_per_class,
            test_per_class=args.test_per_class,
            workers=args.workers,
            fast_mode=args.fast_mode,
        )
    elif args.create_yaml or not Path(args.data).exists():
        create_exam_dataset_yaml(yaml_path=args.data, dataset_root=dataset_root)

    if args.export_dataset_zip:
        export_dataset_zip(dataset_root, args.export_dataset_zip)

    train_model(
        data_yaml=args.data,
        base_model=args.model,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch_size=args.batch,
        export_onnx=not args.no_onnx,
        eval_baseline=not args.skip_baseline_eval,
        evaluate_only=args.evaluate_only,
    )
