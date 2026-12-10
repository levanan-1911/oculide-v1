from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from starlette.concurrency import run_in_threadpool
from typing import List, Dict, Any, Callable, Optional
from core.security import decode_access_token

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=False)


def _fetch_auth_user_by_id(uid: int) -> Dict[str, Any] | None:
    import database.user_db as user_db

    # Dùng query nhẹ không quét SystemAuditLogs; giữ tương thích nếu test monkeypatch get_user_by_id
    if getattr(user_db.get_user_by_id, "__module__", "") == "database.user_db":
        return user_db.get_auth_user_by_id(uid)
    return user_db.get_user_by_id(uid)


async def get_current_user(token: str = Depends(oauth2_scheme)) -> Dict[str, Any]:
    """Dependency trích xuất và xác thực người dùng hiện tại từ JWT + đối chiếu trạng thái thực tế trong CSDL."""
    if token:
        payload = decode_access_token(token)
        # Không cho phép dùng Refresh Token (dài hạn 7 ngày) thay cho Access Token, và bắt buộc có role claim
        if payload and payload.get("token_type") != "refresh" and payload.get("role"):
            raw_id = payload.get("user_id") or payload.get("sub")
            uid = None
            if raw_id is not None:
                try:
                    uid = int(raw_id)
                except (ValueError, TypeError):
                    from database.user_db import get_user_by_username
                    u = await run_in_threadpool(get_user_by_username, str(raw_id))
                    if u:
                        uid = u["user_id"]

            if uid is not None:
                from services.session_manager import SessionManager

                # Chặn token đã bị thu hồi theo jti hoặc sau đổi/đặt lại mật khẩu
                if SessionManager.is_jti_revoked(payload.get("jti")):
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Phiên đăng nhập đã bị thu hồi",
                        headers={"WWW-Authenticate": "Bearer"},
                    )
                if SessionManager.is_token_issued_before_revocation(uid, payload.get("iat")):
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Phiên đăng nhập đã hết hiệu lực do thay đổi bảo mật tài khoản",
                        headers={"WWW-Authenticate": "Bearer"},
                    )
                session_id = payload.get("sessionId")
                if session_id and not SessionManager.is_session_valid(uid, str(session_id)):
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail={
                            "code": "SESSION_REVOKED",
                            "message": "Phiên làm việc đã đăng xuất hoặc bị thu hồi.",
                        },
                        headers={"WWW-Authenticate": "Bearer"},
                    )

                db_user = await run_in_threadpool(_fetch_auth_user_by_id, uid)
                if not db_user:
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Tài khoản không tồn tại hoặc đã bị xóa",
                        headers={"WWW-Authenticate": "Bearer"},
                    )
                if not db_user.get("is_active", True):
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Tài khoản đã bị khóa",
                        headers={"WWW-Authenticate": "Bearer"},
                    )

                role = (db_user.get("role") or "").lower()
                if role:
                    from services.system_settings_manager import SystemSettingsManager
                    sys_settings = SystemSettingsManager.get_settings()
                    if sys_settings.maintenance_mode and role != "admin":
                        raise HTTPException(
                            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail={
                                "code": "MAINTENANCE_MODE",
                                "message": sys_settings.maintenance_message
                                or "Hệ thống đang được bảo trì định kỳ bởi Trung tâm CNTT. Vui lòng quay lại sau ít phút.",
                            },
                        )
                    return {
                        "user_id": db_user["user_id"],
                        "username": db_user.get("username") or "user",
                        "role": role,
                        "email": db_user.get("email"),
                        "full_name": db_user.get("full_name") or db_user.get("username") or "Người dùng",
                    }

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn",
        headers={"WWW-Authenticate": "Bearer"},
    )


def verify_room_access(room_id: int, current_user: Dict[str, Any]) -> Dict[str, Any]:
    """Kiểm tra quyền sở hữu phòng (Admin, chủ phòng instructor_id, hoặc giám thị trong RoomProctors)."""
    from database.room_db import get_room_by_id
    from core.database import get_db_cursor

    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")

    user_role = (current_user.get("role") or "").lower()
    if user_role == "admin":
        return room

    uid = current_user.get("user_id")
    if room.get("instructor_id") == uid:
        return room

    with get_db_cursor(commit=False) as cursor:
        cursor.execute(
            "SELECT TOP 1 1 FROM RoomProctors WHERE room_id = ? AND instructor_id = ?",
            (room_id, uid),
        )
        if cursor.fetchone():
            return room

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Bạn không có quyền truy cập tài nguyên của phòng thi này",
    )


