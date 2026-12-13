# HỒ SƠ CHUẨN BỊ BẢO VỆ ĐỒ ÁN CAPSTONE 1 — LÊ VĂN AN (NHÓM C1SE.16 — DỰ ÁN OCULIDE)

> **Vai trò phản biện & cố vấn:** Senior Software Engineer / Technical Lead / Mentor bảo vệ đồ án CNTT  
> **Đối tượng chuẩn bị:** **Lê Văn An** (MSSV: `29211159451` — Tech Lead / Core Backend, AI Proctoring & DevOps Engineer)  
> **Dự án:** **OCULIDE 1.0** — Hệ thống hỗ trợ giám sát và chấm thi lập trình trực tuyến ứng dụng AI (*AI-Based Online Programming Monitoring Support System*)  
> **Kho mã nguồn kiểm chứng:** `d:\oculide-v1` (Nhánh hiện tại: `fix/camera-exemption-session-unlock-and-docs`, commit mới nhất `7666c51` trên PR `#83`; `263` commit trên `HEAD` sau các đợt squash-merge, tổng `390` commit trên toàn nhánh)

---

## ⚠️ CẢNH BÁO TRƯỚC KHI BẢO VỆ (CẦN XỬ LÝ DỨT ĐIỂM TRƯỚC KHI NỘP / DEMO)

