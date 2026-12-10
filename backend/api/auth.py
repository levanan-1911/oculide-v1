from fastapi import APIRouter, HTTPException, Depends, status, Header, BackgroundTasks, Request
from pydantic import BaseModel
from typing import Dict, Any, Optional
from datetime import datetime, timedelta
import base64
import ipaddress
import logging
import os
import secrets
import uuid

from schemas.auth import (
    UserRegisterRequest, LoginRequest, UserResponse, TokenResponse,
    JoinRoomRequest, UserProfileUpdateRequest, ChangePasswordRequest,
    RefreshTokenRequest, ForgotPasswordRequest, ForgotPasswordResponse,
    ResetPasswordRequest
)
from core.security import (
    create_access_token, create_refresh_token, decode_access_token, 
    verify_password
)
from services.email_service import EmailService
from core.permissions import get_current_user
from database.user_db import (
    get_user_by_username, get_user_by_email, get_user_by_id,
    create_user, update_last_login, update_user_profile, change_user_password,
    create_password_reset_token, verify_password_reset_token, mark_password_reset_token_used
)
from database.system_log_db import create_system_log
from core.config import settings

router = APIRouter()
logger = logging.getLogger(__name__)

def _is_valid_ip_str(value: Optional[str]) -> bool:
    if not value:
        return False
    try:
        ipaddress.ip_address(value.strip())
        return True
    except ValueError:
        return False


def _is_trusted_proxy_peer(request: Request) -> bool:
    from core.rate_limit import is_trusted_proxy

    peer = (request.client.host if request.client and request.client.host else "").strip()
    if peer in ("127.0.0.1", "::1", "localhost", "testclient"):
        return True
    return is_trusted_proxy(peer)


def extract_client_ip(request: Request) -> str:
    """
    Bóc tách địa chỉ IP client an toàn (chỉ tin cậy header proxy khi peer nằm trong TRUSTED_PROXIES
    và luôn xác thực định dạng IPv4/IPv6 để chống giả mạo IP / Log Injection).
    """
    if _is_trusted_proxy_peer(request):
        # Chỉ tin cậy các header chuẩn do reverse proxy / CDN gắn (không tin x-client-public-ip do client tự gửi)
        for hdr in ("cf-connecting-ip", "true-client-ip", "x-real-ip"):
            raw = request.headers.get(hdr)
            if raw and _is_valid_ip_str(raw.strip()):
                return raw.strip()

        forwarded_for = request.headers.get("x-forwarded-for")
        if forwarded_for and forwarded_for.strip():
            ips = [i.strip() for i in forwarded_for.split(",") if _is_valid_ip_str(i.strip())]
            for cand in ips:
                if cand.lower() not in ("127.0.0.1", "::1", "0.0.0.0"):
                    return cand
            if ips:
                return ips[0]

    # 2. Socket Host trực tiếp
    if request.client and request.client.host:
        host = request.client.host.strip()
        if _is_valid_ip_str(host) and host.lower() not in ("127.0.0.1", "::1"):
            return host

    # 3. Fallback local loopback
    try:
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.1)
        s.connect(('8.8.8.8', 80))
        real_local_ip = s.getsockname()[0]
        s.close()
        if _is_valid_ip_str(real_local_ip) and real_local_ip != "127.0.0.1":
            return real_local_ip
    except Exception:
        pass

    return "127.0.0.1"

