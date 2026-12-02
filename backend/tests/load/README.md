# Oculide 1.0 — Locust Performance & Load Testing Guide

Bộ kiểm thử tải (**Load, Stress & Endurance Testing**) dành cho hệ thống **Oculide 1.0** sử dụng **Locust**.

## 1. Các vai trò người dùng ảo (Virtual Users)

| User Class | Trọng số (Weight) | Mô tả kịch bản mô phỏng |
| :--- | :---: | :--- |
| `StudentExamUser` | 8 | Sinh viên đăng nhập, tải danh sách phòng, nội dung đề thi, lưu nháp code định kỳ (`POST /drafts`), chạy thử code Docker Sandbox (`POST /submissions/run`), lấy token LiveKit (`POST /livekit/tokens`), xem vi phạm cá nhân. |
| `InstructorProctorUser` | 2 | Giảng viên / Giám thị theo dõi phòng thi qua Panoptic Grid: polling `/rooms/{id}/dashboard`, `/rooms/{id}/scoreboard`, `/violations/room/{id}`, `/violations/room/{id}/ai-metrics`. |
| `AdminSystemUser` | 1 | Quản trị viên xem tổng quan hệ thống (`/admin/dashboard/overview`), phân trang người dùng, lịch thi toàn trường, nhật ký Audit Logs và sức khỏe hệ thống. |
| `PublicHealthUser` | 1 | Probe hạ tầng (`/health/liveness`, `/health/readiness`, `/api/v1/system/public-config`, `/api/v1/auth/my-ip`). |

## 2. Cài đặt

```bash
pip install locust>=2.29.0
```

## 3. Các kịch bản chạy kiểm thử (Test Scenarios)

### A. Chế độ giao diện trực quan (Web UI — Khuyến nghị khi demo)
```bash
locust -f backend/tests/load/locustfile.py --host http://localhost:8000
```
Mở trình duyệt tại `http://localhost:8089`, nhập số người dùng ảo (ví dụ `50`), Spawn rate (`5`), và bấm **Start**.

### B. Kịch bản 1 — Smoke / Baseline Test (10 users, 1 phút)
```bash
locust -f backend/tests/load/locustfile.py --host http://localhost:8000 \
  --headless -u 10 -r 2 -t 1m --tags smoke core \
  --html backend/tests/load/report_baseline_10u.html
```

### C. Kịch bản 2 — Normal Exam Room Load Test (50 users = 1 phòng thi 40 SV + giám thị + admin, 3 phút)
```bash
locust --config backend/tests/load/locust.conf --headless
```

### D. Kịch bản 3 — Peak Stress / Spike Test (150 users, mô phỏng đầu giờ thi / phút cuối nộp bài)
```bash
locust -f backend/tests/load/locustfile.py --host http://localhost:8000 \
  --headless -u 150 -r 20 -t 2m --exclude-tags sandbox \
  --html backend/tests/load/report_stress_150u.html
```

### E. Kịch bản 4 — Soak / Endurance Test (40 users liên tục 30 phút)
```bash
locust -f backend/tests/load/locustfile.py --host http://localhost:8000 \
  --headless -u 40 -r 4 -t 30m \
  --html backend/tests/load/report_soak_40u_30m.html
```

## 4. Biến môi trường tùy chỉnh (Optional)

| Biến môi trường | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `OCULIDE_STUDENT_USER` / `OCULIDE_STUDENT_PASS` | `student` / `admin123` | Tài khoản sinh viên kiểm thử |
| `OCULIDE_INSTRUCTOR_USER` / `OCULIDE_INSTRUCTOR_PASS` | `instructor` / `admin123` | Tài khoản giảng viên kiểm thử |
| `OCULIDE_ADMIN_USER` / `OCULIDE_ADMIN_PASS` | `admin` / `admin123` | Tài khoản quản trị viên kiểm thử |
| `OCULIDE_ROOM_ID` | Tự động tìm | ID phòng thi mục tiêu |
| `OCULIDE_SESSION_ID` / `OCULIDE_QUESTION_ID` | None | ID phiên thi & câu hỏi để test `POST /drafts` |
| `OCULIDE_SLA_P95_MS` | `1000` | Ngưỡng P95 SLA (ms) cho CI gate |
| `OCULIDE_SLA_FAIL_RATIO` | `0.01` | Ngưỡng tỷ lệ lỗi tối đa (1%) cho CI gate |
