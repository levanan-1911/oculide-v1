import ipaddress
import time
import logging
from collections import defaultdict, deque
from typing import Dict, Optional, Tuple
from fastapi import Request
from fastapi.responses import JSONResponse
from core.config import settings
from core.security import decode_access_token

logger = logging.getLogger("oculide.ratelimit")

SENSITIVE_PATH_LIMITS: Dict[str, Tuple[int, int]] = {
    "/auth/login": (200, 60),
    "/auth/register": (100, 60),
    "/auth/forgot-password": (30, 60),
    "/auth/reset-password": (30, 60),
    "/auth/refresh": (200, 60),
    "/rooms/join": (60, 60),
    "/submissions": (30, 60),
    "/submissions/run": (60, 60),
    "/violations/verify-face": (120, 60),
}
_IP_ONLY_SENSITIVE_PATHS = (
    "/auth/login",
    "/auth/register",
    "/auth/forgot-password",
    "/auth/reset-password",
)
_EXEMPT_GET_SUFFIXES = (
    "/auth/maintenance-status",
    "/system/public-config",
    "/auth/my-ip",
)
GLOBAL_LIMIT: Tuple[int, int] = (600, 60)
MAX_MEMORY_BUCKETS = 10000

_memory_buckets: Dict[str, deque] = defaultdict(deque)


def _normalize_ip(raw_ip: str) -> str:
    """Chuẩn hóa IP và giải nén IPv4-mapped IPv6 (vd ::ffff:172.20.0.2 -> 172.20.0.2)."""
    cleaned = (raw_ip or "").strip()
    if not cleaned:
        return ""
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        return cleaned
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return str(addr)


def is_trusted_proxy(peer_ip: str) -> bool:
    """Kiểm tra peer_ip có nằm trong danh sách IP hoặc CIDR proxy tin cậy không."""
    normalized = _normalize_ip(peer_ip)
    if not normalized:
        return False
    try:
        peer_addr = ipaddress.ip_address(normalized)
        if isinstance(peer_addr, ipaddress.IPv6Address) and peer_addr.ipv4_mapped is not None:
            peer_addr = peer_addr.ipv4_mapped
    except ValueError:
        return False

    for entry in str(getattr(settings, "TRUSTED_PROXIES", "")).split(","):
        token = entry.strip()
        if not token:
            continue
        try:
            if "/" in token:
                net = ipaddress.ip_network(token, strict=False)
                if peer_addr.version == net.version and peer_addr in net:
                    return True
            else:
                addr = ipaddress.ip_address(token)
                if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
                    addr = addr.ipv4_mapped
                if peer_addr == addr:
                    return True
        except ValueError:
            continue
    return False


_is_trusted_proxy = is_trusted_proxy


def _extract_authenticated_user_id(request: Request) -> Optional[int]:
    """Trích xuất user_id từ access token (header hoặc cookie) để tách bucket rate-limit theo từng người dùng."""
    auth_header = request.headers.get("authorization") or ""
    raw_token = ""
    if auth_header.lower().startswith("bearer "):
        raw_token = auth_header[7:].strip()
    if not raw_token:
        raw_token = (request.cookies.get("oculide_token") or "").strip()
    if not raw_token:
        return None

    payload = decode_access_token(raw_token)
    if not payload or payload.get("token_type") == "refresh":
        return None
    raw_uid = payload.get("user_id") or payload.get("sub")
    try:
        return int(raw_uid)
    except (TypeError, ValueError):
        return None


def _is_valid_ip(val: str) -> bool:
    try:
        ipaddress.ip_address(val)
        return True
    except ValueError:
        return False


