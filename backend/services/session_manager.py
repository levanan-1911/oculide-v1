import json
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Optional

try:
    import redis as _redis_sync
except ImportError:
    _redis_sync = None

HEARTBEAT_TIMEOUT_SECONDS = 60
REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 3600
SESSIONS_FILE = Path(__file__).resolve().parent.parent / "data" / "active_sessions.json"
_LOCK = threading.Lock()
_REVOKED_JTIS_MEM: Dict[str, float] = {}
_REVOKED_BEFORE_MEM: Dict[str, float] = {}
_REDIS_CLIENT = None
_REDIS_NEXT_RETRY_AT = 0.0
_REDIS_RETRY_COOLDOWN_SEC = 30.0


def _get_redis():
    global _REDIS_CLIENT, _REDIS_NEXT_RETRY_AT
    if _redis_sync is None:
        return None
    if _REDIS_CLIENT is not None:
        return _REDIS_CLIENT
    now = time.monotonic()
    if now < _REDIS_NEXT_RETRY_AT:
        return None
    try:
        from core.config import settings
        client = _redis_sync.Redis(
            host=settings.REDIS_HOST,
            port=settings.REDIS_PORT,
            password=settings.REDIS_PASSWORD if settings.REDIS_PASSWORD else None,
            db=settings.REDIS_DB,
            socket_timeout=0.5,
            socket_connect_timeout=0.5,
            decode_responses=True,
        )
        client.ping()
        _REDIS_CLIENT = client
    except Exception:
        _REDIS_CLIENT = None
        _REDIS_NEXT_RETRY_AT = now + _REDIS_RETRY_COOLDOWN_SEC
    return _REDIS_CLIENT


def parse_device_info(user_agent: str, client_ip: str = "") -> str:
    ua = (user_agent or "").lower()
    browser = "Trình duyệt"
    if "edg/" in ua:
        browser = "Edge"
    elif "chrome/" in ua and "safari/" in ua:
        browser = "Chrome"
    elif "firefox/" in ua:
        browser = "Firefox"
    elif "safari/" in ua:
        browser = "Safari"

    os_name = "Thiết bị"
    if "windows" in ua:
        os_name = "Windows"
    elif "mac os" in ua or "macintosh" in ua:
        os_name = "macOS"
    elif "android" in ua:
        os_name = "Android"
    elif "iphone" in ua or "ipad" in ua:
        os_name = "iOS"
    elif "linux" in ua:
        os_name = "Linux"

    ip_part = f" ({client_ip})" if client_ip else ""
    return f"{browser} / {os_name}{ip_part}"


