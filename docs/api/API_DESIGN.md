# 📘 Oculide v1 - Tài Liệu Thiết Kế Kiến Trúc API (API Design Specification)

Tài liệu này mô tả đặc tả kỹ thuật đầy đủ của hệ thống **RESTful API** và giao thức **WebSocket Real-time** cho nền tảng **Oculide v1 (Online Coding Lab & AI-Proctored Examination System)**. Thiết kế được chuẩn hóa theo tiền tố `/api/v1`, đồng bộ trực tiếp với mã nguồn **FastAPI Backend**, cấu trúc **23 bảng CSDL SQL Server (`ExamSystem`)**, hàng đợi phân tán **Celery + Redis**, **LiveKit SFU**, **Docker Sandbox** và **Frontend Next.js 14**.

> **Tham chiếu đồng bộ:** Đặc tả máy sinh OpenAPI nằm tại [openapi.yaml](openapi.yaml) *(lưu ý: các endpoint Swagger/OpenAPI runtime `/docs`, `/redoc`, `/openapi.json` chỉ mở khi `DEBUG=True` hoặc trong môi trường kiểm thử `PYTEST_CURRENT_TEST`)*.

---

## 1. Nguyên Tắc & Quy Ước Thiết Kế Chung

### 1.1 Base URL, Versioning & Legacy Compatibility
- **Production REST API Base URL:**
  ```http
  https://api.oculide.id.vn/api/v1
  ```
- **Local Development REST API Base URL:**
  ```http
  http://localhost:8000/api/v1
  ```
- **Tương thích ngược (Legacy Alias):** Toàn bộ router dưới `/api/v1/*` và `/api/v1/system/public-config` đồng thời được gắn bí danh tương thích `/api/*` (`include_in_schema=False`). Mọi tích hợp mới bắt buộc dùng `/api/v1/*`.
- **WebSocket Real-time Endpoint:**
  - Production: `wss://api.oculide.id.vn/ws/{room_id}/{user_id}`
  - Local: `ws://localhost:8000/ws/{room_id}/{user_id}`
  - DevTunnels: Tự động ánh xạ từ host `-3000.` sang `-8000.` qua `wss://`.

### 1.2 HTTP Methods & Semantic Status Codes
| Phương thức | Ý nghĩa sử dụng | Mã phản hồi thành công | Mã lỗi phổ biến |
|---|---|---|---|
| **GET** | Truy vấn tài nguyên, cấu hình, báo cáo, xuất CSV | `200 OK` | `401`, `403`, `404`, `410` |
| **POST** | Tạo mới tài nguyên, xác thực, nộp bài, chạy code, đẩy tác vụ bất đồng bộ | `200 OK` / `201 Created` / `202 Accepted` | `400`, `401`, `403`, `404`, `409`, `422`, `423`, `429`, `503` |
| **PUT** | Cập nhật toàn bộ hoặc nhóm thông tin chính của tài nguyên | `200 OK` | `400`, `401`, `403`, `404`, `422` |
| **PATCH** | Cập nhật trạng thái, cấu hình giám sát phòng, duyệt vi phạm, đọc thông báo | `200 OK` | `400`, `401`, `403`, `404`, `409`, `422` |
| **DELETE** | Xóa tài nguyên hoặc dọn dẹp bộ đệm/sao lưu | `200 OK` / `204 No Content` | `400`, `401`, `403`, `404` |

### 1.3 Chuẩn Phản Hồi & Error Envelope
Các Exception Handler toàn cục trong `backend/main.py` chuẩn hóa mọi phản hồi lỗi (`RequestValidationError`, `HTTPException`, lỗi hệ thống `500`) theo cấu trúc JSON thống nhất (không rò rỉ stack trace hay thông báo lỗi SQL):

```json
{
  "success": false,
  "errorCode": "HTTP_403",
  "message": "Mật khẩu vào phòng (passcode) không chính xác",
  "detail": "Mật khẩu vào phòng (passcode) không chính xác"
}
```

- Khi gặp lỗi xác thực dữ liệu Pydantic (`422 Unprocessable Entity`): `errorCode` là `"VALIDATION_ERROR"`, `message` là `"Dữ liệu đầu vào không hợp lệ"`, `detail` là danh sách `{ "loc", "msg", "type" }`.
- Khi endpoint ném `HTTPException` với `detail` dạng object (ví dụ `SESSION_REVOKED`, `MAINTENANCE_MODE`, `ACCOUNT_PERMANENTLY_LOCKED`, `ACCOUNT_TEMP_LOCKED`, `LATE_APPROVAL_PENDING`, `LATE_ENTRY_REJECTED`, `SESSION_LOCKED`, `FACE_VERIFICATION_REQUIRED`), `errorCode` lấy từ `detail.code` (hoặc `detail.errorCode`), `message` lấy từ `detail.message`, và `detail` giữ nguyên object chi tiết.
- Khi bị giới hạn tần suất (`429 Too Many Requests`), phản hồi kèm header `Retry-After` và trường bổ sung `retry_after_seconds`:
  ```json
  {
    "success": false,
    "errorCode": "RATE_LIMIT_EXCEEDED",
    "message": "Bạn đang thao tác quá nhanh. Vui lòng đợi 15 giây rồi thử lại.",
    "detail": "Too Many Requests",
    "retry_after_seconds": 15
  }
  ```
- **Phân trang (Pagination):** Tùy phân hệ, phản hồi danh sách phân trang trả về một trong các cấu trúc:
  - Chuẩn `skip/limit` (`/api/v1/users`, `/api/v1/system-logs`): `{ "total": 120, "skip": 0, "limit": 50, "items": [...] }`
  - Chuẩn `page/limit` (`/api/v1/users/search`): `{ "items": [...], "total": 120, "page": 1, "limit": 20, "has_more": true }`
  - Chuẩn `page/page_size` Admin (`/api/v1/admin/users`, `/api/v1/admin/logs`, `/api/v1/admin/schedules`): `{ "total": 120, "page": 1, "page_size": 20, "total_pages": 6, "users|logs|schedules": [...] }`

### 1.4 Security, Middleware, Rate Limiting & RBAC
- **Cơ chế xác thực JWT (`HS256`):**
  - Truyền qua HTTP Header `Authorization: Bearer <access_token>` (riêng endpoint ảnh bảo mật `/uploads/snapshots/{filename}` và WebSocket `/ws/{room_id}/{user_id}` hỗ trợ thêm cookie `oculide_token` và query param `?token=` cho WebSocket).
  - **Access Token:** Thời hạn mặc định `45 phút` (cấu hình được qua `SystemSettingsModel.jwt_token_expiry_minutes`, từ `15` đến `1440` phút), chứa `sub`, `user_id`, `username`, `role`, `email`, `full_name`, `must_change_password`, `sessionId`, `jti`, `token_type="access"`.
  - **Refresh Token:** Thời hạn `7 ngày`, `token_type="refresh"`. Bị từ chối nếu dùng trực tiếp thay Access Token. Endpoint `/auth/refresh` áp dụng **Token Rotation** (thu hồi ngay `jti` cũ sau khi cấp cặp token mới).
- **Strict Single Active Session (First-In-Wins):**
  - Mỗi tài khoản chỉ duy trì 1 `activeSessionId` tại một thời điểm (lưu trên Redis `oculide:session:{user_id}` hoặc fallback tệp `backend/data/active_sessions.json`).
  - Đăng nhập trên thiết bị thứ hai khi phiên đầu còn heartbeat (`< 60s`) bị chặn với `409 Conflict` (`SESSION_LOCKED_BY_OTHER_DEVICE`). Client duy trì phiên qua `POST /api/v1/auth/heartbeat`.
  - Admin/Giám thị có thể mở khóa phiên từ xa (`POST /api/v1/admin/users/{id}/unlock-session` hoặc `POST /api/v1/users/{id}/unlock-session`).
- **Temporary Account Lockout & Maintenance Mode:**
  - Tài khoản bị khóa bởi Admin (`is_active = 0`) trả `403 Forbidden` (`ACCOUNT_PERMANENTLY_LOCKED`).
  - Nhập sai mật khẩu liên tiếp từ 5 lần trở lên bị tạm khóa (`423 Locked`, `ACCOUNT_TEMP_LOCKED`) kèm `retry_after_seconds` và `locked_until`.
  - Khi bật `maintenance_mode = true`, mọi role trừ `admin` bị từ chối với `503 Service Unavailable` (`MAINTENANCE_MODE`).
