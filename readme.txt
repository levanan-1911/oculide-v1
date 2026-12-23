================================================================================
OCULIDE v1 - HỆ THỐNG KHẢO THÍ LẬP TRÌNH & GIÁM SÁT THI TRỰC TUYẾN BẰNG AI
(Online Coding Lab & AI-Proctored Examination System)
================================================================================

1. GIỚI THIỆU TỔNG QUAN
--------------------------------------------------------------------------------
Oculide v1 là nền tảng quản lý phòng thực hành và tổ chức thi lập trình trực
tuyến có giám sát thông minh bằng AI và truyền phát video thời gian thực:
- Frontend Web: Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS
- Backend API: FastAPI (Python 3.11), Uvicorn, WebSocket Real-time
- Cơ sở dữ liệu: Microsoft SQL Server 2022 (`ExamSystem`, 23 bảng chuẩn hóa)
- Hàng đợi & Cache: Redis 7 + Celery Workers (chấm code & phân tích AI)
- Chấm bài cô lập: Docker Sandbox (`python:3.11-alpine`, `gcc:12`, `eclipse-temurin:17-alpine`)
- Giám sát AI & Video: OpenCV (YuNet/SFace ONNX), MediaPipe, YOLOv8, LiveKit SFU

2. CẤU TRÚC THƯ MỤC MÃ NGUỒN CHÍNH
--------------------------------------------------------------------------------
oculide-v1/
├── backend/                  # FastAPI API, Celery workers, AI Proctoring, tests
│   ├── ai_workers/           # Detector CV & các mô hình ONNX nhận diện khuôn mặt
│   ├── api/                  # 21 router REST API (/api/v1/*)
│   ├── core/                 # Cấu hình, JWT, rate limit, DB connection
│   ├── database/             # Data access layer cho SQL Server
│   ├── schemas/              # Pydantic schemas
│   ├── services/             # Docker Sandbox, LiveKit, session manager...
│   ├── tasks/                # Celery tasks (grading, ai_proctoring, cleanup)
│   ├── tests/                # Bộ kiểm thử pytest & Locust load tests
│   ├── .env.example          # Mẫu biến môi trường cho Backend chạy local
│   ├── Dockerfile            # Image Backend API & Celery Grading Worker
│   ├── Dockerfile.celery     # Image Celery AI Proctoring Worker (PyTorch/YOLO)
│   └── requirements.txt      # Thư viện Python cho Backend
├── frontend/                 # Ứng dụng Web Next.js 14 (Admin, Instructor, Student)
│   ├── src/                  # Mã nguồn giao diện, hooks, services, tests (Vitest)
│   ├── e2e/                  # Bộ kiểm thử E2E (Playwright)
│   ├── Dockerfile            # Image Frontend production
│   └── package.json          # Khai báo dependencies & scripts của Frontend
├── database/                 # Schema, seed & script khởi tạo SQL Server
│   ├── schema.sql            # DDL khởi tạo CSDL ExamSystem (23 bảng)
│   ├── seed_dev.sql          # Tài khoản mẫu cho môi trường dev/demo
│   ├── init-db.sh            # Script tự động xả schema trong Docker SQL Server
│   ├── init_db.py            # Script Python khởi tạo CSDL (SSMS hoặc Docker)
│   ├── reset_db.sql          # Script reset CSDL khi cần làm sạch
│   └── migrations/           # Các script cập nhật schema bổ sung
├── docs/                     # Đặc tả API (openapi.yaml, API_DESIGN.md) & tài liệu
├── scripts/                  # Script tiện ích (init_db.ps1, Colab training...)
├── docker-compose.yml        # Điều phối 6 container dịch vụ
├── .env.example              # Mẫu biến môi trường cho Docker Compose
├── start_demo.bat            # Script Windows khởi động nhanh bằng Docker
├── stop_demo.bat             # Script Windows dừng container an toàn
├── init_db.bat               # Script Windows gọi scripts/init_db.ps1
├── run_backend.bat           # Script Windows chạy Backend API local không Docker
└── readme.txt                # Hướng dẫn cài đặt, cấu hình và triển khai

3. YÊU CẦU MÔI TRƯỜNG
--------------------------------------------------------------------------------
Cách A - Triển khai bằng Docker (Khuyến nghị):
- Docker Desktop / Docker Engine + Docker Compose v2
- RAM tối thiểu 8 GB, dung lượng đĩa trống tối thiểu 15-20 GB
- Các cổng khả dụng: 3000 (Frontend), 8000 (Backend), 1433 (SQL Server), 6379 (Redis)
- Tài khoản LiveKit (LiveKit Cloud hoặc LiveKit Server) để dùng WebRTC