def verify_student_room_access(
    room: Dict[str, Any],
    current_user: Dict[str, Any],
    *,
    require_started: bool = False,
    require_active_session: bool = False,
) -> None:
    """Kiểm tra sinh viên có quyền truy cập tài nguyên phòng thi (ghi danh, trạng thái phòng, không bị khóa)."""
    if (current_user.get("role") or "").lower() != "student":
        return

    from database.enrollment_db import is_student_enrolled
    from database.room_db import is_student_in_class, get_student_exam_session

    room_id = int(room["room_id"])
    uid = int(current_user["user_id"])
    class_id = room.get("class_id")

    enrolled = is_student_enrolled(room_id, uid) or (
        class_id is not None and is_student_in_class(class_id, uid)
    )
    if not enrolled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn chưa được ghi danh vào phòng thi này",
        )

    if require_started:
        room_status = str(room.get("status") or "").lower()
        if room_status in ("chua_mo", "waiting", "scheduled", "draft", "huy", "da_huy", "cancelled", "canceled"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phòng thi chưa mở hoặc đã bị hủy",
            )

    if require_active_session:
        sess = get_student_exam_session(room_id, uid)
        if sess and str(sess.get("status") or "").lower() in ("locked", "bi_khoa", "disqualified", "kicked", "terminated"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phiên làm bài của bạn đang bị khóa hoặc đã kết thúc",
            )


def verify_class_access(class_id: Any, current_user: Dict[str, Any]) -> Dict[str, Any]:
    """Kiểm tra quyền truy cập lớp học phần (Admin, Giảng viên phụ trách, hoặc Sinh viên ghi danh)."""
    from database.classes_db import get_class_by_id
    from database.room_db import is_student_in_class

    cls = get_class_by_id(class_id)
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lớp học")

    role = (current_user.get("role") or "").lower()
    if role == "admin":
        return cls
    if role == "instructor":
        if cls.get("instructor_id") == current_user.get("user_id"):
            return cls
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền truy cập lớp của giảng viên khác")

    if is_student_in_class(cls["class_id"], int(current_user["user_id"])):
        return cls
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Bạn chưa được ghi danh vào lớp học phần này")


def sanitize_room_for_role(room: Dict[str, Any], role: Optional[str]) -> Dict[str, Any]:
    """Ẩn trường passcode nhạy cảm khi trả thông tin phòng cho sinh viên."""
    if not isinstance(room, dict):
        return room
    if (role or "").lower() == "student":
        copied = dict(room)
        copied["passcode"] = None
        return copied
    return room


def verify_instructor_student_access(student_id: int, current_user: Dict[str, Any]) -> None:
    """Cho phép Admin hoặc Giảng viên quản lý lớp/phòng thi có sinh viên này tham gia."""
    user_role = (current_user.get("role") or "").lower()
    if user_role == "admin":
        return

    uid = current_user.get("user_id")
    from core.database import get_db_cursor
    with get_db_cursor(commit=False) as cursor:
        cursor.execute(
            """
            SELECT TOP 1 1
            FROM Classes c
            JOIN ClassEnrollments e ON c.class_id = e.class_id
            WHERE c.instructor_id = ? AND e.student_id = ?
            UNION ALL
            SELECT TOP 1 1
            FROM Rooms r
            JOIN ExamSessions s ON r.room_id = s.room_id
            WHERE (r.creator_id = ? OR EXISTS (
                SELECT 1 FROM RoomProctors rp WHERE rp.room_id = r.room_id AND rp.instructor_id = ?
            )) AND s.student_id = ?
            """,
            (uid, student_id, uid, uid, student_id),
        )
        if cursor.fetchone():
            return

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Bạn chỉ có thể mở khóa phiên cho sinh viên thuộc lớp hoặc phòng thi do mình quản lý",
    )


def require_roles(allowed_roles: List[str]) -> Callable:
    """Dependency decorator kiểm tra quyền hạn (Role-Based Access Control)"""
    normalized_allowed = [r.lower() for r in allowed_roles]
    async def role_checker(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
        user_role = (current_user.get("role") or "").lower()
        if user_role not in normalized_allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Tài khoản không đủ quyền hạn. Yêu cầu một trong các vai trò: {', '.join(allowed_roles)}"
            )
        return current_user
    return role_checker


# Shortcuts cho các vai trò thông dụng
admin_required = require_roles(["admin"])
instructor_required = require_roles(["instructor"])
instructor_or_admin_required = require_roles(["instructor", "admin"])
student_required = require_roles(["student"])
