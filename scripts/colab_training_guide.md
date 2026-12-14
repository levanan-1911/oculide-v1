# 🚀 Hướng Dẫn Tạo Tập Dữ Luyện, Huấn Luyện YOLOv8 & Đánh Giá Nhánh Con Người Trên Google Colab

Tài liệu này hướng dẫn quy trình đầy đủ cho **cả 2 nhánh AI của Oculide-v1** mà không cần chuẩn bị thủ công:

1. **Nhánh Object + Person Detection (YOLOv8n — có thể train / fine-tune thành `best.pt`)** từ **Open Images V7** (miễn phí, không cần API Key) cho **6 lớp**:
   - `0: person` — Con người (*Open Images: `Person`*, trùng với COCO class `0` của `detect_people()`)
   - `1: cell_phone` — Điện thoại di động (*Open Images: `Mobile phone`*)
   - `2: earphone` — Tai nghe có dây / Bluetooth / AirPods (*Open Images: `Headphones`*)
   - `3: smartwatch` — Đồng hồ thông minh (*Open Images: `Watch`*)
   - `4: book` — Sách vở, tài liệu (*Open Images: `Book`*)
   - `5: laptop` — Laptop / Màn hình phụ (*Open Images: `Laptop`*)
2. **Nhánh Con Người / Sinh Trắc Học Khuôn Mặt (Pre-trained & Heuristic — kiểm thử chuẩn hóa qua [evaluate_human_proctoring.py](file:///d:/oculide-v1/scripts/evaluate_human_proctoring.py))**:
   - **YuNet** (`face_detection_yunet_2023mar.onnx`) + **MediaPipe FaceMesh**: phát hiện khuôn mặt, đếm đa khuôn mặt, ước lượng hướng quay đầu & ánh mắt.
   - **SFace** (`face_recognition_sface_2021dec.onnx`): đối chiếu danh tính 1:1 (`FACE_SIMILARITY_THRESHOLD = 0.36`).
   - **OpenCV Illumination/Laplacian**: phát hiện tắt camera, che toàn phần, che nửa ống kính, lóa sáng.
   - Các mô hình này **được kiểm thử thực nghiệm trên tập LFW (`fetch_lfw_pairs`, 200 cặp cùng người/khác người) + ảnh `person` Open Images + ảnh ghép 2 người + mẫu lỗi camera**, thay vì huấn luyện lại từ đầu như YOLO.

> **Tình trạng hiện tại của dự án:**
> - Dự án đã có sẵn kiểm thử phần mềm tự động (`backend/tests/`, `frontend/src/__tests__/`, `frontend/e2e/`, `backend/tests/load/locustfile.py`) và 3 trọng số pre-trained trong [backend/ai_workers/models/](file:///d:/oculide-v1/backend/ai_workers/models/) (`yolov8n.pt`, `face_detection_yunet_2023mar.onnx`, `face_recognition_sface_2021dec.onnx`).
> - Repo **không lưu trữ sẵn tập ảnh/nhãn huấn luyện & kiểm thử (`dataset/images/{train,val,test}`, `oculide_human_lfw_test/`)** để giữ dung lượng Git nhẹ.

---

### Cách 1: Chạy Trực Tiếp Bằng Notebook (Khuyên Dùng)
1. Mở [https://colab.research.google.com/](https://colab.research.google.com/) > **File** > **Upload notebook** > chọn file [scripts/oculide_colab_training.ipynb](file:///d:/oculide-v1/scripts/oculide_colab_training.ipynb).
2. Vào **Runtime** > **Change runtime type** > chọn **T4 GPU** > **Save**.
3. Chạy lần lượt **Bước 1 $\rightarrow$ Bước 7** (nếu code mới chưa merge vào `main`, đổi `BRANCH` ở Bước 2 sang tên nhánh hiện tại của bạn).

---

### Cách 2: Chạy Qua Lệnh CLI Trên Google Colab

#### Bước 1: Bật GPU & Cài Thư Viện
```bash
!nvidia-smi
!pip install -q ultralytics requests pillow pyyaml opencv-python-headless mediapipe scikit-learn
```

#### Bước 2: Clone Repo & Chuẩn Bị Tập Dữ Liệu 6 Lớp (Train / Val / Test)
```bash
!git clone https://github.com/levanan-1911/oculide-v1.git
%cd oculide-v1/scripts

# Tự động tải Open Images V7 cho 6 lớp (person + 5 vật cấm) và xuất file oculide_dataset.zip
!python prepare_exam_dataset.py \
  --output-dir ./dataset \
  --yaml-path ./exam_dataset.yaml \
  --train-per-class 800 \
  --val-per-class 60 \
  --test-per-class 60 \
  --export-zip ./oculide_dataset.zip
```
*(Nếu muốn chạy thử nhanh trong ~1 phút với bộ CSV `validation` + `test` ~90 MB thay vì stream file `train` 2.2 GB, thêm cờ `--fast-mode`.)*

#### Bước 3: Đánh Giá Mô Hình Hiện Có (`yolov8n.pt`) & Huấn Luyện `best.pt`
- Chỉ chấm điểm baseline `backend/ai_workers/models/yolov8n.pt` trên tập `test` (không huấn luyện):
```bash
!python train_exam_yolo.py --data ./exam_dataset.yaml --evaluate-only --imgsz 640
```
- Chạy đầy đủ (chấm baseline Trước huấn luyện $\rightarrow$ Fine-tune 50 epochs $\rightarrow$ chấm lại trên tập `val` & `test` $\rightarrow$ xuất ONNX):
```bash
!python train_exam_yolo.py --data ./exam_dataset.yaml --epochs 50 --batch 16 --imgsz 640
```

#### Bước 4: Đánh Giá & Xuất Tập Kiểm Thử Con Người / Khuôn Mặt (LFW + Đa Người + Che Camera)
```bash
!python evaluate_human_proctoring.py \
  --dataset-dir ./dataset \
  --custom-yolo ./oculide_exam_model/train_run/weights/best.pt \
  --lfw-pairs 200 \
  --save-lfw-dir ./oculide_human_lfw_test
```

---

### Bước 5: Đưa Trọng Số `best.pt` & Tập Kiểm Thử Về Dự Án
1. Tải về từ Colab:
   - Trọng số 6 lớp: `oculide_exam_model/train_run/weights/best.pt`
   - Báo cáo YOLO Trước/Sau: `oculide_exam_model/evaluation_summary.json`
   - Báo cáo Con người / Khuôn mặt 1:1 / Đa người: `oculide_human_eval/human_evaluation_summary.json`
   - Tập dữ liệu YOLO 6 lớp: `oculide_dataset.zip`
   - Tập cặp ảnh LFW 1:1: `oculide_human_lfw_test.zip`
2. Đặt file `best.pt` vào đúng thư mục model của backend:
   `d:\oculide-v1\backend\ai_workers\models\best.pt`
3. Trong [backend/ai_workers/detector.py](file:///d:/oculide-v1/backend/ai_workers/detector.py):
   - `detect_prohibited_objects()` tự động nạp `best.pt` cho 5 vật thể cấm (`cell_phone`, `earphone`, `smartwatch`, `book`, `laptop`) và **bỏ qua lớp `person`** để không báo nhầm thí sinh là vật cấm.
   - `detect_people()` ưu tiên `yolov8n.pt` (COCO class `0: person`, cho recall thực nghiệm cao hơn: `0.6393` so với `0.2787` của `best.pt`) để bắt đủ nhiều người trong khung hình, và chỉ fallback sang `best.pt` khi thiếu `yolov8n.pt`.