@router.post("/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def register(
    user_data: UserRegisterRequest,
    background_tasks: BackgroundTasks,
    request: Request
):
    """Đăng ký tài khoản người dùng mới (Instructor / Student) và tự động gửi email thông báo"""
    clean_email = user_data.email.strip().lower()
    username = (user_data.username or clean_email.split("@")[0]).strip().lower()

    # Kiểm tra ràng buộc tên miền trường theo Cấu hình Hệ thống & Nhật ký
    from services.system_settings_manager import SystemSettingsManager, is_email_domain_allowed
    sys_settings = SystemSettingsManager.get_settings()
    allowed_setting = (sys_settings.allowed_email_domain or "").strip()
    if allowed_setting:
        if not is_email_domain_allowed(clean_email, allowed_setting):
            try:
                from database.system_log_db import create_system_log
                client_ip = extract_client_ip(request)
                create_system_log(
                    log_level="warning",
                    module="AUTH_REGISTER",
                    message=f"Từ chối đăng ký tài khoản với email '{clean_email}': Tên miền không thuộc cấu hình hệ thống cho phép ({allowed_setting})",
                    ip_address=client_ip,
                    extra_data={
                        "attempted_email": clean_email,
                        "username": username,
                        "allowed_domain": allowed_setting
                    }
                )
            except Exception:
                pass
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Hệ thống chỉ chấp nhận đăng ký tài khoản bằng email thuộc tên miền do Quản trị viên cấu hình '{allowed_setting}'"
            )

    if get_user_by_username(username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Tên người dùng (username) '{username}' đã được sử dụng"
        )
    if get_user_by_email(clean_email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email đã được đăng ký trên hệ thống"
        )
    
    # Ép cứng vai trò 'student' ở phía máy chủ để chặn leo thang đặc quyền khi tự đăng ký công khai
    new_user = create_user(
        username=username,
        password=user_data.password,
        email=clean_email,
        full_name=user_data.full_name,
        role="student",
        student_id=user_data.student_id
    )

    # Tự động gửi email xác nhận tạo tài khoản thành công (không gửi mật khẩu thô qua email)
    background_tasks.add_task(
        EmailService.send_account_credentials_email,
        to_email=new_user["email"],
        username=new_user["username"],
        raw_password="(Đã ẩn vì lý do bảo mật — sử dụng mật khẩu bạn đã thiết lập)",
        full_name=new_user["full_name"],
        role=new_user["role"],
        ma_dinh_danh=new_user.get("student_id") or new_user.get("ma_dinh_danh")
    )

    return new_user

@router.get("/my-ip")
async def get_my_ip(request: Request):
    """Lấy địa chỉ IP hiện tại của client kết nối tới hệ thống (đã bóc tách qua proxy/header)"""
    client_ip = extract_client_ip(request)
    return {"ip": client_ip}

# Bộ đếm theo dõi các lần đăng nhập sai để phát hiện bất thường (Brute-force / Dò mật khẩu)
_FAILED_LOGIN_TRACKER: Dict[str, Dict[str, Any]] = {}
FAILED_WINDOW_SECONDS = 900  # 15 phút
FAILED_THRESHOLD = 3         # Ghi log cảnh báo khi sai liên tiếp từ lần thứ 3 trở lên
MAX_FAILED_ATTEMPTS = 5      # Khóa tài khoản vĩnh viễn/tạm khóa khi sai từ 5 lần trở lên