- **Middleware Pipeline (`backend/main.py`):**
  1. `TrustedHostMiddleware`: Chống Host Header Injection theo `TRUSTED_HOSTS`.
  2. `GZipMiddleware`: Nén phản hồi có kích thước `>= 500 bytes`.
  3. `rate_limit_middleware` (Redis + In-Memory Fallback):
     - Giới hạn mặc định: `600 req / 60s` theo từng `u:{user_id}` (nếu đã xác thực) hoặc IP.
     - Giới hạn riêng cho endpoint nhạy cảm: `/auth/login` (`200/60s` theo IP), `/auth/register` (`100/60s` theo IP), `/auth/forgot-password` (`30/60s` theo IP), `/auth/reset-password` (`30/60s` theo IP), `/auth/refresh` (`200/60s`), `/rooms/join` (`60/60s`), `/submissions/run` (`60/60s`), `/violations/verify-face` (`120/60s`).
     - Miễn trừ rate limit: `/health*`, `/docs`, `/redoc`, `/openapi.json`, và các `GET` tới `/auth/maintenance-status`, `/system/public-config`, `/auth/my-ip`.
  4. `request_context_middleware`: Bóc tách IP thực (chỉ tin cậy `X-Client-Public-IP`, `CF-Connecting-IP`, `True-Client-IP`, `X-Real-IP`, `X-Forwarded-For` khi peer nằm trong `TRUSTED_PROXIES`) và `User-Agent` để gắn tự động vào Audit Log.
  5. `CORSMiddleware`: Giới hạn theo `CORS_ORIGINS` (và regex `*.devtunnels.ms` khi `DEBUG=True`), cho phép các header `Authorization`, `Content-Type`, `Accept`, `Origin`, `X-Requested-With`, `X-Session-Id`, `X-Client-Public-IP`.
- **Hệ thống 3 Vai trò (RBAC) & Kiểm soát chống IDOR:**
  - `admin`: Quản trị người dùng, lịch thi cuối kỳ (`FINAL`), bộ đề cuối kỳ niêm phong, cấu hình hạ tầng, sao lưu `.bak`, xem bằng chứng & nhật ký kiểm toán. Không thanh tra phòng thực hành (`lab`).
  - `instructor`: Quản lý lớp học phần, bộ đề (`lab`, `practice`, `midterm`), phòng thi/lab, giám sát trực tiếp Panoptic Grid, thẩm định vi phạm AI, duyệt vào muộn, mở khóa phiên/miễn camera, chấm phúc khảo và kiểm tra đạo văn. Hỗ trợ đồng giám thị qua bảng `RoomProctors` (`verify_room_access`).
  - `student`: Đăng ký công khai (máy chủ ép cứng role `student`), tham gia lớp/phòng bằng `room_code` + `passcode`, kiểm tra thiết bị, xác thực khuôn mặt AI 1:1, làm bài thi trên Monaco IDE, lưu nháp, chạy thử code (`/submissions/run`), nộp bài (`/submissions` & `/rooms/{id}/submit-exam`), gửi SOS hỗ trợ kỹ thuật.

---

## 2. Ma Trận Ánh Xạ CSDL 23 Bảng & RESTful Resources

Cơ sở dữ liệu SQL Server (`ExamSystem` trong `database/schema.sql`) gồm **23 bảng** (22 bảng chính đánh số `1..22` và bảng `4b. ExamProctoringLogs`) cùng 2 Views (`vw_RoomOverview`, `vw_ViolationReport`) và 3 Stored Procedures (`sp_GetStudentViolationStats`, `sp_GetOnlineStudents`, `sp_GetStudentExamResults`):

| STT | Tên Bảng CSDL | Resource URI / Thành phần liên quan | Chức năng nghiệp vụ tương ứng |
|---|---|---|---|
| 1 | **`Roles`** | `/api/v1/auth`, `/api/v1/admin/users` | Định nghĩa 3 vai trò hệ thống (`admin`, `instructor`, `student`) |
| 2 | **`Users`** | `/api/v1/auth`, `/api/v1/users`, `/api/v1/admin/users` | Tài khoản người dùng, hồ sơ, khóa tạm thời (`failed_login_attempts`, `locked_until`) |
| 3 | **`AuthTokens`** | `/api/v1/auth`, `/api/v1/livekit/tokens` | Lưu trữ & thu hồi token khôi phục mật khẩu (`reset_password`), refresh và LiveKit |
| 4 | **`SystemAuditLogs`** | `/api/v1/system-logs`, `/api/v1/admin/logs`, `/api/v1/notifications` | Nhật ký kiểm toán (event code, category, severity, actor/target JSON, IP, User-Agent) |
| 4b | **`ExamProctoringLogs`** | Nội bộ dịch vụ ghi log giám sát | Nhật ký sự kiện giám sát phòng thi tách riêng khỏi audit log hệ thống |
| 5 | **`Semesters`** | `/api/v1/classes/semesters/*` | Danh mục học kỳ, năm học và tự động xác định học kỳ hiện tại |
| 6 | **`Classes`** | `/api/v1/classes` | Quản lý lớp học phần, mã học phần, giảng viên phụ trách, thời gian học |
| 7 | **`ClassEnrollments`** | `/api/v1/classes/{id}/students*`, `/api/v1/enrollments`, `/api/v1/rooms/{id}/enrollments` | Ghi danh sinh viên theo lớp học phần hoặc trực tiếp theo phòng |
| 8 | **`Questions`** | `/api/v1/questions` | Ngân hàng câu hỏi lập trình, giới hạn thời gian/bộ nhớ, ngôn ngữ cho phép |
| 9 | **`TestCases`** | `/api/v1/questions/{id}/test-cases`, `/api/v1/test-cases` | Bộ dữ liệu kiểm thử tự động (mẫu công khai / ẩn chấm điểm) |
| 10 | **`ExamTemplates`** | `/api/v1/templates`, `/api/v1/admin/templates`, `/api/v1/rooms/templates` | Bộ đề thi mẫu (`lab`, `midterm`, `final_exam`, `practice`, ...) |
| 11 | **`TemplateQuestions`** | `/api/v1/templates`, `/api/v1/rooms/{id}/exam-content` | Ánh xạ thứ tự và thang điểm câu hỏi trong từng bộ đề mẫu |
| 12 | **`Rooms`** | `/api/v1/rooms`, `/api/v1/admin/schedules` | Phòng thực hành (`lab`), phòng học (`classroom`), phòng thi (`exam` với `MIDTERM`/`FINAL`) |
| 13 | **`RoomProctors`** | Kiểm tra quyền `verify_room_access` & WebSocket | Phân công đồng giám thị / trợ giảng cho phòng thi |
| 14 | **`RoomMessages`** | `/api/v1/chat`, WebSocket `/ws/{room_id}/{user_id}` | Tin nhắn thông báo chung (`broadcast`) và hội thoại riêng (`direct`) trong phòng |
| 15 | **`ExamSessions`** | `/api/v1/sessions`, `/api/v1/rooms/join`, `/api/v1/rooms/{id}/exam-content` | Phiên làm bài, IP, fingerprint, trạng thái (`active`, `pending_late`, `locked`, ...), `face_embedding` |
| 16 | **`DeviceChecks`** | `/api/v1/device-checks`, `/api/v1/rooms/{id}/device-check` | Kết quả kiểm tra camera, microphone, độ trễ mạng, OS/browser trước khi vào phòng |
| 17 | **`Snapshots`** | `/api/v1/snapshots`, `/api/v1/violations/analyze`, `/uploads/snapshots/{filename}` | Ảnh chụp bằng chứng webcam kèm trạng thái nhận diện khuôn mặt & ánh nhìn |
| 18 | **`CodeDrafts`** | `/api/v1/drafts` | Tự động lưu bản nháp code (`UPSERT` theo cặp `session_id`, `question_id`) |
| 19 | **`SupportRequests`** | `/api/v1/support` | Yêu cầu hỗ trợ kỹ thuật, xin mở khóa bài thi hoặc miễn camera |
| 20 | **`Violations`** | `/api/v1/violations`, `/api/v1/admin/evidence/violations` | Nhật ký vi phạm AI & trình duyệt, độ tin cậy, ảnh bằng chứng, trạng thái phúc khảo |
| 21 | **`Submissions`** | `/api/v1/submissions`, `/api/v1/rooms/{id}/submit-exam`, `/api/v1/admin/evidence/submissions` | Bài nộp mã nguồn chính thức của sinh viên qua các lần nộp |
| 22 | **`GradingResults`** | `/api/v1/grading-results`, `/api/v1/submissions/{id}/results` | Kết quả chạy từng test case từ Docker Sandbox Auto-Grader |

---

## 3. Chi Tiết Các Phân Hệ Endpoints (API Specification)