class SessionManager:
    """Quản lý Strict Single Active Session (First-In-Wins) cho mỗi tài khoản."""

    @classmethod
    def _load_all(cls) -> Dict[str, Dict[str, Any]]:
        SESSIONS_FILE.parent.mkdir(parents=True, exist_ok=True)
        if not SESSIONS_FILE.exists():
            return {}
        try:
            with open(SESSIONS_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    @classmethod
    def _save_all(cls, data: Dict[str, Dict[str, Any]]) -> None:
        SESSIONS_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = SESSIONS_FILE.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, SESSIONS_FILE)

    @classmethod
    def get_session(cls, user_id: int) -> Optional[Dict[str, Any]]:
        r = _get_redis()
        if r is not None:
            try:
                raw = r.get(f"oculide:session:{user_id}")
                if raw:
                    return json.loads(raw)
                return None
            except Exception:
                pass
        with _LOCK:
            data = cls._load_all()
            return data.get(str(user_id))

    @classmethod
    def is_session_alive(cls, session: Optional[Dict[str, Any]]) -> bool:
        if not session or not session.get("activeSessionId"):
            return False
        last_hb = float(session.get("lastHeartbeatAt") or 0)
        return (time.time() - last_hb) < HEARTBEAT_TIMEOUT_SECONDS

    @classmethod
    def is_session_valid(cls, user_id: int, session_id: str) -> bool:
        """Kiểm tra sessionId trong JWT vẫn khớp với phiên đang được phép hoạt động của user."""
        if not session_id:
            return False
        rec = cls.get_session(user_id)
        if not rec:
            return False
        return rec.get("activeSessionId") == session_id

    @classmethod
    def create_session(
        cls,
        user_id: int,
        device_info: str,
        is_locked_in_exam: bool = False,
    ) -> Dict[str, Any]:
        record = {
            "activeSessionId": str(uuid.uuid4()),
            "lastHeartbeatAt": time.time(),
            "deviceInfo": device_info,
            "isLockedInExam": bool(is_locked_in_exam),
        }
        r = _get_redis()
        if r is not None:
            try:
                r.set(f"oculide:session:{user_id}", json.dumps(record), ex=REFRESH_TOKEN_TTL_SECONDS)
                return record
            except Exception:
                pass
        with _LOCK:
            data = cls._load_all()
            data[str(user_id)] = record
            cls._save_all(data)
            return record

    @classmethod
    def touch_heartbeat(
        cls,
        user_id: int,
        session_id: str,
        is_locked_in_exam: Optional[bool] = None,
    ) -> bool:
        if not session_id:
            return False
        r = _get_redis()
        if r is not None:
            try:
                key = f"oculide:session:{user_id}"
                raw = r.get(key)
                if not raw:
                    return False
                record = json.loads(raw)
                if record.get("activeSessionId") != session_id:
                    return False
                record["lastHeartbeatAt"] = time.time()
                if is_locked_in_exam is not None:
                    record["isLockedInExam"] = bool(is_locked_in_exam)
                r.set(key, json.dumps(record), ex=REFRESH_TOKEN_TTL_SECONDS)
                return True
            except Exception:
                pass
        with _LOCK:
            data = cls._load_all()
            record = data.get(str(user_id))
            if not record or record.get("activeSessionId") != session_id:
                return False
            record["lastHeartbeatAt"] = time.time()
            if is_locked_in_exam is not None:
                record["isLockedInExam"] = bool(is_locked_in_exam)
            data[str(user_id)] = record
            cls._save_all(data)
            return True

    @classmethod
    def clear_session(cls, user_id: int) -> None:
        r = _get_redis()
        if r is not None:
            try:
                r.delete(f"oculide:session:{user_id}")
            except Exception:
                pass
        with _LOCK:
            data = cls._load_all()
            if str(user_id) in data:
                del data[str(user_id)]
                cls._save_all(data)

    @classmethod
    def revoke_all_user_tokens(cls, user_id: int) -> None:
        """Thu hồi toàn bộ token đã cấp trước thời điểm hiện tại (khi đổi/reset mật khẩu hoặc khóa)."""
        cls.clear_session(user_id)
        now = time.time()
        r = _get_redis()
        if r is not None:
            try:
                r.set(f"oculide:revoked_before:{user_id}", str(now), ex=REFRESH_TOKEN_TTL_SECONDS)
            except Exception:
                pass
        with _LOCK:
            _REVOKED_BEFORE_MEM[str(user_id)] = now

    @classmethod
    def is_token_issued_before_revocation(cls, user_id: int, iat: Optional[float]) -> bool:
        if iat is None:
            return False
        revoked_at: Optional[float] = None
        r = _get_redis()
        if r is not None:
            try:
                raw = r.get(f"oculide:revoked_before:{user_id}")
                if raw is not None:
                    revoked_at = float(raw)
            except Exception:
                pass
        if revoked_at is None:
            revoked_at = _REVOKED_BEFORE_MEM.get(str(user_id))
        if revoked_at is None:
            return False
        return float(iat) < revoked_at

    @classmethod
    def revoke_jti(cls, jti: Optional[str], ttl_seconds: int = REFRESH_TOKEN_TTL_SECONDS) -> None:
        if not jti:
            return
        r = _get_redis()
        if r is not None:
            try:
                r.set(f"oculide:revoked_jti:{jti}", "1", ex=max(60, int(ttl_seconds)))
                return
            except Exception:
                pass
        with _LOCK:
            now = time.time()
            # Dọn key hết hạn để chống rò rỉ bộ nhớ
            if len(_REVOKED_JTIS_MEM) > 5000:
                expired = [k for k, exp_ts in _REVOKED_JTIS_MEM.items() if exp_ts <= now]
                for k in expired:
                    _REVOKED_JTIS_MEM.pop(k, None)
            _REVOKED_JTIS_MEM[jti] = now + max(60, int(ttl_seconds))

    @classmethod
    def is_jti_revoked(cls, jti: Optional[str]) -> bool:
        if not jti:
            return False
        r = _get_redis()
        if r is not None:
            try:
                if r.exists(f"oculide:revoked_jti:{jti}"):
                    return True
            except Exception:
                pass
        exp_ts = _REVOKED_JTIS_MEM.get(jti)
        if exp_ts is None:
            return False
        if exp_ts <= time.time():
            _REVOKED_JTIS_MEM.pop(jti, None)
            return False
        return True

    @classmethod
    def list_active_sessions(cls) -> Dict[str, Dict[str, Any]]:
        now = time.time()
        result: Dict[str, Dict[str, Any]] = {}
        r = _get_redis()
        if r is not None:
            try:
                for key in r.scan_iter(match="oculide:session:*"):
                    uid = key.split(":")[-1]
                    raw = r.get(key)
                    if not raw:
                        continue
                    rec = json.loads(raw)
                    last_hb = float(rec.get("lastHeartbeatAt") or 0)
                    result[uid] = {
                        **rec,
                        "isOnline": bool(rec.get("activeSessionId")) and (now - last_hb) < HEARTBEAT_TIMEOUT_SECONDS,
                    }
                return result
            except Exception:
                pass
        with _LOCK:
            data = cls._load_all()
            for uid, rec in data.items():
                last_hb = float(rec.get("lastHeartbeatAt") or 0)
                is_online = bool(rec.get("activeSessionId")) and (now - last_hb) < HEARTBEAT_TIMEOUT_SECONDS
                result[uid] = {
                    **rec,
                    "isOnline": is_online,
                }
            return result