@router.post("/login", response_model=TokenResponse)
async def login(credentials: LoginRequest, request: Request):
    """Đăng nhập hệ thống bằng username/email và password nhận cặp Access + Refresh JWT token"""
    from database.user_db import (
        get_user_lockout_state,
        record_failed_login_attempt,
        reset_user_lockout,
    )

    identifier = credentials.username.strip()
    client_ip = extract_client_ip(request)
    track_key = f"{identifier.lower()}_{client_ip}"
    now = datetime.now()

    user = get_user_by_username(identifier) or get_user_by_email(identifier)

    # 1. Kiểm tra tài khoản bị Admin vô hiệu hóa (khóa vĩnh viễn)
    if user and not user.get("is_active", True):
        try:
            create_system_log(
                log_level="warning",
                module="Từ chối đăng nhập",
                message=f"Tài khoản '{user['username']}' bị vô hiệu hóa cố gắng đăng nhập",
                user_id=user["user_id"],
                ip_address=client_ip,
            )
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ACCOUNT_PERMANENTLY_LOCKED",
                "message": "Tài khoản của bạn đã bị khóa vĩnh viễn. Vui lòng liên hệ qua email oculide.system@gmail.com để được hỗ trợ mở khóa.",
            },
        )

    # 2. Kiểm tra khóa tạm thời (Temporary Account Lockout)
    if user:
        lock_state = get_user_lockout_state(user["user_id"])
        locked_until = lock_state.get("locked_until")
        if locked_until and locked_until > now:
            remaining_seconds = max(1, int((locked_until - now).total_seconds()))
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail={
                    "code": "ACCOUNT_TEMP_LOCKED",
                    "retry_after_seconds": remaining_seconds,
                    "remaining_seconds": remaining_seconds,
                    "locked_until": locked_until.isoformat(),
                    "message": "Tài khoản tạm khóa 5 phút do nhập sai mật khẩu quá số lần quy định.",
                },
            )

    is_password_valid = verify_password(credentials.password, user["password_hash"]) if user else False

    # 3. Trường hợp sai tài khoản hoặc sai mật khẩu (KHÔNG set is_active = False)
    if not user or not is_password_valid:
        if len(_FAILED_LOGIN_TRACKER) > 5000:
            stale_keys = [
                k for k, v in _FAILED_LOGIN_TRACKER.items()
                if (now - v["last_failed"]).total_seconds() > FAILED_WINDOW_SECONDS
            ]
            for k in stale_keys:
                _FAILED_LOGIN_TRACKER.pop(k, None)
        info = _FAILED_LOGIN_TRACKER.get(track_key)
        if not info or (now - info["last_failed"]).total_seconds() > FAILED_WINDOW_SECONDS:
            info = {"count": 1, "last_failed": now}
        else:
            info["count"] += 1
            info["last_failed"] = now
        _FAILED_LOGIN_TRACKER[track_key] = info

        if user:
            lock_res = record_failed_login_attempt(user["user_id"])
            attempts = lock_res["failed_login_attempts"]
            lock_minutes = lock_res["lock_minutes"]
            locked_until = lock_res["locked_until"]

            if lock_minutes > 0 and locked_until is not None:
                remaining_seconds = lock_minutes * 60
                try:
                    create_system_log(
                        log_level="warning",
                        module="Bảo mật / Tạm khóa tài khoản",
                        message=(
                            f"Tài khoản '{user['username']}' bị TẠM KHÓA {lock_minutes} phút "
                            f"do nhập sai mật khẩu {attempts} lần từ IP {client_ip}"
                        ),
                        user_id=user["user_id"],
                        ip_address=client_ip,
                        extra_data={
                            "attempt_count": attempts,
                            "lock_minutes": lock_minutes,
                            "identifier": identifier,
                            "ip": client_ip,
                            "temporary_locked": True,
                        },
                    )
                except Exception:
                    pass
                raise HTTPException(
                    status_code=status.HTTP_423_LOCKED,
                    detail={
                        "code": "ACCOUNT_TEMP_LOCKED",
                        "retry_after_seconds": remaining_seconds,
                        "remaining_seconds": remaining_seconds,
                        "locked_until": locked_until.isoformat(),
                        "lock_minutes": lock_minutes,
                        "message": f"Tài khoản tạm khóa {lock_minutes} phút do nhập sai mật khẩu quá số lần quy định.",
                    },
                )

            attempts_in_cycle = attempts % MAX_FAILED_ATTEMPTS
            remaining_tries = MAX_FAILED_ATTEMPTS - attempts_in_cycle
            next_lock_min = 15 if attempts >= MAX_FAILED_ATTEMPTS else 5
            try:
                create_system_log(
                    log_level="warning",
                    module="AUTH_LOGIN_FAILED",
                    message=f"Tài khoản '{identifier}' nhập sai mật khẩu (lần {attempts}) từ IP {client_ip}",
                    user_id=user["user_id"],
                    ip_address=client_ip,
                    extra_data={"attempt_count": attempts, "identifier": identifier, "ip": client_ip},
                )
            except Exception:
                pass
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Sai mật khẩu. Bạn còn {remaining_tries} lần thử trước khi tài khoản tạm khóa {next_lock_min} phút.",
            )

        # Không tìm thấy user
        try:
            create_system_log(
                log_level="warning",
                module="AUTH_LOGIN_FAILED",
                message=f"Tài khoản '{identifier}' đăng nhập thất bại (không tồn tại) từ IP {client_ip}",
                user_id=None,
                ip_address=client_ip,
                extra_data={"attempt_count": info["count"], "identifier": identifier, "ip": client_ip},
            )
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tên đăng nhập hoặc mật khẩu không chính xác",
        )

    # 4. Đăng nhập thành công -> Reset bộ đếm sai và xóa locked_until
    _FAILED_LOGIN_TRACKER.pop(track_key, None)
    reset_user_lockout(user["user_id"])

    # 3. Kiểm tra chế độ bảo trì hệ thống (Maintenance Mode)
    from services.system_settings_manager import SystemSettingsManager
    sys_settings = SystemSettingsManager.get_settings()
    user_role = (user.get("role") or "").lower()
    if sys_settings.maintenance_mode and user_role != "admin":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sys_settings.maintenance_message or "Hệ thống đang được bảo trì định kỳ bởi Trung tâm CNTT. Vui lòng quay lại sau ít phút."
        )

    # 4. Kiểm tra Strict Single Active Session (First-In-Wins)
    from services.session_manager import SessionManager, parse_device_info
    existing_session = SessionManager.get_session(user["user_id"])
    if SessionManager.is_session_alive(existing_session):
        device_label = existing_session.get("deviceInfo") or "thiết bị khác"
        try:
            from database.system_log_db import queue_system_log
            queue_system_log(
                log_level="warn",
                module="AUTH_LOGIN",
                message=f"Từ chối đăng nhập từ IP {client_ip}: tài khoản đang hoạt động trên {device_label}",
                user_id=user["user_id"],
                ip_address=client_ip,
                user_agent=request.headers.get("user-agent", ""),
                extra_data={
                    "eventCode": "AUTH_LOGIN_FAILED",
                    "actionLabel": "Đăng nhập bị chặn (Trùng phiên)",
                    "category": "AUTH",
                    "status": "FAILED",
                    "errorCode": "SESSION_LOCKED_BY_OTHER_DEVICE",
                    "reason": f"Đang hoạt động trên {device_label}",
                    "sessionId": existing_session.get("activeSessionId"),
                },
            )
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Tài khoản này đang hoạt động trên một thiết bị khác ({device_label}). Vui lòng đăng xuất ở thiết bị cũ hoặc liên hệ Giám thị/Admin để mở khóa phiên."
        )

    device_info = parse_device_info(request.headers.get("user-agent", ""), client_ip)
    new_session = SessionManager.create_session(user["user_id"], device_info=device_info)

    # 5. Phân loại IP mới để đánh dấu mức độ, không dùng điều kiện này để bỏ log đăng nhập thành công.
    is_unfamiliar_ip = False
    if client_ip not in ("127.0.0.1", "localhost", "::1", "testclient"):
        if user.get("last_login"):
            try:
                from core.database import get_db_cursor
                with get_db_cursor() as cursor:
                    # Kiểm tra xem IP này đã từng xuất hiện trong SystemAuditLogs của user trong 30 ngày qua hay chưa
                    cursor.execute("""
                        SELECT COUNT(*) 
                        FROM SystemAuditLogs 
                        WHERE user_id = ? 
                          AND ip_address = ? 
                          AND created_at >= DATEADD(day, -30, GETDATE())
                    """, (user["user_id"], client_ip))
                    seen_count = cursor.fetchone()[0] or 0
                    if seen_count == 0:
                        is_unfamiliar_ip = True
            except Exception:
                logger.exception(
                    "Could not determine whether login IP is new for user_id=%s",
                    user["user_id"],
                )

    try:
        from database.system_log_db import queue_system_log
        queue_system_log(
            log_level="warn" if is_unfamiliar_ip else "info",
            module="AUTH_LOGIN",
            message=f"Tài khoản {user['username']} đăng nhập thành công từ IP {client_ip}",
            user_id=user["user_id"],
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            extra_data={
                "eventCode": "AUTH_LOGIN_SUCCESS",
                "actionLabel": "Đăng nhập thành công",
                "category": "AUTH",
                "status": "SUCCESS",
                "sessionId": new_session["activeSessionId"],
                "is_new_ip": is_unfamiliar_ip,
                "ip": client_ip,
                "username": user["username"],
                "role": user["role"],
            },
        )
    except Exception:
        logger.exception(
            "Could not write successful login audit for user_id=%s",
            user["user_id"],
        )

    update_last_login(user["user_id"], client_ip=client_ip)
    user["last_login_ip"] = client_ip
    
    token_data = {
        "sub": str(user["user_id"]),
        "user_id": user["user_id"],
        "username": user["username"],
        "role": user["role"],
        "email": user["email"],
        "full_name": user["full_name"],
        "must_change_password": user.get("must_change_password", False),
        "sessionId": new_session["activeSessionId"],
    }
    access_token = create_access_token(token_data)
    refresh_token = create_refresh_token(token_data)
    
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "user": user
    }