### 3.0 Health Check, Public Config & Protected Media (`main.py`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/health` | `GET` | Public | Kiểm tra tổng thể kết nối SQL Server & Redis (`healthy` / `degraded` `200`, `unhealthy` `503`) |
| `/health/liveness` | `GET` | Public | Liveness probe cho Docker/K8s (`{"status": "alive"}`) |
| `/health/readiness` | `GET` | Public | Readiness probe kiểm tra SQL Server (`200` `ready` hoặc `503` `unhealthy`) |
| `/api/v1/system/public-config` | `GET` | Public | Trả về `maintenance_mode`, `maintenance_message`, `maintenance_ends_at`, `allowed_email_domain` cho trang đăng nhập |
| `/uploads/snapshots/{filename}` | `GET` | Authenticated (Header hoặc Cookie `oculide_token`) | Phục vụ ảnh bằng chứng webcam có kiểm tra tên file an toàn và RBAC (Admin: mọi ảnh; Instructor: chỉ phòng mình quản lý; Student: chỉ ảnh của chính mình) |

---

### 3.1 Authentication API (`/api/v1/auth`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/register` | `POST` | Public | Đăng ký tài khoản mới (`201`). Máy chủ ép cứng role `student`, kiểm tra `allowed_email_domain` và gửi email chào mừng bất đồng bộ |
| `/my-ip` | `GET` | Public | Trả về IP client đã được bóc tách an toàn qua `TRUSTED_PROXIES` |
| `/login` | `POST` | Public | Đăng nhập bằng `username` hoặc `email` + `password`. Trả `TokenResponse` (`access_token`, `refresh_token`, `user`). Hỗ trợ khóa vĩnh viễn (`403`), tạm khóa sai mật khẩu (`423`), bảo trì (`503`), chặn đăng nhập trùng phiên (`409`) |
| `/refresh` | `POST` | Public (Refresh Token) | Xác thực Refresh Token, kiểm tra thu hồi JTI/session/password-change, xoay vòng JTI (Rotation) và cấp cặp token mới |
| `/me` | `GET` | Authenticated | Lấy hồ sơ người dùng hiện tại từ CSDL |
| `/forgot-password` | `POST` | Public | Gửi liên kết đặt lại mật khẩu (token có hạn 15 phút) qua email. Trả phản hồi đồng nhất chống Account Enumeration |
| `/reset-password` | `POST` | Public (Reset Token) | Đặt lại mật khẩu mới bằng token từ email và thu hồi toàn bộ phiên/JWT cũ |
| `/profile` | `PUT` | Authenticated | Cập nhật hồ sơ cá nhân (`full_name`, `email`, `department`, `academic_rank`, `phone_number`, `avatar_url`). Kiểm tra `allowed_email_domain`, chặn URL avatar độc hại, chỉ Admin được sửa `student_id` |
| `/change-password` | `PUT` | Authenticated | Đổi mật khẩu (xác minh `current_password`) và thu hồi toàn bộ phiên cũ |
| `/maintenance-status` | `GET` | Public | Trạng thái bảo trì hiện tại và cảnh báo bảo trì sắp diễn ra (`<= 5 phút`) |
| `/heartbeat` | `POST` | Authenticated | Gia hạn nhịp tim phiên làm việc duy nhất (`activeSessionId`); trả `401 SESSION_REVOKED` nếu phiên đã bị mở khóa/thu hồi |
| `/logout` | `POST` | Public / Token | Thu hồi `jti` của Access Token và giải phóng `activeSessionId` nếu khớp phiên hiện tại |

---

### 3.2 Users API (`/api/v1/users`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/search` | `GET` | Admin | Tìm kiếm nhanh người dùng không dấu tiếng Việt (`role`, `q`, `limit`, `page`), ưu tiên khớp chính xác mã định danh |
| `/bulk-lookup` | `POST` | Admin | Đối chiếu hàng loạt danh sách MSSV / mã định danh (`codes`, `role`), trả về `matched` và `not_found` |
| `/{user_id}/unlock-session` | `POST` | Instructor, Admin | Giải phóng phiên đăng nhập đang khóa (`SessionManager.clear_session`) và gỡ khóa tạm thời (`reset_user_lockout`) cho sinh viên thuộc lớp/phòng mình quản lý |
| `/` | `GET` | Admin | Danh sách người dùng phân trang (`skip`, `limit`, `role`, `search`, `is_active`) |
| `/me` | `GET` | Authenticated | Lấy thông tin tài khoản hiện tại |
| `/{user_id}` | `GET` | Authenticated | Lấy chi tiết tài khoản (Admin xem mọi người; role khác chỉ xem chính mình) |
| `/{user_id}` | `PUT` | Authenticated | Cập nhật hồ sơ (`full_name`, `email`, và `student_id` nếu là Admin) |
| `/{user_id}` | `DELETE` | Admin | Xóa người dùng khỏi hệ thống (chặn tự xóa chính mình) |

---

### 3.3 Admin Management API (`/api/v1/admin`)

*Toàn bộ router `/api/v1/admin` gắn dependency `admin_required` ở cấp router.*

| Endpoint | Method | Mô tả chức năng |
|---|---|---|
| `/users` | `GET` | Danh sách người dùng phân trang (`page`, `page_size`, `role`, `search`) |
| `/users/sessions` | `GET` | Danh sách trạng thái phiên hoạt động của người dùng trong `SessionManager` |
| `/users/{user_id}/unlock-session` | `POST` | Admin giải phóng phiên đăng nhập & gỡ khóa tạm thời cho tài khoản |
| `/users` | `POST` | Tạo tài khoản mới (`201`), tự suy ra `username` từ phần trước `@` của email, tự sinh mật khẩu nếu trống và gửi email thông tin đăng nhập |
| `/users/{user_id}` | `GET` | Xem chi tiết người dùng theo ID |
| `/users/{user_id}` | `PUT` | Cập nhật thông tin, vai trò, trạng thái kích hoạt (thu hồi token cũ nếu đổi role hoặc khóa tài khoản) |
| `/users/{user_id}/status` | `PUT` | Khóa hoặc kích hoạt tài khoản (`is_active: bool`), chặn tự khóa chính mình |
| `/users/{user_id}/role` | `PUT` | Thay đổi vai trò (`admin`, `instructor`, `student`) và thu hồi token cũ |
| `/users/{user_id}/reset-password` | `POST` | Đặt lại mật khẩu ngẫu nhiên (12 ký tự), thu hồi token cũ và gửi email |
| `/users/{user_id}` | `DELETE` | Xóa tài khoản người dùng (chặn tự xóa chính mình) |
| `/users/batch-import` | `POST` | Nhập hàng loạt tài khoản từ JSON/Excel đã parse (`BatchImportRequest`), kiểm tra domain email và gửi email từng tài khoản |
| `/system/overview` | `GET` | Thống kê tổng quan số lượng phòng, người dùng, bài nộp từ CSDL |
| `/dashboard/overview` | `GET` | Dữ liệu KPI thực tế 7 ngày gần nhất, cơ cấu người dùng, trạng thái dịch vụ và dung lượng lưu trữ cho Admin Dashboard |
| `/system/health` | `GET` | Kiểm tra độ trễ & trạng thái thực tế của Core API, SQL Server, Redis, LiveKit TCP, Docker Daemon và tài nguyên Host |
| `/system/storage` | `GET` | Thống kê số lượng bản ghi các bảng lớn và dung lượng đĩa cứng (`StorageStatsResponse`) |
| `/system/settings` | `GET` | Đọc cấu hình hạ tầng (`SystemSettingsModel`) từ `backend/data/system_settings.json` |
| `/system/settings` | `PUT` | Cập nhật cấu hình hạ tầng (giới hạn worker, kích thước file, domain email, bảo trì, chính sách backup) kèm tự động sao lưu nếu bật `backup_on_maintenance` |
| `/system/settings/reset` | `POST` | Khôi phục cấu hình hạ tầng về mặc định an toàn |
| `/system/backups` | `GET` | Liệt kê các tệp sao lưu `.bak` trên máy chủ kèm dung lượng và checksum |
| `/system/backups` | `POST` | Kích hoạt sao lưu thủ công toàn bộ CSDL SQL Server ra tệp `.bak` (`201`) |
| `/system/backups/{filename}/download` | `GET` | Tải tệp sao lưu `.bak` về máy quản trị viên |
| `/system/backups/{filename}` | `DELETE` | Xóa tệp sao lưu trên đĩa cứng |
| `/system/backups/cleanup` | `POST` | Dọn dẹp bản sao lưu quá hạn theo `backup_retention_days` và `backup_max_copies` |
| `/logs` | `GET` | Truy vấn nhật ký kiểm toán phân trang (`page`, `page_size`, `log_level`, `module`, `user_id`, `role`, `search`) |
| `/search` | `GET` | Tìm kiếm toàn cục theo từ khóa `q` trên `Users`, `Classes` và `Rooms` |
| `/evidence/violations` | `GET` | Truy xuất hồ sơ bằng chứng vi phạm AI phục vụ thanh tra/hậu kiểm (lọc `room_id`, `student_id`, `review_status`) |
| `/evidence/violations/{violation_id}/review` | `PATCH` | Duyệt phúc khảo biên bản vi phạm (`confirmed` / `rejected`) |
| `/evidence/submissions` | `GET` | Truy xuất danh sách bài nộp và mã nguồn phục vụ chấm phúc khảo (`room_id`, `student_id`) |
| `/templates` | `GET` | Lấy danh sách bộ đề mẫu toàn trường (`room_type`, `template_type`) |
| `/templates` | `POST` | Tạo bộ đề thi chính thức (`201`, mặc định `final_exam`) |
| `/schedules/overview` | `GET` | KPI lịch thi toàn trường (tổng ca thi, đang diễn ra, sắp tới, đã xong, thí sinh ghi danh; loại trừ phòng `lab`) |
| `/schedules` | `GET` | Danh sách lịch/ca thi toàn trường có lọc (`status`, `class_id`, `room_type`, `search`, `page`, `page_size`) và tự động đóng phòng quá `end_time` |
| `/schedules/{room_id}` | `GET` | Chi tiết ca thi và trạng thái điểm danh/thiết bị/điểm/vi phạm của từng thí sinh (chặn truy cập phòng `lab`) |
| `/schedules/{room_id}/status` | `PATCH` | Đổi trạng thái ca thi (`chua_mo`, `dang_dien_ra`, `da_dong`, `huy`) |
| `/schedules/{room_id}` | `DELETE` | Xóa ca thi khỏi hệ thống (chỉ cho phép khi chưa có bài nộp, chặn với phòng `lab`) |
| `/schedules/final-exam` | `POST` | Tạo ca thi kết thúc học phần (`room_type='exam'`, `session_type='FINAL'`, tự sinh `room_code` và `passcode` 6 chữ số) |
| `/schedules/{room_id}/attach-template` | `PUT` | Gán hoặc đổi bộ đề cuối kỳ (`final_exam` / `exam`) cho ca thi `FINAL` |
| `/schedules/{room_id}/create-and-attach-template` | `POST` | Tạo mới bộ đề `final_exam` kèm câu hỏi/test case và gán ngay vào ca thi `FINAL` |
| `/schedules/{room_id}/students/{student_id}/live-screen` | `GET` | Thanh tra xem code draft mới nhất và snapshot webcam gần nhất của sinh viên trong ca thi |

