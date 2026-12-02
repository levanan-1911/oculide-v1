import os
import base64
import logging
from typing import Dict, Any, List, Optional, Tuple, Union
import cv2
import numpy as np

logger = logging.getLogger("AIProctorDetector")

# Kiểm tra khả năng nạp mô hình Ultralytics YOLOv8 (Object Detection)
try:
    from ultralytics import YOLO
    HAS_YOLO = True
except (ImportError, Exception):
    HAS_YOLO = False

# Kiểm tra khả năng nạp MediaPipe FaceMesh
try:
    import mediapipe as mp
    if hasattr(mp, "solutions") and hasattr(mp.solutions, "face_mesh"):
        HAS_MP_FACEMESH = True
    else:
        HAS_MP_FACEMESH = False
except (ImportError, Exception):
    HAS_MP_FACEMESH = False

class AIProctorDetector:
    """
    Bộ động cơ thị giác máy tính AI Proctoring phục vụ giám sát phòng thi trực tuyến:
    1. Phát hiện và đếm khuôn mặt (Face Detection / Face Count).
    2. Ước lượng hướng nhìn và tư thế đầu (Head Pose Estimation: Pitch, Yaw, Roll).
    3. Phát hiện thiết bị cấm qua YOLOv8 (Điện thoại, tài liệu, thiết bị lạ).
    4. Kiến trúc đa tầng (Tiered Architecture) tự động fallback an toàn giữa MediaPipe và OpenCV.
    """
    def __init__(self, yolo_model_name: str = "yolov8n.pt", enable_yolo: bool = True):
        self.yolo_model = None
        self.face_mesh = None
        self.face_cascade = None
        
        # 1. Khởi tạo mô hình YOLOv8 nếu khả dụng
        if HAS_YOLO and enable_yolo:
            try:
                resolved_model = yolo_model_name
                if yolo_model_name == "yolov8n.pt":
                    bundled = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "yolov8n.pt")
                    if os.path.exists(bundled):
                        resolved_model = bundled
                # Tải hoặc nạp trọng số mô hình YOLO nano (nhẹ, tốc độ inference cao)
                self.yolo_model = YOLO(resolved_model)
                logger.info(f"Đã nạp thành công mô hình YOLOv8: {resolved_model}")
            except Exception as e:
                logger.warning(f"Không thể khởi tạo YOLOv8 ({e}), vô hiệu hóa nhận diện vật thể cấm")
                self.yolo_model = None

        # 2. Khởi tạo MediaPipe FaceMesh nếu khả dụng
        if HAS_MP_FACEMESH:
            try:
                self.face_mesh = mp.solutions.face_mesh.FaceMesh(
                    max_num_faces=4,
                    refine_landmarks=True,
                    min_detection_confidence=0.5,
                    min_tracking_confidence=0.5
                )
                logger.info("Đã nạp thành công MediaPipe FaceMesh cho Head Pose Estimation")
            except Exception as e:
                logger.warning(f"Không thể khởi tạo MediaPipe FaceMesh: {e}")
                self.face_mesh = None
        else:
            logger.warning(
                "MediaPipe FaceMesh (mp.solutions.face_mesh) không khả dụng; "
                "hệ thống sẽ fallback sang OpenCV Haar Cascade (mất Head Pose/Gaze/Liveness). "
                "Vui lòng cài đặt mediapipe==0.10.18."
            )

        # 3. Nạp OpenCV Haar Cascade như một lớp Fallback toàn năng
        try:
            cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
            self.face_cascade = cv2.CascadeClassifier(cascade_path)
        except Exception as e:
            logger.error(f"Lỗi khởi tạo OpenCV Face Cascade: {e}")

    @staticmethod
    def decode_image(image_input: Union[str, bytes, np.ndarray]) -> Optional[np.ndarray]:
        """
        Giải mã dữ liệu ảnh từ Base64 string, Raw bytes hoặc Numpy array thành chuẩn BGR OpenCV.
        Chặn đứng tấn công Decompression Bomb qua giới hạn kích thước an toàn.
        """
        if image_input is None:
            return None

        if isinstance(image_input, np.ndarray):
            return image_input

        try:
            if isinstance(image_input, str):
                # Bỏ tiền tố Data URL nếu có (data:image/jpeg;base64,...)
                if "," in image_input:
                    image_input = image_input.split(",", 1)[1]
                raw_bytes = base64.b64decode(image_input)
            elif isinstance(image_input, bytes):
                raw_bytes = image_input
            else:
                return None

            # Giới hạn kích thước payload ảnh tối đa 10MB
            if len(raw_bytes) > 10 * 1024 * 1024:
                logger.warning("Kích thước ảnh vượt quá giới hạn an toàn 10MB")
                return None

            nparr = np.frombuffer(raw_bytes, np.uint8)
            frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
            return frame
        except Exception as e:
            logger.error(f"Lỗi giải mã ảnh: {e}")
            return None

    def estimate_head_pose(self, landmarks, frame_shape: Tuple[int, int]) -> Tuple[float, float, float]:
        """
        Tính toán góc xoay đầu 3D (Pitch, Yaw, Roll) từ các điểm mốc khuôn mặt thông qua cv2.solvePnP.
        - Yaw: Xoay trái (-), xoay phải (+)
        - Pitch: Cúi xuống (-), ngửa lên (+)
        - Roll: Nghiêng đầu sang vai
        """
        h, w = frame_shape
        # Các điểm mốc 2D tương ứng: Mũi, Cằm, Đuôi mắt trái, Đuôi mắt phải, Khóe môi trái, Khóe môi phải
        image_points = np.array([
            (landmarks[1].x * w, landmarks[1].y * h),       # Mũi
            (landmarks[152].x * w, landmarks[152].y * h),   # Cằm
            (landmarks[33].x * w, landmarks[33].y * h),     # Mắt trái
            (landmarks[263].x * w, landmarks[263].y * h),   # Mắt phải
            (landmarks[61].x * w, landmarks[61].y * h),     # Khóe môi trái
            (landmarks[291].x * w, landmarks[291].y * h)    # Khóe môi phải
        ], dtype=np.float64)

        # Mô hình 3D chuẩn khuôn mặt người theo hệ tọa độ ảnh OpenCV (X phải, Y xuống, Z hướng vào trong)
        model_points = np.array([
            (0.0, 0.0, 0.0),             # Mũi
            (0.0, 330.0, 65.0),          # Cằm
            (-225.0, -170.0, 135.0),     # Mắt trái
            (225.0, -170.0, 135.0),      # Mắt phải
            (-150.0, 150.0, 125.0),      # Khóe môi trái
            (150.0, 150.0, 125.0)        # Khóe môi phải
        ], dtype=np.float64)

        # Ma trận nội suy Camera giả định
        focal_length = w
        center = (w / 2.0, h / 2.0)
        camera_matrix = np.array([
            [focal_length, 0, center[0]],
            [0, focal_length, center[1]],
            [0, 0, 1]
        ], dtype=np.float64)
        dist_coeffs = np.zeros((4, 1), dtype=np.float64)

        # Khởi tạo nghiệm gần góc chính diện để tránh SOLVEPNP_ITERATIVE rơi vào nghiệm đảo trục (Roll ≈ ±180°)
        init_rvec = np.zeros((3, 1), dtype=np.float64)
        init_tvec = np.array([[0.0], [0.0], [1000.0]], dtype=np.float64)
        success, rot_vec, trans_vec = cv2.solvePnP(
            model_points,
            image_points,
            camera_matrix,
            dist_coeffs,
            rvec=init_rvec,
            tvec=init_tvec,
            useExtrinsicGuess=True,
            flags=cv2.SOLVEPNP_ITERATIVE,
        )
        if not success:
            return 0.0, 0.0, 0.0

        rot_mat, _ = cv2.Rodrigues(rot_vec)
        # Tính trực tiếp góc Euler (độ) từ ma trận xoay R, tránh lỗi lật 180° của decomposeProjectionMatrix:
        # - pitch: cúi xuống (-), ngửa lên (+)
        # - yaw: xoay trái (-), xoay phải (+)
        # - roll: nghiêng đầu sang vai
        pitch = float(np.degrees(np.arctan2(-rot_mat[1, 2], rot_mat[2, 2])))
        yaw = float(np.degrees(np.arcsin(np.clip(-rot_mat[0, 2], -1.0, 1.0))))
        roll = float(np.degrees(np.arctan2(-rot_mat[0, 1], rot_mat[0, 0])))
        return pitch, yaw, roll

    def estimate_iris_gaze(self, landmarks, frame_shape: Tuple[int, int]) -> Dict[str, Any]:
        """
        Ước lượng hướng nhìn của con ngươi mắt (Iris Tracking) qua các điểm mốc tinh chỉnh 468-477.
        - Mắt trái: Tâm con ngươi (468), Khóe trong (133), Khóe ngoài (33)
        - Mắt phải: Tâm con ngươi (473), Khóe trong (362), Khóe ngoài (263)
        """
        if len(landmarks) < 478:
            return {
                "gaze_direction": "center",
                "horizontal_ratio": 0.5,
                "is_deviated": False
            }

        h, w = frame_shape

        # Tọa độ 2D mống mắt và khóe mắt
        iris_left = np.array([landmarks[468].x * w, landmarks[468].y * h])
        corner_left_inner = np.array([landmarks[133].x * w, landmarks[133].y * h])
        corner_left_outer = np.array([landmarks[33].x * w, landmarks[33].y * h])

        iris_right = np.array([landmarks[473].x * w, landmarks[473].y * h])
        corner_right_inner = np.array([landmarks[362].x * w, landmarks[362].y * h])
        corner_right_outer = np.array([landmarks[263].x * w, landmarks[263].y * h])

        # Tỷ lệ khoảng cách từ con ngươi đến khóe ngoài so với bề rộng mắt
        d_left_outer = np.linalg.norm(iris_left - corner_left_outer)
        d_left_total = np.linalg.norm(corner_left_inner - corner_left_outer) + 1e-6
        ratio_left = d_left_outer / d_left_total

        d_right_inner = np.linalg.norm(iris_right - corner_right_inner)
        d_right_total = np.linalg.norm(corner_right_outer - corner_right_inner) + 1e-6
        ratio_right = d_right_inner / d_right_total

        avg_ratio = float((ratio_left + ratio_right) / 2.0)

        # Phân loại hướng nhìn:
        # Bình thường nhìn thẳng: 0.38 <= avg_ratio <= 0.62
        # Liếc sang trái: avg_ratio < 0.35
        # Liếc sang phải: avg_ratio > 0.65
        gaze_direction = "center"
        is_deviated = False
        if avg_ratio < 0.35:
            gaze_direction = "left"
            is_deviated = True
        elif avg_ratio > 0.65:
            gaze_direction = "right"
            is_deviated = True

        return {
            "gaze_direction": gaze_direction,
            "horizontal_ratio": round(avg_ratio, 3),
            "is_deviated": is_deviated
        }

    @staticmethod
    def calculate_ear(landmarks, frame_shape: Tuple[int, int]) -> Tuple[float, bool]:
        """
        Tính toán Tỷ số khép mở mắt (Eye Aspect Ratio - EAR) theo công thức Soukupová và Čech:
        EAR = (||p2 - p6|| + ||p3 - p5||) / (2 * ||p1 - p4||)
        Dùng để phát hiện chớp mắt tự nhiên và kiểm tra thực thể sống (Liveness / Anti-spoofing).
        """
        if len(landmarks) < 468:
            return 0.30, False

        h, w = frame_shape

        def _get_pt(idx):
            return np.array([landmarks[idx].x * w, landmarks[idx].y * h])

        # Mắt trái: 33 (p1), 160 (p2), 158 (p3), 133 (p4), 153 (p5), 144 (p6)
        p1_l, p2_l, p3_l = _get_pt(33), _get_pt(160), _get_pt(158)
        p4_l, p5_l, p6_l = _get_pt(133), _get_pt(153), _get_pt(144)
        ear_left = (np.linalg.norm(p2_l - p6_l) + np.linalg.norm(p3_l - p5_l)) / (2.0 * np.linalg.norm(p1_l - p4_l) + 1e-6)

        # Mắt phải: 362 (p1), 385 (p2), 387 (p3), 263 (p4), 373 (p5), 380 (p6)
        p1_r, p2_r, p3_r = _get_pt(362), _get_pt(385), _get_pt(387)
        p4_r, p5_r, p6_r = _get_pt(263), _get_pt(373), _get_pt(380)
        ear_right = (np.linalg.norm(p2_r - p6_r) + np.linalg.norm(p3_r - p5_r)) / (2.0 * np.linalg.norm(p1_r - p4_r) + 1e-6)

        avg_ear = float((ear_left + ear_right) / 2.0)
        eyes_closed = bool(avg_ear < 0.18)
        return round(avg_ear, 3), eyes_closed

    @staticmethod
    def compute_dhash(frame: np.ndarray, hash_size: int = 8) -> str:
        """Tính perceptual difference hash (64-bit hex) chịu nhiễu nhẹ để phát hiện ảnh tĩnh / webcam ảo."""
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        resized = cv2.resize(gray, (hash_size + 1, hash_size), interpolation=cv2.INTER_AREA)
        diff = resized[:, 1:] > resized[:, :-1]
        bits = "".join("1" if b else "0" for b in diff.flatten())
        return f"{int(bits, 2):016x}"

    @staticmethod
    def dhash_hamming_distance(hash_a: Optional[str], hash_b: Optional[str]) -> int:
        """Khoảng cách Hamming giữa 2 mã dHash 64-bit (0 = giống hệt, <= 2 = gần như bất động)."""
        if not hash_a or not hash_b:
            return 64
        try:
            return bin(int(hash_a, 16) ^ int(hash_b, 16)).count("1")
        except ValueError:
            return 64

    @staticmethod
    def check_illumination_and_quality(frame: np.ndarray) -> Dict[str, Any]:
        """
        Kiểm tra độ sáng và chất lượng ảnh phòng thi:
        - Nhận diện tắt camera (khung hình tối đen hoặc không có tín hiệu)
        - Nhận diện che camera (che toàn bộ hoặc che nửa ống kính bằng tay, giấy, băng dính ở mọi độ sáng)
        - Độ sáng trung bình (Mean Brightness) và độ tương phản
        - Cảnh báo phòng quá tối (mất chi tiết) hoặc bị lóa
        """
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        mean_brightness = float(np.mean(gray))
        std_dev = float(np.std(gray))

        # Kiểm tra độ mờ / che phủ ống kính qua biến thiên Laplacian
        laplacian_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())

        # Tắt camera: Khung hình hoàn toàn đen kịt hoặc gần như không có ánh sáng
        is_camera_off = (mean_brightness < 8.0 and std_dev < 4.0)

        # Che camera toàn phần (không phụ thuộc độ sáng: tay màu da, giấy trắng, băng dính xám đều có độ tương phản & Laplacian cực thấp)
        # Ngưỡng 11.5 / 18.0 tránh báo oan trên webcam mờ hoặc phòng thiếu sáng nhẹ (std ~ 15-16 vẫn nhận diện được mặt)
        is_uniform_covered = (std_dev < 11.5 and laplacian_var < 18.0)
        # Quá tối đến mức không còn chi tiết hình ảnh (tránh phạt oan phòng tối hợp lệ vẫn rõ chi tiết)
        is_dark_covered = (mean_brightness < 24.0 and laplacian_var < 30.0)

        # Che một nửa ống kính (trái/phải/trên/dưới bị che mờ phẳng tuyệt đối)
        h, w = gray.shape[:2]
        is_partial_covered = False
        if not is_camera_off and not is_uniform_covered and h >= 40 and w >= 40:
            halves = (
                gray[:, : w // 2],
                gray[:, w // 2 :],
                gray[: h // 2, :],
                gray[h // 2 :, :],
            )
            for region in halves:
                r_std = float(np.std(region))
                r_lap = float(cv2.Laplacian(region, cv2.CV_64F).var())
                if r_std < 4.0 and r_lap < 3.0:
                    is_partial_covered = True
                    break

        is_camera_covered = is_camera_off or is_uniform_covered or is_dark_covered or is_partial_covered

        is_too_dark = mean_brightness < 18.0
        is_overexposed = (mean_brightness > 230.0 and not is_uniform_covered)

        camera_status = "normal"
        if is_camera_off:
            camera_status = "off"
        elif is_camera_covered:
            camera_status = "covered"
        elif is_overexposed:
            camera_status = "overexposed"

        return {
            "mean_brightness": round(mean_brightness, 1),
            "std_dev": round(std_dev, 1),
            "laplacian_var": round(laplacian_var, 1),
            "is_camera_off": is_camera_off,
            "is_camera_covered": is_camera_covered,
            "is_partial_covered": is_partial_covered,
            "is_too_dark": is_too_dark,
            "is_overexposed": is_overexposed,
            "camera_status": camera_status,
            "lighting_ok": (not is_too_dark and not is_overexposed and not is_camera_off and not is_camera_covered)
        }

    def detect_faces(self, frame: np.ndarray) -> Dict[str, Any]:
        """Phát hiện khuôn mặt, đếm số lượng, phân tích hướng đầu và ánh mắt"""
        h, w = frame.shape[:2]
        
        # 1. Thử nghiệm qua MediaPipe FaceMesh nếu khả dụng
        if self.face_mesh is not None:
            rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            results = self.face_mesh.process(rgb_frame)
            if results.multi_face_landmarks:
                face_count = len(results.multi_face_landmarks)
                primary_face = results.multi_face_landmarks[0]
                pitch, yaw, roll = self.estimate_head_pose(primary_face.landmark, (h, w))
                gaze = self.estimate_iris_gaze(primary_face.landmark, (h, w))
                ear, eyes_closed = self.calculate_ear(primary_face.landmark, (h, w))
                
                # Tiêu chí nhìn màn hình:
                # 1. Đầu hướng về màn hình (Yaw [-28°, 28°] và Pitch [-20°, 25°] để tránh báo nhầm khi nhìn xuống bàn phím/nửa dưới màn hình)
                head_on_screen = (abs(yaw) <= 28.0 and -20.0 <= pitch <= 25.0)
                # 2. Mắt không bị liếc lệch hẳn ra ngoài
                gaze_on_screen = not gaze["is_deviated"]
                
                looking_at_screen = (head_on_screen and gaze_on_screen)
                
                return {
                    "face_detected": True,
                    "face_count": face_count,
                    "looking_at_screen": looking_at_screen,
                    "head_on_screen": head_on_screen,
                    "gaze": gaze,
                    "liveness": {
                        "ear": ear,
                        "eyes_closed": eyes_closed
                    },
                    "head_pose": {"pitch": round(pitch, 2), "yaw": round(yaw, 2), "roll": round(roll, 2)},
                    "method": "mediapipe_facemesh"
                }

        # 2. Lớp Fallback toàn năng qua OpenCV Haar Cascade
        if self.face_cascade is not None and not self.face_cascade.empty():
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = self.face_cascade.detectMultiScale(
                gray, scaleFactor=1.1, minNeighbors=4, minSize=(40, 40)
            )
            face_count = len(faces)
            if face_count > 0:
                # Nếu phát hiện mặt chính diện bằng frontal face cascade -> looking_at_screen = True
                return {
                    "face_detected": True,
                    "face_count": face_count,
                    "looking_at_screen": True,
                    "head_on_screen": True,
                    "gaze": {"gaze_direction": "center", "horizontal_ratio": 0.5, "is_deviated": False},
                    "liveness": {"ear": None, "eyes_closed": False},
                    "head_pose": {"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
                    "method": "opencv_cascade"
                }

        # Không phát hiện thấy khuôn mặt nào
        return {
            "face_detected": False,
            "face_count": 0,
            "looking_at_screen": False,
            "head_on_screen": False,
            "gaze": {"gaze_direction": "center", "horizontal_ratio": 0.5, "is_deviated": False},
            "liveness": {"ear": None, "eyes_closed": True},
            "head_pose": {"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
            "method": "none"
        }

    def detect_prohibited_objects(self, frame: np.ndarray) -> List[Dict[str, Any]]:
        """Phát hiện các thiết bị cấm thông qua mô hình YOLOv8"""
        if self.yolo_model is None:
            return []

        # Ngưỡng confidence riêng theo loại vật thể để tránh báo oan mức high cho tv/laptop ở 25-30%
        class_min_conf = {
            67: 0.30,  # cell phone
            65: 0.35,  # remote
            73: 0.40,  # book
            63: 0.50,  # laptop
            62: 0.50,  # tv/monitor
        }
        frame_h, frame_w = frame.shape[:2]
        frame_area = float(max(1, frame_h * frame_w))

        detected_objects = []
        try:
            results = self.yolo_model.predict(
                frame,
                conf=0.30,
                verbose=False,
                classes=[67, 65, 73, 63, 62]  # 67: cell phone, 65: remote, 73: book, 63: laptop, 62: tv/monitor
            )
            for r in results:
                for box in r.boxes:
                    cls_id = int(box.cls[0].item())
                    conf = float(box.conf[0].item())
                    if conf < class_min_conf.get(cls_id, 0.35):
                        continue
                    x1, y1, x2, y2 = [float(coord) for coord in box.xyxy[0].tolist()]
                    box_area_ratio = max(0.0, (x2 - x1) * (y2 - y1)) / frame_area
                    # Bỏ qua nhận nhầm nền phòng/khung hình thành laptop chiếm >85% khung ảnh
                    if cls_id == 63 and box_area_ratio > 0.85:
                        continue
                    cls_name = self.yolo_model.names.get(cls_id, str(cls_id))
                    
                    detected_objects.append({
                        "class_id": cls_id,
                        "class_name": cls_name,
                        "confidence": round(conf, 3),
                        "bbox": [round(coord, 1) for coord in (x1, y1, x2, y2)]
                    })
        except Exception as e:
            logger.error(f"Lỗi khi chạy YOLOv8 inference: {e}")
            
        return detected_objects

    def detect_people(self, frame: np.ndarray) -> List[Dict[str, Any]]:
        """Phát hiện người trong khung hình thông qua YOLOv8 (class 0: person) và trả về tọa độ %."""
        if self.yolo_model is None or frame is None:
            return []

        h, w = frame.shape[:2]
        if h <= 0 or w <= 0:
            return []

        people: List[Dict[str, Any]] = []
        try:
            results = self.yolo_model.predict(
                frame,
                conf=0.35,
                imgsz=320,
                verbose=False,
                classes=[0],  # 0: person trong COCO
            )
            for r in results:
                for box in r.boxes:
                    conf = float(box.conf[0].item())
                    x1, y1, x2, y2 = box.xyxy[0].tolist()
                    px = max(0.0, min(100.0, (x1 / w) * 100.0))
                    py = max(0.0, min(100.0, (y1 / h) * 100.0))
                    pw = max(0.0, min(100.0 - px, ((x2 - x1) / w) * 100.0))
                    ph = max(0.0, min(100.0 - py, ((y2 - y1) / h) * 100.0))
                    people.append({
                        "x": round(px, 1),
                        "y": round(py, 1),
                        "w": round(pw, 1),
                        "h": round(ph, 1),
                        "confidence": round(conf, 3),
                    })
        except Exception as e:
            logger.error(f"Lỗi khi chạy YOLOv8 detect_people: {e}")

        return people

    def verify_face_fast(self, image_input: Union[str, bytes, np.ndarray]) -> Dict[str, Any]:
        """Kiểm tra nhanh 1 khung hình cho device-check/phòng chờ: giải mã 1 lần, MediaPipe + 1 lượt YOLOv8 person (320px)."""
        frame = self.decode_image(image_input)
        if frame is None:
            return {
                "success": False,
                "face_count": 0,
                "face_detected": False,
                "person_count": 0,
                "person_boxes": [],
                "is_camera_off": False,
                "is_camera_covered": False,
                "lighting_ok": False,
                "error": "Không thể giải mã dữ liệu ảnh",
            }

        lighting = self.check_illumination_and_quality(frame)
        if lighting["is_camera_off"] or lighting["is_camera_covered"]:
            return {
                "success": True,
                "face_count": 0,
                "face_detected": False,
                "person_count": 0,
                "person_boxes": [],
                "is_camera_off": bool(lighting["is_camera_off"]),
                "is_camera_covered": bool(lighting["is_camera_covered"]),
                "lighting_ok": bool(lighting.get("lighting_ok", False)),
            }

        face_res = self.detect_faces(frame)
        person_boxes = self.detect_people(frame)
        return {
            "success": True,
            "face_count": int(face_res.get("face_count", 0)),
            "face_detected": bool(face_res.get("face_detected", False)),
            "person_count": len(person_boxes),
            "person_boxes": person_boxes,
            "is_camera_off": False,
            "is_camera_covered": False,
            "lighting_ok": bool(lighting.get("lighting_ok", True)),
        }

    def process_frame(self, image_input: Union[str, bytes, np.ndarray]) -> Dict[str, Any]:
        """
        Quy trình xử lý khung hình webcam hoàn chỉnh:
        1. Giải mã khung hình an toàn.
        2. Phát hiện khuôn mặt và tư thế đầu.
        3. Phát hiện thiết bị cấm.
        4. Tổng hợp danh sách vi phạm chuẩn hóa theo cơ sở dữ liệu.
        """
        frame = self.decode_image(image_input)
        if frame is None:
            return {
                "success": False,
                "error": "Không thể giải mã dữ liệu ảnh",
                "face_detected": False,
                "face_count": 0,
                "looking_at_screen": False,
                "violations": [],
                "confidence_score": 0.0
            }

        lighting = self.check_illumination_and_quality(frame)
        frame_dhash = self.compute_dhash(frame)
        
        # Nếu camera bị tắt hoặc bị che ống kính: không chạy nhận diện mặt hoặc YOLO để tránh báo sai
        if lighting["is_camera_off"] or lighting["is_camera_covered"]:
            face_res = {
                "face_detected": False,
                "face_count": 0,
                "looking_at_screen": False,
                "head_on_screen": False,
                "gaze": {"gaze_direction": "center", "horizontal_ratio": 0.5, "is_deviated": False},
                "liveness": {"ear": None, "eyes_closed": True},
                "head_pose": {"pitch": 0.0, "yaw": 0.0, "roll": 0.0},
                "method": "none"
            }
            objects = []
        else:
            face_res = self.detect_faces(frame)
            objects = self.detect_prohibited_objects(frame)

        violations = []
        # 1. Kiểm tra vi phạm camera bị tắt hoặc bị che khuất (Ưu tiên số 1)
        if lighting.get("is_camera_off"):
            violations.append({
                "type": "camera_blocked",
                "severity": "high",
                "description": "Camera bị tắt hoặc không có tín hiệu hình ảnh"
            })
        elif lighting.get("is_camera_covered"):
            violations.append({
                "type": "camera_blocked",
                "severity": "medium",
                "description": "Ống kính camera bị che khuất hoặc bị che mờ, không thể quan sát thí sinh"
            })
        # 2. Kiểm tra vi phạm vắng mặt / không nhận diện được khuôn mặt
        elif face_res["face_count"] == 0:
            violations.append({
                "type": "no_face_detected",
                "severity": "medium",
                "description": "Không phát hiện khuôn mặt thí sinh trong khung hình camera"
            })
        # 3. Kiểm tra vi phạm có nhiều người trước camera
        elif face_res["face_count"] > 1:
            violations.append({
                "type": "multiple_faces",
                "severity": "high",
                "description": f"Phát hiện {face_res['face_count']} khuôn mặt trong vùng quan sát camera"
            })
        # 4. Kiểm tra thí sinh ngoảnh mặt hoặc liếc mắt rời màn hình (Chỉ khi camera rõ và có 1 mặt)
        elif not face_res["looking_at_screen"]:
            gaze_info = face_res.get("gaze", {})
            head_info = face_res.get("head_pose", {})
            if not face_res.get("head_on_screen", True) and gaze_info.get("is_deviated"):
                desc = f"Thí sinh quay đầu và liếc mắt rời màn hình (Yaw: {head_info.get('yaw')}°, Hướng mắt: {gaze_info.get('gaze_direction')})"
            elif not face_res.get("head_on_screen", True):
                desc = f"Thí sinh quay đầu rời màn hình (Góc lệch Yaw: {head_info.get('yaw')}°)"
            else:
                desc = f"Thí sinh liếc mắt rời màn hình (Hướng: {gaze_info.get('gaze_direction')}, Tỷ lệ: {gaze_info.get('horizontal_ratio')})"

            violations.append({
                "type": "looking_away",
                "severity": "low",
                "description": desc
            })

        # 5. Kiểm tra phòng bị quá chói lóa
        if lighting.get("is_overexposed"):
            violations.append({
                "type": "camera_blocked",
                "severity": "low",
                "description": "Ánh sáng phòng thi bị quá chói/lóa, ảnh hưởng đến khả năng giám sát"
            })

        # 6. Kiểm tra các thiết bị cấm phát hiện qua YOLO
        for obj in objects:
            c_name = obj["class_name"].lower()
            if "phone" in c_name:
                violations.append({
                    "type": "phone_detected",
                    "severity": "critical",
                    "description": f"Phát hiện điện thoại di động trong khung hình (Độ tin cậy: {obj['confidence']*100:.1f}%)"
                })
            elif "book" in c_name:
                violations.append({
                    "type": "suspicious_object",
                    "severity": "medium",
                    "description": f"Phát hiện tài liệu/sách vở đáng ngờ (Độ tin cậy: {obj['confidence']*100:.1f}%)"
                })
            elif "laptop" in c_name or "tv" in c_name:
                violations.append({
                    "type": "suspicious_object",
                    "severity": "high",
                    "description": f"Phát hiện màn hình/thiết bị phụ ({c_name}) (Độ tin cậy: {obj['confidence']*100:.1f}%)"
                })

        # Tính điểm tin cậy tổng thể (Confidence Score: 0.0 - 1.0)
        confidence_score = 0.95
        if violations:
            severity_weights = {"low": 0.15, "medium": 0.35, "high": 0.60, "critical": 0.95}
            max_penalty = max(severity_weights.get(v["severity"], 0.2) for v in violations)
            confidence_score = max(0.05, round(1.0 - max_penalty, 2))

        return {
            "success": True,
            "face_detected": face_res["face_detected"],
            "face_count": face_res["face_count"],
            "looking_at_screen": face_res["looking_at_screen"],
            "head_on_screen": face_res.get("head_on_screen", face_res["looking_at_screen"]),
            "head_pose": face_res["head_pose"],
            "gaze": face_res.get("gaze", {"gaze_direction": "center", "horizontal_ratio": 0.5, "is_deviated": False}),
            "liveness": face_res.get("liveness", {"ear": 0.3, "eyes_closed": False}),
            "lighting": lighting,
            "detected_objects": objects,
            "violations": violations,
            "confidence_score": confidence_score,
            "method": face_res.get("method", "none"),
            "degraded_fallback": (face_res.get("method") == "opencv_cascade"),
            "dhash": frame_dhash
        }

# Lazy singleton (tránh khởi tạo TFLite/PyTorch trước khi Celery fork gây deadlock mutex)
_proctor_detector_instance: Optional[AIProctorDetector] = None


def get_proctor_detector() -> AIProctorDetector:
    global _proctor_detector_instance
    if _proctor_detector_instance is None:
        _proctor_detector_instance = AIProctorDetector()
    return _proctor_detector_instance


class _LazyProctorDetectorProxy:
    """Proxy khởi tạo AIProctorDetector theo kiểu lazy để tránh deadlock TFLite/PyTorch khi Celery fork()."""
    def __getattr__(self, name: str):
        return getattr(get_proctor_detector(), name)


proctor_detector = _LazyProctorDetectorProxy()