@router.post("/refresh", response_model=TokenResponse)
async def refresh_access_token(refresh_req: RefreshTokenRequest):
    """Làm mới Access Token bằng Refresh Token có kiểm tra thu hồi & xoay vòng (Rotation)"""
    from services.session_manager import SessionManager
    from services.system_settings_manager import SystemSettingsManager

    payload = decode_access_token(refresh_req.refresh_token)
    if not payload or payload.get("token_type") != "refresh":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token không hợp lệ hoặc đã hết hạn"
        )

    old_jti = payload.get("jti")
    if SessionManager.is_jti_revoked(old_jti):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token đã được sử dụng hoặc bị thu hồi"
        )

    user_id = payload.get("user_id")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token không hợp lệ")
    uid = int(user_id)

    if SessionManager.is_token_issued_before_revocation(uid, payload.get("iat")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token đã hết hiệu lực do thay đổi bảo mật tài khoản"
        )

    session_id = payload.get("sessionId")
    if session_id and not SessionManager.is_session_valid(uid, str(session_id)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên làm việc đã đăng xuất hoặc bị thu hồi"
        )

    user = get_user_by_id(uid)
    if not user or not user.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản không tồn tại hoặc đã bị khóa"
        )

    sys_settings = SystemSettingsManager.get_settings()
    if sys_settings.maintenance_mode and (user.get("role") or "").lower() != "admin":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "MAINTENANCE_MODE",
                "message": sys_settings.maintenance_message or "Hệ thống đang được bảo trì định kỳ.",
            },
        )

    # Thu hồi ngay refresh token cũ (Rotation) để chống tái sử dụng
    SessionManager.revoke_jti(old_jti)

    token_data = {
        "sub": str(user["user_id"]),
        "user_id": user["user_id"],
        "username": user["username"],
        "role": user["role"],
        "email": user["email"],
        "full_name": user["full_name"],
        "must_change_password": user.get("must_change_password", False),
        "sessionId": session_id,
    }
    new_access_token = create_access_token(token_data)
    new_refresh_token = create_refresh_token(token_data)
    
    return {
        "access_token": new_access_token,
        "refresh_token": new_refresh_token,
        "token_type": "bearer",
        "user": user
    }