---

### 3.4 System Logs API (`/api/v1/system-logs`)

*Tất cả endpoint dưới `/api/v1/system-logs` yêu cầu quyền `Admin`.*

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `GET` | Admin | Truy vấn nhật ký kiểm toán với bộ lọc nâng cao (`skip`, `limit`, `log_level`, `severity`, `category`, `status`, `module`, `user_id`, `role`, `search`, `date_range` [`today`\|`7d`], `start_date`, `end_date`) |
| `/export` | `GET` | Admin | Xuất tối đa 2000 bản ghi nhật ký ra file CSV chuẩn UTF-8 BOM (đã xử lý chống CSV Formula Injection) |
| `/` | `POST` | Admin | Ghi nhận bản ghi nhật ký kiểm toán mới (`201`) |

---

### 3.5 Classes & Semesters API (`/api/v1/classes`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Instructor, Admin | Tạo lớp học phần mới (`201`), bắt buộc có `start_date` và `end_date`; tự suy ra học kỳ nếu chưa truyền |
| `/` | `GET` | Authenticated | Admin xem tất cả (có thể lọc `instructor_id`), Giảng viên xem lớp mình phụ trách, Sinh viên xem lớp đã ghi danh |
| `/students/search` | `GET` | Instructor, Admin | Tìm kiếm sinh viên theo `q` (MSSV, họ tên, email, username), kèm cờ `is_enrolled` theo `class_id`/`class_code` |
| `/semesters/current` | `GET` | Public | Tính toán học kỳ hiện tại hoặc theo ngày `date` (`YYYY-MM-DD`) |
| `/semesters/list` | `GET` | Public | Lấy danh sách toàn bộ học kỳ từ bảng `Semesters` |
| `/{class_id}` | `GET` | Authenticated | Xem chi tiết lớp học phần (hỗ trợ ID hoặc mã lớp, kiểm tra quyền truy cập qua `verify_class_access`) |
| `/{class_id}` | `PUT` | Instructor, Admin | Cập nhật thông tin lớp học phần (Giảng viên chỉ sửa lớp của mình) |
| `/{class_id}` | `DELETE` | Instructor, Admin | Xóa lớp học phần (Giảng viên chỉ xóa lớp của mình) |
| `/{class_id}/students` | `GET` | Instructor, Admin | Danh sách sinh viên đã ghi danh trong lớp |
| `/{class_id}/rooms` | `GET` | Instructor, Admin | Danh sách các phòng Lab/Thi thuộc lớp học phần |
| `/{class_id}/students` | `POST` | Instructor, Admin | Ghi danh một sinh viên vào lớp (`dang_hoc`, `hoc_ghep`, `hoc_lai`, `hoc_vuot`); trả `409` nếu đã ghi danh |
| `/{class_id}/students/batch` | `POST` | Instructor, Admin | Ghi danh hàng loạt danh sách `student_ids` vào lớp học phần |
| `/{class_id}/students/{student_user_id}` | `DELETE` | Instructor, Admin | Xóa sinh viên khỏi lớp học phần |

---

### 3.6 Rooms Management (`/api/v1/rooms`) & Enrollments (`/api/v1/enrollments`)