Qua kiểm tra đối chiếu trực tiếp mã nguồn, lịch sử Git (tính đến commit `7666c51`) và thư mục tài liệu [docs/TL_nop/](file:///d:/oculide-v1/docs/TL_nop/), phần lớn code và tài liệu nộp đã được gom lên nhánh `fix/camera-exemption-session-unlock-and-docs`, nhưng vẫn còn **4 việc bắt buộc xử lý dứt điểm**:

1. **Xung đột merge ở PR #83 trên GitHub (`Merge conflicts` với `origin/main`):** Nhánh `fix/camera-exemption-session-unlock-and-docs` (`910a742`, `f0d4caa`, `7666c51`) tách từ `18f5580` (PR `#80`), nhưng trên GitHub đã có PR sau `#80` (`#81` / `#82`) merge vào `main` trước, làm PR `#83` bị xung đột và GitHub Actions chưa kích hoạt CI (`Checks 0`). Cần chạy `git fetch origin main` → `git merge origin/main` → xử lý xung đột → push lại để merge vào `main`.
2. **File báo cáo của nhóm khác vẫn còn trong thư mục nộp:** File [Test Report(1).pdf](file:///d:/oculide-v1/docs/TL_nop/Test%20Report(1).pdf) (hiện chưa track trên Git) thực chất là báo cáo kiểm thử của nhóm **C1SE.29** (*"AI-Enhanced Note-Taking and Learning Application"*, 196 test cases). Cần **xóa khỏi `docs/TL_nop/`** trước khi đóng gói hồ sơ nộp.
3. **Lỗi gõ nhầm số liệu trong bảng tổng hợp Test Report:** Trong [09_test_report_summary.xlsx](file:///d:/oculide-v1/docs/TL_nop/09_test_report_summary.xlsx), dòng 13 (`7_Student_IDE_Grading`) bị nhập nhầm cột `Planning = 2005` (đúng ra là `28`), kéo công thức tự động `Test Coverage = 522 / 2499 = 20.89%` thay vì số đúng của sheet [09_test_report.xlsx](file:///d:/oculide-v1/docs/TL_nop/09_test_report.xlsx) (`522` case, `521 Pass / 1 Fail = 99.8%`). Ngoài ra nếu báo cáo kết quả test mới nhất sau khi vá code gần đây, cần ghi chú tách bạch giữa mốc test report 04/12 (`151 Pytest / 42 Vitest / 17 E2E`) và mốc test chạy thực tế hiện tại (**`168 Pytest`, `69 Vitest`, `17 Playwright E2E`**, `0` lỗi).
4. **Hai tài liệu hành chính & độ vênh số bảng CSDL:**
   - [10.C1SE16_Meeting_Oculide_v1.0.docx](file:///d:/oculide-v1/docs/TL_nop/10.C1SE16_Meeting_Oculide_v1.0.docx) kiểm tra lại phần `"Location: To confirm"` và chữ ký.
   - [2- AI USAGE DISCLOSURE STATEMENT (CMU).docx](file:///d:/oculide-v1/docs/TL_nop/2-%20AI%20USAGE%20DISCLOSURE%20STATEMENT%20(CMU).docx) điền đầy đủ thông tin nhóm thay thế nội dung mẫu.
   - Tài liệu cũ ghi `13` / `17` / `22` bảng, trong khi [database/schema.sql](file:///d:/oculide-v1/database/schema.sql) thực tế hiện có **23 `CREATE TABLE`**, **2 `CREATE VIEW`** (`vw_RoomOverview`, `vw_ViolationReport`) và **3 `CREATE PROCEDURE`** (`sp_GetStudentViolationStats`, `sp_GetOnlineStudents`, `sp_GetStudentExamResults`).

---

# PHẦN 1. TRUY VẾT TOÀN BỘ CÔNG VIỆC CỦA LÊ VĂN AN

## Nguyên tắc phân định bằng chứng (Bắt buộc trước hội đồng)

- **Bằng chứng xác nhận trực tiếp:** Được chứng minh bằng `git log --all --author="lean80469"` (**100 commit** qua tất cả các nhánh / **31 commit trực tiếp** trên `HEAD` sau khi các PR lớn được Squash & Merge, gồm `11` commit tên `An Le` và `20` commit tên `levanan-1911` tính đến `7666c51`), bảng phân công chính thức trong [03_C1SE.16_Sprint_Backlog_6_Sprints_Oculide_v1.0.xlsx](file:///d:/oculide-v1/docs/TL_nop/03_C1SE.16_Sprint_Backlog_6_Sprints_Oculide_v1.0.xlsx) (`36 task trực tiếp / 40 task tham gia`, `55.4 Story Points`, `149h dự kiến / 188.97h thực tế`), slide bảo vệ [C1SE_16.pptx](file:///d:/oculide-v1/docs/TL_nop/C1SE_16.pptx) (slide 30 ghi nhận đóng góp **23%** — cao nhất nhóm), và [.github/CODEOWNERS](file:///d:/oculide-v1/.github/CODEOWNERS).
- **Lưu ý quan trọng về tên GitHub repo:** Tài khoản GitHub lưu repo là `levanan-1911`, nên các commit dạng `Merge pull request #XX from levanan-1911/...` có thể do thành viên khác mở PR và merge vào repo chung. Việc truy vết dưới đây **chỉ tính commit do chính email `lean80469@gmail.com` ký nhận**, không lấy nhầm công của thành viên khác.
- **Công việc của thành viên khác (KHÔNG được nhận làm của Lê Văn An):**
  - **Phạm Văn Long** (`29211156383`): Thiết kế & mở rộng CSDL SQL Server lên 22→23 bảng (`0670a6b`, `6c5d941`), refactor kiến trúc phân tách 3 role `AuthGuard`/Middleware Next.js (`f491600`), Admin System Settings/Audit Logs/Auto Backup, Dynamic Semesters, SMTP Domain Firewall, IP Tracking, chính sách phân biệt stream phòng `LAB`/`EXAM`, thiết kế lại trang Student Profile/Submissions (`eef2aa6`).
  - **Nguyễn Đình Lộc** (`29211162119`): Luồng UI Đăng nhập/Quên mật khẩu, Admin quản lý User & import hàng loạt Excel, `apiClient.ts` nền tảng, `excelExporter.ts`, giao diện Panoptic Grid giám sát tổng quan & duyệt vi phạm của Giảng viên, người review & merge nhiều PR.
  - **Huỳnh Trần Ngọc Trang** (`29201125111`): Business Analyst — tác giả chính SRS & Product Backlog, giao diện Giảng viên (lớp học, câu hỏi, phòng thi, báo cáo), QA Lead phụ trách bộ test case `08_testcase.xlsx`.
  - **Trần Thị Yến Nhi** (`29204123325`): Scrum Master, giao diện Student Portal ban đầu, khung Monaco IDE ban đầu, điều phối tài liệu nhóm.

---

## 1.1. Tài liệu Lê Văn An đã tham gia xây dựng hoặc chỉnh sửa

### A. Tài liệu có bằng chứng xác nhận trực tiếp từ Git (`lean80469@gmail.com`)

1. **[README.md](file:///d:/oculide-v1/README.md)** (`fda4cce`, 17/08/2026): Khởi tạo repository ban đầu.
2. **[CI_CD_SUMMARY.md](file:///d:/oculide-v1/CI_CD_SUMMARY.md)**, **[DEPLOYMENT.md](file:///d:/oculide-v1/DEPLOYMENT.md)**, **[GITHUB_SETUP.md](file:///d:/oculide-v1/GITHUB_SETUP.md)**, **[docs/oculide_v1_structure.md](file:///d:/oculide-v1/docs/oculide_v1_structure.md)** (`f115abc`, 25/08/2026): Tài liệu hóa kiến trúc thư mục theo chuẩn IEEE 830, quy trình Docker hóa, CI/CD và hướng dẫn thiết lập nhánh GitHub.
3. **[CONTRIBUTING.md](file:///d:/oculide-v1/CONTRIBUTING.md)** & **[.github/CODEOWNERS](file:///d:/oculide-v1/.github/CODEOWNERS)** (`40fe10d`, 28/09/2026): Quy chuẩn commit (Conventional Commits), quy tắc mở PR và phân quyền review code theo module.
4. **[docs/api/API_DESIGN.md](file:///d:/oculide-v1/docs/api/API_DESIGN.md)** & **[docs/api/openapi.yaml](file:///d:/oculide-v1/docs/api/openapi.yaml)** (`7e10c17` 10/09/2026 → `174490b` 01/11/2026): Đặc tả REST API toàn hệ thống (OpenAPI 3.0 từ ~1.171 dòng mở rộng lên 4.818+ dòng khi bổ sung đủ endpoint Capstone 1).
5. **[CHANGELOG.md](file:///d:/oculide-v1/CHANGELOG.md)** & **chuỗi tài liệu trong `changelogs/`** ([phase5_phase6](file:///d:/oculide-v1/changelogs/2026-09-27_phase5_phase6_ai_proctoring_and_livekit_pubsub.md), [self_healing_watchdog](file:///d:/oculide-v1/changelogs/2026-09-28_self_healing_watchdog_reaper_and_healthchecks.md), [capstone1_modular](file:///d:/oculide-v1/changelogs/2026-10-21_capstone1_db_and_api_modular_upgrade.md)): Nhật ký thay đổi kỹ thuật theo từng pha.
6. **[docs/HUONG_DAN_MIGRATION_CAPSTONE1.md](file:///d:/oculide-v1/docs/HUONG_DAN_MIGRATION_CAPSTONE1.md)** & **[docs/QUY_CHUAN_PHAT_TRIEN_OCULIDE.md](file:///d:/oculide-v1/docs/QUY_CHUAN_PHAT_TRIEN_OCULIDE.md)** (`8951f13`, 21/10/2026): Hướng dẫn chuyển đổi schema từ v1 sang cấu trúc Capstone 1 (bỏ MCQ, thêm `review_status`, tách API 1-1) và bộ quy chuẩn kỹ thuật nhóm (`generate_skill_standards_doc.py`).
7. **[scripts/colab_training_guide.md](file:///d:/oculide-v1/scripts/colab_training_guide.md)** (`f0bc3b1` chuỗi PR #3/#4): Hướng dẫn huấn luyện mô hình YOLOv8 nhận diện vật cấm thi trên Google Colab.
8. **[huong_dan_test.md](file:///d:/oculide-v1/huong_dan_test.md)** (`d91699e`, 29/11/2026): Tài liệu hướng dẫn quy trình kiểm thử và sửa lỗi tự động.
9. **[docs/TL_nop/](file:///d:/oculide-v1/docs/TL_nop/)** (đã commit dọn dẹp tại `f0d4caa`, 12/12/2026): Sắp xếp hồ sơ nộp gồm [07_C1SE.16_TestPlan_Oculide_ver1.2.docx](file:///d:/oculide-v1/docs/TL_nop/07_C1SE.16_TestPlan_Oculide_ver1.2.docx), [08_testcase.xlsx](file:///d:/oculide-v1/docs/TL_nop/08_testcase.xlsx), [09_test_report.xlsx](file:///d:/oculide-v1/docs/TL_nop/09_test_report.xlsx), [09_test_report_summary.xlsx](file:///d:/oculide-v1/docs/TL_nop/09_test_report_summary.xlsx), [1.C1SE.16_Proposal_Oculide_v1.1.docx](file:///d:/oculide-v1/docs/TL_nop/1.C1SE.16_Proposal_Oculide_v1.1.docx), [2.C1SE.16_Project-Plan_Oculide_v1.0.docx](file:///d:/oculide-v1/docs/TL_nop/2.C1SE.16_Project-Plan_Oculide_v1.0.docx) và gỡ các bản thừa lỗi thời.
10. **[docs/Bao_Cao_Phan_Tich_Bao_Ve_Do_An_LeVanAn.md](file:///d:/oculide-v1/docs/Bao_Cao_Phan_Tich_Bao_Ve_Do_An_LeVanAn.md)**: Hồ sơ tổng hợp truy vết và chuẩn bị bảo vệ cá nhân (file này).

### B. Tài liệu ghi nhận An là đồng tác giả / cộng tác (suy luận & kiểm chứng từ metadata)

- **[docs/design/Architecture_Design_Oculide_v1.0.md](file:///d:/oculide-v1/docs/design/Architecture_Design_Oculide_v1.0.md)**: Tác giả ghi `Team C1SE.16 (Duy Tan University)`. Nội dung về kiến trúc Docker Sandbox, LiveKit SFU, Celery Workers + Redis Pub/Sub và OpenCV/MediaPipe/YOLOv8 khớp trực tiếp với các module do An cài đặt.
- **[docs/C1SE.16_SoftwareRequirementSpecification_OCLIDE_VIE_ver1.0.docx](file:///d:/oculide-v1/docs/C1SE.16_SoftwareRequirementSpecification_OCLIDE_VIE_ver1.0.docx)** & **[docs/TL_nop/11 .C1SE.16_CodeStandard_v1.0.docx](file:///d:/oculide-v1/docs/TL_nop/11%20.C1SE.16_CodeStandard_v1.0.docx)**: Trang bìa liệt kê cả 5 thành viên (SRS ghi chính thức do Huỳnh Trần Ngọc Trang chủ trì BA; An đóng góp đầu vào kỹ thuật phần giám sát, sandbox và code standard Python/CI).
- **[docs/BAO_CAO_KIEM_TRA_TINH_TOAN_2026-11-28.md](file:///d:/oculide-v1/docs/BAO_CAO_KIEM_TRA_TINH_TOAN_2026-11-28.md)**: Tài liệu rà soát an ninh & hiệu năng ngày 28/11/2026; các lỗi trong báo cáo này chính là đầu vào cho chuỗi vá lỗi bảo mật lớn của An ở PR #75 và PR #79 (`909f91f`).

---

## 1.2. Những chức năng, module & thành phần được phân công và thực hiện

Dựa theo [Sprint Backlog](file:///d:/oculide-v1/docs/TL_nop/03_C1SE.16_Sprint_Backlog_6_Sprints_Oculide_v1.0.xlsx) (`Team Summary`) và đối chiếu chuỗi commit thực tế đến `7666c51`:

1. **Khởi tạo kiến trúc Backend & Hạ tầng Container (Sprint 1–2):**
   - Khung ứng dụng FastAPI (`main.py`), kết nối SQL Server qua `pyodbc` + `SQLAlchemy QueuePool`, bảo mật JWT & Bcrypt, cấu hình biến môi trường (`core/config.py`), Docker Compose 6 container (`sqlserver`, `redis`, `backend`, `celery-grading`, `celery-proctoring`, `frontend`).
2. **Engine AI Proctoring & Computer Vision (Sprint 2–6 + tinh chỉnh `7666c51`):**
   - Pipeline phân tích khung hình webcam đa tầng trong [detector.py](file:///d:/oculide-v1/backend/ai_workers/detector.py): MediaPipe FaceMesh 478 điểm mốc → ước lượng tư thế đầu 3D (`solvePnP` + `Rodrigues` + góc Euler), hướng nhìn con ngươi (Iris Gaze), chỉ số chớp mắt EAR, perceptual hash (`dHash`), kiểm tra ánh sáng/che camera 4 vùng, YOLOv8n phát hiện vật cấm thi & đếm người, fallback OpenCV Haar Cascade.
   - Worker bất đồng bộ Celery [ai_proctoring_tasks.py](file:///d:/oculide-v1/backend/tasks/ai_proctoring_tasks.py): hiệu chỉnh góc đầu cá nhân 10 giây đầu (Calibration), miễn trừ gõ phím có trần 15 giây, máy trạng thái Dwell-Time chống báo oan (`looking_away` `8s/10s`, liếc ngắt quãng `>= 6` lần/60s nhắc nhở trước; `no_face_detected` nhắc nhở mềm `4s–<12s` rồi mới ghi vi phạm ở `>= 12s`, cooldown `60s`), đa khuôn mặt cửa sổ trượt 3/5, liveness & webcam đóng băng, chỉ lưu ảnh khi thực sự vi phạm, bắn cảnh báo real-time qua Redis Pub/Sub `ws_updates` → WebSocket.
3. **Risk Engine, Chính sách Nhắc nhở trước & Chống gian lận IDE (Sprint 5–6 + `7666c51`):**
   - Hệ thống tính điểm rủi ro có trọng số (`critical=6, high=4, medium=2`, bỏ qua `low` và `rejected`, ngưỡng tự khóa `LOCK_RISK_THRESHOLD = 20`) trong [violation_db.py](file:///d:/oculide-v1/backend/database/violation_db.py) — kiểm tra cấu hình bảng `Rooms` để **không tự động khóa phòng `lab` / `classroom`** hoặc phòng tắt `autoLock` / `maxTabSwitches >= 999`.
   - Kiểm soát dán mã nguồn (`MAX_ALLOWED_PASTE_LINES = 5`) phía client ([codeEditorAssist.ts](file:///d:/oculide-v1/frontend/src/utils/codeEditorAssist.ts)), chính sách **nhắc nhở trước khi ghi vi phạm** cho `copy_paste`, `tab_switch` (ân hạn `4s`), `fullscreen_exit` và `ide-telemetry` (`_IDE_BURST_WARNED_SESSIONS` trong [submissions.py](file:///d:/oculide-v1/backend/api/submissions.py)), và so khớp đạo văn cấu trúc AST Python + Lexer C/C++/Java + 4-gram Jaccard & `SequenceMatcher` trong [ide_behavior_service.py](file:///d:/oculide-v1/backend/services/ide_behavior_service.py).
4. **Hệ thống Chấm bài Tự động & Docker Sandbox Cô lập (Sprint 3–6):**
   - [docker_sandbox_service.py](file:///d:/oculide-v1/backend/services/docker_sandbox_service.py): Thực thi code Python/C/C++/Java trong container cô lập (`network_mode="none"`, `read_only=True`, `cap_drop=["ALL"]`, `pids_limit=64`, `user="1001:1001"`, Base64 bootstrap), fail-closed khi Docker không khả dụng, so sánh output sai số dấu phẩy động `1e-4`.
   - [grading_service.py](file:///d:/oculide-v1/backend/services/grading_service.py) & [grading_tasks.py](file:///d:/oculide-v1/backend/tasks/grading_tasks.py): Thuật toán **Largest Remainder** phân bổ điểm test case chính xác đến `0.01`, chấm điểm và cập nhật Bảng xếp hạng (`scoreboard_db.py`).
5. **Cơ chế Tự phục hồi (Self-Healing) & Dọn dẹp định kỳ:**
   - [cleanup_tasks.py](file:///d:/oculide-v1/backend/tasks/cleanup_tasks.py) chạy trên Celery Beat: `reap_stuck_submissions` (Watchdog tự chạy lại/kết thúc bài nộp treo quá 120s), `reap_orphaned_sandbox_containers` (dọn container chấm bài kẹt quá 30s), `auto_close_expired_rooms`, `terminate_abandoned_sessions`, `prune_old_snapshots`.
6. **Bảo mật hệ thống, Phiên Access Token, Dữ liệu thật & NAT Rate-Limiting (`18f5580`, `910a742`, `7666c51`):**
   - [session_manager.py](file:///d:/oculide-v1/backend/services/session_manager.py), [apiClient.ts](file:///d:/oculide-v1/frontend/src/services/apiClient.ts), [AuthGuard.tsx](file:///d:/oculide-v1/frontend/src/components/auth/AuthGuard.tsx): Thu hồi token theo `jti`, `revoked_before` khi đổi mật khẩu, `activeSessionId` chống đăng nhập trùng, và đồng bộ `ensureValidAccessToken` tự động gia hạn/đăng xuất đúng hạn phía client.
   - [rate_limit.py](file:///d:/oculide-v1/backend/core/rate_limit.py), [permissions.py](file:///d:/oculide-v1/backend/core/permissions.py), [main.py](file:///d:/oculide-v1/backend/main.py): Từ chối refresh token giả danh access token, kiểm tra IDOR ảnh/phòng thi/WebSocket, Rate-limiting theo CIDR trusted proxy & User-ID bucket cho mạng NAT trường học.
   - [host_metrics.py](file:///d:/oculide-v1/backend/services/host_metrics.py) & [admin.py](file:///d:/oculide-v1/backend/api/admin.py): Loại bỏ dữ liệu tĩnh/giả lập ở màn hình sức khỏe hệ thống, thay bằng số liệu host & container thật.
7. **Vận hành phòng thi trực tuyến, Chụp màn hình vi phạm, Chụp bằng chứng & Giao diện Light/Dark (`910a742`, `7666c51`):**
   - Xác thực khuôn mặt phòng chờ (`/violations/verify-face`), duyệt miễn camera (`studentOverrides`) đồng bộ tức thời cả `exam-room` và `waiting-room` qua WebSocket (`student_config_update`, `room_config_update`) mà không rớt Screen Share ([useLiveKitRoom.ts](file:///d:/oculide-v1/frontend/src/hooks/useLiveKitRoom.ts)).
   - Chụp ảnh **toàn màn hình chia sẻ** (`captureScreenSnapshotFromSources` trong [proctoringCapture.ts](file:///d:/oculide-v1/frontend/src/utils/proctoringCapture.ts)) khi sinh viên `tab_switch` / `fullscreen_exit`, và chụp khung hình thật cho nút **`Chụp ảnh bằng chứng`** trong [StudentDetailModal.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/monitoring/StudentDetailModal.tsx).
   - Khóa `localStorage` vi phạm theo `session_id` (`exam_*_s${sessionId}`), sửa `globals.css` (`@layer base`) và đồng bộ đầy đủ Light/Dark Mode trên `StudentDetailModal`, gỡ khung `Face Track` tĩnh, lọc `low`/`rejected` khỏi bộ đếm cảnh báo ở [monitoring/page.tsx](file:///d:/oculide-v1/frontend/src/app/instructor/monitoring/page.tsx) & [MonitoringContext.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/monitoring/MonitoringContext.tsx), và sửa luồng thêm sinh viên vào lớp ở Giảng viên ([classes_db.py](file:///d:/oculide-v1/backend/database/classes_db.py), [InstructorClassManagerView.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/classes/InstructorClassManagerView.tsx)).
   - Trình gợi ý code (`CodeAutocompletePopup.tsx`) và nhập đề đa định dạng `.xlsx/.csv/.docx/.json` (`examTemplateImport.ts`).
8. **CI/CD, Quality Assurance & Load Testing:**
   - 3 workflow GitHub Actions (`ci.yml`, `cd.yml`, `pr-lint.yml`), quét Bandit, stress test Locust (`locustfile.py`), và mở rộng bộ kiểm thử tự động đạt **`168 Pytest` + `69 Vitest` + `17 Playwright E2E`**.

---

## 1.3. Tổng hợp file Source Code Lê Văn An tạo mới hoặc chỉnh sửa

| Nhóm module | Các file tiêu biểu đã xác minh từ Git (`lean80469` đến `7666c51`) | Trạng thái commit |
|---|---|---|
| **AI Proctoring & CV** | `backend/ai_workers/detector.py`, `backend/tasks/ai_proctoring_tasks.py`, `scripts/train_exam_yolo.py`, `scripts/colab_training_guide.md`, `backend/api/violations.py`, `backend/database/violation_db.py` | Đã commit lên `fix/camera-exemption-session-unlock-and-docs` (`7666c51`) |
| **IDE & Chống đạo văn** | `backend/services/ide_behavior_service.py`, `backend/api/submissions.py` | Đã commit (`7666c51`) |
| **Sandbox & Chấm điểm** | `backend/services/docker_sandbox_service.py`, `backend/services/grading_service.py`, `backend/tasks/grading_tasks.py`, `backend/database/scoreboard_db.py`, `sandbox/runtimes/{python,cpp,java}` | Đã merge đến PR #80 / `910a742` |
| **Core, Auth, Security & Infra BE** | `backend/main.py`, `backend/celery_app.py`, `backend/tasks/cleanup_tasks.py`, `backend/services/{session_manager,host_metrics}.py`, `backend/core/{config,database,security,permissions,rate_limit,request_context}.py`, `backend/api/{auth,admin,rooms,sessions,livekit,classes,enrollments,grading_results,snapshots,system_logs,test_cases,users,support,drafts,device_checks,notifications}.py`, `backend/database/{classes_db,room_db}.py` | Đã commit trên nhánh (`910a742`, `7666c51`) |
| **Database Script** | `database/schema.sql` (phiên bản 13 & 17 bảng ban đầu, sau Long mở rộng lên 23 bảng), `database/init-db.sh` | Đã merge (`7e10c17`, `8951f13`, `555e106`) |
| **DevOps & CI/CD** | `docker-compose.yml`, `backend/Dockerfile`, `backend/Dockerfile.celery`, `frontend/Dockerfile`, `.github/CODEOWNERS`, `.github/workflows/{ci,cd,pr-lint}.yml`, `start_demo.bat`, `stop_demo.bat` | Đã commit trên nhánh (`910a742`) |
| **Frontend Monitoring, Room & Theme** | `frontend/src/utils/{proctorClient,proctoringCapture,codeEditorAssist,examTemplateImport}.ts`, `frontend/src/hooks/useLiveKitRoom.ts`, `frontend/src/services/apiClient.ts`, `frontend/src/app/globals.css`, `frontend/src/components/auth/AuthGuard.tsx`, `frontend/src/components/exam/CodeAutocompletePopup.tsx`, `frontend/src/components/instructor/monitoring/{LiveRoomConfigModal,RoomAttendanceModal,StudentDetailModal,MonitoringContext,SendNotificationModal}.tsx`, `frontend/src/components/instructor/room/{InstructorCreateRoomView,InstructorWaitingRoomView}.tsx`, `frontend/src/components/instructor/classes/InstructorClassManagerView.tsx`, `frontend/src/app/student/{exam-room,waiting-room,device-check}/page.tsx`, `frontend/src/app/instructor/monitoring/page.tsx` | Đã commit (`910a742`, `7666c51`) |
| **Testing & QA** | `backend/tests/load/locustfile.py`, `backend/tests/{test_ai_proctoring_hardening,test_security_remediations,test_exam_operations_plan,test_self_healing,test_capstone1_migrated_apis,test_phase1_ai_and_sandbox,test_phase1_db_constraints_full,test_backend_boundaries_and_ai_units,test_security_and_negative_contracts,test_security_and_all_apis,test_db_integrity_live}.py`, `frontend/src/__tests__/{proctoring-policy-and-capture,instructor-monitoring,auth-guard,proctor-and-theme,api-client-and-utils,...}` & `frontend/e2e/*` | Đã commit (`910a742`, `7666c51`) |

> **Lưu ý công bằng với đồng đội:** Trong `student/profile/page.tsx`, `student/submissions/[id]/page.tsx`, `monitoring/page.tsx`, `useLiveKitRoom.ts`, và các API `classes.py`/`users.py`/`system_logs.py`/`admin.py`, **An, Long và Lộc cùng chỉnh sửa đan xen qua các giai đoạn**. An chỉ nên nhận phần thiết kế nền, các hook/logic AI-proctoring-livekit-unlock-exemption, cơ chế nhắc nhở/chụp màn hình vi phạm, vá lỗi dữ liệu tĩnh/token/theme và các test do mình thực hiện, không nhận toàn bộ giao diện Admin/Instructor của Long và Lộc.

---

## 1.4. Các vấn đề kỹ thuật hóc búa Lê Văn An đã xử lý

1. **Lỗi lật trục 180° khi ước lượng góc đầu (`solvePnP` Flip Bug):** Hàm `cv2.decomposeProjectionMatrix` mặc định đôi khi cho nghiệm đối xứng `Roll ≈ ±180°` khiến AI tưởng sinh viên quay/ngửa đầu sai. **Giải pháp (PR #72/`0bb8087`):** Ép điểm khởi tạo `init_rvec = 0`, `init_tvec = [0, 0, 1000]` với `useExtrinsicGuess=True`, `SOLVEPNP_ITERATIVE`, rồi dùng `cv2.Rodrigues` chuyển thành ma trận xoay `3x3` và tính trực tiếp góc Euler bằng `arctan2`/`arcsin`.
2. **Sinh viên che camera bằng tay/giấy sáng màu hoặc che nửa ống kính:** Check độ sáng đơn thuần (`mean < 18`) không bắt được trường hợp dán giấy trắng hoặc che một nửa camera. **Giải pháp:** Kết hợp phương sai ảnh (`std_dev`) + độ sắc nét (`Laplacian variance`) toàn ảnh VÀ chia ảnh xám thành 4 nửa (trái/phải/trên/dưới) để phát hiện che khuất một phần.
3. **Celery `fork()` Deadlock với TFLite/PyTorch (PR #3/#4):** Khởi tạo `YOLO` và `MediaPipe` ở mức import module khiến process cha giữ mutex C++, khi Celery dùng prefork tạo worker con sẽ bị treo cứng. **Giải pháp:** Dùng `_LazyProctorDetectorProxy` để trì hoãn khởi tạo mô hình cho tới khi worker con xử lý task đầu tiên.
4. **Bùng nổ ổ cứng & SQL Server do lưu mọi ảnh snapshot (PR #75/#62):** Lưu ảnh chụp định kỳ 2 giây/lần cho 100 thí sinh sẽ tạo ~3000 ảnh/phút. **Giải pháp:** Chỉ lưu ảnh ra đĩa (`_save_snapshot_image`) và `INSERT INTO Snapshots` khi thực sự có vi phạm được xác nhận (`should_save_disk = len(confirmed_violations) > 0 ...`).
5. **Lỗi làm tròn điểm test case (`3.33 * 3 = 9.99 != 10.00`) (PR #78):** Chia đều số thực bị mất 0.01 điểm khiến thí sinh đạt tối đa chỉ được 9.99/10. **Giải pháp:** Chuyển sang đơn vị `cents` (nhân 100) và áp dụng **thuật toán Largest Remainder** trong `allocate_test_case_points`.
6. **Lỗi Rate-Limit chặn nhầm toàn bộ phòng máy trường học dùng chung IP NAT (`18f5580`):** Một phòng lab có 50 máy đi ra ngoài qua cùng 1 Public IP nên ngưỡng theo IP khóa nhầm hàng loạt sinh viên. **Giải pháp:** Tách riêng endpoint công khai (`_IP_ONLY_SENSITIVE_PATHS`) với endpoint đã đăng nhập — người dùng có JWT được băm bucket theo `u:{user_id}` thay vì IP; đồng thời chuẩn hóa `TRUSTED_PROXIES` bằng CIDR IPv4/IPv6.
7. **Thí sinh vượt rào Sandbox (RCE, Fork Bomb, Docker-in-Docker, Lộ biến môi trường) (`909f91f`):**
   - Dùng `docker-compose.yml` tách `docker.sock` **chỉ gắn vào `celery-grading`**, không gắn vào container `backend` (API).
   - Truyền code/stdin qua `base64` trong env rồi chạy `unset OCULIDE_CODE_B64 OCULIDE_STDIN_B64` ngay trước khi biên dịch/chạy để code thí sinh tự đọc `/proc/self/environ` cũng không thấy gì, tắt mạng `network_mode="none"`, `read_only=True`, `pids_limit=64`, `cap_drop=["ALL"]`.
   - `RuntimeError` fail-closed nếu Docker daemon chết (`ALLOW_UNSAFE_LOCAL_SUBPROCESS = False` mặc định).
8. **Chạy thử / Đổi cấu hình Camera / Miễn Camera làm rớt Screen Share (`910a742`):** Trong `useLiveKitRoom.ts`, đổi `initialCameraEnabled` (khi giảng viên duyệt miễn cam riêng cho 1 sinh viên trong `studentOverrides`) trước đây làm `useEffect` reconnect lại `LiveKit Room`, làm mất track `ScreenShare`. **Giải pháp:** Tách `useEffect` đồng bộ `localParticipant.setCameraEnabled(...)` mà giữ nguyên kết nối Room LiveKit, chỉ gửi override theo từng `student_id` nên không ảnh hưởng các sinh viên khác trong lớp.
9. **Báo oan vi phạm, rò rỉ bộ đếm `localStorage`, khóa nhầm phòng Lab & thiếu ảnh màn hình khi chuyển tab (`7666c51`):**
   - Trước đây key `localStorage` gắn theo `activeRoomId` làm số lần vi phạm tồn dư giữa các phiên/tài khoản khác nhau, cộng cả lỗi `low`/`rejected` và khóa cả phòng Lab vì fallback `|| 3`. **Giải pháp:** Gắn key theo `session_id` (`getViolationStorageKeys`), đồng bộ nguồn chuẩn từ server bỏ qua `low`/`rejected`, loại phòng `lab` & `aiViolationCount` khỏi điều kiện tự động khóa (nâng `LOCK_RISK_THRESHOLD = 20`), thêm cơ chế nhắc nhở trước (`copy_paste`, `tab_switch` 4s grace, `fullscreen_exit`, `no_face_detected` 4–12s, `ide-telemetry`), và chụp ảnh màn hình chia sẻ (`captureScreenSnapshotFromSources`) thay cho webcam khi chuyển tab/thoát toàn màn hình.
10. **Lỗi CSS toàn cục làm nút chưa chọn trong modal giám sát bị nền trắng ở Light Mode (`7666c51`):** Rule `button { background-color: var(--background); }` nằm ngoài `@layer base` trong `globals.css` khiến nút chưa active không khai báo `bg-*` trong `StudentDetailModal` bị tô màu `#f7f5f4`. **Giải pháp:** Chuyển vào `@layer base` (`button { background-color: transparent; }`) và đồng bộ toàn bộ Light Mode / Dark Mode cho `StudentDetailModal`.

---

## 1.5. Trạng thái hoàn thành, chưa hoàn thành & Hạn chế còn tồn tại

| Hạng mục | Trạng thái | Chi tiết & Hạn chế cần nắm khi trả lời hội đồng |
|---|---|---|
| Core Backend FastAPI + 21 Router + SQL Pool | **Hoàn thành** | Đã ghép đầy đủ 21 router `/api/v1/*`, QueuePool `size=20, overflow=30`. |
| AI Proctoring Pipeline (MediaPipe + YOLOv8 + OpenCV) | **Hoàn thành (có giới hạn nhận thức)** | Pipeline hoạt động hoàn chỉnh với chế độ nhắc nhở mềm trước khi phạt, nhưng **mô hình YOLO đang dùng trọng số COCO mặc định (`yolov8n.pt`)** chỉ bắt tốt `cell phone`, `book`, `laptop`, `tv`, `remote`, `person`; các lớp tùy biến như `earphone`, `smartwatch` trong [train_exam_yolo.py](file:///d:/oculide-v1/scripts/train_exam_yolo.py) **chưa được huấn luyện/nạp trọng số `best.pt` lên production**. |
| Xác thực khuôn mặt phòng chờ (`/violations/verify-face`) | **Hoàn thành ở mức kiểm tra hiện diện** | [verify_face_fast](file:///d:/oculide-v1/backend/ai_workers/detector.py#L468-L546) kiểm tra **có đúng 1 khuôn mặt + không có người lạ xung quanh**, **chưa phải so khớp sinh trắc học (Face Recognition / Embedding)** đối chiếu với ảnh thẻ sinh viên trong CSDL. |
| Docker Sandbox & Largest Remainder Grading | **Hoàn thành (kèm 1 bug nhỏ ở nhánh fallback)** | Ở [submissions.py](file:///d:/oculide-v1/backend/api/submissions.py#L139), dòng check fallback đồng bộ dùng `getattr(sandbox_service, "docker_available", False)` trong khi class `DockerSandboxService` chỉ khai báo `self.docker_client` — nên thực tế API `/submissions/run` phụ thuộc hoàn toàn vào Celery worker (`grading` queue) và fail-closed 503 nếu worker tắt. |
| Risk Engine & DB Code Quality | **Hoàn thành (kèm 1 lỗi nhỏ dead code)** | Trong [violation_db.py](file:///d:/oculide-v1/backend/database/violation_db.py#L389-L392) (cuối `get_violations_by_room`) có 2 dòng `cursor.close(); conn.close()` lặp lại trong khối `finally`. |
| Cơ chế Miễn Camera, Nhắc nhở trước, Chụp MH & Theme | **Đã commit & đẩy lên PR #83 (`7666c51`)** | Cần giải quyết **merge conflict với `origin/main`** trên PR #83 và merge về `main`. |
| Bảo mật NFR_030 (Next.js CVE) | **Chấp nhận rủi ro có kiểm soát** | `09_test_report.xlsx` ghi nhận `521/522 Pass`; duy nhất `NFR_030` (Next.js `14.2.35` có advisory phía upstream) đánh dấu Fail/Open do chưa nâng lên Next 15 để giữ tương thích toàn bộ frontend. |

---

## 1.6. Bảng tổng hợp chi tiết công việc của Lê Văn An (6 tiêu chí)

| # | Tên công việc | Mục đích | Vị trí thực hiện | Cách thực hiện | Kết quả đạt được | Vai trò & Bằng chứng |
|---|---|---|---|---|---|---|
| 1 | Thiết kế & triển khai AI Proctoring Engine | Giám sát hành vi gian lận qua webcam tự động, giảm tải giám thị và tránh bắt oan | [detector.py](file:///d:/oculide-v1/backend/ai_workers/detector.py), [ai_proctoring_tasks.py](file:///d:/oculide-v1/backend/tasks/ai_proctoring_tasks.py), [proctorClient.ts](file:///d:/oculide-v1/frontend/src/utils/proctorClient.ts) | Kết hợp MediaPipe 478 điểm (`solvePnP`, Iris, EAR) + YOLOv8n + OpenCV (Laplacian, dHash) + hiệu chỉnh 10s + Dwell-Time (`8s/10s` quay/cúi, `4s–12s` nhắc nhở vắng mặt) + Redis state | Chạy bất đồng bộ qua Celery, chỉ lưu ảnh khi vi phạm, đẩy `proctor_reminder` / `violation_alert` real-time qua Redis `ws_updates` | **Chủ trì 100% — Xác nhận trực tiếp qua Git** (`7e10c17`, `0bb8087`, `4ef1d73`, `7666c51`) |
| 2 | Risk Engine, Nhắc nhở trước & Chống đạo văn AST | Cân bằng chống gian lận nghiêm ngặt mà không khóa oan sinh viên/phòng Lab | [violation_db.py](file:///d:/oculide-v1/backend/database/violation_db.py), [ide_behavior_service.py](file:///d:/oculide-v1/backend/services/ide_behavior_service.py), [submissions.py](file:///d:/oculide-v1/backend/api/submissions.py), [proctoringCapture.ts](file:///d:/oculide-v1/frontend/src/utils/proctoringCapture.ts) | Trọng số `6/4/2 >= 20` tự khóa `ExamSessions` (bỏ qua Lab & `autoLock=false`); chặn paste >5 dòng (nhắc lần đầu, lần 2 mới ghi); `4s` ân hạn rời tab; chụp màn hình khi chuyển tab/thoát fullscreen; AST + 4-gram Jaccard | Khóa phiên cấp CSDL chống lách JS; giảm hẳn khóa oan khi gõ/nhìn nhanh hoặc thực hành Lab | **Chủ trì 100% — Xác nhận trực tiếp qua Git** (`0bb8087`, `4ef1d73`, `ea5f43e`, `7666c51`) |
| 3 | Docker Sandbox Cô lập & Chấm điểm Largest Remainder | Chạy code không tin cậy an toàn (Python/C/C++/Java) và chia điểm chính xác | [docker_sandbox_service.py](file:///d:/oculide-v1/backend/services/docker_sandbox_service.py), [grading_service.py](file:///d:/oculide-v1/backend/services/grading_service.py), [grading_tasks.py](file:///d:/oculide-v1/backend/tasks/grading_tasks.py) | Container ephemeral `read_only`, `network=none`, `cap_drop=ALL`, Base64 env + `unset`; chia điểm cents | Ngăn chặn RCE/Fork bomb/DoS, sửa triệt để lỗi tổng 9.99 điểm thay vì 10.00 | **Chủ trì 100% — Xác nhận trực tiếp qua Git** (`7e10c17`, `909f91f`, `ea5f43e`) |
| 4 | Self-Healing Watchdog & Container Orphan Reaper | Đảm bảo hệ thống không bị "treo bài" hoặc rò rỉ container chấm thi | [celery_app.py](file:///d:/oculide-v1/backend/celery_app.py), [cleanup_tasks.py](file:///d:/oculide-v1/backend/tasks/cleanup_tasks.py), [main.py](file:///d:/oculide-v1/backend/main.py) | Celery Beat chạy định kỳ 60s–86400s dọn submission treo >120s (retry tối đa 2 lần) và xóa container quá 30s | Không có bài thi kẹt vĩnh viễn ở `pending`/`grading`, `/health/readiness` kiểm tra DB + Redis + Celery | **Chủ trì 100% — Xác nhận trực tiếp qua Git** (`58d7e54`) |
| 5 | Bảo mật API, JWT Session/JTI & NAT Rate-Limiting | Khắc phục lỗ hổng bảo mật, hết hạn phiên chuẩn xác & chống chặn nhầm IP NAT | [security.py](file:///d:/oculide-v1/backend/core/security.py), [permissions.py](file:///d:/oculide-v1/backend/core/permissions.py), [rate_limit.py](file:///d:/oculide-v1/backend/core/rate_limit.py), [session_manager.py](file:///d:/oculide-v1/backend/services/session_manager.py), [apiClient.ts](file:///d:/oculide-v1/frontend/src/services/apiClient.ts), [AuthGuard.tsx](file:///d:/oculide-v1/frontend/src/components/auth/AuthGuard.tsx) | Chặn refresh token làm access token, thu hồi JTI, kiểm tra IDOR ảnh/WS, rate limit theo `u:{uid}` & CIDR proxy, đồng bộ token expiry phía FE | Đạt `0 High` khi quét Bandit, chạy ổn định trong phòng lab NAT, hết hạn phiên tự xử lý có hệ thống | **Chủ trì Security Audit PR #75/#79/`18f5580`/`7666c51`** (riêng khóa tài khoản khi sai pass là của Long) |
| 6 | Hạ tầng Docker Compose 6 dịch vụ, CI/CD & Production | Đóng gói đồng nhất môi trường Dev/Test/Prod và loại bỏ metric giả | [docker-compose.yml](file:///d:/oculide-v1/docker-compose.yml), [Dockerfile](file:///d:/oculide-v1/backend/Dockerfile), [Dockerfile.celery](file:///d:/oculide-v1/backend/Dockerfile.celery), [host_metrics.py](file:///d:/oculide-v1/backend/services/host_metrics.py), [.github/workflows/](file:///d:/oculide-v1/.github/workflows/ci.yml) | Tách image BE nhẹ và Celery CV nặng (`yolov8n.pt` cache sẵn), non-root `uid=1001`, bind `127.0.0.1`, tách `docker.sock`, đọc metric host/container thật | Chạy `docker compose up` một lệnh, CI tự động chạy Pytest + Vitest + Bandit, CD build image GHCR | **Chủ trì 100% — Xác nhận trực tiếp qua Git** (`f115abc`, `40fe10d`, `555e106`, `910a742`, `7666c51`) |
| 7 | Vận hành phòng thi, Miễn Cam, Nhập đề & Light/Dark UI | Hoàn thiện trải nghiệm thi, chụp bằng chứng thật và đồng bộ giao diện | [rooms.py](file:///d:/oculide-v1/backend/api/rooms.py), [examTemplateImport.ts](file:///d:/oculide-v1/frontend/src/utils/examTemplateImport.ts), [useLiveKitRoom.ts](file:///d:/oculide-v1/frontend/src/hooks/useLiveKitRoom.ts), [StudentDetailModal.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/monitoring/StudentDetailModal.tsx), [waiting-room/page.tsx](file:///d:/oculide-v1/frontend/src/app/student/waiting-room/page.tsx), [globals.css](file:///d:/oculide-v1/frontend/src/app/globals.css) | `PATCH /proctoring-config` phát WS thời gian thực tới cả `exam-room` & `waiting-room`, parser OOXML thuần, chụp ảnh bằng chứng thật từ LiveKit track, sửa `@layer base` button & theme modal | Miễn cam tức thì không rớt Screen Share & không ảnh hưởng SV khác; giao diện Sáng/Tối đồng bộ | **Chủ trì phần lớn (`18f5580`, `910a742`, `7666c51`)** |
| 8 | Kiểm thử tự động (Pytest, Vitest, Playwright, Locust) | Đảm bảo chất lượng phần mềm và tải đồng thời | [test_ai_proctoring_hardening.py](file:///d:/oculide-v1/backend/tests/test_ai_proctoring_hardening.py), [test_security_remediations.py](file:///d:/oculide-v1/backend/tests/test_security_remediations.py), [test_exam_operations_plan.py](file:///d:/oculide-v1/backend/tests/test_exam_operations_plan.py), [locustfile.py](file:///d:/oculide-v1/backend/tests/load/locustfile.py), `frontend/src/__tests__/*`, `frontend/e2e/*` | Unit test CV/Risk/Warn-first, boundary & security contracts, Vitest UI/capture, Playwright đa vai trò & stress test Locust | Repo hiện có **32 file Pytest (168 tests) + 9 file Vitest (69 tests) + 8 file Playwright (17 specs) + 1 bộ Locust** | **Khởi tạo & mở rộng trực tiếp — Xác nhận Git** (`7e10c17`, `909f91f`, `910a742`, `7666c51`) |

---

# PHẦN 2. PHÂN TÍCH TÀI LIỆU VÀ BÁO CÁO DỰ ÁN

## Bảng tổng hợp mối liên hệ Tài liệu ↔ Source Code của Lê Văn An

| Tài liệu | Mục đích & Nội dung chính | Liên hệ trực tiếp tới phần việc của Lê Văn An | Lưu ý / Điểm vênh khi thuyết trình |
|---|---|---|---|
| [1.C1SE.16_Proposal_Oculide_v1.1.docx](file:///d:/oculide-v1/docs/TL_nop/1.C1SE.16_Proposal_Oculide_v1.1.docx) | Đề xuất dự án: bài toán chống gian lận, mục tiêu, kiến trúc đề xuất, công nghệ (Next.js, FastAPI, SQL Server, Docker, LiveKit, MediaPipe, YOLOv8) và vai trò từng thành viên | Định vị vai trò Tech Lead / Backend & AI Proctoring của An; là nền tảng giải thích *tại sao* chọn FastAPI + Celery + Docker thay vì chạy đồng bộ | Nhớ nói đúng tên model thực tế là `YOLOv8n` + `MediaPipe FaceMesh` (tránh nói chung chung là "train model AI lớn") |
| [2.C1SE.16_Project-Plan_Oculide_v1.0.docx](file:///d:/oculide-v1/docs/TL_nop/2.C1SE.16_Project-Plan_Oculide_v1.0.docx) & [Sprint Backlog](file:///d:/oculide-v1/docs/TL_nop/03_C1SE.16_Sprint_Backlog_6_Sprints_Oculide_v1.0.xlsx) | Kế hoạch 6 Sprint, WBS, quản lý rủi ro, ước lượng effort (`Team Summary`) | Chứng minh chính thức An đảm nhận `36/40` task (`55.4 SP`, `188.97h` thực tế) cho Backend, AI, Sandbox, Docker, Security | Nếu giảng viên hỏi tại sao giờ thực tế (`188.97h`) cao hơn dự kiến (`149h`): giải thích do phát sinh pha Security Hardening, LiveKit stream isolation & tinh chỉnh giảm báo oan |
| [SRS VIE v1.0](file:///d:/oculide-v1/docs/C1SE.16_SoftwareRequirementSpecification_OCLIDE_VIE_ver1.0.docx) ([srs_content.txt](file:///d:/oculide-v1/docs/srs_content.txt)) | Đặc tả 28 Use Case (`UC.01–UC.28`), 28 lớp miền, thuộc tính chất lượng & quy tắc nghiệp vụ (`BR`) | An triển khai toàn bộ backend phục vụ `UC.12` (Device Check), `UC.14–15` (Làm bài & Chấm tự động), `UC.16–18` (Giám sát & Cảnh báo, xác nhận không tự kết luận kỷ luật mà hỗ trợ giám thị), `BR-28.7` (Giới hạn chấm bài an toàn) | Lưu ý: SRS còn nhắc "câu hỏi trắc nghiệm", nhưng thực tế nhóm đã thống nhất chuyển sang **100% câu hỏi lập trình** từ pha migration Capstone 1 (`8951f13`, ghi rõ trong [HUONG_DAN_MIGRATION_CAPSTONE1.md](file:///d:/oculide-v1/docs/HUONG_DAN_MIGRATION_CAPSTONE1.md)) |
| [Architecture_Design_Oculide_v1.0.md](file:///d:/oculide-v1/docs/design/Architecture_Design_Oculide_v1.0.md) | Kiến trúc 3 lớp + Micro-workers, quyết định công nghệ (ADR), thiết kế Sandbox & AI Pipeline | Toàn bộ mô hình FastAPI → Redis Queue → Celery Workers (`grading` & `proctoring`) → Redis Pub/Sub → WebSocket do An code trực tiếp | Đính chính nhỏ nếu bị hỏi: tài liệu tham khảo nhắc `gVisor` (mục 1.3 SRS/ADD), nhưng thực tế trên Docker hiện tại nhóm đang cô lập bằng **Linux namespaces + cgroups + `cap_drop=ALL` + `read_only` + `pids_limit`** (`docker_sandbox_service.py`) chứ chưa bật runtime `runsc` (gVisor) |
| [DatabaseDesign v1.0](file:///d:/oculide-v1/docs/TL_nop/5.C1SE.16_DatabaseDesign_Oculide_ver1.0%20(1).docx) & [schema.sql](file:///d:/oculide-v1/database/schema.sql) | Thiết kế ERD và bảng vật lý SQL Server | An khởi tạo schema v1 (13 bảng) & v1.1 (17 bảng), làm `violation_db.py` (`Violations`, `Snapshots`) và `scoreboard_db.py`; **Long** mở rộng lên 23 bảng | Giải thích rõ lịch sử tiến hóa `13 → 17 → 23 bảng` (kèm `2 Views`, `3 Stored Procedures`) để hội đồng thấy sự trưởng thành của đồ án |
| [API_DESIGN.md](file:///d:/oculide-v1/docs/api/API_DESIGN.md) & [openapi.yaml](file:///d:/oculide-v1/docs/api/openapi.yaml) | Hợp đồng REST API & mã lỗi | Do An khởi tạo và duy trì khớp với `backend/api/*`; Swagger UI chạy từ FastAPI | Bản thiết kế v1 dùng một số endpoint cũ; bản code hiện tại chuẩn hóa dưới `/api/v1/*` (`main.py` mount 21 router) |
| [07_C1SE.16_TestPlan_ver1.2.docx](file:///d:/oculide-v1/docs/TL_nop/07_C1SE.16_TestPlan_Oculide_ver1.2.docx), [08_testcase.xlsx](file:///d:/oculide-v1/docs/TL_nop/08_testcase.xlsx), [09_test_report.xlsx](file:///d:/oculide-v1/docs/TL_nop/09_test_report.xlsx) | Chiến lược kiểm thử, 522 test case & báo cáo kết quả ngày 04/12/2026 | Ghi nhận rõ kết quả tự động tại mốc 04/12 (`151 Pytest`, `42 Vitest`, `17 E2E`, Bandit `0 High`, `521/522 Pass`) và mở rộng tiếp đến hiện tại (**`168 Pytest`, `69 Vitest`, `17 E2E`**) | **Phải sửa typo `2005 → 28`** ở [09_test_report_summary.xlsx](file:///d:/oculide-v1/docs/TL_nop/09_test_report_summary.xlsx) và **xóa [Test Report(1).pdf](file:///d:/oculide-v1/docs/TL_nop/Test%20Report(1).pdf)** của nhóm C1SE.29! |
| [BAO_CAO_KIEM_TRA_TINH_TOAN_2026-11-28.md](file:///d:/oculide-v1/docs/BAO_CAO_KIEM_TRA_TINH_TOAN_2026-11-28.md) | Báo cáo kiểm toán code & bảo mật ngày 28/11/2026 | An đã xử lý hàng loạt vấn đề báo cáo này chỉ ra ở PR #79 (`909f91f`): fail-closed Docker sandbox, base64 bootstrap, session JTI revocation, rate-limit, security headers | Đây là tài liệu chứng minh quá trình audit → khắc phục lỗ hổng thực tế |
| [C1SE_16.pptx](file:///d:/oculide-v1/docs/TL_nop/C1SE_16.pptx) | Slide thuyết trình bảo vệ | Tổng hợp kiến trúc, demo pipeline AI & Sandbox, kết quả test và tỷ lệ đóng góp (`Lê Văn An: 23%`) | Khi thuyết trình trên slide kiến trúc & kiểm thử, dùng đúng các thuật ngữ và con số đã cập nhật |

---

# PHẦN 3. PHÂN TÍCH SOURCE CODE CHI TIẾT (TRỌNG TÂM BẢO VỆ)

## Bảng Tổng hợp Cấu trúc, Hàm/Lớp & Input → Output các File Trọng tâm

| File | Vị trí & Lý do tồn tại | Công nghệ chính | Class / Hàm / Biến cốt lõi | Input → Output |
|---|---|---|---|---|
| [backend/ai_workers/detector.py](file:///d:/oculide-v1/backend/ai_workers/detector.py) | Tầng AI Worker; tách thuật toán CV thuần khỏi Celery/DB để test độc lập & tránh `fork()` deadlock | OpenCV `4.10`, MediaPipe FaceMesh (`478` điểm), YOLOv8n (`ultralytics`), NumPy | `ProctorDetector`, `_LazyProctorDetectorProxy`, `decode_image`, `estimate_head_pose`, `estimate_iris_gaze`, `calculate_ear`, `compute_dhash`, `check_illumination_and_quality`, `detect_prohibited_objects`, `detect_people`, `verify_face_fast` | **In:** Chuỗi ảnh Base64 (`<= 10MB`), flags bật AI mặt/vật. **Out:** Dict chứa `face_count`, `head_pose` `(pitch, yaw, roll)`, `gaze`, `liveness` (`ear`), `lighting` (`camera_status`), `dhash`, `prohibited_objects`. |
| [backend/tasks/ai_proctoring_tasks.py](file:///d:/oculide-v1/backend/tasks/ai_proctoring_tasks.py) (`739` dòng) | Celery Queue `proctoring`; xử lý bất đồng bộ theo chuỗi thời gian, giữ state phiên trên Redis | Celery, Redis (`proctor:state:{sid}`, TTL 300s), Redis Pub/Sub (`ws_updates`) | `analyze_frame`, `_save_snapshot_image`, `_load_session_state`, `_save_session_state`, `_add_violation_with_cooldown`, biến `calibration_done`, `typing_down_start`, `off_screen_start`, `recent_glances`, `recent_glances_warned`, `no_face_start`, `ear_history` | **In:** `session_id`, `student_id`, `room_id`, `snapshot_data`, `is_typing`, `client_event`, `proctoring_config`. **Out:** Ghi `Snapshots`/`Violations` khi quá ngưỡng + đẩy `proctor_reminder` / `violation_alert` / `snapshot_update` qua Redis `ws_updates`. |
| [backend/database/violation_db.py](file:///d:/oculide-v1/backend/database/violation_db.py) (`450` dòng) | Tầng DAL (Data Access Layer); ghi nhận vi phạm & tự khóa phiên thi ở mức CSDL có xét quy chế phòng | `pyodbc`, SQL Server T-SQL Transaction | `SEVERITY_RISK_WEIGHTS` (`critical:6, high:4, medium:2`), `LOCK_RISK_THRESHOLD = 20`, `create_violation`, `get_ai_precision_metrics`, `update_violation_review` | **In:** Thông tin vi phạm hoặc quyết định duyệt (`confirmed`/`rejected`). **Out:** Record vi phạm mới; chỉ `UPDATE ExamSessions.status = 'locked'` khi phòng cho phép `autoLock` và `risk_score >= 20`. |
| [backend/services/ide_behavior_service.py](file:///d:/oculide-v1/backend/services/ide_behavior_service.py) & [submissions.py](file:///d:/oculide-v1/backend/api/submissions.py) (`340` dòng) | Tầng Service + API; phát hiện bơm code qua telemetry (nhắc lần đầu) & phát hiện đạo văn cấu trúc bài nộp | Python `ast`, `re`, `difflib.SequenceMatcher` | `analyze_ide_telemetry`, `_IDE_BURST_WARNED_SESSIONS`, `report_ide_telemetry`, `_normalize_python_ast`, `normalize_code_tokens`, `compute_code_similarity`, `find_room_plagiarism_pairs` (`0.78`) | **In:** `(prev_len, curr_len, elapsed_sec, keystroke_count)` hoặc 2 chuỗi mã nguồn + `language`. **Out:** Lần burst đầu trả `warning_only=True`, tái phạm mới ghi `copy_paste`; điểm tương đồng `0.0–1.0`. |
| [backend/services/docker_sandbox_service.py](file:///d:/oculide-v1/backend/services/docker_sandbox_service.py) | Tầng Service trong worker `grading`; chạy & biên dịch code thí sinh trong container cô lập tuyệt đối | Docker SDK (`docker.sock` trên `celery-grading`), Alpine/GCC/Temurin images, `base64` | `DockerSandboxService`, `MAX_CODE_BYTES = 65536`, `run_code`, `_run_in_docker`, `normalize_output`, `compare_output` (`1e-4`), `cleanup_orphaned_containers` | **In:** `code`, `language`, `stdin_data`, `time_limit`, `memory_limit_mb`. **Out:** Dict `{status: AC/WA/TLE/RTE/CE, stdout, stderr, execution_ms, is_passed}` hoặc `RuntimeError` nếu mất Docker (fail-closed). |
| [backend/services/grading_service.py](file:///d:/oculide-v1/backend/services/grading_service.py) | Tầng Service chấm điểm; chia điểm test case không thất thoát số lẻ và chấm từng test case | Python `math`, `docker_sandbox_service` | `allocate_test_case_points`, `grade_submission_sync` | **In:** Danh sách `test_cases` + `max_points`. **Out:** Mảng điểm `float` 2 chữ số thập phân có tổng bằng đúng `max_points`, kết quả từng test case & tổng điểm. |
| [backend/celery_app.py](file:///d:/oculide-v1/backend/celery_app.py) & [cleanup_tasks.py](file:///d:/oculide-v1/backend/tasks/cleanup_tasks.py) | Cấu hình định tuyến hàng đợi & bộ tự phục hồi Celery Beat chạy nền | Celery `5.x`, Redis Broker/Backend, Docker client | `task_routes` (`grading`, `proctoring`, `maintenance`), `beat_schedule`, `reap_stuck_submissions` (`120s`, retry `2`), `reap_orphaned_sandbox_containers` (`30s`), `auto_close_expired_rooms`, `terminate_abandoned_sessions`, `prune_old_snapshots` | **In:** Lịch định kỳ Beat (`60s–86400s`). **Out:** Giải cứu bài nộp kẹt, xóa container sandbox mồ côi, tự đóng phòng hết giờ, dọn ảnh cũ. |
| [backend/core/rate_limit.py](file:///d:/oculide-v1/backend/core/rate_limit.py), [security.py](file:///d:/oculide-v1/backend/core/security.py), [permissions.py](file:///d:/oculide-v1/backend/core/permissions.py), [session_manager.py](file:///d:/oculide-v1/backend/services/session_manager.py) | Lớp bảo vệ đầu vào FastAPI Middleware & Dependency Injection (JWT, Session, RBAC, IDOR, Rate-limit NAT) | FastAPI Middleware, `PyJWT`/`python-jose`, `bcrypt`, `ipaddress`, Redis | `rate_limit_middleware`, `is_trusted_proxy`, `_extract_authenticated_user_id`, `_extract_ip`, `get_current_user`, `verify_room_access`, `SessionManager` (`revoke_jti`, `revoke_all_user_tokens`) | **In:** HTTP Request + Header/Cookie JWT + `request.client.host`. **Out:** Cho đi tiếp (`call_next`), trả `HTTP 401/403`, hoặc `HTTP 429` kèm header `Retry-After`. |
| [frontend/src/utils/proctorClient.ts](file:///d:/oculide-v1/frontend/src/utils/proctorClient.ts) & [proctoringCapture.ts](file:///d:/oculide-v1/frontend/src/utils/proctoringCapture.ts) (`176` dòng) | Bộ điều khiển giám sát trình duyệt, chụp màn hình chia sẻ & tính chính sách khóa phòng thi | HTML5 `<canvas>`, `ImageCapture.grabFrame`, `window.screen.isExtended`, `fetch` | `ProctoringClient`, `getViolationStorageKeys`, `resolveAutoLockPolicy`, `summarizeCountedViolations`, `captureVideoSnapshot`, `captureScreenSnapshotFromSources` | **In:** `<video>` webcam / screen track + metadata phòng/session + danh sách vi phạm DB. **Out:** Frame JPEG nén (`640px`/`1280px`), khóa storage theo `session_id`, chính sách auto-lock cho Lab/Exam. |
| [frontend/src/utils/codeEditorAssist.ts](file:///d:/oculide-v1/frontend/src/utils/codeEditorAssist.ts) & [examTemplateImport.ts](file:///d:/oculide-v1/frontend/src/utils/examTemplateImport.ts) | Tiện ích soạn thảo code an toàn trên phòng thi & bộ nhập/xuất đề đa định dạng không cần thư viện nặng | TypeScript thuần, OOXML ZIP & Browser `DOMParser` | `MAX_ALLOWED_PASTE_LINES = 5`, `countPasteLines`, `applyAutoCloseOrSmartKey`, `getCodeSuggestions`, `parseExamTemplateFile` (`.xlsx/.csv/.docx/.json`), `buildExamTemplateXlsxBytes` | **In:** Sự kiện bàn phím/clipboard hoặc đối tượng `File` đề thi (`<= 10MB`). **Out:** Chặn paste > 5 dòng, chèn gợi ý VS Code, hoặc JSON đề thi kèm danh sách test case đã chuẩn hóa. |

## 3.1. `backend/ai_workers/detector.py` — Bộ não Thị giác Máy tính (Computer Vision Engine)

- **Chức năng & Vị trí kiến trúc:** Nằm tại tầng **AI Worker** ([detector.py](file:///d:/oculide-v1/backend/ai_workers/detector.py)), được gọi bởi Celery worker `proctoring` trong [ai_proctoring_tasks.py](file:///d:/oculide-v1/backend/tasks/ai_proctoring_tasks.py) và endpoint kiểm tra nhanh phòng chờ `/api/v1/violations/verify-face`.
- **Thư viện:** `cv2` (OpenCV headless 4.10), `numpy`, `mediapipe` (`FaceMesh` với `refine_landmarks=True`), `ultralytics` (`YOLO` `yolov8n.pt`).
- **Tại sao cần file này?** Tách biệt hoàn toàn thuật toán xử lý ảnh/AI thuần túy khỏi logic nghiệp vụ Celery/Redis/Database, giúp unit test được các hàm toán học (ví dụ trong `test_ai_proctoring_hardening.py`) mà không cần mở kết nối DB hay Redis.

### Các thành phần chính & Trích dẫn thuật toán khó

#### Thuật toán 1: Ước lượng tư thế đầu 3D không bị lật trục 180° (`estimate_head_pose`, dòng 117–179)

```python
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
        pitch = float(np.degrees(np.arctan2(-rot_mat[1, 2], rot_mat[2, 2])))
        yaw = float(np.degrees(np.arcsin(np.clip(-rot_mat[0, 2], -1.0, 1.0))))
        roll = float(np.degrees(np.arctan2(-rot_mat[0, 1], rot_mat[0, 0])))
        return pitch, yaw, roll
```

- **Giải thích từng bước:**
  1. Lấy 6 điểm 2D từ MediaPipe: chóp mũi (`1`), cằm (`152`), khóe ngoài mắt trái (`33`), mắt phải (`263`), khóe miệng trái (`61`), miệng phải (`291`), nhân với kích thước ảnh `(w, h)` để ra tọa độ pixel (`image_points`).
  2. Khớp với 6 điểm của mô hình đầu 3D chuẩn (`model_points`) và ma trận nội tại camera giả lập (`focal_length = w`, tâm ảnh `center = (w/2, h/2)`).
  3. **Tại sao phải truyền `init_rvec = 0`, `init_tvec = [0, 0, 1000]`, `useExtrinsicGuess=True`?** Bài toán Perspective-n-Point (PnP) là bài toán tối ưu phi tuyến có thể tồn tại nhiều nghiệm hình học (đặc biệt là nghiệm "lộn ngược mặt" ra sau camera hoặc xoay 180°). Gắn `init_tvec` ở `Z = +1000` (phía trước camera) ép thuật toán Levenberg–Marquardt hội tụ về phía trước mặt thí sinh.
  4. `cv2.Rodrigues(rot_vec)` biến vector quay 3x1 thành ma trận trực giao xoay `rot_mat` 3x3. Sau đó trích trực tiếp góc Euler (`pitch` cúi/ngửa, `yaw` xoay trái/phải, `roll` nghiêng đầu) và `np.clip(..., -1.0, 1.0)` để `arcsin` không bao giờ ném `NaN` do sai số dấu phẩy động (ví dụ `1.0000000002`).
- **Ví dụ Input → Process → Output:** Thí sinh nhìn thẳng (`Z = 1000`) → `solvePnP` tìm được `rot_vec ≈ [0, 0, 0]` → `rot_mat ≈ I` (ma trận đơn vị) → `pitch ≈ 0°, yaw ≈ 0°, roll ≈ 0°`. Nếu thí sinh quay phải ~35° → `yaw ≈ +35°` → vượt ngưỡng `abs(yaw) <= 28°` → `head_on_screen = False`.
- **Hậu quả nếu bỏ/viết sai:** Dùng `cv2.decomposeProjectionMatrix` mặc định rất hay nhảy `pitch = ±178°` khi hơi nghiêng đầu, khiến hệ thống báo oan vi phạm hàng loạt dù thí sinh đang ngồi ngay ngắn.

#### Thuật toán 2: Theo dõi con ngươi (`estimate_iris_gaze`, dòng 181–233) & Chỉ số mở mắt `EAR` (`calculate_ear`, dòng 236–262)

- **Iris Gaze:** Khi bật `refine_landmarks=True`, MediaPipe trả về `478` điểm mốc, trong đó `468` là tâm con ngươi trái và `473` là tâm con ngươi phải. Đo khoảng cách từ con ngươi đến khóe mắt chia cho tổng chiều rộng mắt cho ra `avg_ratio ∈ [0, 1]`. Nếu `< 0.35` → liếc trái, `> 0.65` → liếc phải (`is_deviated = True`), ngay cả khi đầu vẫn giữ thẳng!
- **EAR (Eye Aspect Ratio — công thức Soukupová & Čech):** Lấy tỷ số chiều cao khe mắt (trung bình 2 cặp điểm mi trên–dưới) chia cho chiều rộng ngang khóe mắt: `avg_ear < 0.18` kết luận đang nhắm mắt/chớp mắt. Sau này `ai_proctoring_tasks.py` dùng độ biến thiên của `avg_ear` trong 8 frame để phân biệt **người thật (có chớp mắt tự nhiên)** với **ảnh tĩnh/webcam ảo**.

#### Thuật toán 3: Phát hiện che camera 4 lớp (`check_illumination_and_quality`, dòng 284–349)

```python
        is_camera_off = (mean_brightness < 8.0 and std_dev < 4.0)
        is_uniform_covered = (std_dev < 11.5 and laplacian_var < 18.0)
        is_dark_covered = (mean_brightness < 24.0 and laplacian_var < 30.0)
        # Che một nửa ống kính (trái/phải/trên/dưới bị che mờ phẳng tuyệt đối)
        ...
            for region in halves:
                r_std = float(np.std(region))
                r_lap = float(cv2.Laplacian(region, cv2.CV_64F).var())
                if r_std < 4.0 and r_lap < 3.0:
                    is_partial_covered = True
                    break
```

- **Tại sao viết như vậy?** Nếu chỉ kiểm tra độ sáng tối (`mean_brightness < 18`), thí sinh dùng ngón tay màu da, tờ giấy trắng hay băng dính xám che kín ống kính sẽ có độ sáng cao (`mean ≈ 120–200`) và lọt qua kiểm duyệt! Vì vậy An đo **độ tương phản (`std_dev`)** và **mật độ cạnh/chi tiết (`Laplacian variance`)**: vật che dí sát ống kính bị out-focus hoàn toàn nên ảnh rất "phẳng" (`std < 11.5` và `laplacian < 18`). Ngưỡng được hiệu chỉnh kỹ để webcam mờ trong phòng hơi tối (`std ~ 15–16`) vẫn không bị phạt oan, đồng thời quét 4 nửa khung hình để bắt trò che một phần webcam.

#### Thuật toán 4: Proxy khởi tạo trễ & Giải mã ảnh an toàn (`_LazyProctorDetectorProxy` & `decode_image`)

- `decode_image`: Chặn payload Base64 có kích thước giải mã `> 10 MB` để tránh **decompression bomb / tràn RAM** worker AI.
- `_LazyProctorDetectorProxy`: Chỉ khởi tạo `ProctorDetector()` khi worker thực sự gọi method lần đầu (`__getattr__`) sau khi Celery đã `fork()` xong, triệt tiêu hoàn toàn lỗi deadlock TFLite/PyTorch.

---

## 3.2. `backend/tasks/ai_proctoring_tasks.py` (739 dòng) — State Machine Giám sát & Nhắc nhở trước

- **Chức năng & Kiến trúc:** Celery Task `analyze_frame` lắng nghe queue `proctoring`. Nhận ảnh Base64 từ [violations.py](file:///d:/oculide-v1/backend/api/violations.py) (đã được đặt rate-limit backpressure ở bước API và worker), đọc `studentOverrides` để miễn kiểm tra camera nếu được giảng viên duyệt, và duy trì trạng thái theo từng `session_id` trên Redis (`proctor:state:{session_id}`, TTL 300s, fallback về `_LOCAL_SESSION_STATE`).

### Các cơ chế then chốt trong `analyze_frame` (dòng 305–739)

1. **Hiệu chỉnh góc nhìn cá nhân 10 giây đầu (Calibration, dòng 310–341):**
   - Trong 10 giây đầu (hoặc đủ 3 mẫu hợp lệ `|yaw| <= 30°`, `pitch ∈ [-35°, 30°]`), tính **trung vị (median)** làm `baseline_pitch ∈ [-20°, 15°]`, `baseline_yaw ∈ [-15°, 15°]` để chống nhiễu outlier theo vị trí đặt webcam khác nhau.
   - Bọc an toàn `(result.get("head_pose") or {})` và `(result.get("gaze") or {})` tránh `AttributeError` khi khung hình không có khuôn mặt (`head_pose=None`).
2. **Miễn trừ gõ bàn phím có giới hạn (`typing_down_duration < 15.0`):**
   - Thí sinh cúi nhìn bàn phím (`-32° <= pitch < -20°`, `|yaw| <= 28°`) khi `is_typing=True` được miễn tối đa **15 giây liên tục** trước khi bắt đầu tính rời màn hình.
3. **Bộ đếm Dwell-Time nới lỏng & Nhắc nhở trước (`looking_away` dòng 370–438 & `no_face_detected` dòng 441–473):**
   - **Quay/cúi đầu rời màn hình (`looking_away`):** Rời màn hình ngắn `< 2–3s` không cảnh báo; từ `2.0s` (quay ngang) / `3.0s` (cúi mặt) phát **`proctor_reminder`** mềm xuống client; chỉ ghi vi phạm `looking_away` (`medium`, **`cooldown_sec=60.0`**) khi giữ liên tục **`>= 8.0s` (quay ngang)** hoặc **`>= 10.0s` (cúi mặt)**.
   - **Liếc ngắt quãng (`recent_glances`):** Liếc `2.0s – < 8.0s` lặp lại **`>= 6` lần trong 60 giây** sẽ **nhắc nhở trước 1 lần** (`recent_glances_warned = True`, gửi `proctor_reminder`), tái phạm lần tiếp theo mới ghi `looking_away` (`medium`, cooldown `60s`).
   - **Không thấy mặt (`no_face_detected`):** Khoảng **`4.0s – < 12.0s`** chỉ phát nhắc nhở mềm `proctor_reminder` (`attention_status = "warning"`, chưa ghi DB); đạt **`>= 12.0s`** liên tục mới ghi `no_face_detected` (`medium`, `cooldown_sec=60.0`).
4. **Đa khuôn mặt cửa sổ trượt (`3/5` frame hoặc `>= 3.0s`, dòng 475–504) & Liveness (`ear_variance` + `dHash`, dòng 531–607):**
   - Chống lóe bóng 1 frame; phân biệt người thật với webcam ảo/ảnh tĩnh (`8` mẫu ~32s bất động cả EAR & góc đầu, hoặc `6` frame dHash giống nhau).
5. **Chính sách tiết kiệm lưu trữ & An toàn file (`_save_snapshot_image`, dòng 60–95 & 610–641):**
   - Kiểm tra **magic bytes** thực tế (`JPEG/PNG/WEBP`), giới hạn `<= 2MB`, sinh tên `UUID`, chỉ ghi đĩa và `INSERT INTO Snapshots` khi có vi phạm thật được xác nhận (`should_save_disk = len(confirmed_violations) > 0 ...`).

---

## 3.3. `backend/database/violation_db.py` (450 dòng) — Risk Engine Tự động Khóa theo Quy chế Phòng

- **Logic quan trọng (dòng 119–182):**
  Mỗi lần gọi `create_violation(...)`, hệ thống `JOIN ExamSessions` và `Rooms` lấy `room_type` và `proctoring_config` để xác định `allow_auto_lock`:
  - Tắt tự động khóa (`allow_auto_lock = False`) nếu: `cfg.get("autoLock") is False`, hoặc phòng thuộc loại `lab` / `classroom` (trừ khi bật `autoLock: True` tường minh), hoặc `maxTabSwitches >= 999`.
  - Tính tổng trọng số rủi ro trong SQL Server (`critical=6, high=4, medium/warning=2`, bỏ qua `low` & `rejected`):
  ```sql
  SELECT COALESCE(SUM(
      CASE
          WHEN LOWER(severity) = 'critical' THEN 6
          WHEN LOWER(severity) = 'high' THEN 4
          WHEN LOWER(severity) IN ('medium', 'warning') THEN 2
          ELSE 0
      END
  ), 0)
  FROM Violations
  WHERE session_id = ? AND (review_status IS NULL OR review_status != 'rejected')
  ```
  - Chỉ thực hiện `UPDATE ExamSessions SET status = 'locked'` khi **`allow_auto_lock` là `True` VÀ `risk_score >= LOCK_RISK_THRESHOLD` (`20`)**.
- **Tại sao thiết kế như vậy?** Giữ được lớp khóa ở tầng DB chống thí sinh tắt JS/API lách luật, đồng thời loại bỏ hoàn toàn tình trạng khóa nhầm phòng Lab hoặc khóa sớm do cộng dồn cảnh báo nhẹ.

---

## 3.4. `backend/services/ide_behavior_service.py` & `submissions.py` — Chống Bơm Code & Đạo văn AST

- **Phát hiện bơm code nhắc nhở trước (`analyze_ide_telemetry` & `report_ide_telemetry` dòng 238–270 [submissions.py](file:///d:/oculide-v1/backend/api/submissions.py#L238-L270)):**
  - Nếu trong `<= 10.0s` độ dài code tăng `>= 120` ký tự trong khi `keystroke_count < 25%` mức tăng, `report_ide_telemetry` kiểm tra `_IDE_BURST_WARNED_SESSIONS`: **lần burst đầu tiên trong phiên chỉ trả `warning_only = True`** (không ghi vi phạm DB); từ lần thứ 2 trở đi mới gọi `create_violation` (`severity="medium"` cho `exam`, `"low"` cho `lab`, bỏ qua `classroom`).
- **Phát hiện đạo văn cấu trúc (`_normalize_python_ast`, `normalize_code_tokens`, `compute_code_similarity`):**
  - Với **Python**: dùng `ast.parse` + `ast.walk` đổi tên biến thành `NAME_ID`, hàm thành `FUNC_DEF`, tham số thành `ARG_ID`, hằng số thành `CONST_*`.
  - Với **C/C++/Java**: Xóa comment, chuẩn hóa chuỗi/số thành `STR`/`NUM`, giữ từ khóa C-style, đổi mọi định danh biến thành `ID`.
  - Trộn `50% Jaccard(4-gram shingles)` + `50% SequenceMatcher.ratio()`, xuất cặp nghi vấn `>= 0.78`.

---

## 3.5. `backend/services/docker_sandbox_service.py` & `grading_service.py` — Chấm Bài Cô Lập & Chia Điểm Chính Xác

### Bảo mật Container Sandbox (`_run_in_docker`, dòng 147–254)

```python
        code_b64 = base64.b64encode((code or "").encode("utf-8")).decode("ascii")
        stdin_b64 = base64.b64encode((stdin_data or "").encode("utf-8")).decode("ascii")
        bootstrap_cmd = (
            f"printf '%s' \"$OCULIDE_CODE_B64\" | base64 -d > /tmp/{file_name} "
            "&& printf '%s' \"$OCULIDE_STDIN_B64\" | base64 -d > /tmp/stdin.txt "
            "&& unset OCULIDE_CODE_B64 OCULIDE_STDIN_B64 "
            f"&& {exec_step}"
        )
        ...
            container = self.docker_client.containers.create(
                image=image_name,
                command=["sh", "-c", bootstrap_cmd],
                environment={"OCULIDE_CODE_B64": code_b64, "OCULIDE_STDIN_B64": stdin_b64},
                stdin_open=False,
                network_mode="none",
                mem_limit=f"{memory_limit_mb}m",
                memswap_limit=f"{memory_limit_mb}m",
                nano_cpus=settings.SANDBOX_NANO_CPUS,
                pids_limit=64,
                read_only=True,
                tmpfs={"/tmp": "size=64m,exec,nosuid,nodev,mode=1777"},
                cap_drop=["ALL"],
                security_opt=["no-new-privileges:true"],
                user="1001:1001",
                labels={"app": "oculide-grader", "created_at": str(int(time.time()))}
            )
```

- **Tại sao dùng `base64` + `unset`?** Trong mô hình Docker-out-of-Docker (`celery-grading` mount `/var/run/docker.sock`), truyền Base64 qua biến môi trường rồi giải mã ra RAM `/tmp` và `unset` ngay lập tức giải quyết đồng thời bài toán host path mismatch, chặn shell injection và ngăn code đọc `/proc/self/environ`.
- **6 lớp phòng thủ:** `network_mode="none"`, `pids_limit=64`, `mem_limit == memswap_limit`, `read_only=True` + `/tmp` RAM `64MB` (`exec` để chạy nhị phân C/C++), `cap_drop=["ALL"]` + `no-new-privileges` + `user="1001:1001"`, và fail-closed `ALLOW_UNSAFE_LOCAL_SUBPROCESS=False`.

### Thuật toán Chia điểm `allocate_test_case_points` ([grading_service.py](file:///d:/oculide-v1/backend/services/grading_service.py), dòng 14–57)

- Quy đổi `max_points` ra `total_cents = int(round(max_points * 100))`, chia lấy phần nguyên `floor_cents`, rồi lấy phần dư `remainder = total_cents - sum(floor_cents)` cộng `+1` cent cho các test case có phần thập phân dư `(exact_shares[i] - floor_cents[i])` lớn nhất → **Tổng điểm các test case luôn bằng đúng `10.00`** (trị dứt điểm lỗi `3.33 * 3 = 9.99`).

---

## 3.6. `backend/celery_app.py`, `backend/tasks/cleanup_tasks.py` & `backend/core/` — Xương sống Bất đồng bộ, Bảo mật & Chống Quá tải

1. **Celery Queue Routing & Độ tin cậy ([celery_app.py](file:///d:/oculide-v1/backend/celery_app.py)):** Tách queue `grading`, `proctoring`, `maintenance`; bật `task_acks_late=True`, `task_reject_on_worker_lost=True`, `worker_prefetch_multiplier=1`.
2. **Self-Healing Watchdog & Reaper ([cleanup_tasks.py](file:///d:/oculide-v1/backend/tasks/cleanup_tasks.py)):** `reap_stuck_submissions` (`60s` quét bài treo `>120s`, retry tối đa `2` lần) & `reap_orphaned_sandbox_containers` (`120s` diệt container `oculide-grader` quá `30s`).
3. **Auth, Session & Chống giả mạo WebSocket ([security.py](file:///d:/oculide-v1/backend/core/security.py), [permissions.py](file:///d:/oculide-v1/backend/core/permissions.py), [main.py](file:///d:/oculide-v1/backend/main.py)):** Phân biệt `access`/`refresh` token, thu hồi theo `jti` và `revoked_before`, whitelist sự kiện WebSocket ngăn thí sinh giả danh giám thị.
4. **Rate-Limiter Chống Khoá Nhầm NAT ([rate_limit.py](file:///d:/oculide-v1/backend/core/rate_limit.py)):** Chỉ tin header chuyển tiếp khi `peer_ip` thuộc `TRUSTED_PROXIES` CIDR; user đã đăng nhập có bucket riêng `rl:{bucket}:u:{user_id}` không đếm gộp theo IP NAT phòng máy.

---

## 3.7. Frontend & Hạ tầng của Lê Văn An

1. **[frontend/src/utils/proctoringCapture.ts](file:///d:/oculide-v1/frontend/src/utils/proctoringCapture.ts) & [useLiveKitRoom.ts](file:///d:/oculide-v1/frontend/src/hooks/useLiveKitRoom.ts) & [exam-room/page.tsx](file:///d:/oculide-v1/frontend/src/app/student/exam-room/page.tsx):**
   - `getViolationStorageKeys(sessionId)`: Lưu trạng thái khóa/vi phạm/nhắc nhở theo `exam_*_s${sessionId}` thay vì `activeRoomId` cũ, đồng bộ nguồn chuẩn từ server và bỏ qua bản ghi `rejected` hoặc `low`.
   - `resolveAutoLockPolicy(roomType, config)`: Phòng `lab` không tự khóa và không hiện đếm ngược khóa `.../3` (thay bằng `Chế độ: Thực hành`); phòng `exam` mặc định ngưỡng khóa `5` và **không** tính `aiViolationCount` vào kích hoạt tự động khóa.
   - **Nhắc nhở trước khi phạt ở trình duyệt:** `handlePaste` / `handleGlobalPaste` (vẫn chặn `> 5` dòng ở mọi lần, lần 1 nhắc nhở vàng, lần 2+ cooldown 15s mới ghi `copy_paste`); `recordTabOrWindowLeave` (ân hạn `4s`, hủy nếu quay lại trước `4s`, lần 1 vượt `4s` nhắc nhở, lần 2+ cooldown `10s` mới ghi `tab_switch`); `handleFullscreenChange` (nhắc lần đầu, lần 2+ mới ghi `fullscreen_exit`).
   - **Chụp màn hình chia sẻ khi chuyển tab / thoát toàn màn hình:** `useLiveKitRoom` giữ đồng bộ `localScreenStream`; `exam-room/page.tsx` gắn thẻ `<video ref={localScreenRef}>` ẩn và dùng `captureScreenSnapshotFromSources` (hỗ trợ cả `HTMLVideoElement` và fallback `ImageCapture.grabFrame()`) ưu tiên chụp ảnh màn hình chia sẻ cho `tab_switch` và `fullscreen_exit` (chỉ fallback webcam khi chưa có track màn hình).
2. **[StudentDetailModal.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/monitoring/StudentDetailModal.tsx), [monitoring/page.tsx](file:///d:/oculide-v1/frontend/src/app/instructor/monitoring/page.tsx), [MonitoringContext.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/monitoring/MonitoringContext.tsx) & [globals.css](file:///d:/oculide-v1/frontend/src/app/globals.css):**
   - Nút **`Chụp ảnh bằng chứng`** chụp khung hình thật từ `screenTrack`/`videoTrack` và gửi `POST /api/v1/violations/ai-event` (`severity="low"`) lưu file ảnh thật lên backend và ghi dòng `[Bằng chứng]` trên timeline.
   - Bỏ qua `severity === 'low'` khỏi bộ đếm cảnh báo và trạng thái vi phạm trên dashboard Giảng viên; gỡ khung viền `Face Track` giả lập tĩnh; sửa `envLabel` phân biệt đúng phòng **`Lab`** vs **`Exam`**.
   - Sửa `globals.css` bọc rule base vào `@layer base` (`button { background-color: transparent; }`) và đồng bộ đầy đủ **Light Mode / Dark Mode** trên `StudentDetailModal`.
3. **[waiting-room/page.tsx](file:///d:/oculide-v1/frontend/src/app/student/waiting-room/page.tsx), [proctorClient.ts](file:///d:/oculide-v1/frontend/src/utils/proctorClient.ts), [codeEditorAssist.ts](file:///d:/oculide-v1/frontend/src/utils/codeEditorAssist.ts) & [examTemplateImport.ts](file:///d:/oculide-v1/frontend/src/utils/examTemplateImport.ts):**
   - `waiting-room/page.tsx` bổ sung WebSocket nhận `student_config_update` / `room_config_update` để đồng bộ miễn camera tức thì ngay ở phòng chờ.
   - `proctorClient.ts` nén frame `640px` JPEG 70%, theo dõi typing 3s, phát hiện extended screen; `codeEditorAssist.ts` chặn paste >5 dòng + autocomplete; `examTemplateImport.ts` parser OOXML thuần `.xlsx/.docx/.csv/.json`.
4. **Hạ tầng Docker ([docker-compose.yml](file:///d:/oculide-v1/docker-compose.yml), [backend/Dockerfile](file:///d:/oculide-v1/backend/Dockerfile), [backend/Dockerfile.celery](file:///d:/oculide-v1/backend/Dockerfile.celery)) & CI/CD:**
   - Bind DB (`1433`) và Redis (`6379`) vào `127.0.0.1`, `${VAR:?...}`, non-root `uid=1001`, sửa quyền `/data/uploads/snapshots`, tách `docker.sock` riêng cho `celery-grading`.

---

# PHẦN 4. GIẢI THÍCH THUẬT NGỮ CHUYÊN NGÀNH (8 NHÓM)

## Nhóm 1. Lập trình và Cấu trúc dữ liệu

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **AST** | Abstract Syntax Tree | Cây cú pháp trừu tượng biểu diễn cấu trúc logic của code (bỏ qua khoảng trắng, comment, tên biến) | Chuẩn hóa code Python để phát hiện đạo văn kể cả khi sinh viên đổi hết tên biến (`ide_behavior_service.py`) | `sum_ab(x, y)` và `tong(a, b)` đều sinh ra cây `[FUNC_DEF, ARG_ID, ARG_ID, BinOp, Add]` |
| **Shingles (n-gram / 4-gram)** | K-Shingling / Token 4-gram | Chia một dãy token dài thành các "mảnh trượt" gồm `k` token liên tiếp | Bắt trùng các đoạn thuật toán dù thí sinh đảo vị trí hai hàm trong file | Dãy `[A,B,C,D,E]` tạo 2 mảnh 4-gram: `(A,B,C,D)` và `(B,C,D,E)` |
| **Jaccard Similarity** | Chỉ số tương đồng Jaccard | Tỷ lệ số phần tử chung trên tổng số phần tử hợp của 2 tập hợp (`|A ∩ B| / |A ∪ B|`) | Kết hợp 50/50 với `SequenceMatcher` để tính điểm đạo văn (`threshold = 0.78`) | Hai bài có 80 mảnh giống nhau trên tổng 100 mảnh → Jaccard `0.80` |
| **Largest Remainder** | Thuật toán Phần dư Lớn nhất (Hamilton) | Cách làm tròn giữ nguyên tổng bằng cách quy ra số nguyên nhỏ rồi chia phần dư cho nơi lẻ nhiều nhất | Phân bổ `max_points` cho các test case đúng đến `0.01`, trị triệt để lỗi `9.99 != 10.00` (`grading_service.py`) | `10.0 / 3` → `[3.34, 3.33, 3.33]`, tổng luôn đúng `10.00` |
| **Sliding Window** | Cửa sổ trượt | Kỹ thuật chỉ xét `N` mẫu gần nhất hoặc sự kiện trong `T` giây gần nhất | Đếm `>= 3/5` frame có nhiều mặt hoặc `>= 6` lần liếc mắt trong `60s` (`ai_proctoring_tasks.py`) | 5 frame gần nhất: `[1, 2, 1, 2, 2]` mặt → có 3/5 frame ≥ 2 mặt → báo vi phạm |
| **Median** | Trung vị | Giá trị nằm chính giữa dãy đã sắp xếp, ít bị kéo lệch bởi giá trị ngoại lai (outlier) | Lấy góc đầu chuẩn trong 10 giây đầu Calibration (`[5°, 6°, 40°]` lấy `6°` thay vì trung bình `17°`) | Laptop đặt thấp → median `baseline_pitch = -12°` |
| **State Machine** | Máy trạng thái hữu hạn (FSM) | Mô hình theo dõi trạng thái chuyển tiếp theo điều kiện & thời gian | Quản lý chuỗi bình thường → nhắc nhở mềm (`2-3s`) → vi phạm (`8s/10s`) → cooldown (`60s`) | Đang `looking_away` quá `8s` chuyển sang trạng thái `violation` |
| **Async/Await** | Lập trình bất đồng bộ | Cho phép luồng I/O nhả CPU chờ mạng/DB thay vì đứng chờ chết một chỗ | FastAPI xử lý đồng thời nhiều request API & hàng trăm kết nối WebSocket (`main.py`) | Trong lúc chờ Redis trả `get()`, event loop phục vụ request của thí sinh khác |

## Nhóm 2. Backend và Frontend

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **FastAPI / ASGI** | FastAPI / Asynchronous Server Gateway Interface | Framework Python hiện đại hiệu năng cao hỗ trợ async, tự sinh docs OpenAPI và validate Pydantic | Toàn bộ API Server & WebSocket gateway của Oculide (`backend/main.py`) | Mount `21` router dưới `/api/v1/*` và `/ws/{room_id}/{user_id}` |
| **Celery & Beat** | Distributed Task Queue & Scheduler | Hệ thống tách tác vụ nặng sang worker chạy nền (Celery) và hẹn giờ định kỳ (Beat) | Worker `grading` chấm bài, `proctoring` chạy AI Vision, Beat chạy `cleanup_tasks.py` mỗi 60s | Sinh viên bấm Nộp bài → API trả `202` ngay, worker chấm ngầm rồi đẩy kết quả qua Redis |
| **Redis Pub/Sub** | Publish / Subscribe Messaging | Cơ chế phát thanh bản tin tức thời giữa các tiến trình tách biệt | Cầu nối từ Celery worker báo về FastAPI để bắn WebSocket tới Giám thị & Sinh viên (`ws_updates`) | AI phát hiện rời màn hình → publish `proctor_reminder` hoặc `violation_alert` lên `ws_updates` |
| **WebSocket** | Giao thức kết nối 2 chiều thời gian thực | Giữ một ống kết nối TCP mở liên tục giữa trình duyệt và server | Truyền cảnh báo gian lận, cập nhật bảng giám sát, miễn camera tức thì ở `waiting-room` & `exam-room` | Giảng viên bấm "Miễn Cam" → WebSocket đẩy `student_config_update` tới máy sinh viên ngay lập tức |
| **WebRTC & LiveKit SFU** | Web Real-Time Communication & Selective Forwarding Unit | LiveKit đóng vai trò trạm trung chuyển luồng video: thí sinh đẩy 1 luồng lên, server phát tới nhiều giám thị | Truyền luồng webcam & chia sẻ màn hình độ trễ thấp (`useLiveKitRoom.ts`, `api/livekit.py`) | Giảng viên xem lưới Live và chụp ảnh bằng chứng trực tiếp từ `screenTrack` |
| **HTML5 Canvas & ImageCapture** | Bề mặt vẽ đồ họa & API chụp khung hình track | Nén `<video>` hoặc `grabFrame()` từ `MediaStreamTrack` thành ảnh JPEG nhỏ | Nén webcam `640px` (`proctorClient.ts`) & chụp màn hình chia sẻ `1280px` khi chuyển tab (`proctoringCapture.ts`) | Sinh viên chuyển tab >4s → `captureScreenSnapshotFromSources` chụp màn hình đang mở |
| **Tailwind `@layer base`** | Tầng CSS cơ sở trong Tailwind | Đặt style mặc định ở tầng độ ưu tiên thấp hơn `@layer utilities` | Sửa lỗi rule `button` trong `globals.css` đè nền trắng lên các nút không có `bg-*` ở Light Mode | Nút tab chưa chọn ở `StudentDetailModal` giữ đúng nền trong suốt thay vì bị loang trắng |
| **Lazy Proxy** | Proxy khởi tạo trễ | Vật giữ chỗ chỉ tạo đối tượng thật khi có lệnh gọi đầu tiên | Tránh deadlock mutex của PyTorch/TFLite khi Celery `fork()` worker con (`_LazyProctorDetectorProxy`) | Worker con khởi động xong mới load model YOLO & MediaPipe vào RAM |

## Nhóm 3. Database và API

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **Connection Pool (`QueuePool`)** | Bể giữ kết nối CSDL | Mở sẵn một nhóm kết nối DB để tái sử dụng thay vì bắt tay TCP/TLS lại từ đầu mỗi query | Tăng tốc truy vấn SQL Server với `pool_size=20, max_overflow=30, pool_pre_ping=True` (`database.py`) | 100 thí sinh nộp bài cùng lúc không làm sập SQL Server vì kết nối được điều tiết qua pool |
| **Transaction & Rollback** | Giao dịch nguyên tử | Nhóm nhiều câu SQL thành một gói: tất cả thành công (`commit`) hoặc hủy sạch nếu có lỗi (`rollback`) | Đảm bảo khi ghi `Violations` xong thì tổng điểm rủi ro và lệnh khóa `ExamSessions` khớp nhau 100% | Nếu câu `UPDATE ExamSessions` lỗi, bản ghi `Violations` cũng được hoàn tác |
| **Stored Procedure & View** | Thủ tục lưu trữ & Khung nhìn SQL | Hàm logic & bảng ảo biên dịch sẵn ngay bên trong SQL Server | `schema.sql` định nghĩa `2` View (`vw_RoomOverview`, `vw_ViolationReport`) & `3` Procedure thống kê | Gọi `sp_GetStudentViolationStats` để tổng hợp lỗi theo sinh viên |
| **RESTful API & OpenAPI** | Giao diện lập trình chuẩn HTTP & Đặc tả YAML | Chuẩn giao tiếp dùng `GET/POST/PATCH/DELETE` kèm tài liệu mô tả schema `openapi.yaml` | Giao tiếp thống nhất giữa Next.js và FastAPI (trên 4.818 dòng `openapi.yaml`) | `PATCH /api/v1/rooms/{room_id}/proctoring-config` cập nhật `studentOverrides` |
| **Rate Limiting** | Giới hạn tần suất gọi API | Giới hạn số request trong một cửa sổ thời gian để chống spam/DDoS | Bảo vệ endpoint login & AI, tách bucket `u:{uid}` cho mạng NAT | Thí sinh spam nút nộp bài quá giới hạn nhận mã `HTTP 429 Too Many Requests` |
| **Backpressure** | Cơ chế hãm áp ngược | Chủ động bỏ qua bớt việc khi hàng đợi đang quá tải | Trong `ai_proctoring_tasks.py`: key Redis `ratelimit:ai_frame:{session_id}` với `nx=True, ex=1` chặn gửi quá 1 frame/s | Sự kiện khẩn cấp như `tab_switch` hay `camera_off` luôn được miễn hãm áp |

## Nhóm 4. AI/ML và Computer Vision

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **MediaPipe FaceMesh** | Lưới khuôn mặt Google MediaPipe | Mô hình học sâu xác định 468–478 điểm mốc tọa độ 3D trên mặt và con ngươi theo thời gian thực | Đếm số mặt, trích điểm cho góc đầu, hướng mắt và chớp mắt trong `detector.py` | Landmark `1` = chóp mũi, `152` = cằm, `468/473` = tâm hai con ngươi |
| **3D Head Pose (`solvePnP`)** | Ước lượng góc quay đầu 3D (Perspective-n-Point) | Thuật toán suy ra góc quay 3 trục `Pitch, Yaw, Roll` bằng cách khớp 6 điểm 2D trên ảnh vào đầu 3D chuẩn | Xác định sinh viên cúi đầu, ngửa đầu hay quay trái/phải vượt ngưỡng `28°` | Kết hợp `init_tvec=[0,0,1000]` & `cv2.Rodrigues` để trị lỗi lật trục 180° |
| **Iris Gaze Tracking** | Theo dõi hướng nhìn con ngươi | Đo tỷ lệ vị trí tâm con ngươi giữa hai khóe mắt | Phát hiện thí sinh giữ đầu thẳng nhưng liếc mắt nhìn phao hai bên (`< 0.35` hoặc `> 0.65`) | Đầu thẳng `yaw=3°` nhưng con ngươi lệch `ratio=0.18` → báo liếc |
| **EAR (Eye Aspect Ratio)** | Tỷ lệ khung hình mắt | Công thức tính độ mở mắt từ khoảng cách giữa mí trên và mí dưới chia chiều ngang mắt | Đo liveness chống webcam ảo/ảnh tĩnh (`avg_ear < 0.18` là nhắm mắt) | Suốt 32 giây không biến thiên `EAR < 1e-6` → nghi vấn ảnh giả |
| **YOLOv8n** | You Only Look Once v8 (bản Nano) | Mạng nơ-ron phát hiện đa đối tượng 1 bước cực nhanh chạy được trên CPU | Phát hiện điện thoại, sách vở, màn hình phụ, laptop thứ 2 và đếm người (`detect_prohibited_objects`) | Phát hiện `cell phone` → lập tức báo vi phạm |
| **Laplacian Variance** | Phương sai toán tử Laplacian | Đo độ sắc nét / mật độ cạnh của ảnh xám | Kết hợp `std_dev` phát hiện che ống kính bằng tay, giấy trắng, hoặc che một nửa camera | Ngón tay dí sát webcam làm ảnh mờ phẳng (`std < 11.5`, `laplacian < 18`) → `camera_blocked` |
| **dHash & Hamming Distance** | Difference Perceptual Hash & Khoảng cách Hamming | Băm ảnh thành chuỗi 64-bit theo độ chênh sáng giữa pixel kề nhau; đếm số bit khác nhau | Phát hiện webcam bị đóng băng hoặc chiếu ảnh tĩnh cố định | 6 frame liên tiếp có khoảng cách `<= 2` bit → cảnh báo khung hình đóng băng |
| **Calibration** | Hiệu chỉnh cá nhân hóa | Học tư thế chuẩn riêng của từng thí sinh trong vài giây đầu | Trừ đi sai số do góc đặt webcam laptop cao hoặc thấp khác nhau của từng máy | Máy đặt thấp làm thí sinh luôn cúi `-10°`; sau calibration mốc `0°` dời về `-10°` |

## Nhóm 5. Software Testing và QA

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **Pytest & Monkeypatch / Mock** | Framework kiểm thử Python | Viết Unit test & Integration test, giả lập DB/Redis/Docker khi chạy kiểm thử | `32` file `test_*.py` (**168 test cases** pass) kiểm thử bảo mật, AI, Risk Engine, warn-first, sandbox & API | `test_no_face_detected_soft_reminder_before_violation` kiểm tra mốc 4s nhắc nhở → 12s vi phạm |
| **Vitest & React Testing Library** | Bộ test Frontend tốc độ cao | Kiểm thử từng hàm utility và component React | `9` file test (**69 test cases** pass) chạy nhanh với jsdom | `proctoring-policy-and-capture.test.ts` test tách key `session_id`, Lab no-lock, và `captureScreenSnapshotFromSources` |
| **Playwright E2E** | Kiểm thử đầu-cuối trên trình duyệt thật | Tự động mở trình duyệt thật, bấm nút đăng nhập, vào phòng thi, nộp bài như người dùng thật | `8` file `.spec.ts` (**17 E2E specs** pass trên bản build live) | `phase3-exam-lifecycle-and-crossrole.spec.ts` kiểm tra luồng mở phòng → thi → nộp |
| **Locust Load Testing** | Kiểm thử tải đồng thời | Giả lập hàng chục/trăm người dùng ảo bắn API đồng thời để đo độ trễ & tỷ lệ lỗi | `backend/tests/load/locustfile.py` đo khả năng chịu tải 50–100 thí sinh | Giả lập sinh viên polling, chạy code và gửi snapshot định kỳ |
| **Bandit (SAST)** | Công cụ phân tích tĩnh bảo mật Python | Quét source code Python tìm lỗ hổng phổ biến | Chạy tự động trong CI (`ci.yml`), đạt `0` lỗi mức High | Quét code Python cảnh báo nếu có hàm nguy hiểm |
| **Static Type Check (`tsc`)** | Kiểm tra kiểu tĩnh TypeScript | Phát hiện lỗi sai kiểu/union type trước khi build | `npx tsc --noEmit` đã giúp bắt kịp lỗi `roomType === 'exam'` ở `InstructorCreateRoomView.tsx` | Đạt `0` lỗi TypeScript & `0` lỗi ESLint |

## Nhóm 6. Git và Quản lý phiên bản

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **Conventional Commits** | Quy chuẩn viết tiêu đề Commit/PR | Quy ước tiền tố `feat:`, `fix:`, `docs:`, `security:` | Bắt buộc qua GitHub Action `pr-lint.yml` (`action-semantic-pull-request`) | `fix(proctoring,monitoring,auth): ...` |
| **CODEOWNERS** | File phân công người duyệt PR bắt buộc | Quy định thư mục nào phải được đúng người phụ trách duyệt mới được merge | Bảo vệ code backend/AI/CI khỏi bị sửa hỏng ngoài ý muốn | Chỉnh sửa `backend/ai_workers/` tự động tag owner review |
| **Squash & Merge** | Gộp nhiều commit thành 1 commit sạch khi merge PR | Gom hàng loạt commit sửa vặt trên nhánh phụ thành 1 commit gọn trên `main` | PR #79 (`909f91f`), PR #80 (`18f5580`) được gộp gọn vào `main` | Giúp lịch sử `main` sạch sẽ |
| **Merge Conflict** | Xung đột hợp nhất nhánh | Hai nhánh sửa trùng cùng vùng code hoặc nhánh đích `main` đã tiến trước nhánh PR | PR `#83` đang báo conflict với `origin/main` do `main` đã nhận PR `#81/#82` sau `18f5580` | Cần `git fetch origin main && git merge origin/main` để gộp và kích hoạt lại CI |

## Nhóm 7. Docker và Triển khai hệ thống

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **Docker Compose Multi-Service** | Điều phối nhiều container trong 1 file | Khởi chạy đồng thời DB, Redis, Web Backend, 2 Celery Workers và Frontend | File `docker-compose.yml` quản lý 6 container qua bridge network nội bộ | `exam-sqlserver`, `exam-redis`, `exam-backend`, `exam-celery-grading`, `exam-celery-proctoring`, `exam-frontend` |
| **Non-root User (`uid=1001`)** | Chạy container bằng user không có quyền quản trị | Kể cả chiếm được container cũng không có quyền `root` | Áp dụng cho cả `Dockerfile`, `Dockerfile.celery` và Sandbox chấm bài | `USER oculide:oculide` trong `Dockerfile` & `user="1001:1001"` trong Sandbox |
| **Read-only RootFS & `tmpfs`** | Hệ thống tệp chỉ đọc & RAM disk tạm | Khóa cứng ổ đĩa container không cho ghi file, chỉ mở `/tmp` trên RAM | Cô lập code thí sinh trong Sandbox (`read_only=True`, `tmpfs=/tmp 64m`) | Thí sinh chạy code ghi file rác bị chặn ở ngưỡng 64MB |
| **`cap_drop=["ALL"]` & `pids_limit`** | Tước quyền Linux Kernel & Giới hạn tiến trình | Bỏ hết đặc quyền hệ điều hành và chặn sinh quá 64 tiến trình con | Chặn đứng tấn công Fork Bomb trong container chấm bài | `while True: os.fork()` dừng ngay ở tiến trình 64 |
| **GHCR & CI/CD** | GitHub Container Registry & Tích hợp/Triển khai liên tục | Tự động chạy test mỗi lần mở PR (`ci.yml`) và build image (`cd.yml`) | Đảm bảo không ai merge code lỗi vào `main` | Push tag `v*.*.*` hoặc merge `main` sẽ trigger `cd.yml` |
| **Docker Socket Isolation** | Cô lập quyền điều khiển Docker | Chỉ `celery-grading` được mount `/var/run/docker.sock`, `backend` thì KHÔNG | Bảo vệ nếu API web có lỗ hổng thì hacker vẫn không điều khiển được Docker Host | Xem `docker-compose.yml` |

## Nhóm 8. Kiến trúc phần mềm và Bảo mật

| Thuật ngữ | Tên đầy đủ | Giải thích dễ hiểu | Vai trò trong dự án | Ví dụ thực tế |
|---|---|---|---|---|
| **Fail-Closed vs Fail-Open** | Đóng an toàn khi lỗi | Khi dịch vụ bảo mật/cô lập gặp sự cố, từ chối chạy thay vì chạy không an toàn | Sandbox ném lỗi `RuntimeError` nếu mất Docker; API AI trả `503` nếu lỗi queue | `ALLOW_UNSAFE_LOCAL_SUBPROCESS = False` |
| **JWT, JTI & Session Revocation** | JSON Web Token & Mã định danh thu hồi | Thẻ thông hành ký số có chứa `jti` (ID duy nhất) để thu hồi tức thì | Chống dùng lại token cũ khi logout/đổi mật khẩu & chặn `refresh` token giả danh `access` | `auth.py` gọi `SessionManager.revoke_jti(jti)` + FE `ensureValidAccessToken` |
| **IDOR** | Insecure Direct Object Reference | Lỗi đổi ID trên URL để xem trộm dữ liệu người khác | Vá lỗi tại ảnh snapshot `/uploads/snapshots/{filename}`, API `violations` và WebSocket | Sinh viên A thử tải ảnh snapshot của sinh viên B bị trả `403 Forbidden` |
| **Trusted Proxy & CIDR** | Máy chủ trung gian tin cậy & Dải địa chỉ IP | Chỉ tin `X-Forwarded-For` khi request đi qua Reverse Proxy nội bộ | Ngăn giả mạo IP để lách Rate Limit (`rate_limit.py`) | `TRUSTED_PROXIES = "127.0.0.1,::1,172.16.0.0/12,..."` |
| **Risk Engine** | Bộ máy chấm điểm rủi ro tổng hợp | Cộng dồn trọng số các vi phạm `medium+` đã xác nhận/chờ duyệt và chỉ khóa phòng thi đủ ngưỡng | Cân bằng chống gian lận và không khóa oan (`LOCK_RISK_THRESHOLD = 20`, bỏ qua Lab) | Lab bỏ qua auto-lock; phòng Exam chỉ khóa DB khi `risk_score >= 20` |
| **Magic Bytes Validation** | Kiểm tra chữ ký byte đầu file | Đọc byte nhị phân đầu file ảnh thay vì tin phần mở rộng `.jpg`/`.png` | Chặn file giả mạo upload vào thư mục snapshots (`_save_snapshot_image`, `_persist_snapshot_if_base64`) | Chỉ chấp nhận byte đầu JPEG, PNG hoặc WEBP |

---

# PHẦN 5. PHÂN TÍCH LUỒNG HOẠT ĐỘNG & SƠ ĐỒ KIẾN TRÚC

## 5.1. Sơ đồ tổng thể kiến trúc & vị trí các thành phần Lê Văn An xây dựng

```mermaid
flowchart LR
    subgraph Student["Trình duyệt Thí sinh (Next.js)"]
        UI_IDE["Editor + Paste 5 dòng (nhắc lần 1) + Autocomplete (codeEditorAssist.ts)"]
        UI_CAM["ProctoringClient JPEG 640px (proctorClient.ts) + Screen Capture (proctoringCapture.ts)"]
        UI_LK_S["WebRTC Publish Camera + localScreenStream (useLiveKitRoom.ts)"]
    end

    subgraph Instructor["Trình duyệt Giám thị"]
        UI_MON["Panoptic Monitoring + StudentDetailModal (Light/Dark + Chụp bằng chứng thật)"]
        UI_LK_I["WebRTC Subscribe LiveKit"]
    end

    subgraph Backend["FastAPI Gateway & Security (backend/main.py)"]
        RL["Rate Limit CIDR & User Bucket (rate_limit.py)"]
        AUTH["JWT + JTI + SessionManager + RBAC/IDOR"]
        API["21 Routers (/api/v1/*) + WebSocket (/ws)"]
    end

    subgraph Queue["Redis 7"]
        Q_AI["Queue: proctoring"]
        Q_GR["Queue: grading"]
        PUB["Pub/Sub: ws_updates"]
        STATE["Cache State & Rate Limit"]
    end

    subgraph Workers["Celery Workers & Beat"]
        W_AI["Worker proctoring: MediaPipe + YOLOv8 + OpenCV"]
        W_GR["Worker grading: Docker Sandbox + Largest Remainder"]
        W_BEAT["Beat Watchdog & Orphan Reaper (cleanup_tasks.py)"]
    end

    subgraph Data["Lưu trữ & Cô lập"]
        SQL["SQL Server (23 Tables, Risk Engine >= 20)"]
        DISK["/data/uploads/snapshots"]
        DOCK["Ephemeral Docker Containers (network=none, read_only)"]
    end

    UI_IDE --> RL
    UI_CAM --> RL
    RL --> AUTH --> API
    UI_LK_S <-->|"WebRTC"| UI_LK_I
    API -->|"enqueue"| Q_AI --> W_AI
    API -->|"enqueue"| Q_GR --> W_GR
    W_AI <--> STATE
    W_AI -->|"lưu khi vi phạm"| DISK
    W_AI -->|"create_violation"| SQL
    W_AI -->|"violation_alert / proctor_reminder / snapshot_update"| PUB
    W_GR -->|"docker.sock"| DOCK
    W_GR -->|"kết quả & bảng điểm"| SQL
    W_BEAT -->|"quét bài treo / container kẹt"| SQL
    W_BEAT --> DOCK
    PUB -->|"stream đẩy real-time"| API -->|"WebSocket"| UI_MON
    API -->|"WebSocket"| UI_IDE
```

## 5.2. Luồng 1: Pipeline Giám sát AI Proctoring, Nhắc nhở trước, Chụp màn hình & Risk Engine

```mermaid
sequenceDiagram
    autonumber
    participant STU as "Trình duyệt Thí sinh (exam-room)"
    participant API as "FastAPI /violations/*"
    participant RED as "Redis (ratelimit & state)"
    participant WAI as "Celery AI Worker (ai_proctoring_tasks)"
    participant CV as "ProctorDetector (detector.py)"
    participant DB as "SQL Server (violation_db.py)"
    participant GV as "Dashboard Giám thị"

    STU->>API: POST ảnh webcam nén JPEG (~35KB) + is_typing + client_event
    API->>API: Check JWT + IDOR + studentOverrides (cameraExempt)
    API->>WAI: Enqueue analyze_frame (queue: proctoring)
    WAI->>RED: Check Backpressure 1 frame/s (nx=True, ex=1)
    Note right of RED: Sự kiện tab_switch, camera_off, extended_screen được miễn chặn
    WAI->>CV: process_frame(snapshot_data, flags)
    CV-->>WAI: Độ sáng/che cam, số mặt, Pitch/Yaw/Roll, Iris Gaze, EAR, dHash, YOLO vật cấm
    WAI->>RED: Cập nhật state (calibration 10s, off_screen_start, no_face_start, recent_glances)
    alt Lệch hướng 2-8s / Không thấy mặt 4-12s / Liếc lặp 6 lần đầu
        WAI->>RED: Publish proctor_reminder lên ws_updates
        RED-->>STU: Hiển thị nhắc nhở mềm vàng, chưa ghi vi phạm DB
    else Đủ Dwell-Time (8s/10s quay/cúi, >=12s mất mặt) hoặc Vật cấm / Đa mặt / Che cam
        WAI->>WAI: Check Cooldown (60s/30s/10s) & Magic bytes ảnh
        WAI->>DB: Lưu ảnh + INSERT Snapshots + create_violation()
        DB->>DB: Kiểm tra Rooms.room_type & autoLock; SUM trọng số vi phạm (bỏ low & rejected)
        opt allow_auto_lock == True VÀ risk_score >= 20
            DB->>DB: UPDATE ExamSessions SET status = 'locked'
        end
        WAI->>RED: Publish violation_alert & snapshot_update lên ws_updates
        RED-->>GV: WebSocket bật cảnh báo (bỏ qua mức low khỏi bộ đếm)
    end
    Note over STU,API: Riêng sự kiện tab_switch (>4s ân hạn, lần 2+) & fullscreen_exit (lần 2+): ưu tiên captureScreenSnapshot() gửi lên /api/v1/violations
```

### Sơ đồ máy trạng thái Dwell-Time chống báo oan (`looking_away` & `no_face_detected`)

```mermaid
stateDiagram-v2
    [*] --> Calibrating: Bắt đầu phòng thi
    Calibrating --> LookingAtScreen: Đủ 3 mẫu hoặc >= 10s (Lưu Median Pitch/Yaw)
    LookingAtScreen --> TypingExempt: Cúi -32°..-20° và is_typing=True (< 15s)
    TypingExempt --> LookingAtScreen: Ngẩng đầu lại
    TypingExempt --> Warning: Gõ quá 15s liên tục hoặc bỏ tay khỏi phím
    LookingAtScreen --> BriefGlance: Lệch góc đầu / liếc mắt (< 2s quay, < 3s cúi)
    BriefGlance --> LookingAtScreen: Quay lại màn hình (< 2s -> không tính lỗi)
    BriefGlance --> Warning: Đạt 2.0s (quay) hoặc 3.0s (cúi) -> Nhắc nhở mềm proctor_reminder
    Warning --> IntermittentCheck: Quay lại trong khoảng 2.0s - 7.9s
    IntermittentCheck --> MediumViolation: >= 6 lần trong 60s (lần 1 nhắc nhở, lặp lại -> medium +2đ, cooldown 60s)
    IntermittentCheck --> LookingAtScreen: Chưa đủ 6 lần
    Warning --> MediumViolation: Đạt >= 8.0s (quay) hoặc >= 10.0s (cúi) -> medium (+2đ) + Cooldown 60s
    MediumViolation --> LookingAtScreen: Reset bộ đếm
```

## 5.3. Luồng 2: Chấm bài Cô lập Docker Sandbox, Largest Remainder & Self-Healing Watchdog

1. **Bước 1 (Tiếp nhận & Đẩy Queue):** Thí sinh bấm *Chạy thử* hoặc *Nộp bài*. API `submissions.py` tạo record `Submissions` trạng thái `pending` trong SQL Server, rồi đẩy task vào Redis queue `grading`. API trả response ngay, không khóa luồng web.
2. **Bước 2 (Phân bổ điểm & Thực thi cô lập):** Worker `grading_tasks.py` đọc danh sách test case (cả public và hidden), gọi `allocate_test_case_points` chia điểm theo cents (Largest Remainder) bảo đảm tổng chuẩn `max_points`. Với mỗi test case, gọi `docker_sandbox_service.run_code()`:
   - Tạo container từ ảnh `python:3.11-alpine` / `gcc:12` / `eclipse-temurin:17-alpine` với cấu hình `network_mode="none"`, `read_only=True`, `cap_drop=["ALL"]`, `pids_limit=64`, `user="1001:1001"`.
   - Nạp code & stdin qua biến môi trường Base64 rồi `unset` ngay lập tức trước khi chạy.
   - Đợi tối đa `time_limit` giây; nếu vượt quá gọi `container.kill()` trả về `TLE`; mọi trường hợp đều vào khối `finally` để `container.remove(force=True)`.
3. **Bước 3 (So sánh Output & Lưu Scoreboard):** So sánh kết quả `stdout` bằng `compare_output()` (hỗ trợ sai số dấu phẩy động `1e-4`), lưu `GradingResults`, tính điểm cao nhất trong `scoreboard_db.py` theo tỷ lệ tổng điểm tối đa phòng (`room_max_points`).
4. **Bước 4 (Watchdog & Orphan Reaper tự phục hồi):** Nếu giữa chừng container worker bị sập nguồn khiến bài nộp bị treo ở `pending`/`grading` quá `120s`, Celery Beat `reap_stuck_submissions` chạy mỗi `60s` sẽ phát hiện và enqueue chấm lại tối đa 2 lần; đồng thời `reap_orphaned_sandbox_containers` quét mỗi `120s` xóa sạch mọi container mang nhãn `app=oculide-grader` tồn tại quá `30s`.

## 5.4. Luồng 3: Cấu hình phòng thi thời gian thực & Miễn Camera không rớt Screen Share

1. Giảng viên mở [LiveRoomConfigModal.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/monitoring/LiveRoomConfigModal.tsx) hoặc bấm duyệt yêu cầu hỗ trợ hỏng webcam trên `InstructorWaitingRoomView.tsx` / `monitoring/page.tsx`.
2. Frontend gửi `PATCH /api/v1/rooms/{room_id}/proctoring-config` ([rooms.py](file:///d:/oculide-v1/backend/api/rooms.py#L1013-L1090)).
3. Backend chỉ ghi đè cho đúng sinh viên được duyệt vào `proctoring_config["studentOverrides"][str(student_id)].cameraExempt = True` (không thay đổi `requireCamera` của các sinh viên khác trong lớp), rồi đẩy 2 bản tin WebSocket: `student_config_update` (riêng sinh viên đó) và `room_config_update` (cả phòng).
4. Trên trình duyệt sinh viên được miễn (cả ở [waiting-room/page.tsx](file:///d:/oculide-v1/frontend/src/app/student/waiting-room/page.tsx) và [exam-room/page.tsx](file:///d:/oculide-v1/frontend/src/app/student/exam-room/page.tsx)), client cập nhật `proctoringConfig` → `isCameraExemptForMe = true` → gọi `toggleCamera(false)` **mà không ngắt kết nối Room LiveKit** ([useLiveKitRoom.ts](file:///d:/oculide-v1/frontend/src/hooks/useLiveKitRoom.ts#L387-L427)), giữ nguyên hoàn toàn track `ScreenShare` đang chia sẻ màn hình; đồng thời ở backend `ai_proctoring_tasks.py` và `violations.py` bỏ qua kiểm tra webcam chỉ cho riêng `student_id` này, các sinh viên khác vẫn bật cam và chạy AI bình thường.

---

# PHẦN 6. NỘI DUNG TRÌNH BÀY KHI BẢO VỆ (KỊCH BẢN THUYẾT TRÌNH)

> *Gợi ý thời lượng nói phần việc cá nhân: khoảng 3–4 phút, giọng điệu tự tin, rành mạch, đi thẳng vào giải pháp kỹ thuật.*

### 1. Giới thiệu tổng quan công việc đã thực hiện
"Thưa quý thầy cô trong hội đồng, em là **Lê Văn An**, đảm nhận vai trò **Tech Lead, phụ trách Core Backend, AI Proctoring Engine, Docker Sandbox và DevOps/CI-CD** của nhóm C1SE.16 cho hệ thống **OCULIDE**. Trong dự án này, em chịu trách nhiệm xây dựng nền tảng xử lý cốt lõi giúp hệ thống vừa có thể **chạy và chấm code của thí sinh an toàn**, vừa **giám sát hành vi thông minh theo hướng nhắc nhở trước để tránh khóa oan sinh viên**, đồng thời đóng gói hạ tầng bằng Docker để vận hành thực tế."

### 2. Chi tiết từng nhiệm vụ & Cách triển khai
"Cụ thể, phần việc của em tập trung vào 4 trụ cột kỹ thuật chính:
- **Thứ nhất, AI Proctoring Pipeline & Giảm báo oan (`detector.py`, `ai_proctoring_tasks.py`, `proctoringCapture.ts`):** Trên trình duyệt, khung hình webcam được nén về 640px JPEG 70% (`proctorClient.ts`) tiết kiệm 85% băng thông trước khi gửi về API. FastAPI đẩy frame qua Redis vào worker Celery riêng (`proctoring`). Tại đây em kết hợp **MediaPipe FaceMesh 478 điểm mốc** tính góc đầu 3D (`solvePnP`), hướng nhìn con ngươi (Iris Gaze), chỉ số chớp mắt EAR; **YOLOv8n** bắt điện thoại, sách vở, màn hình phụ; và **OpenCV** (`Laplacian variance`, `dHash`) bắt che camera hoặc webcam ảo/ảnh tĩnh. Để chống báo oan, em cài đặt **Calibration 10 giây đầu**, **miễn gõ bàn phím 15 giây**, và **máy trạng thái Dwell-Time nhắc nhở mềm trước** (vắng mặt `4s–12s` nhắc nhở, `>=12s` mới ghi; quay/cúi `8s–10s`; chuyển tab có ân hạn `4s` và chụp **ảnh màn hình chia sẻ** thay vì ảnh webcam; tách khóa lưu đếm theo từng `session_id` và không khóa nhầm phòng Thực hành Lab). Khi đủ ngưỡng rủi ro `>= 20` ở phòng thi bật `autoLock`, tầng DB (`violation_db.py`) mới tự khóa phiên.
- **Thứ hai, Hệ thống Chấm bài Cô lập & Chống gian lận IDE (`docker_sandbox_service.py`, `grading_service.py`, `ide_behavior_service.py`):** Code Python, C, C++ và Java của thí sinh chạy trong container Docker dùng một lần cô lập 6 lớp: tắt mạng (`network_mode=none`), hệ thống tệp chỉ đọc (`read_only=True` kèm RAM disk 64MB), tối đa 64 tiến trình, `cap_drop=ALL`, user `1001`, truyền Base64 và `unset` biến môi trường trước khi chạy. Chia điểm dùng thuật toán **Largest Remainder** tránh mất 0.01 điểm (`9.99 != 10.00`). Em kết hợp giới hạn dán 5 dòng (nhắc lần đầu), telemetry phát hiện bơm code và so khớp đạo văn **AST/token 4-gram Jaccard**.
- **Thứ ba, Cơ chế Tự phục hồi, Bảo mật phiên & Miễn Camera theo cá nhân (`cleanup_tasks.py`, `rate_limit.py`, `session_manager.py`, `rooms.py`):** Celery Beat Watchdog quét bài nộp treo quá 120 giây để tự chấm lại và xóa container mồ côi quá 30 giây. Về an ninh, em cài thu hồi token `jti`, chặn giả danh refresh token, kiểm tra IDOR ảnh/WS, xử lý hết hạn Access Token phía frontend, và Rate-Limit theo `user_id` + `TRUSTED_PROXIES` CIDR để không khóa nhầm phòng máy NAT trường học. Khi có sinh viên hư webcam được giảng viên duyệt miễn qua `studentOverrides`, hệ thống đồng bộ WebSocket tức thì mà không rớt Screen Share và không ảnh hưởng sinh viên khác trong lớp.
- **Thứ tư, Đóng gói Docker, CI/CD & Kiểm thử (`docker-compose.yml`, `.github/workflows/`):** Em thiết lập 6 container tách biệt Backend nhẹ và Worker AI nặng, cấu hình GitHub Actions, viết stress test Locust và kiểm thử đầy đủ trên bản build Docker thực tế."

### 3. Khó khăn gặp phải và cách giải quyết
"Trong quá trình thực hiện, những bài toán kỹ thuật khó nhất em đã giải quyết gồm:
- Thứ nhất là **lỗi lật trục góc đầu 180 độ** từ `solvePnP` mặc định — khắc phục bằng nghiệm khởi tạo phía trước camera và `cv2.Rodrigues` tính góc Euler.
- Thứ hai là **deadlock khi Celery `fork()` chung với PyTorch/TFLite** — xử lý bằng mẫu `_LazyProctorDetectorProxy`.
- Thứ ba là **cân bằng trải nghiệm thực tế cho sinh viên**: tách rạch ròi phòng Lab tự do và phòng Thi, đưa thời gian ân hạn/nhắc nhở trước, giữ nguyên luồng Screen Share LiveKit khi tắt/miễn camera cá nhân, và chụp đúng ảnh màn hình chia sẻ khi phát sinh lỗi chuyển tab."

### 4. Kết quả đạt được, Hạn chế và Hướng phát triển
"Đến hiện tại, các phân hệ lõi đã vận hành đồng bộ trên kiến trúc 6 container; ở lần kiểm thử gần nhất sau chỉnh sửa cuối, bộ test tự động đạt **`168 Pytest` (backend), `69 Vitest` (frontend), `17 Playwright E2E`** trên bản build Docker live và `0` lỗi TypeScript/ESLint/Bandit mức High.  
Tuy nhiên hệ thống vẫn còn hai hạn chế mà em nhìn nhận thẳng thắn: thứ nhất, mô hình nhận diện vật cấm hiện vẫn đang dùng trọng số COCO mặc định (`yolov8n.pt`) nên bắt tốt điện thoại, sách, màn hình nhưng các vật chuyên biệt như **tai nghe không dây hay đồng hồ thông minh** cần hoàn tất huấn luyện bộ dữ liệu riêng (`train_exam_yolo.py`); thứ hai, bước xác thực phòng chờ `/verify-face` mới dừng ở kiểm tra sự hiện diện duy nhất của khuôn mặt chứ chưa dùng **Face Embedding** đối chiếu sinh trắc học với ảnh thẻ sinh viên. Đây cũng là hai hướng phát triển ưu tiên tiếp theo ở Capstone 2."

---

# PHẦN 7. BỘ 24 CÂU HỎI PHẢN BIỆN CỦA GIẢNG VIÊN KHÓ TÍNH

## Cấp độ 1 — Cơ bản (Kiến thức nền tảng & Hiểu chức năng)

### Câu 1: Vì sao hệ thống phải chạy AI Proctoring và Chấm bài bằng Celery + Redis mà không xử lý trực tiếp trong FastAPI?
- **Trả lời mẫu:** Dạ thưa thầy/cô, FastAPI rất nhanh ở các tác vụ chờ mạng (I/O-bound), nhưng việc giải mã ảnh qua MediaPipe/YOLO và biên dịch code C++/Java tốn nhiều CPU (CPU-bound). Nếu chạy trực tiếp trong API server, chỉ cần 20–30 thí sinh nộp bài và gửi webcam cùng lúc sẽ làm nghẽn toàn bộ API. Do đó em tách thành các hàng đợi trên Redis giao cho hai nhóm worker Celery độc lập (`proctoring` và `grading`) để API phản hồi tức thì và có thể tăng số worker dễ dàng khi tải cao.
- **Giải thích bản chất:** Phân biệt **I/O-bound** vs **CPU-bound** và cô lập lỗi giữa các worker.
- **Câu hỏi truy vấn tiếp:** *Nếu Redis bất ngờ sập thì toàn bộ API và worker sẽ phản ứng thế nào? Có sập cả web không?* → (`rate_limit.py` có fallback bộ nhớ cục bộ, `ai_proctoring_tasks.py` có `_LOCAL_SESSION_STATE`, `/health/readiness` báo lỗi Redis `degraded` chứ process web không crash, các task Celery async tạm ngưng tới khi Redis lên lại).

### Câu 2: Hệ thống lưu ảnh snapshot 2 giây/lần thì lưu ở đâu và làm sao không bị đầy ổ cứng nếu thi cả trường?
- **Trả lời mẫu:** Ảnh định kỳ gửi lên chỉ được phân tích trong RAM rồi hủy bỏ ngay, **không ghi xuống đĩa và không lưu vào database**. Em chỉ lưu file ảnh xuống `/data/uploads/snapshots` và chèn bảng `Snapshots` khi khung hình đó thực sự phát sinh **vi phạm đã được xác nhận** (`should_save_disk = len(confirmed_violations) > 0`). Ngoài ra còn có tác vụ Beat `prune_old_snapshots` chạy hằng ngày để dọn các ảnh quá hạn lưu trữ.
- **Giải thích bản chất:** Thiết kế *Stateless analysis + Persist-on-Anomaly*.
- **Câu hỏi truy vấn tiếp:** *Thí sinh khác có đoán URL `/uploads/snapshots/...` để xem lén ảnh của bạn không?* → (Không, tên file dùng `UUID4` ngẫu nhiên và endpoint `/uploads/snapshots/{filename}` trong `main.py` kiểm tra JWT + IDOR theo chủ sở hữu hoặc giảng viên phụ trách phòng).

### Câu 3: Hệ thống hỗ trợ những ngôn ngữ lập trình nào khi chấm tự động và điểm số được tính ra sao?
- **Trả lời mẫu:** Sandbox hỗ trợ **Python (`python:3.11-alpine`), C/C++ (`gcc:12`), và Java (`eclipse-temurin:17-alpine`)**. Điểm câu hỏi được chia cho từng test case bằng thuật toán **Largest Remainder** theo đơn vị phần trăm (`0.01`) để tổng điểm các test case luôn bằng đúng `max_points`. Ngoài ra, `compare_output` chấp nhận sai số dấu phẩy động `1e-4` và chuẩn hóa khoảng trắng/xuống dòng.
- **Giải thích bản chất:** Khắc phục lỗi làm tròn `9.99/10` và lỗi dư khoảng trắng cuối dòng.
- **Câu hỏi truy vấn tiếp:** *Thí sinh gửi file code Python in ra `3.14159` nhưng đáp án là `3.1416` thì có qua không?* → (Có, chênh lệch `0.00001 < 1e-4` nên chấm đạt).

### Câu 4: Giải thích ý nghĩa các trạng thái chấm bài `AC`, `WA`, `TLE`, `RTE`, `CE` trong Sandbox của em?
- **Trả lời mẫu:** `AC` (Accepted) chạy thành công (`exit_code == 0`) và khớp output; `WA` (Wrong Answer) chạy xong nhưng khác đáp án; `TLE` (Time Limit Exceeded) vượt `time_limit` nên bị `container.kill()`; `CE` (Compilation Error) lỗi biên dịch (`error:` hoặc `cannot find symbol`); `RTE` (Runtime Error) lỗi khi chạy (chia cho 0, segfault, tràn mảng).
- **Giải thích bản chất:** Phân biệt lỗi biên dịch tĩnh (`CE`) và lỗi thực thi động (`RTE`).
- **Câu hỏi truy vấn tiếp:** *Nếu thí sinh viết `while True: pass` thì server có bị treo luôn container đó không?* → (Không, hết `time_limit` bị `container.kill()` và xóa trong `finally`; nếu worker chết đột ngột thì `reap_orphaned_sandbox_containers` dọn sau `30s`).

### Câu 5: Cơ chế chống dán code 5 dòng hoạt động ở đâu? Nếu thí sinh dùng extension bơm thẳng chữ vào ô code thì sao?
- **Trả lời mẫu:** Cơ chế chặn dán `> 5 dòng` nằm ở sự kiện `onPaste` (`exam-room/page.tsx`) dùng `countPasteLines` (`codeEditorAssist.ts`) — chặn thao tác dán ngay từ lần đầu, phát nhắc nhở mềm ở lần vi phạm thứ nhất và ghi vi phạm `copy_paste` từ lần thứ hai trở đi (cooldown 15s). Nếu thí sinh dùng tool lách `onPaste`, lớp thứ hai là **IDE Keystroke Burst Telemetry** (`proctorClient.ts` + `submissions.py` + `ide_behavior_service.py`): độ dài tăng `>= 120` ký tự trong `<= 10s` với phím bấm `< 25%` sẽ bị nhắc nhở ở lần burst đầu (`warning_only=True`) và ghi vi phạm nếu tái phạm.
- **Giải thích bản chất:** Phòng vệ nhiều lớp (Defense-in-Depth) đi kèm chính sách nhắc nhở trước.
- **Câu hỏi truy vấn tiếp:** *Thế sinh viên dùng phần mềm gõ phím tự động giả lập `keydown` thì sao?* → (Khi đó burst keystroke sẽ bị qua mặt, nhưng hệ thống vẫn còn lớp hậu kiểm so khớp đạo văn cấu trúc **AST/token 4-gram Jaccard** giữa các bài nộp trong cùng phòng).

### Câu 6: Em phân biệt giúp hội đồng sự khác nhau giữa "Nhắc nhở (Reminder)" và "Vi phạm (Violation)" trong Oculide?
- **Trả lời mẫu:** Nhắc nhở (`proctor_reminder` hoặc toast nhắc nhở phía client) là cảnh báo tức thời khi hành vi mới chớm hoặc xảy ra lần đầu (ví dụ không thấy mặt `4s–<12s`, quay/cúi `2s–<8s/10s`, lần đầu dán >5 dòng, lần đầu rời tab >4s, lần đầu thoát fullscreen), **chưa ghi vào DB và chưa tăng bộ đếm khóa bài**. Chỉ khi hành vi vượt ngưỡng kéo dài hoặc tái phạm sau khi đã nhắc nhở, hệ thống mới ghi bản ghi `Violations`, lưu ảnh bằng chứng (ảnh webcam cho lỗi AI hoặc ảnh màn hình chia sẻ cho `tab_switch`/`fullscreen_exit`). Ngay cả bản ghi `Violations` vẫn có `review_status` để Giảng viên duyệt hoặc bác bỏ (`rejected`).
- **Giải thích bản chất:** Mô hình **Human-in-the-loop** giúp hạn chế tối đa gián đoạn tâm lý thi của sinh viên.
- **Câu hỏi truy vấn tiếp:** *Vậy Risk Engine tự khóa phòng ở mức `>= 20` điểm có áp dụng cho buổi thực hành Lab hay tự ý xử phạt không?* → (Không: `violation_db.py` và frontend bỏ qua tự động khóa đối với phòng `lab`/`classroom` và phòng tắt `autoLock`; ngay cả ở phòng `exam`, khóa phiên chỉ là **tạm dừng làm bài** chờ giám thị thẩm định và mở khóa).

### Câu 7: Tại sao Docker Compose lại gắn `/var/run/docker.sock` vào `celery-grading` mà không gắn vào container `backend` (FastAPI)?
- **Trả lời mẫu:** Vì container nào mount `docker.sock` đều có khả năng điều khiển Docker Engine của máy chủ. Tách `docker.sock` ra khỏi `backend` (vốn nhận request HTTP trực tiếp) giúp giảm bề mặt tấn công; chỉ worker nội bộ `celery-grading` mới có quyền tạo Sandbox container.
- **Giải thích bản chất:** Nguyên tắc **Đặc quyền tối thiểu (Principle of Least Privilege)**.
- **Câu hỏi truy vấn tiếp:** *Nếu container chấm bài ăn hết CPU/RAM của `celery-grading` thì sao?* → (Container chấm bài chạy độc lập bên ngoài worker với giới hạn `nano_cpus=0.5 core`, `mem_limit=memswap_limit`, `pids_limit=64`).

### Câu 8: Tại sao trong tài liệu đề cập 13 bảng, 17 bảng, 22 bảng nhưng file `database/schema.sql` lại có 23 bảng?
- **Trả lời mẫu:** Đây là tiến hóa qua 3 giai đoạn: v1 có 13 bảng (`7e10c17`), pha migration Capstone 1 nâng lên 17 bảng (`8951f13`), và giai đoạn sau bạn Phạm Văn Long bổ sung các bảng quản trị/hệ thống/hỗ trợ/lịch sử nên bản cuối trong `schema.sql` là **23 bảng**, kèm **2 View** và **3 Stored Procedure**.
- **Giải thích bản chất:** Phân định rạch ròi tiến hóa kiến trúc và phần việc của từng thành viên.
- **Câu hỏi truy vấn tiếp:** *Trong 23 bảng đó, phần AI Proctoring & Chấm bài của em thao tác trực tiếp trên những bảng nào?* → (`ExamSessions`, `Snapshots`, `Violations`, `Submissions`, `GradingResults`, `TestCases`, `Rooms`).

---

## Cấp độ 2 — Trung bình (Luồng xử lý & Giải thích Code)

### Câu 9: Tại sao hàm `estimate_head_pose` truyền `init_rvec=0`, `init_tvec=[0, 0, 1000]`, `useExtrinsicGuess=True` và dùng `cv2.Rodrigues` thay vì `decomposeProjectionMatrix`?
- **Trả lời mẫu:** Bài toán PnP 3D→2D là phi tuyến và có nghiệm đối xứng — nếu không ghim điểm khởi tạo phía trước camera (`Z = +1000`), thuật toán lặp có thể hội tụ nhầm sang nghiệm đảo trục (`Roll ≈ ±180°`). Sau `solvePnP`, em dùng `cv2.Rodrigues` đổi thành ma trận xoay 3x3 và tính trực tiếp Euler bằng `arctan2`/`arcsin` (kẹp `[-1, 1]` tránh `NaN`).
- **Giải thích bản chất:** Tránh đa nghiệm hình học PnP và bất ổn định số học.
- **Câu hỏi truy vấn tiếp:** *Nếu góc webcam laptop thấp hơn PC thì `Pitch` chuẩn khác nhau, xử lý thế nào?* → (Calibration 10s đầu bằng giá trị **median** làm `baseline_pitch`/`baseline_yaw`).

### Câu 10: Nếu sinh viên lấy ngón tay hoặc giấy trắng che kín camera thì độ sáng vẫn cao, làm sao biết đang che?
- **Trả lời mẫu:** Trong `check_illumination_and_quality`, ngoài `mean_brightness`, em đo đồng thời **độ tương phản (`std_dev`)** và **biến thiên Laplacian (`cv2.Laplacian(gray).var()`)**. Vật dí sát ống kính bị out-focus nên ảnh phẳng mịn (`std_dev < 11.5` và `laplacian_var < 18.0` → `is_uniform_covered`), và còn chia 4 nửa khung hình để bắt che một nửa ống kính (`r_std < 4.0`, `r_lap < 3.0`).
- **Giải thích bản chất:** Đạo hàm bậc 2 không gian (Laplacian) tiến về 0 khi không có cạnh sắc nét.
- **Câu hỏi truy vấn tiếp:** *Ngưỡng `11.5` và `18.0` có làm webcam tối nhẹ bị báo oan không?* → (Không, đã tinh chỉnh thực nghiệm — webcam mờ phòng tối vẫn có `std ~ 15–16`).

### Câu 11: Làm thế nào tránh báo oan "nhiều người" khi lóe nhiễu, tránh báo oan "cúi đầu" khi gõ phím, và xử lý khi sinh viên liếc ngắt quãng?
- **Trả lời mẫu:** Đa khuôn mặt dùng **cửa sổ trượt `3/5` frame** (hoặc `>= 3.0s`). Nhìn bàn phím khi `is_typing=True` được miễn tối đa **`15.0` giây liên tục**. Còn hành vi nhìn lệch có ngưỡng Dwell-Time dài (`8.0s` quay / `10.0s` cúi) và nếu liếc ngắn `2.0s – 7.9s` lặp lại **`>= 6` lần trong `60s`** thì nhắc nhở trước ở lần đầu rồi tái phạm mới ghi `looking_away` (`medium`, cooldown `60s`).
- **Giải thích bản chất:** Lọc nhiễu theo chuỗi thời gian kèm trần bảo vệ chống lợi dụng miễn trừ.
- **Câu hỏi truy vấn tiếp:** *Khi sinh viên rời tab 1–2 giây do lỡ bấm nhầm thông báo góc màn hình thì có bị phạt không?* → (Không: frontend có thời gian **ân hạn `4` giây**, nếu quay lại trước `4s` tự hủy timer, vượt `4s` lần đầu chỉ nhắc nhở mềm, lần sau mới ghi vi phạm kèm ảnh chụp màn hình).

### Câu 12: Giải thích cách `docker_sandbox_service.py` truyền mã nguồn và `stdin` vào Sandbox trong mô hình Docker-out-of-Docker?
- **Trả lời mẫu:** Vì `celery-grading` gọi sang Docker Engine Host qua `docker.sock`, việc mount path nội bộ từ Celery sang Sandbox sẽ lệch đường dẫn. Em mã hóa Base64 `OCULIDE_CODE_B64` và `OCULIDE_STDIN_B64`, giải mã ra `/tmp` trên `tmpfs` rồi chạy **`unset OCULIDE_CODE_B64 OCULIDE_STDIN_B64`** ngay trước khi biên dịch/chạy code.
- **Giải thích bản chất:** Giải quyết DooD path mismatch, chặn shell injection và chặn đọc env.
- **Câu hỏi truy vấn tiếp:** *Tại sao `tmpfs` ở `/tmp` lại bật cờ `exec` (`size=64m,exec,nosuid,nodev`)?* → (Vì trình biên dịch C/C++ xuất file nhị phân `/tmp/solution` trong khi rootfs là `read_only=True`; không có `exec` thì Linux không cho chạy file vừa biên dịch).

### Câu 13: Giải thích thuật toán `Largest Remainder` trong `allocate_test_case_points`?
- **Trả lời mẫu:** Đổi `max_points` ra số nguyên `total_cents = int(round(max_points * 100))`, chia lấy phần nguyên `floor_cents`, rồi phân bổ từng `+1` cent phần dư cho các test case có `(exact_shares[i] - floor_cents[i])` lớn nhất. Tổng cuối cùng chia `100` luôn bằng đúng `max_points`.
- **Giải thích bản chất:** Fixed-point arithmetic trên cents loại bỏ sai số tích lũy dấu phẩy động.
- **Câu hỏi truy vấn tiếp:** *Nếu phần thập phân dư bằng hệt nhau thì cộng cho test case nào?* → (`key=lambda i: (exact_shares[i] - floor_cents[i], -i), reverse=True` — ưu tiên chỉ số `i` nhỏ hơn một cách xác định).

### Câu 14: Vì sao bài Python đổi hết tên biến vẫn bị `ide_behavior_service.py` phát hiện giống nhau? Còn với C++ thì sao?
- **Trả lời mẫu:** Python dùng `ast.parse` + `ast.walk` chuẩn hóa định danh thành `NAME_ID`/`FUNC_DEF`/`ARG_ID`; C/C++/Java dùng Regex Lexer xóa comment, chuẩn hóa hằng số `STR`/`NUM` và giữ từ khóa cú pháp, đổi tên biến thành `ID`; rồi trộn 50% Jaccard(4-gram) + 50% `SequenceMatcher`.
- **Giải thích bản chất:** So khớp cấu trúc điều khiển thay vì văn bản thô.
- **Câu hỏi truy vấn tiếp:** *Điểm yếu của `ast.walk(tree)` so với duyệt DFS đệ quy có thứ tự?* → (`ast.walk` duyệt BFS nên mất một phần quan hệ lồng khối, bù lại kết hợp 4-gram và `SequenceMatcher` nhanh và gọn).

### Câu 15: Giải thích cơ chế Rate-Limit cho mạng NAT trường học và chống giả mạo `X-Forwarded-For` trong `rate_limit.py`?
- **Trả lời mẫu:** API đã đăng nhập được băm bucket theo `rl:{bucket}:u:{user_id}` thay vì IP, nên cả phòng lab dùng chung IP NAT vẫn có hạn mức riêng từng sinh viên. Để chống giả mạo header `X-Forwarded-For`, `_extract_ip` chỉ tin header chuyển tiếp khi `request.client.host` nằm trong dải CIDR `TRUSTED_PROXIES`.
- **Giải thích bản chất:** Không bao giờ tin header từ client nếu kết nối không đi qua proxy tin cậy.
- **Câu hỏi truy vấn tiếp:** *Nếu dùng `refresh token` đặt vào header để lách qua hàm trích `user_id` thì sao?* → (Cả `rate_limit.py` và `permissions.py` từ chối ngay nếu `token_type == "refresh"`).

### Câu 16: Khi giảng viên duyệt "Miễn Camera" cho 1 sinh viên giữa giờ thi, làm sao sinh viên đó không bị rớt chia sẻ màn hình và các sinh viên khác có bị tắt cam theo không?
- **Trả lời mẫu:** Thứ nhất, trong `rooms.py`, backend **không** sửa cờ `requireCamera` chung của phòng mà chỉ ghi riêng vào `studentOverrides[str(student_id)].cameraExempt = True`, nên các sinh viên khác trong lớp vẫn bật cam và chạy AI Proctoring bình thường. Thứ hai, trong `useLiveKitRoom.ts`, em tách riêng `useEffect` đồng bộ `localParticipant.setCameraEnabled(...)` khi `initialCameraEnabled` đổi mà không tạo lại `new Room()`, nên luồng `ScreenShare` không bị ngắt, đồng thời ở `waiting-room/page.tsx` cũng nghe WebSocket `student_config_update` để nhận miễn cam tức thời.
- **Giải thích bản chất:** Cô lập cấu hình theo `student_id` và tách vòng đời session LiveKit khỏi trạng thái bật/tắt track cục bộ.
- **Câu hỏi truy vấn tiếp:** *Nếu trình duyệt trước đó chưa cấp quyền cam mà giảng viên bật lại yêu cầu cam thì sao?* → (Bọc `try/catch` hiện thông báo rõ cần cấp quyền/tắt app đang chiếm webcam).

---

## Cấp độ 3 — Nâng cao (Tư duy kỹ thuật, Lựa chọn giải pháp & Xử lý tình huống)

### Câu 17: Nếu thí sinh đeo **tai nghe không dây hoặc đồng hồ thông minh** thì `YOLO('yolov8n.pt')` mặc định có bắt được không?
- **Trả lời mẫu:** Dạ không — mô hình mặc định `yolov8n.pt` học trên tập COCO 80 lớp chỉ bắt tốt `cell phone`, `book`, `laptop`, `tv/monitor`, `remote`, `person`. Em đã viết sẵn khung fine-tune trong `scripts/train_exam_yolo.py` cho nhãn `earphone`, `smartwatch` nhưng chưa có đủ tập dữ liệu gán nhãn chuẩn để train `best.pt` lên production.
- **Giải thích bản chất:** Trung thực khoa học về phạm vi tập dữ liệu pre-trained.
- **Câu hỏi truy vấn tiếp:** *Tại sao em lọc bỏ bounding box `laptop` chiếm `> 85%` diện tích khung hình ở `detector.py`?* → (Để tránh nhận diện nhầm chính màn hình laptop đang làm bài phản chiếu vào webcam).

### Câu 18: Nếu thí sinh nhờ người học giỏi ngồi thi hộ ngay từ đầu ở màn hình Check Thiết Bị, `/violations/verify-face` có phát hiện ra không?
- **Trả lời mẫu:** Dạ không phát hiện được nếu người thi hộ ngồi một mình từ đầu, vì `verify_face_fast` hiện chỉ kiểm tra **Face Detection** (có đúng 1 khuôn mặt rõ nét và không có người lạ), chưa dùng **Face Embedding (ArcFace/DeepFace)** đối chiếu sinh trắc học với ảnh thẻ sinh viên trong CSDL. Nếu giữa giờ có người khác ghé vào thì bộ đếm đa mặt sẽ cảnh báo ngay.
- **Giải thích bản chất:** Phân biệt rõ *Face Detection* với *Face Verification/Recognition*.
- **Câu hỏi truy vấn tiếp:** *Muốn làm Face Embedding ở Capstone 2 thì nên lưu và chạy lúc nào?* → (Lưu vector embedding chuẩn hóa trong DB `Users`, đối chiếu tại phòng chờ + định kỳ 30–60s/lần để tiết kiệm CPU).

### Câu 19: Vì sao phải dùng `_LazyProctorDetectorProxy` thay vì khởi tạo sẵn `ProctorDetector()` ở cấp module?
- **Trả lời mẫu:** Vì với worker pool `prefork` trên Linux Docker container, khởi tạo thread C++ nội bộ của TFLite/PyTorch ở tiến trình cha trước khi `fork()` sẽ làm tiến trình con kế thừa mutex bị kẹt khóa (fork-safety deadlock). Lazy proxy trì hoãn load model cho đến khi worker con đã được fork xong.
- **Giải thích bản chất:** Hiểu cơ chế `fork()` đa tiến trình với các thư viện C++/OpenMP có thread-pool ngầm.
- **Câu hỏi truy vấn tiếp:** *Khung hình đầu tiên bị chậm khi load model thì giảm độ trễ bằng cách nào?* → (`Dockerfile.celery` đã pre-download trọng số `yolov8n.pt` lúc build image; có thể kết hợp signal `@worker_process_init` warm-up sau fork).

### Câu 20: Mô tả kịch bản tự phục hồi khi `celery-grading` bị OOM Kill lúc đang chấm bài thi?
- **Trả lời mẫu:** Nhờ `task_acks_late=True` và `task_reject_on_worker_lost=True`, task chưa hoàn tất sẽ được broker giao lại; nếu trạng thái SQL đã lỡ ở `grading`, Beat `reap_stuck_submissions` sau `120s` tự enqueue chấm lại tối đa `2` lần (`watchdog:retry:{sub_id}`), đồng thời `reap_orphaned_sandbox_containers` dọn container kẹt quá `30s`.
- **Giải thích bản chất:** Kết hợp độ tin cậy hai tầng: broker ack + database state watchdog.
- **Câu hỏi truy vấn tiếp:** *Nếu chính code bài nộp làm worker chết lặp lại (poison pill) thì sao?* → (Sau `2` lần retry thất bại, Watchdog đánh dấu lỗi rõ ràng và ghi `SystemLogs`, tránh lặp vô tận).

### Câu 21: Tại sao tự viết bộ giải nén ZIP và đọc XML DOM trong `examTemplateImport.ts` thay vì cài thư viện `xlsx` (SheetJS)?
- **Trả lời mẫu:** Vì bản miễn phí cũ của gói `xlsx` có lỗ hổng bảo mật đã công bố (Prototype Pollution/ReDoS) và nặng bundle, trong khi `.xlsx`/`.docx` thực chất là ZIP chứa XML chuẩn OOXML. Tự viết parser kết hợp `DOMParser` trình duyệt giúp loại bỏ rủi ro chuỗi cung ứng và chủ động xuất file mẫu `.xlsx` trực tiếp phía client.
- **Giải thích bản chất:** Giảm *Supply-chain risk* & *Bundle bloat* nhờ tận dụng chuẩn mở ECMA-376.
- **Câu hỏi truy vấn tiếp:** *Nhược điểm của parser OOXML tự viết là gì?* → (Các file Excel thật có cấu trúc `sharedStrings.xml` hoặc `mergeCells` phức tạp cần mở rộng thêm nhánh đọc bổ sung).

### Câu 22: Nếu worker `celery-grading` bị tắt hoàn toàn thì "Chạy thử code" có fallback chạy trên `backend` được không?
- **Trả lời mẫu:** Theo thiết kế **fail-closed** (`ALLOW_UNSAFE_LOCAL_SUBPROCESS = False`), khi mất Docker Sandbox hệ thống từ chối chạy code trực tiếp để chống RCE. Ngoài ra khi kiểm tra `submissions.py:139`, dòng check `getattr(sandbox_service, "docker_available", False)` thực tế luôn `False` (class dùng `self.docker_client`), nên `/submissions/run` phụ thuộc hoàn toàn vào `celery-grading` và trả `HTTP 503` an toàn nếu worker ngừng.
- **Giải thích bản chất:** Nhận diện minh bạch cả cơ chế bảo mật fail-closed lẫn chi tiết nhỏ trong code.
- **Câu hỏi truy vấn tiếp:** *Cách vá sạch điểm check đó là gì?* → (Thêm `@property def docker_available` trả về `self.docker_client is not None`, và trên `backend` không gắn `docker.sock` nên vẫn trả `False` an toàn).

### Câu 23: Khi deploy thật sau Nginx/Cloudflare Reverse Proxy, những cấu hình bảo mật nào bắt buộc kiểm tra?
- **Trả lời mẫu:** Có 4 điểm: (1) `TRUSTED_PROXIES` chứa đúng IP proxy/Cloudflare để `_extract_ip()` không tin header giả; (2) `ALLOWED_HOSTS` & `CORS_ORIGINS` siết đúng domain; (3) giữ `ALLOW_UNSAFE_LOCAL_SUBPROCESS=False` và secret đủ mạnh (`${VAR:?...}` bắt buộc trong `docker-compose.yml`); (4) vô hiệu hóa mật khẩu seed mặc định và bind SQL Server/Redis vào `127.0.0.1`.
- **Giải thích bản chất:** Production hardening checklist thực chiến.
- **Câu hỏi truy vấn tiếp:** *Port 1433 và 6379 bind `127.0.0.1`, vậy làm sao container `backend` và `celery` vẫn kết nối được?* → (Các container cùng mạng bridge nội bộ của Docker Compose nên kết nối trực tiếp qua tên service `sqlserver:1433` và `redis:6379`).

### Câu 24: Làm sao chứng minh với hội đồng hệ thống chịu được 50 thí sinh thi thật đồng thời?
- **Trả lời mẫu:** Em đã thiết kế kịch bản stress test bằng **Locust (`backend/tests/load/locustfile.py`)** mô phỏng đăng nhập, gửi ảnh AI, chạy code và nộp bài; kết hợp 3 cơ chế giảm tải kiến trúc: nén frame 35KB trên client, giới hạn 1 frame/giây mỗi phiên trên Redis (`ratelimit:ai_frame`), và chỉ ghi DB/đĩa khi có vi phạm. **Lưu ý trung thực:** Em đã chạy thành công toàn bộ bộ kiểm thử tự động hiện có (**`168 Pytest`, `69 Vitest`, `17 Playwright E2E`**) sau các bản sửa mới nhất; nếu muốn trình chiếu bảng `RPS`/`p95 latency` trực tiếp lúc bảo vệ thì cần chạy thêm 1 lượt `locustfile.py` ở môi trường staging để lấy log đo trực tiếp.
- **Giải thích bản chất:** Phân biệt rõ số liệu kiểm thử tự động đã đo được với kịch bản load test cần chạy lấy log thực địa.
- **Câu hỏi truy vấn tiếp:** *Nếu Locust báo nghẽn ở SQL Server khi 100 người nộp bài cùng lúc, tối ưu ở đâu?* → (Bổ sung composite index cho `ExamSessions`, `Submissions`, `Violations` như khuyến nghị ở mục 6.2 `BAO_CAO_KIEM_TRA_TINH_TOAN_2026-11-28.md` và điều chỉnh `QueuePool`).

---

# PHẦN 8. ĐÁNH GIÁ MỨC ĐỘ SẴN SÀNG BẢO VỆ & CHECKLIST ƯU TIÊN

## 8.1. Đánh giá hiện trạng của Lê Văn An

- **Điểm mạnh rất lớn:** Bạn là người giữ trục xương sống kỹ thuật của toàn bộ dự án (`100` commit trên toàn các nhánh / `31` commit trực tiếp trên `HEAD`, `23%` khối lượng chính thức, toàn bộ phần khó nhất: AI Vision, Docker Sandbox, Watchdog, Security, Rate-Limit NAT, Warn-First Proctoring, Screen Capture, CI/CD, Test framework). Toàn bộ cải tiến thực tế gần nhất đã được **commit (`7666c51`), đẩy lên PR `#83` và kiểm thử lại (`168 Pytest`, `69 Vitest`, `17 E2E`, `tsc`/`lint` 0 lỗi, build Docker live chạy ổn định)**.
- **Những điểm cần nắm thật chắc trước hội đồng:**
  1. **Toán học trong `detector.py`:** Công thức `solvePnP` + `Rodrigues` (trị lỗi lật 180°), `Laplacian variance` + 4 nửa khung hình, `EAR`, `dHash + Hamming distance`.
  2. **Các ngưỡng mới vừa cập nhật (`7666c51`):** `LOCK_RISK_THRESHOLD = 20` (bỏ qua phòng Lab/classroom và `autoLock=false`), AI `looking_away` (`8s/10s`, cooldown `60s`, `6` lần liếc nhắc trước), `no_face_detected` (`4s–<12s` nhắc mềm, `>=12s` ghi nhận), `tab_switch` ân hạn `4s` + nhắc lần 1 + chụp màn hình chia sẻ (`captureScreenSnapshotFromSources`), `copy_paste` & `ide-telemetry` & `fullscreen_exit` nhắc lần đầu.
  3. **Điểm chênh lệch Tài liệu ↔ Code:** `YOLOv8n` COCO vs custom `earphone/smartwatch`; `/verify-face` chỉ kiểm tra hiện diện mặt chứ chưa so khớp Face Embedding; `gVisor` chỉ trong tài liệu tham khảo còn code dùng Docker namespaces/cgroups/`cap_drop`; bảng CSDL thực tế là `23` bảng (`2` Views, `3` Procedures).
  4. **Các đầu việc dọn dẹp còn lại ở Git & `docs/TL_nop/`:** Resolve conflict PR `#83` với `origin/main` để merge vào `main`; xóa `Test Report(1).pdf` (nhóm C1SE.29); sửa typo `2005 → 28` trong Excel summary; điền đầy đủ Meeting & AI Disclosure.

## 8.2. Checklist Ôn tập & Dọn dẹp theo thứ tự Ưu tiên (P0 → P3)

### 🔴 P0 — Bắt buộc xử lý ngay (GitHub PR #83 & Thư mục nộp `docs/TL_nop/`)
- [ ] **Giải quyết xung đột và merge PR `#83` vào `main`:** Chạy `git fetch origin main` → `git merge origin/main` → xử lý conflict → đẩy lại lên `fix/camera-exemption-session-unlock-and-docs` để GitHub Actions chạy đủ 3 check và merge về `main`.
- [ ] **Xóa [docs/TL_nop/Test Report(1).pdf](file:///d:/oculide-v1/docs/TL_nop/Test%20Report(1).pdf)** (file nhầm của nhóm C1SE.29).
- [ ] **Sửa ô typo `2005` → `28`** ở dòng `7_Student_IDE_Grading` trong [09_test_report_summary.xlsx](file:///d:/oculide-v1/docs/TL_nop/09_test_report_summary.xlsx) (và cân nhắc cập nhật số liệu mới nhất `168 Pytest / 69 Vitest / 17 E2E` hoặc chú thích rõ mốc ngày).
- [ ] **Kiểm tra hoàn thiện & ký tên** 2 file hành chính: [10.C1SE16_Meeting_Oculide_v1.0.docx](file:///d:/oculide-v1/docs/TL_nop/10.C1SE16_Meeting_Oculide_v1.0.docx) và [2- AI USAGE DISCLOSURE STATEMENT (CMU).docx](file:///d:/oculide-v1/docs/TL_nop/2-%20AI%20USAGE%20DISCLOSURE%20STATEMENT%20(CMU).docx).

### 🟠 P1 — Học sâu bản chất 5 file "tủ" của bản thân (Sẵn sàng mở code ra chỉ từng dòng)
- [ ] Nắm chắc từng hàm trong [detector.py](file:///d:/oculide-v1/backend/ai_workers/detector.py): `estimate_head_pose`, `estimate_iris_gaze`, `calculate_ear`, `check_illumination_and_quality`, `compute_dhash`, `_LazyProctorDetectorProxy`.
- [ ] Thuộc máy trạng thái & các ngưỡng mới trong [ai_proctoring_tasks.py](file:///d:/oculide-v1/backend/tasks/ai_proctoring_tasks.py): Calibration 10s (median), gõ phím miễn 15s, `looking_away` nhắc `2s/3s` → ghi nhận `8s/10s` (`medium`, cooldown 60s), liếc ngắt quãng `>= 6 lần/60s` nhắc lần đầu, `no_face_detected` nhắc `4s–<12s` → ghi nhận `>= 12s`, đa mặt `3/5`, liveness 8 mẫu, `studentOverrides` miễn cam riêng từng SV.
- [ ] Thuộc 6 lớp cô lập của [docker_sandbox_service.py](file:///d:/oculide-v1/backend/services/docker_sandbox_service.py) & thuật toán **Largest Remainder** trong [grading_service.py](file:///d:/oculide-v1/backend/services/grading_service.py).
- [ ] Nắm vững công thức Risk Engine (`6/4/2 >= 20`, bỏ qua Lab/`autoLock=false`/`low`/`rejected`) trong [violation_db.py](file:///d:/oculide-v1/backend/database/violation_db.py) và xử lý NAT CIDR + User-ID bucket trong [rate_limit.py](file:///d:/oculide-v1/backend/core/rate_limit.py).
- [ ] Hiểu luồng frontend mới trong [proctoringCapture.ts](file:///d:/oculide-v1/frontend/src/utils/proctoringCapture.ts), [exam-room/page.tsx](file:///d:/oculide-v1/frontend/src/app/student/exam-room/page.tsx) và [StudentDetailModal.tsx](file:///d:/oculide-v1/frontend/src/components/instructor/monitoring/StudentDetailModal.tsx): khóa storage theo `session_id`, nhắc nhở trước khi phạt, chụp màn hình khi chuyển tab, nút chụp bằng chứng thật & đồng bộ Light/Dark UI (`globals.css`).

### 🟡 P2 — Thuộc các luồng tương tác & kỹ năng Demo
- [ ] Luyện chỉ tay trên sơ đồ luồng **WebRTC LiveKit vs AI Proctoring vs WebSocket** (giải thích được: LiveKit truyền video + screen live cho Giám thị và làm nguồn chụp màn hình vi phạm; AI dùng `proctorClient.ts` gửi JPEG 640px qua HTTP → Celery → Redis Pub/Sub → WebSocket).
- [ ] Nắm rõ ranh giới công việc với **Long** (DB 23 bảng, 3-role AuthGuard, Admin System/Backup, IP tracking), **Lộc** (Panoptic Monitoring UI, Users/Import, apiClient), **Trang** (SRS, Question/Room/Report UI, TestCase), **Nhi** (Scrum Master, Student UI, Monaco IDE ban đầu).
- [ ] Dọn 2 điểm nhỏ trong code nếu muốn tối ưu thêm: thêm `@property def docker_available` cho `DockerSandboxService` và xóa 2 dòng thừa `cursor.close(); conn.close()` ở `violation_db.py:389-392`.

### 🟢 P3 — Chuẩn bị nâng cao & Ấn tượng cuối buổi
- [ ] Chạy thử 1 lần kịch bản [locustfile.py](file:///d:/oculide-v1/backend/tests/load/locustfile.py) ở môi trường local để có bảng thông số `p95 response time`, `req/s` thực tế nếu thầy cô hỏi về hiệu năng chịu tải.
- [ ] Chuẩn bị sẵn câu trả lời cho hướng phát triển Capstone 2: **(1) Fine-tune YOLOv8n với dữ liệu `earphone`/`smartwatch`**, **(2) Tích hợp Face Embedding đối chiếu ảnh thẻ sinh viên**, **(3) Bổ sung composite index SQL Server & bật gVisor `runsc` Sandbox ở tầng kernel**.