def _extract_ip(request: Request) -> str:
    peer_ip = _normalize_ip(request.client.host if request.client and request.client.host else "")
    if is_trusted_proxy(peer_ip):
        for header_name in ("cf-connecting-ip", "true-client-ip", "x-forwarded-for", "x-real-ip"):
            val = request.headers.get(header_name)
            if val and val.strip():
                cand = _normalize_ip(val.split(",")[0].strip())
                if _is_valid_ip(cand):
                    return cand
    if peer_ip:
        return peer_ip
    return "unknown"


def _match_limit(path: str) -> Tuple[str, int, int]:
    for suffix, (max_req, window_s) in SENSITIVE_PATH_LIMITS.items():
        if path.endswith(suffix):
            return f"sensitive:{suffix}", max_req, window_s
    return "global", GLOBAL_LIMIT[0], GLOBAL_LIMIT[1]


def _check_memory_limit_with_retry(key: str, max_req: int, window_s: int) -> Tuple[bool, int]:
    now = time.monotonic()
    cutoff = now - window_s
    if len(_memory_buckets) > MAX_MEMORY_BUCKETS:
        stale = [k for k, dq in _memory_buckets.items() if not dq or dq[-1] < cutoff]
        for k in stale:
            _memory_buckets.pop(k, None)
    q = _memory_buckets[key]
    while q and q[0] < cutoff:
        q.popleft()
    if len(q) >= max_req:
        retry_after = max(1, int(window_s - (now - q[0])) + 1)
        return False, retry_after
    q.append(now)
    return True, 0


def _check_memory_limit(key: str, max_req: int, window_s: int) -> bool:
    allowed, _ = _check_memory_limit_with_retry(key, max_req, window_s)
    return allowed


async def rate_limit_middleware(request: Request, call_next):
    path = request.url.path
    if (
        request.method == "OPTIONS"
        or path.startswith("/health")
        or path.startswith("/api/health")
        or path in ("/docs", "/redoc", "/openapi.json")
        or (request.method == "GET" and any(path.endswith(suffix) for suffix in _EXEMPT_GET_SUFFIXES))
    ):
        return await call_next(request)

    bucket_name, max_req, window_s = _match_limit(path)
    client_ip = _extract_ip(request)
    if not any(path.endswith(p) for p in _IP_ONLY_SENSITIVE_PATHS):
        uid = _extract_authenticated_user_id(request)
        identity = f"u:{uid}" if uid is not None else client_ip
    else:
        identity = client_ip
    rate_key = f"rl:{bucket_name}:{identity}"

    allowed = True
    retry_after = window_s
    redis_client = getattr(request.app.state, "redis_client", None)
    if redis_client is not None:
        try:
            count = await redis_client.incr(rate_key)
            if count == 1:
                await redis_client.expire(rate_key, window_s)
            if count > max_req:
                allowed = False
                ttl = await redis_client.ttl(rate_key)
                if ttl is None or ttl < 0:
                    await redis_client.expire(rate_key, window_s)
                    retry_after = window_s
                else:
                    retry_after = max(1, int(ttl))
        except Exception:
            allowed, retry_after = _check_memory_limit_with_retry(rate_key, max_req, window_s)
    else:
        allowed, retry_after = _check_memory_limit_with_retry(rate_key, max_req, window_s)

    if not allowed:
        logger.warning("Rate limit exceeded: key=%s limit=%s/%ss retry_after=%ss", rate_key, max_req, window_s, retry_after)
        if path.endswith("/auth/login"):
            message = f"Hệ thống đang nhận quá nhiều yêu cầu đăng nhập cùng lúc. Vui lòng đợi {retry_after} giây rồi thử lại."
        else:
            message = f"Bạn đang thao tác quá nhanh. Vui lòng đợi {retry_after} giây rồi thử lại."
        return JSONResponse(
            status_code=429,
            headers={"Retry-After": str(retry_after)},
            content={
                "success": False,
                "errorCode": "RATE_LIMIT_EXCEEDED",
                "message": message,
                "detail": "Too Many Requests",
                "retry_after_seconds": retry_after,
            },
        )

    return await call_next(request)