#### 3.6.1 Rooms (`/api/v1/rooms`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/templates` | `GET` | Instructor, Admin | Lấy danh sách bộ đề mẫu theo `room_type` (lọc theo quyền sở hữu đối với Giảng viên) |
| `/lobby/{room_code}` | `GET` | Authenticated | Lấy thông tin phòng chờ & danh sách điểm danh (`RoomLobbyResponse`). Ẩn `passcode` và email thí sinh khác đối với Sinh viên |
| `/{room_id}/status` | `PATCH` | Instructor, Admin | Đổi trạng thái phòng (`chua_mo`, `dang_dien_ra`, `da_dong`, `da_huy`, `waiting`, `in_progress`, `ended`). Kiểm tra có đề thi trước khi mở, phát hiện xung đột phòng đang mở (`409` trừ khi `force_close_conflicts=true`), chặn Giảng viên kết thúc sớm ca thi (`exam`/`midterm`/`final`), phát WS `ROOM_ENDED` / `ROOM_STATUS_CHANGED` |
| `/{room_id}/attendance` | `POST` | Instructor | Điểm danh thủ công thí sinh trong phòng chờ (`status`: `waiting` \| `absent`) |
| `/` | `POST` | Instructor, Admin | Tạo phòng học (`classroom`), thực hành (`lab`/`LAB`) hoặc phòng thi (`exam`/`MIDTERM`/`FINAL`). Chặn Giảng viên tạo ca thi `FINAL` / cuối kỳ; tự khởi tạo LiveKit room (`201`) |
| `/join` | `POST` | Authenticated | Thí sinh đã đăng nhập tham gia phòng bằng `room_code` và `passcode`. Kiểm tra hết hạn phòng (`410`), kiểm tra thuộc lớp học phần, chặn vào lại nếu đã nộp bài, xác định trạng thái đi muộn (`is_late`), trả `StudentJoinRoomResponse` (ẩn `passcode`) |
| `/{room_id}/device-check` | `POST` | Authenticated | Lưu kết quả kiểm tra camera/mic/mạng và ghi nhận phiên lobby cho sinh viên vào đúng giờ (gắn luôn face baseline nếu có) |
| `/{room_code}/student-status` | `GET` | Authenticated | Endpoint nhẹ cho màn hình chờ polling trạng thái phòng (tự động chuyển `dang_dien_ra` khi đến `start_time`), trạng thái nộp bài và trạng thái duyệt vào muộn (`late_approval_status`) |
| `/` | `GET` | Authenticated | Liệt kê phòng theo vai trò (`room_type`, `skip`, `limit`); ẩn `passcode` với Sinh viên |
| `/public/{room_code}` | `GET` | Public | Lấy thông tin công khai của phòng (`requires_passcode`, thời gian, trạng thái; trả `410` nếu đã kết thúc/hủy) |
| `/{room_id}` | `GET` | Authenticated | Xem chi tiết cấu hình phòng (kiểm tra quyền truy cập và ẩn `passcode` với Sinh viên) |
| `/{room_id}` | `PUT` | Instructor, Admin | Cập nhật cấu hình phòng (chặn Giảng viên gia hạn `duration_minutes` cho phòng `exam`) |
| `/{room_id}/template` | `PATCH` | Instructor, Admin | Gán hoặc đổi bộ đề (`template_id` số nguyên hoặc mã code) cho phòng theo `room_id`; chặn Giảng viên gán đề `final_exam` |
| `/by-code/{room_code}/template` | `PATCH` | Instructor, Admin | Gán hoặc đổi bộ đề cho phòng theo `room_code` |
| `/{room_id}/publish` | `GET` | Authenticated | Xem trạng thái công bố điểm (`results_published`, `published_student_ids`, `hidden_student_ids`) |
| `/{room_id}/publish` | `PATCH` | Instructor, Admin | Công bố hoặc ẩn điểm cho toàn phòng hoặc từng sinh viên cụ thể (`student_id` + `is_published`) |
| `/by-code/{room_code}` | `DELETE` | Instructor, Admin | Xóa phòng thi và đóng phòng LiveKit tương ứng theo `room_code` (`204`) |
| `/{room_id}` | `DELETE` | Instructor, Admin | Xóa phòng thi và đóng phòng LiveKit tương ứng theo `room_id` (`204`) |
| `/{room_id}/dashboard` | `GET` | Instructor, Admin | Dữ liệu Panoptic Grid View tổng hợp thí sinh online, số vi phạm, thời lượng và snapshot mới nhất |
| `/{room_id}/scoreboard` | `GET` | Authenticated | Bảng điểm thời gian thực (`sort_by`: `score` \| `violations_desc` \| `violations_asc`). Sinh viên chỉ xem được khi phòng đã công bố kết quả |
| `/{room_id}/exam-content` | `GET` | Authenticated | Lấy đề thi & test case công khai cho IDE thi. Thực thi nghiêm ngặt các cổng kiểm soát: đã nộp bài (`403`), duyệt vào trễ (`LATE_APPROVAL_PENDING` / `LATE_ENTRY_REJECTED`), phiên bị khóa (`SESSION_LOCKED`), và bắt buộc xác thực khuôn mặt AI (`FACE_VERIFICATION_REQUIRED`, trừ thí sinh được miễn camera) |
| `/{room_id}/submit-exam` | `POST` | Student | Xác nhận nộp bài thi chính thức, khóa nộp lại, đẩy chấm lại bài nộp mới nhất mỗi câu hỏi (khi khác `classroom`) và phát WS `student_submitted` |
| `/{room_id}/proctoring-config` | `PATCH` | Instructor, Admin | Cập nhật cấu hình giám sát phòng real-time (`requireCamera`, `lockdownFullscreen`, `allowTabSwitch`, `blockTabSwitch`, `aiFaceDetection`, `aiObjectDetection`, `requireScreenShare`, `autoLock`, `maxViolationsAllowed`) hoặc miễn camera riêng từng thí sinh (`student_id`, `camera_exempt`, `reason`) kèm phát WS `student_config_update` & `room_config_update` |
| `/{room_id}/config` | `GET` | Authenticated | Lấy cấu hình runtime phòng (`allowed_languages`, `proctoring_config`, `sandbox_limits`) |
| `/{room_id}/enrollments` | `GET` | Instructor, Admin | Lấy danh sách sinh viên ghi danh trực tiếp vào phòng |
| `/{room_id}/enrollments` | `POST` | Instructor, Admin | Ghi danh hàng loạt `student_ids` vào phòng |
| `/{room_id}/enrollments/{student_id}` | `DELETE` | Instructor, Admin | Xóa sinh viên khỏi danh sách phòng (`204`) |

#### 3.6.2 Enrollments (`/api/v1/enrollments`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Instructor, Admin | Ghi danh 1 sinh viên vào phòng (`room_id`, `student_id`) (`201`) |
| `/room/{room_id}` | `GET` | Authenticated | Lấy danh sách ghi danh của phòng (kiểm tra quyền tham gia/quản lý phòng) |
| `/room/{room_id}/student/{student_id}` | `DELETE` | Instructor, Admin | Xóa ghi danh sinh viên khỏi phòng |
| `/check` | `GET` | Authenticated | Kiểm tra nhanh sinh viên đã ghi danh vào phòng chưa (`room_id`, `student_id`) |

---

### 3.7 Exam Templates API (`/api/v1/templates`)

*Ràng buộc thang điểm: Tổng `max_points` của các câu hỏi trong bộ đề không vượt quá `10.0` điểm.*

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `GET` | Instructor, Admin | Admin chỉ lấy các bộ đề `final`; Giảng viên lấy các bộ đề do mình tạo (hỗ trợ lọc `room_type`) |
| `/usage` | `GET` | Instructor, Admin | Thống kê các lớp/phòng đã sử dụng từng bộ đề mẫu |
| `/{template_identifier}` | `GET` | Instructor, Admin | Chi tiết bộ đề (theo ID hoặc mã `template_code`) kèm câu hỏi và test cases; Giảng viên bị chặn xem đề `final`/`final_exam` hoặc đề của giảng viên khác |
| `/` | `POST` | Instructor | Giảng viên tạo bộ đề mới (`201`, bị chặn tạo loại `final`/`final_exam` hoặc tiêu đề cuối kỳ) |
| `/{template_identifier}` | `PUT` | Instructor, Admin | Cập nhật bộ đề (Admin chỉ sửa đề cuối kỳ; Giảng viên chỉ sửa đề `lab`/`practice`/`midterm` của mình) |
| `/{template_identifier}` | `DELETE` | Instructor, Admin | Xóa bộ đề (áp dụng cùng quy tắc phân tách quyền đề cuối kỳ vs đề thường) |

---

### 3.8 Questions (`/api/v1/questions`) & Test Cases (`/api/v1/test-cases`)

#### 3.8.1 Questions (`/api/v1/questions`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Instructor | Tạo câu hỏi mới cho phòng thuộc quyền sở hữu của mình (có thể gửi kèm mảng `test_cases`) (`201`) |
| `/room/{room_id}` | `GET` | Authenticated | Lấy danh sách câu hỏi trong phòng (Sinh viên phải có phiên hợp lệ và không thấy test case ẩn) |
| `/{question_id}` | `GET` | Authenticated | Lấy chi tiết 1 câu hỏi (chặn Sinh viên truy cập câu hỏi ngân hàng chưa gắn phòng; ẩn test case ẩn) |
| `/{question_id}` | `PUT` | Instructor | Cập nhật nội dung/giới hạn/điểm câu hỏi của phòng mình |
| `/{question_id}` | `DELETE` | Instructor | Xóa câu hỏi của phòng mình (`204`) |
| `/{question_id}/test-cases` | `GET` | Instructor, Admin | Xem toàn bộ test cases của câu hỏi (bao gồm test case ẩn) |
| `/{question_id}/test-cases` | `POST` | Instructor | Thêm test case mới cho câu hỏi (`201`) |
| `/{question_id}/test-cases/{test_case_id}` | `PUT` | Instructor | Cập nhật test case của câu hỏi |
| `/{question_id}/test-cases/{test_case_id}` | `DELETE` | Instructor | Xóa test case khỏi câu hỏi (`204`) |

#### 3.8.2 Test Cases (`/api/v1/test-cases`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Instructor | Tạo mới test case theo `question_id` (`201`) |
| `/question/{question_id}` | `GET` | Authenticated | Lấy danh sách test cases của câu hỏi (Sinh viên chỉ thấy test case công khai trong phòng đang mở) |
| `/{test_case_id}` | `GET` | Authenticated | Xem chi tiết 1 test case (chặn Sinh viên xem test case `is_hidden=true`) |
| `/{test_case_id}` | `PUT` | Instructor | Cập nhật test case (chỉ chủ phòng) |
| `/{test_case_id}` | `DELETE` | Instructor | Xóa test case (chỉ chủ phòng) |

---

### 3.9 Submissions (`/api/v1/submissions`) & Grading Results (`/api/v1/grading-results`)

