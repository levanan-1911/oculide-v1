"""
Oculide-v1: Script Tải & Chuẩn Hóa Tập Dữ Liệu Huấn Luyện / Kiểm Thử (Train / Val / Test)
======================================================================================
Tự động xây dựng tập dữ liệu chuẩn YOLO (YOLOv8) từ nguồn mở Open Images V7 (miễn phí,
không cần API Key) khớp với 6 lớp giám sát phòng thi trong đề tài Oculide-v1:
  0: person      <- Open Images "Person"       (/m/01g317)
  1: cell_phone  <- Open Images "Mobile phone" (/m/050k8)
  2: earphone    <- Open Images "Headphones"   (/m/01b7fy)
  3: smartwatch  <- Open Images "Watch"        (/m/0gjkl)
  4: book        <- Open Images "Book"         (/m/0bt_c3)
  5: laptop      <- Open Images "Laptop"       (/m/01c648)

Mỗi ảnh sau khi tải về từ Open Images S3 sẽ được chuẩn hóa hướng xoay EXIF bằng Pillow
(`ImageOps.exif_transpose`) để tọa độ bounding box (XMin, XMax, YMin, YMax) khớp 100%
với pixel khi OpenCV / Ultralytics đọc ảnh.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import random
import shutil
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from io import BytesIO
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

import requests
try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None  # type: ignore[assignment]
    ImageOps = None  # type: ignore[assignment]

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("OculideDatasetBuilder")

# 6 lớp chuẩn đồng bộ với scripts/train_exam_yolo.py và backend/ai_workers/detector.py
# Lớp 0 (person) trùng với COCO class 0 để tương thích hoàn toàn với detect_people()
EXAM_CLASSES: List[str] = [
    "person",
    "cell_phone",
    "earphone",
    "smartwatch",
    "book",
    "laptop",
]

# Ánh xạ tên lớp Open Images -> (class_id, fallback MID nếu cần)
OPENIMAGES_CLASS_MAP: Dict[str, Tuple[int, str]] = {
    "Person": (0, "/m/01g317"),
    "Mobile phone": (1, "/m/050k8"),
    "Headphones": (2, "/m/01b7fy"),
    "Watch": (3, "/m/0gjkl"),
    "Book": (4, "/m/0bt_c3"),
    "Laptop": (5, "/m/01c648"),
}

OPENIMAGES_CLASS_DESC_URL = "https://storage.googleapis.com/openimages/v5/class-descriptions-boxable.csv"
OPENIMAGES_SPLIT_URLS: Dict[str, str] = {
    "train": "https://storage.googleapis.com/openimages/v6/oidv6-train-annotations-bbox.csv",
    "validation": "https://storage.googleapis.com/openimages/v5/validation-annotations-bbox.csv",
    "test": "https://storage.googleapis.com/openimages/v5/test-annotations-bbox.csv",
}
OPENIMAGES_SPLIT_FALLBACK_URLS: Dict[str, List[str]] = {
    "validation": ["https://storage.googleapis.com/openimages/2018_04/validation/validation-annotations-bbox.csv"],
    "test": ["https://storage.googleapis.com/openimages/2018_04/test/test-annotations-bbox.csv"],
}
OPENIMAGES_IMAGE_URL_TEMPLATE = "https://s3.amazonaws.com/open-images-dataset/{split}/{image_id}.jpg"
OPENIMAGES_IMAGE_FALLBACK_TEMPLATE = "https://open-images-dataset.s3.amazonaws.com/{split}/{image_id}.jpg"


def create_exam_dataset_yaml(
    yaml_path: str | Path = "exam_dataset.yaml",
    dataset_root: str | Path = "./dataset",
) -> Path:
    """Tạo file exam_dataset.yaml chuẩn Ultralytics YOLOv8 với đường dẫn tuyệt đối an toàn."""
    yaml_file = Path(yaml_path).resolve()
    root_resolved = Path(dataset_root).resolve()
    lines = [
        "# Oculide-v1 Exam Proctoring Dataset Configuration",
        f"path: {root_resolved.as_posix()}",
        "train: images/train",
        "val: images/val",
        "test: images/test",
        "",
        "# 6 lớp trọng tâm: 1 lớp con người + 5 lớp vật thể cấm",
        "names:",
    ]
    for idx, name in enumerate(EXAM_CLASSES):
        lines.append(f"  {idx}: {name}")
    content = "\n".join(lines) + "\n"
    yaml_file.parent.mkdir(parents=True, exist_ok=True)
    yaml_file.write_text(content, encoding="utf-8")
    logger.info("Đã tạo file cấu hình dataset tại: %s", yaml_file)
    return yaml_file


def _download_file(url: str, dest: Path, timeout: int = 60, fallback_urls: Optional[List[str]] = None) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        logger.info("Dùng cache cục bộ: %s", dest)
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    candidates = [url] + list(fallback_urls or [])
    last_exc: Optional[Exception] = None
    for idx, candidate_url in enumerate(candidates):
        logger.info("Đang tải metadata: %s", candidate_url)
        tmp_path = dest.with_suffix(dest.suffix + ".part")
        try:
            with requests.get(candidate_url, stream=True, timeout=timeout) as resp:
                resp.raise_for_status()
                with open(tmp_path, "wb") as f:
                    for chunk in resp.iter_content(chunk_size=1024 * 1024):
                        if chunk:
                            f.write(chunk)
            os.replace(tmp_path, dest)
            return dest
        except Exception as exc:
            last_exc = exc
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            if idx + 1 < len(candidates):
                logger.warning("URL %s lỗi (%s), thử mirror dự phòng...", candidate_url, exc)
    assert last_exc is not None
    raise last_exc


def load_openimages_mid_mapping(cache_dir: Path) -> Dict[str, int]:
    """Đọc class-descriptions-boxable.csv để lấy MID chính xác cho 6 lớp mục tiêu."""
    desc_path = _download_file(OPENIMAGES_CLASS_DESC_URL, cache_dir / "class-descriptions-boxable.csv")
    name_to_mid: Dict[str, str] = {}
    with open(desc_path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        for row in reader:
            if len(row) >= 2:
                mid, display_name = row[0].strip(), row[1].strip()
                name_to_mid[display_name] = mid

    mid_to_cls: Dict[str, int] = {}
    for oi_name, (cls_id, fallback_mid) in OPENIMAGES_CLASS_MAP.items():
        mid = name_to_mid.get(oi_name, fallback_mid)
        mid_to_cls[mid] = cls_id
        logger.info("Ánh xạ Open Images '%s' (%s) -> class %d (%s)", oi_name, mid, cls_id, EXAM_CLASSES[cls_id])
    return mid_to_cls


def _parse_bbox_to_yolo(row: Dict[str, str], cls_id: int) -> Optional[Tuple[int, float, float, float, float]]:
    """Chuyển đổi 1 dòng annotation Open Images sang chuẩn YOLO (class_id, xc, yc, w, h)."""
    if row.get("IsDepiction") == "1" or row.get("IsGroupOf") == "1" or row.get("IsInside") == "1":
        return None
    try:
        xmin = max(0.0, min(1.0, float(row["XMin"])))
        xmax = max(0.0, min(1.0, float(row["XMax"])))
        ymin = max(0.0, min(1.0, float(row["YMin"])))
        ymax = max(0.0, min(1.0, float(row["YMax"])))
    except (KeyError, TypeError, ValueError):
        return None

    w = xmax - xmin
    h = ymax - ymin
    if w < 0.01 or h < 0.01:
        return None

    xc = (xmin + xmax) / 2.0
    yc = (ymin + ymax) / 2.0
    return (cls_id, round(xc, 6), round(yc, 6), round(w, 6), round(h, 6))


def collect_boxes_from_local_csv(
    csv_path: Path,
    mid_to_cls: Dict[str, int],
    per_class_quota: int,
    seed: int = 42,
    exclude_ids: Optional[Set[str]] = None,
) -> Dict[str, List[Tuple[int, float, float, float, float]]]:
    """Đọc toàn bộ CSV nhỏ (validation/test) và lấy mẫu cân bằng theo từng lớp."""
    exclude = exclude_ids or set()
    img_boxes: Dict[str, List[Tuple[int, float, float, float, float]]] = defaultdict(list)
    img_classes: Dict[str, Set[int]] = defaultdict(set)

    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            mid = row.get("LabelName", "")
            if mid not in mid_to_cls:
                continue
            img_id = row.get("ImageID", "").strip()
            if not img_id or img_id in exclude:
                continue
            box = _parse_bbox_to_yolo(row, mid_to_cls[mid])
            if box is None:
                continue
            img_boxes[img_id].append(box)
            img_classes[img_id].add(box[0])

    return _select_balanced_images(img_boxes, img_classes, per_class_quota, seed=seed)


def collect_boxes_from_streaming_train_csv(
    url: str,
    mid_to_cls: Dict[str, int],
    per_class_quota: int,
    full_scan: bool = False,
    seed: int = 42,
) -> Dict[str, List[Tuple[int, float, float, float, float]]]:
    """
    Stream oidv6-train-annotations-bbox.csv (~2.2 GB) trực tiếp trên RAM thấp:
    - Tiền lọc raw bytes trước khi parse CSV để đạt tốc độ cao trên Colab.
    - Dừng sớm khi cả 6 lớp đã đủ vùng ứng viên (trừ khi bật full_scan=True),
      nhưng luôn đọc trọn vẹn ImageID đang dở để không mất nhãn của ảnh đa đối tượng.
    """
    target_candidate_per_class = max(per_class_quota, int(per_class_quota * 1.45))
    mid_bytes_list = [m.encode("ascii") for m in mid_to_cls.keys()]

    img_boxes: Dict[str, List[Tuple[int, float, float, float, float]]] = defaultdict(list)
    img_classes: Dict[str, Set[int]] = defaultdict(set)
    class_candidate_counts: Dict[int, int] = defaultdict(int)
    seen_img_for_class: Dict[int, Set[str]] = defaultdict(set)

    logger.info(
        "Đang stream Open Images train annotations (mục tiêu ứng viên: %d ảnh/lớp, full_scan=%s)...",
        target_candidate_per_class,
        full_scan,
    )
    stopping_after_id: Optional[str] = None
    matched_rows = 0

    with requests.get(url, stream=True, timeout=120) as resp:
        resp.raise_for_status()
        line_iter = resp.iter_lines(chunk_size=1024 * 1024)
        header_raw = next(line_iter, None)
        if not header_raw:
            return {}
        header = header_raw.decode("utf-8", errors="replace").strip().split(",")
        col_idx = {name: i for i, name in enumerate(header)}
        required_cols = ("ImageID", "LabelName", "XMin", "XMax", "YMin", "YMax", "IsGroupOf", "IsDepiction", "IsInside")
        for c in required_cols:
            if c not in col_idx:
                raise RuntimeError(f"Thiếu cột bắt buộc '{c}' trong header CSV Open Images: {header}")

        for raw_line in line_iter:
            if not raw_line:
                continue
            if not any(m in raw_line for m in mid_bytes_list):
                if stopping_after_id is not None:
                    # Ký tự đầu không khớp MID: kiểm tra ImageID để biết đã sang ảnh mới chưa
                    first_comma = raw_line.find(b",")
                    if first_comma > 0:
                        curr_id = raw_line[:first_comma].decode("ascii", errors="ignore")
                        if curr_id != stopping_after_id:
                            break
                continue

            parts = raw_line.decode("utf-8", errors="replace").strip().split(",")
            if len(parts) <= max(col_idx.values()):
                continue

            img_id = parts[col_idx["ImageID"]].strip()
            if stopping_after_id is not None and img_id != stopping_after_id:
                break

            mid = parts[col_idx["LabelName"]].strip()
            if mid not in mid_to_cls:
                continue

            row_dict = {
                "XMin": parts[col_idx["XMin"]],
                "XMax": parts[col_idx["XMax"]],
                "YMin": parts[col_idx["YMin"]],
                "YMax": parts[col_idx["YMax"]],
                "IsGroupOf": parts[col_idx["IsGroupOf"]],
                "IsDepiction": parts[col_idx["IsDepiction"]],
                "IsInside": parts[col_idx["IsInside"]],
            }
            cls_id = mid_to_cls[mid]
            box = _parse_bbox_to_yolo(row_dict, cls_id)
            if box is None:
                continue

            img_boxes[img_id].append(box)
            img_classes[img_id].add(cls_id)
            if img_id not in seen_img_for_class[cls_id]:
                seen_img_for_class[cls_id].add(img_id)
                class_candidate_counts[cls_id] += 1
            matched_rows += 1

            if not full_scan and stopping_after_id is None:
                if all(class_candidate_counts[c] >= target_candidate_per_class for c in range(len(EXAM_CLASSES))):
                    stopping_after_id = img_id
                    logger.info(
                        "Đã thu thập đủ ứng viên cả 6 lớp sau %d nhãn phù hợp; hoàn tất ảnh %s rồi dừng stream.",
                        matched_rows,
                        img_id,
                    )

    return _select_balanced_images(img_boxes, img_classes, per_class_quota, seed=seed)


def _select_balanced_images(
    img_boxes: Dict[str, List[Tuple[int, float, float, float, float]]],
    img_classes: Dict[str, Set[int]],
    per_class_quota: int,
    seed: int = 42,
) -> Dict[str, List[Tuple[int, float, float, float, float]]]:
    """Chọn tập ảnh cân bằng giữa 6 lớp (lấy dư nhẹ 15% làm buffer dự phòng lỗi tải ảnh)."""
    rng = random.Random(seed)
    target_with_buffer = max(per_class_quota, int(round(per_class_quota * 1.15)))
    selected: Dict[str, List[Tuple[int, float, float, float, float]]] = {}
    counts = defaultdict(int)

    # Ưu tiên lớp có ít ảnh nhất trước để đảm bảo cân bằng dữ liệu
    all_ids = list(img_boxes.keys())
    rng.shuffle(all_ids)
    for cls_id in sorted(range(len(EXAM_CLASSES)), key=lambda c: sum(1 for i in all_ids if c in img_classes[i])):
        for img_id in all_ids:
            if counts[cls_id] >= target_with_buffer:
                break
            if cls_id not in img_classes[img_id]:
                continue
            if img_id in selected:
                continue
            selected[img_id] = img_boxes[img_id]
            for present_cls in img_classes[img_id]:
                counts[present_cls] += 1

    return selected


def _download_and_save_single_image(
    session: requests.Session,
    oi_split: str,
    image_id: str,
    out_img_path: Path,
    out_lbl_path: Path,
    boxes: List[Tuple[int, float, float, float, float]],
) -> bool:
    """Tải 1 ảnh từ S3 Open Images, chuẩn hóa EXIF, kiểm tra hợp lệ và ghi file nhãn YOLO."""
    if Image is None or ImageOps is None:
        raise RuntimeError("Thiếu thư viện Pillow. Hãy cài đặt: pip install pillow")
    if out_img_path.exists() and out_lbl_path.exists() and out_img_path.stat().st_size > 0:
        return True

    urls = [
        OPENIMAGES_IMAGE_URL_TEMPLATE.format(split=oi_split, image_id=image_id),
        OPENIMAGES_IMAGE_FALLBACK_TEMPLATE.format(split=oi_split, image_id=image_id),
    ]
    for attempt, url in enumerate(urls):
        try:
            resp = session.get(url, timeout=20)
            if resp.status_code != 200 or not resp.content:
                continue
            with Image.open(BytesIO(resp.content)) as img:
                img = ImageOps.exif_transpose(img)
                if img.width < 32 or img.height < 32:
                    return False
                if img.mode != "RGB":
                    img = img.convert("RGB")
                out_img_path.parent.mkdir(parents=True, exist_ok=True)
                img.save(out_img_path, format="JPEG", quality=92)

            out_lbl_path.parent.mkdir(parents=True, exist_ok=True)
            label_lines = [f"{c} {xc:.6f} {yc:.6f} {w:.6f} {h:.6f}" for (c, xc, yc, w, h) in boxes]
            out_lbl_path.write_text("\n".join(label_lines) + "\n", encoding="utf-8")
            return True
        except Exception:
            if attempt == 1:
                return False
    return False


def _materialize_split(
    oi_split: str,
    yolo_split: str,
    selected_boxes: Dict[str, List[Tuple[int, float, float, float, float]]],
    dataset_root: Path,
    target_per_class: int,
    workers: int = 16,
) -> Dict[str, object]:
    """Tải ảnh song song vào dataset/images/{yolo_split} và dataset/labels/{yolo_split}."""
    img_dir = dataset_root / "images" / yolo_split
    lbl_dir = dataset_root / "labels" / yolo_split
    img_dir.mkdir(parents=True, exist_ok=True)
    lbl_dir.mkdir(parents=True, exist_ok=True)

    # Cắt nhẹ danh sách để không tải vượt quá mức cần thiết khi đã đủ target_per_class
    items = list(selected_boxes.items())
    max_total = max(target_per_class * len(EXAM_CLASSES), len(items))
    items = items[:max_total]

    session = requests.Session()
    adapter = requests.adapters.HTTPAdapter(pool_connections=workers, pool_maxsize=workers)
    session.mount("https://", adapter)
    session.mount("http://", adapter)

    saved_count = 0
    failed_count = 0
    class_box_counts: Dict[int, int] = defaultdict(int)
    class_img_counts: Dict[int, int] = defaultdict(int)

    logger.info("Đang tải %d ảnh cho split '%s' (nguồn Open Images '%s')...", len(items), yolo_split, oi_split)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {
            pool.submit(
                _download_and_save_single_image,
                session,
                oi_split,
                img_id,
                img_dir / f"{img_id}.jpg",
                lbl_dir / f"{img_id}.txt",
                boxes,
            ): (img_id, boxes)
            for img_id, boxes in items
        }
        for fut in as_completed(futures):
            img_id, boxes = futures[fut]
            ok = False
            try:
                ok = fut.result()
            except Exception:
                ok = False
            if ok:
                saved_count += 1
                seen_cls = set()
                for b in boxes:
                    class_box_counts[b[0]] += 1
                    seen_cls.add(b[0])
                for c in seen_cls:
                    class_img_counts[c] += 1
            else:
                failed_count += 1

    session.close()
    summary = {
        "images": saved_count,
        "failed_downloads": failed_count,
        "boxes_by_class": {EXAM_CLASSES[c]: class_box_counts.get(c, 0) for c in range(len(EXAM_CLASSES))},
        "images_by_class": {EXAM_CLASSES[c]: class_img_counts.get(c, 0) for c in range(len(EXAM_CLASSES))},
    }
    logger.info("Hoàn tất split '%s': %d ảnh hợp lệ (%d lỗi tải). Phân bố ảnh: %s", yolo_split, saved_count, failed_count, summary["images_by_class"])
    return summary


def prepare_openimages_dataset(
    output_dir: str | Path = "./dataset",
    yaml_path: str | Path = "./exam_dataset.yaml",
    train_per_class: int = 200,
    val_per_class: int = 60,
    test_per_class: int = 60,
    workers: int = 16,
    fast_mode: bool = False,
    full_train_scan: bool = False,
    seed: int = 42,
) -> Dict[str, object]:
    """
    Xây dựng trọn vẹn bộ dữ liệu Train / Val / Test theo 6 lớp Oculide (1 người + 5 vật cấm) từ Open Images V7.
    - Chế độ mặc định (`fast_mode=False`):
        + `train`: stream `oidv6-train-annotations-bbox.csv`
        + `val`: tải `validation-annotations-bbox.csv`
        + `test`: tải `test-annotations-bbox.csv`
    - Chế độ nhanh (`fast_mode=True`): không stream file train 2.2 GB; dùng phân hoạch
      không giao nhau từ `test` (~70MB) làm `train` + `test` và `validation` (~20MB) làm `val`.
    """
    dataset_root = Path(output_dir).resolve()
    cache_dir = dataset_root / "_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    mid_to_cls = load_openimages_mid_mapping(cache_dir)

    val_csv = _download_file(
        OPENIMAGES_SPLIT_URLS["validation"],
        cache_dir / "validation-annotations-bbox.csv",
        fallback_urls=OPENIMAGES_SPLIT_FALLBACK_URLS.get("validation"),
    )
    test_csv = _download_file(
        OPENIMAGES_SPLIT_URLS["test"],
        cache_dir / "test-annotations-bbox.csv",
        fallback_urls=OPENIMAGES_SPLIT_FALLBACK_URLS.get("test"),
    )

    val_boxes = collect_boxes_from_local_csv(val_csv, mid_to_cls, val_per_class, seed=seed)
    test_boxes = collect_boxes_from_local_csv(test_csv, mid_to_cls, test_per_class, seed=seed)

    if fast_mode:
        # Không trùng lặp bất kỳ ImageID nào với tập test
        train_boxes = collect_boxes_from_local_csv(
            test_csv,
            mid_to_cls,
            train_per_class,
            seed=seed + 1,
            exclude_ids=set(test_boxes.keys()),
        )
        train_oi_split = "test"
    else:
        train_boxes = collect_boxes_from_streaming_train_csv(
            OPENIMAGES_SPLIT_URLS["train"],
            mid_to_cls,
            train_per_class,
            full_scan=full_train_scan,
            seed=seed,
        )
        train_oi_split = "train"

    splits_summary = {
        "train": _materialize_split(train_oi_split, "train", train_boxes, dataset_root, train_per_class, workers=workers),
        "val": _materialize_split("validation", "val", val_boxes, dataset_root, val_per_class, workers=workers),
        "test": _materialize_split("test", "test", test_boxes, dataset_root, test_per_class, workers=workers),
    }

    yaml_file = create_exam_dataset_yaml(yaml_path=yaml_path, dataset_root=dataset_root)
    manifest = {
        "source": "open-images-v7",
        "fast_mode": fast_mode,
        "classes": {str(i): name for i, name in enumerate(EXAM_CLASSES)},
        "openimages_mapping": {name: {"class_id": cid, "mid": mid} for name, (cid, mid) in OPENIMAGES_CLASS_MAP.items()},
        "dataset_yaml": str(yaml_file),
        "splits": splits_summary,
    }
    manifest_path = dataset_root / "dataset_summary.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    logger.info("Đã lưu báo cáo tập dữ liệu tại: %s", manifest_path)
    return manifest


def export_dataset_zip(dataset_dir: str | Path, zip_path: str | Path) -> Path:
    """Nén dataset (bỏ qua _cache) để người dùng dễ lưu Google Drive hoặc tải về."""
    root = Path(dataset_dir).resolve()
    out_zip = Path(zip_path).resolve()
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    staging = root.parent / "_dataset_export_tmp"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    for sub in ("images", "labels"):
        src = root / sub
        if src.exists():
            shutil.copytree(src, staging / sub)
    summary_file = root / "dataset_summary.json"
    if summary_file.exists():
        shutil.copy2(summary_file, staging / "dataset_summary.json")
    archive_base = str(out_zip.with_suffix(""))
    final_zip = Path(shutil.make_archive(archive_base, "zip", root_dir=str(staging)))
    shutil.rmtree(staging, ignore_errors=True)
    logger.info("Đã nén tập dữ liệu tại: %s", final_zip)
    return final_zip


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Oculide-v1 Dataset Builder (Open Images V7 -> YOLO Train/Val/Test)")
    parser.add_argument("--output-dir", type=str, default="./dataset", help="Thư mục lưu tập dữ liệu YOLO")
    parser.add_argument("--yaml-path", type=str, default="./exam_dataset.yaml", help="Đường dẫn file YAML đầu ra")
    parser.add_argument("--train-per-class", type=int, default=200, help="Số ảnh mục tiêu mỗi lớp cho tập train")
    parser.add_argument("--val-per-class", type=int, default=60, help="Số ảnh mục tiêu mỗi lớp cho tập val")
    parser.add_argument("--test-per-class", type=int, default=60, help="Số ảnh mục tiêu mỗi lớp cho tập test")
    parser.add_argument("--workers", type=int, default=16, help="Số luồng tải ảnh song song")
    parser.add_argument("--fast-mode", action="store_true", help="Chế độ nhanh (~90MB CSV, không stream file train 2.2GB)")
    parser.add_argument("--full-train-scan", action="store_true", help="Quét toàn bộ file train CSV thay vì dừng sớm")
    parser.add_argument("--export-zip", type=str, default="", help="Đường dẫn xuất file .zip bộ dataset sau khi tải")
    parser.add_argument("--seed", type=int, default=42, help="Seed ngẫu nhiên cố định")

    args = parser.parse_args()
    prepare_openimages_dataset(
        output_dir=args.output_dir,
        yaml_path=args.yaml_path,
        train_per_class=args.train_per_class,
        val_per_class=args.val_per_class,
        test_per_class=args.test_per_class,
        workers=args.workers,
        fast_mode=args.fast_mode,
        full_train_scan=args.full_train_scan,
        seed=args.seed,
    )
    if args.export_zip:
        export_dataset_zip(args.output_dir, args.export_zip)