@router.get("/me", response_model=UserResponse)
async def get_my_profile(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Lấy thông tin tài khoản hiện tại"""
    user = get_user_by_id(current_user["user_id"])
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy người dùng")
    return user

@router.post("/forgot-password", response_model=ForgotPasswordResponse)
async def forgot_password(
    request_data: ForgotPasswordRequest,
    background_tasks: BackgroundTasks
):
    """Yêu cầu khôi phục mật khẩu qua Email (trả phản hồi đồng nhất chống Account Enumeration)"""
    email = request_data.email.strip().lower()
    user = get_user_by_email(email)
    if user and user.get("is_active", True):
        reset_token = secrets.token_urlsafe(32)
        create_password_reset_token(user["user_id"], reset_token, expires_minutes=15)

        background_tasks.add_task(
            EmailService.send_password_reset_email,
            to_email=user["email"],
            reset_token=reset_token,
            full_name=user.get("full_name") or user["username"]
        )

    return {
        "message": f"Nếu email {email} đã được đăng ký và đang hoạt động, liên kết khôi phục mật khẩu đã được gửi.",
        "reset_link": None,
        "token": None
    }

@router.post("/reset-password")
async def reset_password(request_data: ResetPasswordRequest):
    """Đặt lại mật khẩu bằng Token từ email khôi phục và thu hồi toàn bộ phiên cũ"""
    from services.session_manager import SessionManager

    user_id = verify_password_reset_token(request_data.token)
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Liên kết xác thực không hợp lệ hoặc đã hết hạn (tối đa 15 phút)."
        )
    
    change_user_password(user_id, request_data.new_password)
    mark_password_reset_token_used(request_data.token)
    SessionManager.revoke_all_user_tokens(int(user_id))
    
    try:
        user = get_user_by_id(user_id)
        u_name = user.get("username") if user else f"ID {user_id}"
        create_system_log(
            log_level="info",
            module="Đặt lại mật khẩu",
            message=f"Đặt lại mật khẩu thành công qua email xác thực cho tài khoản '{u_name}'",
            user_id=user_id
        )
    except Exception:
        pass
    
    return {"message": "Mật khẩu của bạn đã được cập nhật thành công. Vui lòng đăng nhập lại."}

@router.put("/profile", response_model=UserResponse)
async def update_profile(
    profile_data: UserProfileUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Cập nhật thông tin tài khoản cá nhân (kiểm tra tên miền/trùng email, URL avatar và không cho SV tự sửa MSSV)"""
    from services.system_settings_manager import SystemSettingsManager, is_email_domain_allowed

    clean_email = None
    if profile_data.email is not None:
        clean_email = profile_data.email.strip().lower()
        sys_settings = SystemSettingsManager.get_settings()
        allowed_setting = (sys_settings.allowed_email_domain or "").strip()
        if allowed_setting and not is_email_domain_allowed(clean_email, allowed_setting):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Email phải thuộc tên miền được hệ thống cho phép ({allowed_setting})"
            )
        existing_email_owner = get_user_by_email(clean_email)
        if existing_email_owner and existing_email_owner.get("user_id") != current_user["user_id"]:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email này đã được sử dụng")

    safe_avatar_url = profile_data.avatar_url
    if safe_avatar_url is not None and safe_avatar_url.strip():
        av = safe_avatar_url.strip()
        if not (av.startswith("https://") or av.startswith("/uploads/") or av.startswith("/")):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Đường dẫn avatar không hợp lệ")
        if av.startswith("//"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Đường dẫn avatar không hợp lệ")
        safe_avatar_url = av

    # Sinh viên không được tự thay đổi mã số sinh viên (identifier_code)
    safe_student_id = profile_data.student_id if current_user.get("role") == "admin" else None

    updated = update_user_profile(
        user_id=current_user["user_id"],
        full_name=profile_data.full_name,
        email=clean_email,
        student_id=safe_student_id,
        department=profile_data.department,
        academic_rank=profile_data.academic_rank,
        phone_number=profile_data.phone_number,
        avatar_url=safe_avatar_url
    )
    return updated

@router.put("/change-password")
async def change_password(
    password_data: ChangePasswordRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Đổi mật khẩu người dùng và thu hồi toàn bộ phiên cũ"""
    from services.session_manager import SessionManager

    user = get_user_by_id(current_user["user_id"])
    if not user or not verify_password(password_data.current_password, user["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu hiện tại không chính xác"
        )
    change_user_password(current_user["user_id"], password_data.new_password)
    SessionManager.revoke_all_user_tokens(int(current_user["user_id"]))
    
    try:
        create_system_log(
            log_level="info",
            module="Đổi mật khẩu",
            message=f"Người dùng '{user.get('username')}' ({user.get('full_name')}) đã đổi mật khẩu thành công",
            user_id=current_user["user_id"]
        )
    except Exception:
        pass
        
    return {"message": "Đổi mật khẩu thành công"}


@router.get("/maintenance-status")
async def get_maintenance_status():
    """Trạng thái bảo trì công khai để các phiên đang mở tự động đăng xuất hoặc cảnh báo trước 5 phút."""
    from datetime import datetime, timedelta
    from services.system_settings_manager import SystemSettingsManager
    sys_settings = SystemSettingsManager.get_settings()

    upcoming_maintenance = False
    minutes_remaining = None
    start_time_str = (sys_settings.maintenance_schedule_time or sys_settings.backup_time or "02:00").strip()

    if not sys_settings.maintenance_mode and sys_settings.maintenance_on_backup_schedule:
        try:
            hh, mm = [int(x) for x in start_time_str.split(":")[:2]]
            now = datetime.now()
            scheduled_dt = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
            if scheduled_dt < now:
                scheduled_dt += timedelta(days=1)
            diff_seconds = (scheduled_dt - now).total_seconds()
            if 0 < diff_seconds <= 300:
                upcoming_maintenance = True
                minutes_remaining = max(1, int((diff_seconds + 59) // 60))
        except Exception:
            pass

    return {
        "maintenance_mode": bool(sys_settings.maintenance_mode),
        "maintenance_message": sys_settings.maintenance_message or "",
        "maintenance_ends_at": sys_settings.maintenance_ends_at,
        "maintenance_duration_minutes": sys_settings.maintenance_duration_minutes,
        "upcoming_maintenance": upcoming_maintenance,
        "minutes_remaining": minutes_remaining,
        "maintenance_start_time": start_time_str,
    }


@router.post("/heartbeat")
async def session_heartbeat(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Duy trì phiên làm việc duy nhất (mỗi 20 giây) và phát hiện phiên bị mở khóa."""
    from services.session_manager import SessionManager

    auth_header = request.headers.get("authorization") or ""
    token = auth_header.replace("Bearer ", "").strip()
    payload = decode_access_token(token) if token else None
    session_id = (payload or {}).get("sessionId")

    if session_id:
        ok = SessionManager.touch_heartbeat(current_user["user_id"], session_id)
        if not ok:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={
                    "code": "SESSION_REVOKED",
                    "message": "Phiên làm việc đã được mở khóa hoặc kết thúc bởi Quản trị viên / Giám thị.",
                },
            )

    return {"status": "ok", "activeSessionId": session_id}


class AvatarUploadRequest(BaseModel):
    avatar_data: str


@router.post("/avatar")
async def upload_my_avatar(
    payload: AvatarUploadRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Tải lên ảnh đại diện thật (Base64 JPEG/PNG/WEBP <= 2MB), lưu vào uploads/avatars/ và cập nhật Users.avatar_url."""
    max_bytes = 2 * 1024 * 1024
    raw_str = (payload.avatar_data or "").strip()
    if not raw_str.startswith("data:image/") or "," not in raw_str:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dữ liệu ảnh đại diện phải là định dạng data URL hợp lệ (JPG/PNG/WEBP).",
        )
    b64_part = raw_str.split(",", 1)[1]
    if not b64_part or len(b64_part) > int(max_bytes * 1.4):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ảnh đại diện phải có dung lượng tối đa 2 MB.",
        )
    try:
        raw = base64.b64decode(b64_part, validate=True)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dữ liệu Base64 ảnh đại diện không hợp lệ.",
        )
    if not raw or len(raw) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ảnh đại diện phải có dung lượng từ 1 byte đến tối đa 2 MB.",
        )

    ext = None
    if raw.startswith(b"\xff\xd8\xff"):
        ext = "jpg"
    elif raw.startswith(b"\x89PNG\r\n\x1a\n"):
        ext = "png"
    elif len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        ext = "webp"

    if not ext:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chỉ chấp nhận tệp ảnh hợp lệ định dạng JPG, PNG hoặc WEBP.",
        )

    backend_dir = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    uploads_root = os.getenv("UPLOADS_DIR") or os.path.join(backend_dir, "uploads")
    avatar_dir = os.path.join(uploads_root, "avatars")
    os.makedirs(avatar_dir, exist_ok=True)

    uid = int(current_user["user_id"])
    filename = f"avatar_u{uid}_{uuid.uuid4().hex}.{ext}"
    file_path = os.path.join(avatar_dir, filename)
    with open(file_path, "wb") as f:
        f.write(raw)

    avatar_url = f"/uploads/avatars/{filename}"
    updated = update_user_profile(uid, avatar_url=avatar_url)
    return {
        "avatar_url": avatar_url,
        "user": updated or get_user_by_id(uid),
    }


@router.post("/logout")
async def logout_session(request: Request):
    """Đăng xuất chủ động, thu hồi JTI và giải phóng activeSessionId khi khớp phiên hiện tại."""
    from services.session_manager import SessionManager

    auth_header = request.headers.get("authorization") or ""
    token = auth_header.replace("Bearer ", "").strip()
    payload = decode_access_token(token) if token else None
    if payload and payload.get("user_id") and payload.get("token_type") == "access":
        uid = int(payload["user_id"])
        token_sid = payload.get("sessionId")
        if token_sid is None or SessionManager.is_session_valid(uid, str(token_sid)):
            SessionManager.clear_session(uid)
        SessionManager.revoke_jti(payload.get("jti"))

    return {"message": "Đã đăng xuất và giải phóng phiên làm việc."}