#### 3.9.1 Submissions & Code Execution (`/api/v1/submissions`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Student | Nộp bài làm cho câu hỏi thuộc phòng (`201`). Chặn nộp lại nếu đã hoàn tất nộp bài phòng thi. Với `classroom` lưu trạng thái `saved`; với `lab`/`exam` đẩy task `grade_submission` vào hàng đợi Celery `grading` (fallback chấm đồng bộ nếu mất Celery) |
| `/run` | `POST` | Authenticated | Chạy thử code với `custom_input` (`python`, `cpp`/`c++`, `java`) qua Celery worker `grading` hoặc Docker Sandbox trực tiếp, không lưu điểm |
| `/my` | `GET` | Authenticated | Lấy danh sách bài nộp của chính người dùng hiện tại (`room_id`, `skip`, `limit`) |
| `/{submission_id}` | `GET` | Authenticated | Lấy chi tiết bài nộp và kết quả chấm (ẩn chi tiết test case ẩn với Sinh viên) |
| `/{submission_id}/results` | `GET` | Authenticated | Lấy danh sách kết quả từng test case của bài nộp (ẩn input/expected/actual của test case ẩn với Sinh viên) |
| `/room/{room_id}/plagiarism` | `GET` | Instructor, Admin | Kiểm tra đạo văn AST (Python) & Lexer/Token 4-gram Jaccard (C/C++/Java) giữa các bài nộp trong phòng (`threshold` mặc định `0.78`) |
| `/ide-telemetry` | `POST` | Authenticated | Phân tích nhịp độ gõ phím (`prev_len`, `curr_len`, `elapsed_sec`, `keystroke_count`). Phát hiện dán/tiêm code đột ngột (`>= 120` ký tự trong `<= 10s` với keystroke `< 25%`): lần đầu cảnh báo mềm (`warning_only`), tái phạm ghi nhận vi phạm `copy_paste` |
| `/room/{room_id}` | `GET` | Instructor, Admin | Lấy toàn bộ bài nộp trong phòng (`skip`, `limit`) |
| `/student/{student_id}` | `GET` | Authenticated | Lịch sử bài nộp của một sinh viên (kiểm tra IDOR và quyền quản lý lớp/phòng) |
| `/question/{question_id}` | `GET` | Instructor, Admin | Toàn bộ bài nộp cho một câu hỏi (`skip`, `limit`) |
| `/{submission_id}/status` | `PATCH` | Instructor, Admin | Cập nhật thủ công trạng thái bài nộp (`pending`, `grading`, `completed`, `failed`, `saved`, `system_error`, `SYSTEM_ERROR`) |

#### 3.9.2 Grading Results (`/api/v1/grading-results`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/submission/{submission_id}` | `GET` | Authenticated | Lấy danh sách `GradingResults` của một bài nộp (kiểm tra quyền truy cập và ẩn chi tiết test case ẩn với Sinh viên) |
| `/{result_id}` | `GET` | Authenticated | Lấy chi tiết 1 kết quả chấm theo `result_id` |

---

### 3.10 Exam & Practice Sessions API (`/api/v1/sessions`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Student (Authenticated) | Khởi tạo phiên làm bài (`201`), ghi nhận IP, User-Agent, `browser_fingerprint` và gắn mẫu khuôn mặt baseline nếu có. Nếu đã có phiên đang mở/bị khóa/chờ duyệt muộn thì trả về phiên hiện tại (tránh tạo rác); kiểm tra khung giờ `exam`, `max_attempts`, và đặt `pending_late` + phát WS `late_entry_request` nếu phòng đã ở trạng thái `dang_dien_ra`/`in_progress` |
| `/room/{room_id}` | `GET` | Instructor, Admin | Danh sách phiên làm bài trong phòng (hỗ trợ `active_only`) |
| `/student/{student_id}` | `GET` | Authenticated | Lịch sử phiên thi của sinh viên (`room_id`, `active_only`, chống IDOR) |
| `/{session_id}` | `GET` | Authenticated | Chi tiết một phiên thi (chống IDOR) |
| `/{session_id}/status` | `PATCH` | Authenticated | Cập nhật trạng thái phiên (`active`, `completed`, `terminated`, `abandoned`, `locked`). Sinh viên bị chặn tự mở khóa phiên `locked`/`disqualified`/`kicked`/`terminated`/`completed` |
| `/{session_id}/tab-warned` | `POST` | Authenticated | Đánh dấu phiên đã nhắc nhở chuyển tab lần đầu (`tab_warned = true`) để tải lại trang không reset lượt nhắc |
| `/{session_id}/end` | `POST` | Authenticated | Kết thúc phiên làm bài chính thức (`end_session`) |
| `/room/{room_id}/unlock/{student_id}` | `POST` | Instructor, Admin | Mở khóa bài thi từ xa: khôi phục `ExamSessions.status = 'active'`, cập nhật `last_unlocked_at`, cấp grace period 8s trên Redis (`face_unlock_grace:{session_id}`), xóa state proctoring cũ và phát WS `student_unlocked` |
| `/room/{room_id}/late-approval/{student_id}` | `POST` | Instructor, Admin | Duyệt (`approve` -> `late`) hoặc từ chối (`reject` -> `rejected_late`) thí sinh vào phòng trễ giờ kèm phát WS `late_entry_approved` / `late_entry_rejected` và `late_entry_resolved` |

---

### 3.11 AI Proctoring, Violations (`/api/v1/violations`) & Snapshots (`/api/v1/snapshots`)

#### 3.11.1 Violations & AI Proctoring (`/api/v1/violations`)

- **Cơ chế Risk Engine & Auto-Lock (`database/violation_db.py`):**
  - Trọng số điểm rủi ro theo `severity`: `low = 0`, `medium / warning = 2`, `high = 4`, `critical = 6` (bỏ qua vi phạm đã `rejected` và chỉ tính từ mốc `last_unlocked_at` gần nhất).
  - Tự động khóa phiên (`ExamSessions.status = 'locked'`) khi bật `autoLock` và `risk_score >= 20` hoặc số vi phạm hiệu lực `>= maxViolationsAllowed` (mặc định `3`), **hoặc** khi phát hiện `face_mismatch` (nếu thí sinh không thuộc diện miễn camera và bật `aiFaceDetection`).
- **Xác thực sinh trắc học 1:1:** Sử dụng OpenCV **YuNet** + **SFace** (`FACE_SIMILARITY_THRESHOLD = 0.36`) kết hợp **YOLOv8** & **MediaPipe FaceMesh**.

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Authenticated | Ghi nhận sự kiện vi phạm (browser event: `tab_switch`, `copy_paste`, `fullscreen_exit`, ...), tự động bỏ qua nếu phòng là `classroom`. Lưu ảnh base64 an toàn (<= 2MB, xác thực magic bytes JPEG/PNG/WEBP), phát WS `violation_alert` và `session_locked` nếu bị khóa |
| `/ai-event` | `POST` | Instructor, Admin | Webhook nhận sự kiện vi phạm trực tiếp từ mô-đun AI bên ngoài (`201`) |
| `/verify-face` | `POST` | Authenticated | Kiểm tra khung hình qua Celery worker `verify_face_frame` (YOLOv8 + MediaPipe/YuNet + SFace). Kiểm tra camera che/tắt, số người/khuôn mặt (`1`), chất lượng chính diện và lưu vector `face_embedding` + `baseline_face_url` vào Redis/`ExamSessions` khi `enroll=true` |
| `/analyze` | `POST` | Authenticated | Tiếp nhận snapshot webcam và đẩy vào hàng đợi Celery `proctoring` (`202 Accepted`). Bỏ qua nếu phòng là `classroom` hoặc sinh viên có `cameraExempt=true` với sự kiện camera. Trả `503` (`status="degraded"`) và phát WS `proctoring_degraded` nếu mất hàng đợi |
| `/session/{session_id}` | `GET` | Authenticated | Lấy danh sách vi phạm của một phiên thi |
| `/my` | `GET` | Authenticated | Lấy toàn bộ vi phạm của chính sinh viên đang đăng nhập (`room_id`, `class_id`) |
| `/student/{student_id}` | `GET` | Authenticated | Lấy danh sách vi phạm của sinh viên (`room_id`, `class_id`, chống IDOR) |
| `/class/{class_id}` | `GET` | Instructor, Admin | Toàn bộ vi phạm thuộc một lớp học phần (hỗ trợ lọc `review_status`: `pending` \| `confirmed` \| `rejected`) |
| `/room/{room_id}` | `GET` | Instructor, Admin | Toàn bộ vi phạm trong phòng thi/lab (lọc `review_status`) |
| `/{violation_id}/review` | `PATCH` | Instructor | Giảng viên duyệt/phúc khảo biên bản vi phạm (`confirmed` hoặc `rejected`), phát WS `violation_report_created` và ghi Audit Log |
| `/room/{room_id}/stats` | `GET` | Instructor, Admin | Thống kê vi phạm của sinh viên trong phòng theo loại & mức độ qua `sp_GetStudentViolationStats` (query `student_id`) |
| `/session/{session_id}/risk` | `GET` | Authenticated | Trả về `risk_score`, `threshold` (`20`) và `is_lock_triggered` của phiên thi |
| `/room/{room_id}/ai-metrics` | `GET` | Instructor, Admin | Thống kê độ chính xác (Precision) phản hồi của Giảng viên đối với cảnh báo AI theo từng `violation_type` |