Cách B - Cài đặt & chạy thủ công (Local Development):
- Python 3.11+
- Node.js 20+ và npm
- Microsoft SQL Server 2019/2022 + Microsoft ODBC Driver 18 for SQL Server
- Redis 7+
- Docker Engine (để chạy Code Sandbox chấm bài Python/C/C++/Java)

4. HƯỚNG DẪN CÀI ĐẶT, CẤU HÌNH VÀ TRIỂN KHAI BẰNG DOCKER (KHUYẾN NGHỊ)
--------------------------------------------------------------------------------
Bước 1: Clone mã nguồn từ GitHub
  git clone https://github.com/levanan-1911/oculide-v1.git
  cd oculide-v1

Bước 2: Tạo và cấu hình file biến môi trường (.env)
  - Trên Linux/macOS:
      cp .env.example .env
      cp backend/.env.example backend/.env
  - Trên Windows (PowerShell / CMD):
      copy .env.example .env
      copy backend\.env.example backend\.env

  Mở file `.env` ở thư mục gốc và điền đầy đủ các giá trị bắt buộc:
  - MSSQL_SA_PASSWORD      : Mật khẩu mạnh cho tài khoản sa của SQL Server
                             (VD: có chữ hoa, chữ thường, số và ký tự đặc biệt)
  - REDIS_PASSWORD         : Mật khẩu xác thực Redis
  - JWT_SECRET_KEY         : Chuỗi bí mật tối thiểu 32 ký tự ngẫu nhiên
  - LIVEKIT_URL            : URL WebSocket của LiveKit (wss://...)
  - LIVEKIT_API_KEY        : API Key của LiveKit
  - LIVEKIT_API_SECRET     : API Secret của LiveKit
  - NEXT_PUBLIC_API_URL    : URL Backend trình duyệt gọi tới (mặc định: http://localhost:8000)
  - NEXT_PUBLIC_WS_URL     : URL WebSocket (mặc định: ws://localhost:8000)
  - NEXT_PUBLIC_LIVEKIT_URL: Trùng với LIVEKIT_URL

  (Nếu dùng `start_demo.bat` trên Windows, đồng bộ `DATABASE_PASSWORD` và
  `JWT_SECRET_KEY` trong `backend/.env` khớp với `.env` gốc.)

Bước 3: Kéo sẵn Docker image cho Code Sandbox (tùy chọn nhưng nên làm trước)
  docker pull python:3.11-alpine
  docker pull gcc:12
  docker pull eclipse-temurin:17-alpine

Bước 4: Build và khởi chạy toàn bộ 6 container dịch vụ
  Chạy tại thư mục gốc `oculide-v1`:
    docker compose up -d --build

  (Hoặc trên Windows có thể chạy `start_demo.bat --build` ở lần đầu, và
  `start_demo.bat` cho các lần khởi động nhanh tiếp theo.)

  Lệnh trên sẽ khởi động 6 container:
  - exam-sqlserver          (cổng 127.0.0.1:1433)
  - exam-redis              (cổng 127.0.0.1:6379)
  - exam-backend            (cổng 127.0.0.1:8000)
  - exam-celery-grading     (worker chấm bài + Celery Beat dọn dẹp định kỳ)
  - exam-celery-proctoring  (worker phân tích AI Proctoring)
  - exam-frontend           (cổng 3000)

  Kiểm tra trạng thái các container:
    docker compose ps

Bước 5: Khởi tạo Cơ sở dữ liệu & Dữ liệu tài khoản mẫu
  - Khi container `exam-sqlserver` khởi động lần đầu, `database/init-db.sh` tự
    động chạy `database/schema.sql` để tạo CSDL `ExamSystem` (23 bảng).
  - Nếu cần nạp thêm 3 tài khoản mẫu cho môi trường dev/demo (`admin`,
    `instructor`, `student`), chạy `database/seed_dev.sql` vào `ExamSystem`:
      docker exec -i exam-sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "<MSSQL_SA_PASSWORD>" -No -d ExamSystem -i /dev/stdin < database/seed_dev.sql
  - (Trên Windows PowerShell, có thể thay `<` bằng `Get-Content database\seed_dev.sql -Raw | docker exec -i exam-sqlserver ...`)

Bước 6: Kiểm tra và truy cập chương trình
  - Giao diện Web (Frontend):   http://localhost:3000
  - Kiểm tra sức khỏe Backend: http://localhost:8000/health
  - Swagger UI / ReDoc:        http://localhost:8000/docs (chỉ bật khi DEBUG=True)

  Dừng toàn bộ hệ thống khi không sử dụng:
    docker compose stop
  (Hoặc trên Windows chạy `stop_demo.bat`.)

5. HƯỚNG DẪN CÀI ĐẶT & CHẠY THỦ CÔNG (LOCAL DEVELOPMENT KHÔNG QUA DOCKER)
--------------------------------------------------------------------------------
Dùng khi muốn chạy trực tiếp từng tiến trình trên máy cá nhân để phát triển/debug
(vẫn cần SQL Server và Redis đang hoạt động).

Bước 1: Cấu hình biến môi trường Backend & Frontend
  1. Tạo `backend/.env` từ `backend/.env.example` và điền:
     DATABASE_SERVER, DATABASE_NAME=ExamSystem, DATABASE_USERNAME,
     DATABASE_PASSWORD, JWT_SECRET_KEY, LIVEKIT_URL, LIVEKIT_API_KEY,
     LIVEKIT_API_SECRET, REDIS_HOST, REDIS_PORT, REDIS_PASSWORD.
  2. Tạo `frontend/.env.local` với nội dung:
     NEXT_PUBLIC_API_URL=http://localhost:8000
     NEXT_PUBLIC_WS_URL=ws://localhost:8000
     NEXT_PUBLIC_LIVEKIT_URL=wss://your-livekit-instance.livekit.cloud
     BACKEND_INTERNAL_URL=http://127.0.0.1:8000

Bước 2: Khởi tạo CSDL SQL Server
  - Có thể mở SSMS chạy lần lượt `database/schema.sql` và `database/seed_dev.sql`,
    hoặc chạy script Python/Windows:
      python database/init_db.py --target ssms
    (hoặc trên Windows chạy `init_db.bat` / `database\seed_db.bat`).

Bước 3: Cài đặt & chạy Backend API
  cd backend
  python -m venv venv
  # Windows:
  venv\Scripts\activate
  # Linux/macOS:
  source venv/bin/activate

  pip install --upgrade pip
  pip install -r requirements.txt
  uvicorn main:app --reload --host 0.0.0.0 --port 8000
  (Hoặc trên Windows có thể chạy `run_backend.bat` ở thư mục gốc.)

Bước 4: Chạy Celery Workers (mở thêm terminal trong `backend/` đã kích hoạt venv)
  - Worker chấm bài & Celery Beat:
      celery -A celery_app worker -B -Q grading,maintenance,default --loglevel=info
  - Worker AI Proctoring (nếu chạy local cần cài thêm torch, torchvision,
    ultralytics, mediapipe như trong `backend/Dockerfile.celery`):
      celery -A celery_app worker -Q proctoring --loglevel=info

Bước 5: Cài đặt & chạy Frontend Next.js
  cd frontend
  npm ci
  # Chế độ phát triển (Development):
  npm run dev
  # Hoặc build & chạy Production:
  npm run build
  npm run start

  Truy cập tại: http://localhost:3000

6. CHẠY KIỂM THỬ (TESTING)
--------------------------------------------------------------------------------
- Backend (Pytest):
    cd backend
    pytest tests/

- Frontend (Lint, Unit Test Vitest & Build):
    cd frontend
    npm run lint
    npm test
    npm run build

7. TÀI KHOẢN MẪU (KHI ĐÃ NẠP `database/seed_dev.sql`)
--------------------------------------------------------------------------------
Mật khẩu mặc định của các tài khoản dev mẫu là: `admin123`
- Quản trị viên (Admin)     : username `admin`      (admin@dtu.edu.vn)
- Giảng viên (Instructor)   : username `instructor` (instructor@dtu.edu.vn)
- Sinh viên (Student)       : username `student`    (student@dtu.edu.vn)

Lưu ý bảo mật: Tuyệt đối không chạy `database/seed_dev.sql` trên môi trường
Production, và luôn đổi toàn bộ mật khẩu mặc định, `JWT_SECRET_KEY`,
`MSSQL_SA_PASSWORD`, `REDIS_PASSWORD` trước khi triển khai thực tế.

8. HƯỚNG DẪN ĐÓNG GÓI MÃ NGUỒN NỘP HỆ THỐNG (.RAR TỪ GITHUB)
--------------------------------------------------------------------------------
1. Đảm bảo đã commit và push toàn bộ thay đổi mới nhất (bao gồm `readme.txt`)
   lên repository GitHub.
2. Clone mới mã nguồn từ GitHub vào một thư mục sạch để loại bỏ file rác local:
     git clone https://github.com/levanan-1911/oculide-v1.git oculide-v1-submit
3. Kiểm tra không có `node_modules/`, `.next/`, `__pycache__/`, `*.bak`, `.env`
   chứa bí mật thực hoặc file cài đặt công cụ bên ngoài không cần thiết.
4. Nén thư mục vừa clone thành file định dạng `.rar` bằng WinRAR trước khi
   upload lên hệ thống.
================================================================================
