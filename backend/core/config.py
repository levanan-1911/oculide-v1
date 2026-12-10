import os
from typing import List
from pathlib import Path
import pyodbc
from dotenv import load_dotenv

# Tìm và nạp file .env từ thư mục backend hoặc root
BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
ENV_PATH = BACKEND_DIR / ".env" if (BACKEND_DIR / ".env").exists() else (PROJECT_ROOT / ".env")
load_dotenv(ENV_PATH)
load_dotenv()

try:
    from pydantic_settings import BaseSettings
    from pydantic import field_validator

    class Settings(BaseSettings):
        APP_NAME: str = "Oculide Core API"
        APP_VERSION: str = "1.0.0"
        API_V1_PREFIX: str = "/api/v1"
        DEBUG: bool = True

        @field_validator("DEBUG", mode="before")
        @classmethod
        def parse_debug(cls, v):
            if isinstance(v, str):
                return v.strip().lower() in ("true", "1", "t", "yes", "y", "debug")
            return bool(v)

        DATABASE_DRIVER: str = "ODBC Driver 18 for SQL Server"
        DATABASE_SERVER: str = "localhost"
        DATABASE_NAME: str = "ExamSystem"
        DATABASE_USERNAME: str = "sa"
        DATABASE_PASSWORD: str = ""
        DATABASE_ENCRYPT: str = "yes"
        DATABASE_TRUST_SERVER: str = "yes"
        DATABASE_CONNECTION_TIMEOUT: int = 30

        JWT_SECRET_KEY: str = ""
        JWT_ALGORITHM: str = "HS256"
        JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = 45

        REDIS_HOST: str = "localhost"
        REDIS_PORT: int = 6379
        REDIS_PASSWORD: str = ""
        REDIS_DB: int = 0

        LIVEKIT_URL: str = "wss://oculide-exam-4eu7af2s.livekit.cloud"
        LIVEKIT_API_KEY: str = ""
        LIVEKIT_API_SECRET: str = ""

        CORS_ORIGINS: str = "http://localhost:3000,http://localhost:3001,http://localhost:5173,https://oculide.id.vn,https://api.oculide.id.vn"
        TRUSTED_HOSTS: str = "localhost,127.0.0.1,backend,exam-backend,oculide.id.vn,api.oculide.id.vn,*.devtunnels.ms,testserver"

        GOOGLE_CLIENT_ID: str = ""
        GOOGLE_CLIENT_SECRET: str = ""
        GITHUB_CLIENT_ID: str = ""
        GITHUB_CLIENT_SECRET: str = ""

        SANDBOX_MEM_LIMIT: str = "128m"
        SANDBOX_TIME_LIMIT_S: int = 10
        SANDBOX_NANO_CPUS: int = 500000000
        ALLOW_UNSAFE_LOCAL_SUBPROCESS: bool = False
        TRUSTED_PROXIES: str = "127.0.0.1,::1,172.16.0.0/12,10.0.0.0/8,192.168.0.0/16"

        # SMTP & Email Settings (Brevo / Sendinblue Relay default)
        SMTP_HOST: str = "smtp-relay.brevo.com"
        SMTP_PORT: int = 587
        SMTP_USER: str = ""
        SMTP_PASSWORD: str = ""
        SMTP_FROM_NAME: str = "Hệ thống Khảo thí Oculide"
        SMTP_FROM_EMAIL: str = ""
        SMTP_TLS: bool = True
        FRONTEND_URL: str = "http://localhost:3000"

        class Config:
            env_file = str(ENV_PATH) if ENV_PATH.exists() else ".env"
            case_sensitive = True
            extra = "allow"