#### 3.11.2 Snapshots (`/api/v1/snapshots`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Authenticated | Lưu bản ghi metadata snapshot webcam vào bảng `Snapshots` (`201`) |
| `/session/{session_id}` | `GET` | Authenticated | Lấy danh sách snapshot của một phiên thi (`limit`, mặc định 50, tối đa 200) |
| `/session/{session_id}/student/{student_id}/latest` | `GET` | Authenticated | Lấy bản ghi snapshot mới nhất của sinh viên trong phiên |
| `/{snapshot_id}` | `GET` | Authenticated | Lấy chi tiết 1 bản ghi snapshot |

---

### 3.12 LiveKit Video Streaming API (`/api/v1/livekit`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/tokens` | `POST` | Authenticated | Cấp phát LiveKit Access Token (`user_{user_id}`, `room_{room_code}`). Sinh viên: chỉ `can_publish=True`, `can_subscribe=False`, `can_publish_data=False` (chặn xem stream thí sinh khác). Giảng viên/Admin: `can_publish=False`, `can_subscribe=True` |
| `/tokens/revoke` | `POST` | Instructor | Thu hồi token LiveKit của thí sinh trong phòng, ngắt kết nối participant trên LiveKit SFU và publish WS `token_revoked` qua Redis |
| `/webhook` | `POST` | LiveKit Webhook (JWT + SHA256) | Xác thực chữ ký JWT HS256 & đối chiếu SHA-256 raw body; ánh xạ `room_name` về `room_id` và phát sự kiện `livekit_stream_event` lên kênh Redis `ws_updates` |
| `/rooms` | `POST` | Instructor, Admin | Khởi tạo phòng truyền phát trên LiveKit Server (`room_name`) (`201`) |
| `/rooms/{room_name}` | `DELETE` | Instructor, Admin | Đóng phòng LiveKit SFU (`204`, Giảng viên kiểm tra quyền sở hữu phòng) |

---

### 3.13 Real-time Chat (`/api/v1/chat`), Drafts (`/api/v1/drafts`), Device Checks (`/api/v1/device-checks`), Support (`/api/v1/support`) & Notifications (`/api/v1/notifications`)

#### 3.13.1 Real-time Chat (`/api/v1/chat`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Authenticated | Lưu tin nhắn mới vào bảng `RoomMessages` (`201`). Sinh viên bị ép `message_type="text"` (không thể giả mạo `system`/`announcement`) |
| `/room/{room_id}` | `GET` | Authenticated | Lịch sử tin nhắn chung trong phòng (`limit` 1..200, mặc định 50) |
| `/conversation/{other_user_id}` | `GET` | Authenticated | Lịch sử hội thoại riêng tư giữa người dùng hiện tại và `other_user_id` (`room_id`, `limit`) |

#### 3.13.2 Code Drafts (`/api/v1/drafts`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Student / Owner | Tự động lưu bản nháp code (`UPSERT`, yêu cầu phiên ở trạng thái `active`) |
| `/session/{session_id}` | `GET` | Authenticated | Khôi phục toàn bộ bản nháp của phiên làm bài khi tải lại trang |
| `/session/{session_id}/question/{question_id}` | `GET` | Authenticated | Lấy bản nháp mới nhất cho một câu hỏi cụ thể trong phiên |
| `/session/{session_id}/question/{question_id}` | `DELETE` | Authenticated | Xóa bản nháp của câu hỏi trong phiên |

#### 3.13.3 Device Checks (`/api/v1/device-checks`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Authenticated | Lưu kết quả kiểm tra camera, mic, độ trễ mạng, OS/browser cho `session_id` |
| `/session/{session_id}` | `GET` | Authenticated | Lấy kết quả kiểm tra thiết bị của phiên thi |
| `/room/{room_id}` | `GET` | Instructor, Admin | Tổng hợp trạng thái sẵn sàng thiết bị của toàn bộ thí sinh trong phòng |

#### 3.13.4 Technical Support (`/api/v1/support`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `POST` | Authenticated | Gửi yêu cầu hỗ trợ (`issue_type`: `technical` \| `exam_question` \| `permission` \| `other`), lưu bảng `SupportRequests` (`201`) và phát WS `support_request_alert` |
| `/my-requests` | `GET` | Authenticated | Xem danh sách yêu cầu hỗ trợ của bản thân (có thể lọc theo `room_id`) |
| `/room/{room_id}` | `GET` | Instructor, Admin | Lấy danh sách yêu cầu hỗ trợ trong phòng (hỗ trợ lọc `status`) |
| `/{request_id}/status` | `PATCH` | Instructor, Admin | Cập nhật trạng thái xử lý (`open`, `in_progress`, `resolved`, `rejected`) và phát WS `support_status_update` |

#### 3.13.5 Notifications (`/api/v1/notifications`)

| Endpoint | Method | Auth / Role | Mô tả chức năng |
|---|---|---|---|
| `/` | `GET` | Authenticated | Tổng hợp thông báo thời gian thực theo vai trò từ `SystemAuditLogs`, `Violations`, `SupportRequests`, `Rooms`, `Submissions`, `ClassEnrollments` (ẩn điểm nếu phòng chưa công bố) |
| `/{notif_id}/read` | `PATCH` | Authenticated | Đánh dấu 1 thông báo đã đọc (lưu theo `user_id` trong bộ nhớ tiến trình) |
| `/read-all` | `PATCH` | Authenticated | Đánh dấu toàn bộ thông báo hiện tại đã đọc |
| `/` | `DELETE` | Authenticated | Xóa trạng thái đánh dấu thông báo của người dùng hiện tại |

---

## 4. Giao Thức WebSocket Real-Time (`/ws/{room_id}/{user_id}`)

### 4.1 Cơ Chế Kết Nối & Bảo Mật Handshake
- **Xác thực bắt buộc:** Server trích xuất JWT Access Token theo thứ tự: query param `token`, header `Authorization: Bearer <token>`, hoặc cookie `oculide_token`.
- **Kiểm tra hợp lệ:** Giải mã JWT (chặn Refresh Token), kiểm tra `jti` / `iat` / `sessionId` qua `SessionManager`, đối chiếu `is_active` trong SQL Server. Nếu vi phạm, đóng kết nối với mã `WS_1008_POLICY_VIOLATION`.
- **Định danh & Chống giả mạo:**
  - **Giám thị / Admin:** Kết nối với `user_id = "proctor_{instructor_id}"`. Bắt buộc role `instructor`/`admin` và vượt qua `verify_room_access(room_id, db_user)` (chủ phòng hoặc có mặt trong `RoomProctors`).
  - **Sinh viên:** Kết nối với `user_id = "{student_id}"` (phải trùng khớp tuyệt đối với `user_id` trong JWT) và đã ghi danh vào phòng/lớp. Khi kết nối hoặc ngắt kết nối, server tự động phát `status_update` (`active` / `offline`).

### 4.2 Các Gói Tin Client $\rightarrow$ Server (Allow-List)
Mọi gói tin không nằm trong allow-list dưới đây sẽ bị từ chối với `{"type": "error", "message": "Loại thông điệp WebSocket không được phép"}` để ngăn giả mạo sự kiện hệ thống:

| `type` | Quyền gửi | Hành vi xử lý tại Server |
|---|---|---|
| `ping` | Mọi kết nối hợp lệ | Trả riêng `{"type": "pong", "timestamp": ...}` |
| `chat_message` | Mọi kết nối hợp lệ | Lưu vào bảng `RoomMessages`; nếu có `recipient_id` gửi riêng cho cặp người gửi/nhận (`proctor_{id}` $\leftrightarrow$ `{student_id}`), nếu `recipient_id: null` broadcast cả phòng |
| `kick_student` | `instructor`, `admin` | Broadcast lệnh đình chỉ/trục xuất sinh viên tới phòng |
| `unlock_student` | `instructor`, `admin` | Khôi phục các phiên `locked`/`bi_khoa` của `student_id` về `active` trong DB và gửi `student_unlocked` cho sinh viên |
| `announcement` / `notice` | `instructor`, `admin` | Broadcast thông báo từ giám thị tới cả phòng hoặc target chỉ định |
| `send_hint` | `instructor`, `admin` | Gửi riêng gói tin `{"type": "instructor_hint", "message": ..., "from_user_id": ...}` tới `student_id` |

### 4.3 Các Sự Kiện Server $\rightarrow$ Client & Redis PubSub (`ws_updates`)

1. **Cảnh báo Vi phạm Thời Gian Thực (`violation_alert`) & Tự động khóa (`session_locked`):**
   *Nguồn phát: `POST /api/v1/violations`, `POST /api/v1/violations/ai-event`, hoặc Celery `ai_proctoring_tasks` $\rightarrow$ Redis `ws_updates`.*
   ```json
   {
     "type": "violation_alert",
     "room_id": 101,
     "student_id": 42,
     "session_id": 88,
     "violation_id": 12,
     "violation_type": "phone_detected",
     "severity": "critical",
     "description": "Phát hiện điện thoại di động trong khung hình (Độ tin cậy: 92.0%)",
     "snapshot_url": "/uploads/snapshots/snap_s88_u42_9f1a2b3c.jpg",
     "detected_at": "2026-12-13T14:30:00",
     "session_locked": true,
     "violation": {
       "violation_id": 12,
       "session_id": 88,
       "student_id": 42,
       "violation_type": "phone_detected",
       "severity": "critical",
       "description": "Phát hiện điện thoại di động trong khung hình (Độ tin cậy: 92.0%)",
       "snapshot_url": "/uploads/snapshots/snap_s88_u42_9f1a2b3c.jpg",
       "detected_at": "2026-12-13T14:30:00"
     }
   }
   ```
   *(Nếu Risk Engine hoặc `face_mismatch` kích hoạt khóa phiên, server phát thêm gói `session_locked` kèm `reason` và `snapshot_url`.)*

2. **Nhắc nhở mềm từ AI (`proctor_reminder`) & Cập nhật khung hình (`snapshot_update`):**
   - `proctor_reminder`: Phát khi thí sinh rời màn hình hoặc vắng mặt trong khoảng ngưỡng cảnh báo mềm (`dwell_seconds`) trước khi lập biên bản vi phạm.
   - `snapshot_update`: Phát trạng thái thời gian thực lên Panoptic Grid (`face_count`, `looking_at_screen`, `attention_status`: `normal` \| `warning` \| `violation`, `camera_status`, `head_pose`, `gaze`, `liveness`, `calibrated`, `baseline_pose`).
   - `proctoring_degraded`: Cảnh báo khi hàng đợi Celery `proctoring` tạm gián đoạn.
   - `violation_report_created`: Thông báo khi Giảng viên duyệt/bác bỏ biên bản vi phạm.

3. **Sự kiện Chấm bài & Phòng thi:**
   - `submission_result`: Trả kết quả chấm (`status`: `completed` \| `failed`, `total_points`, `score_percentage`, `passed_count`, `total_testcases`).
   - `scoreboard_update`: Kích hoạt cập nhật bảng điểm thời gian thực cho Giám thị.
   - `ROOM_ENDED` / `ROOM_STATUS_CHANGED`: Thông báo phòng thi thay đổi trạng thái hoặc kết thúc.
   - `student_submitted`: Thông báo cho Giám thị khi sinh viên hoàn tất nộp bài thi.
   - `student_config_update` / `room_config_update`: Cập nhật cấu hình giám sát phòng hoặc trạng thái miễn camera (`cameraExempt`) ngay lập tức mà không cần tải lại trang.
   - `late_entry_request` / `late_entry_resolved` / `late_entry_approved` / `late_entry_rejected`: Điều phối luồng xin vào phòng trễ giờ.
   - `support_request_alert` / `support_status_update`: Điều phối yêu cầu hỗ trợ SOS / mở khóa / miễn camera.
   - `token_revoked` / `livekit_stream_event`: Sự kiện thu hồi quyền phát và webhook trạng thái luồng từ LiveKit SFU.

---

## 5. Quy Trình Xử Lý Nền Tảng (Processing Pipelines)

### 5.1 Pipeline Nộp Bài & Chấm Điểm Tự Động (Docker Sandbox)

```mermaid
sequenceDiagram
    autonumber
    actor S as "Sinh viên (Monaco IDE)"
    participant API as "FastAPI Backend (/api/v1)"
    participant R as "Redis Broker & PubSub"
    participant C as "Celery Auto-Grader (queue: grading)"
    participant D as "Docker Sandbox Container"
    participant DB as "SQL Server (23 Tables)"
    participant WS as "WebSocket Hub"
    actor I as "Giảng viên / Giám thị"

    Note over S,API: 1. Nộp bài & Chấm điểm bất đồng bộ
    S->>API: POST /api/v1/submissions (room_id, question_id, code_content, language)
    API->>DB: INSERT Submissions (grading_status='pending')
    API->>R: Enqueue tasks.grading_tasks.grade_submission
    API-->>S: 201 Created (submission_id, status='pending')
    R->>C: Worker fetch task (acks_late=True)
    C->>DB: UPDATE Submissions ('grading') & SELECT TestCases
    loop Từng Test Case
        C->>D: Run container (128m RAM, 0.5 vCPU, network=none, timeout <= 10s)
        D-->>C: stdout, stderr, memory_mb, execution_ms
    end
    C->>DB: INSERT GradingResults & UPDATE Submissions ('completed')
    C->>R: PUBLISH ws_updates (submission_result + scoreboard_update)
    R->>WS: FastAPI redis_listener forward by room_id
    WS-->>S: WS event: submission_result
    WS-->>I: WS event: scoreboard_update
```

### 5.2 Pipeline Giám Sát AI Proctoring & Sinh Trắc Học 1:1

```mermaid
sequenceDiagram
    autonumber
    actor S as "Sinh viên (Webcam)"
    participant API as "FastAPI Backend (/api/v1)"
    participant R as "Redis Cache & PubSub"
    participant AI as "Celery AI Worker (queue: proctoring)"
    participant DB as "SQL Server (23 Tables)"
    participant WS as "WebSocket Hub"
    actor I as "Giảng viên / Giám thị"

    Note over S,API: 2. Kiểm tra trước thi & Giám sát liên tục
    S->>API: POST /api/v1/violations/verify-face (snapshot_data, enroll=true)
    API->>AI: tasks.ai_proctoring_tasks.verify_face_frame
    AI-->>API: YOLOv8 + YuNet + SFace embedding
    API->>DB: Lưu baseline_face_url & face_embedding vào ExamSessions
    API-->>S: 200 OK (verified=true, baseline_enrolled=true)

    S->>API: POST /api/v1/violations/analyze (session_id, snapshot_data, client_event)
    API->>R: Enqueue tasks.ai_proctoring_tasks.analyze_frame
    API-->>S: 202 Accepted (status='queued')
    R->>AI: Backpressure check (1 frame/s) + YOLOv8 + FaceMesh + YuNet/SFace + dHash
    alt Nhắc nhở mềm (Dwell time cảnh báo)
        AI->>R: PUBLISH ws_updates (proctor_reminder)
        R->>WS: Forward to room_id
        WS-->>S: WS event: proctor_reminder
    else Vi phạm xác nhận
        AI->>DB: Lưu ảnh (/uploads/snapshots/...) + INSERT Snapshots & Violations (Risk Engine)
        AI->>R: PUBLISH ws_updates (violation_alert / session_locked)
        R->>WS: Forward to room_id
        WS-->>I: WS event: violation_alert (+ session_locked nếu vượt ngưỡng)
    end
    AI->>R: PUBLISH ws_updates (snapshot_update)
    R->>WS: Broadcast Panoptic Grid telemetry
```

### 5.3 Tác Vụ Tự Phục Hồi & Bảo Trì Định Kỳ (Celery Beat & Scheduler)
- **Celery Beat (`queue: maintenance`):**
  - `auto_close_expired_rooms` *(60s)*: Tự động đóng các phòng quá `end_time` (`is_active = 0`, `status = 'completed'`).
  - `terminate_abandoned_sessions` *(300s)*: Chuyển các phiên thi mồ côi sang `abandoned` khi phòng đã đóng.
  - `prune_old_snapshots` *(24h)*: Dọn dẹp snapshot cũ quá `30 ngày`.
  - `reap_stuck_submissions` *(60s)*: Giải cứu các bài nộp kẹt ở trạng thái `grading` quá `120s` (re-dispatch tối đa `2` lần trước khi đánh dấu `failed` và phát WS `submission_result`).
  - `reap_orphaned_sandbox_containers` *(120s)*: Tiêu diệt container sandbox mồ côi tồn tại quá `30s`.
- **FastAPI Lifespan Background Scheduler:** Kiểm tra mỗi `30s` để tự động bật bảo trì theo khung giờ cấu hình, sao lưu CSDL `.bak` tự động (hàng ngày/hàng tuần hoặc khi bật bảo trì) và dọn dẹp audit log định kỳ (`INFO > 90 ngày`, `WARN/CRITICAL > 365 ngày`).