except ImportError:
    from pydantic import BaseModel
    class Settings(BaseModel):
        APP_NAME: str = os.getenv("APP_NAME", "Oculide Core API")
        APP_VERSION: str = os.getenv("APP_VERSION", "1.0.0")
        API_V1_PREFIX: str = os.getenv("API_V1_PREFIX", "/api/v1")
        DEBUG: bool = os.getenv("DEBUG", "True").lower() == "true"

        DATABASE_DRIVER: str = os.getenv("DATABASE_DRIVER", "ODBC Driver 18 for SQL Server")
        DATABASE_SERVER: str = os.getenv("DATABASE_SERVER", "localhost")
        DATABASE_NAME: str = os.getenv("DATABASE_NAME", "ExamSystem")
        DATABASE_USERNAME: str = os.getenv("DATABASE_USERNAME", "sa")
        DATABASE_PASSWORD: str = os.getenv("DATABASE_PASSWORD", "")
        DATABASE_ENCRYPT: str = os.getenv("DATABASE_ENCRYPT", "yes")
        DATABASE_TRUST_SERVER: str = os.getenv("DATABASE_TRUST_SERVER", "yes")
        DATABASE_CONNECTION_TIMEOUT: int = int(os.getenv("DATABASE_CONNECTION_TIMEOUT", "30"))

        JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "")
        JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256")
        JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("JWT_ACCESS_TOKEN_EXPIRE_MINUTES", "45"))

        REDIS_HOST: str = os.getenv("REDIS_HOST", "localhost")
        REDIS_PORT: int = int(os.getenv("REDIS_PORT", "6379"))
        REDIS_PASSWORD: str = os.getenv("REDIS_PASSWORD", "")
        REDIS_DB: int = int(os.getenv("REDIS_DB", "0"))

        LIVEKIT_URL: str = os.getenv("LIVEKIT_URL", "wss://oculide-exam-4eu7af2s.livekit.cloud")
        LIVEKIT_API_KEY: str = os.getenv("LIVEKIT_API_KEY", "")
        LIVEKIT_API_SECRET: str = os.getenv("LIVEKIT_API_SECRET", "")

        CORS_ORIGINS: str = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:3001,http://localhost:5173,https://oculide.id.vn,https://api.oculide.id.vn")
        TRUSTED_HOSTS: str = os.getenv("TRUSTED_HOSTS", "localhost,127.0.0.1,backend,exam-backend,oculide.id.vn,api.oculide.id.vn,*.devtunnels.ms,testserver")

        GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "")
        GOOGLE_CLIENT_SECRET: str = os.getenv("GOOGLE_CLIENT_SECRET", "")
        GITHUB_CLIENT_ID: str = os.getenv("GITHUB_CLIENT_ID", "")
        GITHUB_CLIENT_SECRET: str = os.getenv("GITHUB_CLIENT_SECRET", "")

        SANDBOX_MEM_LIMIT: str = os.getenv("SANDBOX_MEM_LIMIT", "128m")
        SANDBOX_TIME_LIMIT_S: int = int(os.getenv("SANDBOX_TIME_LIMIT_S", "10"))
        SANDBOX_NANO_CPUS: int = int(os.getenv("SANDBOX_NANO_CPUS", "500000000"))
        ALLOW_UNSAFE_LOCAL_SUBPROCESS: bool = os.getenv("ALLOW_UNSAFE_LOCAL_SUBPROCESS", "False").lower() == "true"
        TRUSTED_PROXIES: str = os.getenv("TRUSTED_PROXIES", "127.0.0.1,::1,172.16.0.0/12,10.0.0.0/8,192.168.0.0/16")

        # SMTP & Email Settings (Brevo / Sendinblue Relay default)
        SMTP_HOST: str = os.getenv("SMTP_HOST", "smtp-relay.brevo.com")
        SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
        SMTP_USER: str = os.getenv("SMTP_USER", "")
        SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")
        SMTP_FROM_NAME: str = os.getenv("SMTP_FROM_NAME", "Hệ thống Khảo thí Oculide")
        SMTP_FROM_EMAIL: str = os.getenv("SMTP_FROM_EMAIL", "")
        SMTP_TLS: bool = os.getenv("SMTP_TLS", "True").lower() == "true"
        FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:3000")

settings = Settings()

_REQUIRED_SECRETS = ["JWT_SECRET_KEY", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]
# Chỉ bắt buộc DATABASE_PASSWORD khi dùng SQL Authentication (có DATABASE_USERNAME);
# LocalDB / Windows Authentication (Trusted_Connection=yes) để trống cả username & password.
if str(getattr(settings, "DATABASE_USERNAME", "") or "").strip():
    _REQUIRED_SECRETS.insert(0, "DATABASE_PASSWORD")

_missing = [key for key in _REQUIRED_SECRETS if not str(getattr(settings, key, "") or "").strip()]
if _missing:
    raise RuntimeError(
        f"Thiếu biến môi trường bảo mật bắt buộc: {', '.join(_missing)}. "
        "Vui lòng cấu hình đầy đủ trong backend/.env trước khi khởi động."
    )

def get_cors_origins() -> List[str]:
    return [origin.strip() for origin in settings.CORS_ORIGINS.split(",") if origin.strip()]

def get_trusted_hosts() -> List[str]:
    hosts = [h.strip() for h in settings.TRUSTED_HOSTS.split(",") if h.strip()]
    return hosts or ["localhost", "127.0.0.1"]

def get_db_connection():
    """
    Lấy kết nối từ SQLAlchemy QueuePool trong core.database.
    Giúp tái sử dụng kết nối TCP, giảm độ trễ và triệt tiêu socket exhaustion.
    """
    from core.database import get_db_connection as _get_pooled_conn
    return _get_pooled_conn()
