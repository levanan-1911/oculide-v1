from fastapi import APIRouter, HTTPException, Depends, status, Query, Request, Body
from typing import Optional, List, Dict, Any, Union
from datetime import datetime, timedelta

from schemas.room import (
    RoomCreateRequest, RoomUpdateRequest, RoomResponse, PublicRoomResponse,
    RoomDashboardResponse, RoomDashboardStudentItem, RoomEnrollmentRequest,
    RoomStatusUpdateRequest, RoomLobbyResponse, RoomManualAttendanceRequest,
    StudentJoinRoomResponse, DeviceCheckRequest, StudentRoomStatusResponse,
    RoomTemplateAssignRequest, RoomPublishStateUpdateRequest, RoomProctoringConfigPatchRequest,
    RoomExtendRequest, RoomStudentSummaryResponse
)
from schemas.auth import JoinRoomRequest
from core.permissions import (
    get_current_user,
    instructor_or_admin_required,
    instructor_required,
    verify_room_access,
    verify_student_room_access,
    sanitize_room_for_role,
)
from database.room_db import (
    create_room, get_room_by_id, get_room_by_code, get_rooms_by_instructor,
    get_all_rooms, get_rooms_for_student, get_rooms_student_summary, update_room, delete_room, get_room_dashboard_data,
    get_exam_templates, get_room_lobby_details, check_instructor_active_room,
    update_room_status, toggle_manual_attendance,
    is_student_in_class, get_class_metadata, upsert_student_lobby_session, get_student_exam_session,
    save_student_device_check, is_student_already_submitted, finalize_student_submission
)
from database.scoreboard_db import get_room_scoreboard
from database.template_db import get_exam_content_for_room
from database.enrollment_db import enroll_student, get_enrollments_by_room, remove_enrollment, is_student_enrolled
from database.session_db import get_sessions_by_room
from database.violation_db import get_violations_by_session
from services.livekit_service import livekit_service
from core.config import settings
from api.auth import extract_client_ip
from websocket.connection_manager import manager

router = APIRouter()


from datetime import datetime, timedelta, timezone
try:
    from zoneinfo import ZoneInfo
    VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
except Exception:
    VN_TZ = timezone(timedelta(hours=7))

def _get_current_time(target_tz=None) -> datetime:
    """Trả về thời gian hiện tại chuẩn múi giờ Việt Nam (Asia/Ho_Chi_Minh)."""
    if target_tz is not None:
        return datetime.now(target_tz)
    return datetime.now(VN_TZ).replace(tzinfo=None)

def _is_room_expired(room: Dict[str, Any]) -> bool:
    terminal_statuses = {
        "da_dong",
        "da_huy",
        "da_ket_thuc",
        "closed",
        "completed",
        "ended",
        "cancelled",
        "canceled",
    }
    status = str(room.get("status") or "").lower()
    if not room.get("is_active", True) or status in terminal_statuses:
        return True

    # Phòng chờ chưa bắt đầu thì không bao giờ bị tính là expired
    if status in ("chua_mo", "waiting", "scheduled"):
        return False

    end_time = room.get("end_time")
    if isinstance(end_time, str):
        try:
            end_time = datetime.fromisoformat(end_time.replace("Z", "+00:00"))
        except ValueError:
            return False
    if not isinstance(end_time, datetime):
        return False

    now = _get_current_time(end_time.tzinfo)
    return now >= end_time


def _room_lobby_opens_at(room: Dict[str, Any]) -> Optional[datetime]:
    start_time = room.get("start_time")
    if isinstance(start_time, str):
        try:
            start_time = datetime.fromisoformat(start_time.replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(start_time, datetime):
        return None
    return start_time - timedelta(minutes=15)


def _is_before_lobby_open(open_time: datetime) -> bool:
    now = _get_current_time(open_time.tzinfo)
    return now < open_time


@router.get("/templates")
async def list_exam_templates(
    room_type: Optional[str] = None,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Lấy danh sách các bộ đề mẫu có trong CSDL (chỉ Giảng viên / Admin)"""
    instructor_id = current_user["user_id"] if current_user.get("role") == "instructor" else None
    return get_exam_templates(instructor_id=instructor_id, room_type=room_type)

@router.get("/lobby/{room_code}", response_model=RoomLobbyResponse)
async def get_lobby_room_info(
    room_code: str,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy thông tin chi tiết phòng chờ và danh sách điểm danh sinh viên thời gian thực"""
    lobby_data = get_room_lobby_details(room_code)
    if not lobby_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng chờ")

    role = (current_user.get("role") or "").lower()
    if role == "student":
        verify_student_room_access(lobby_data, current_user)
    else:
        verify_room_access(int(lobby_data["room_id"]), current_user)

    if _is_room_expired(lobby_data) or role == "student":
        lobby_data["passcode"] = None

    if role == "student" and isinstance(lobby_data.get("attendees"), list):
        uid = current_user.get("user_id")
        lobby_data["attendees"] = [
            {**att, "student_email": None}
            for att in lobby_data["attendees"]
            if att.get("user_id") == uid
        ]

    return lobby_data

@router.patch("/{room_id}/status")
async def change_room_status(
    room_id: int,
    status_data: RoomStatusUpdateRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Cập nhật trạng thái phòng thi (bắt đầu thi, kết thúc thi, hủy phòng)"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user["role"] != "admin" and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền thay đổi trạng thái phòng này")

    # Đối với các ca thi (giữa kỳ / kết thúc học phần): Giám thị chỉ giám sát, không thể kết thúc sớm!
    # Đối với phòng thực hành (lab/practice): Giảng viên có quyền kết thúc ca sớm.
    target_status = status_data.status.lower()
    if target_status in ("ended", "da_dong", "da_ket_thuc", "closed", "completed") and current_user["role"] != "admin":
        r_type = (room.get("room_type") or "").lower()
        r_name = str(room.get("room_name", "")).lower()
        if r_type in ("exam", "midterm", "final", "final_exam") or "thi" in r_name or "cuối kỳ" in r_name or "kết thúc" in r_name or "giữa kỳ" in r_name:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Đối với các ca thi (giữa kỳ / kết thúc học phần), quy chế thi không cho phép kết thúc sớm. Hệ thống sẽ tự động đóng phòng khi hết thời gian làm bài."
            )

    # Kiểm tra xung đột nếu chuyển sang dang_dien_ra / in_progress
    target_status = status_data.status.lower()
    if target_status in ("dang_dien_ra", "in_progress"):
        if not room.get("template_id"):
            existing_questions = get_exam_content_for_room(room_id)
            if not existing_questions:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Không thể bắt đầu phòng khi chưa gán bộ đề thi / câu hỏi."
                )

        active_conflict = check_instructor_active_room(current_user["user_id"], room_id)
        if active_conflict and not status_data.force_close_conflicts:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "message": (
                        f"Chỉ có thể giám sát một phòng tại một thời điểm. "
                        f"Phòng [{active_conflict['room_code']}] vẫn đang diễn ra; "
                        "hãy kết thúc phòng đó trước khi bắt đầu phiên mới."
                    ),
                    "conflict_room": active_conflict
                }
            )

    updated = update_room_status(
        room_id=room_id,
        status=target_status,
        instructor_id=current_user["user_id"],
        force_close_conflicts=bool(status_data.force_close_conflicts)
    )

    # Phát sự kiện qua WebSocket tới toàn bộ sinh viên đang trong phòng thi
    try:
        if target_status in ("ended", "da_dong", "da_ket_thuc", "closed", "completed"):
            await manager.broadcast_json(room_id, {
                "type": "ROOM_ENDED",
                "room_id": room_id,
                "status": target_status,
                "message": "Giảng viên đã kết thúc phòng thi."
            })
        else:
            await manager.broadcast_json(room_id, {
                "type": "ROOM_STATUS_CHANGED",
                "room_id": room_id,
                "status": target_status
            })
    except Exception:
        pass

    return updated

@router.post("/{room_id}/attendance")
async def mark_manual_attendance(
    room_id: int,
    att_data: RoomManualAttendanceRequest,
    current_user: Dict[str, Any] = Depends(instructor_required)
):
    """Điểm danh thủ công sinh viên trong phòng chờ (Quyền độc quyền của Giảng viên)"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if room.get("instructor_id") != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền điểm danh phòng thi của giảng viên khác")
    success = toggle_manual_attendance(room_id, att_data.student_id, att_data.status)
    if not success:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Không thể cập nhật trạng thái điểm danh cho sinh viên")
    return {"success": True, "student_id": att_data.student_id, "status": att_data.status}

@router.post("", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
async def create_new_room(
    room_data: RoomCreateRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Tạo phòng thi hoặc phòng thực hành mới"""
    if room_data.room_type == "lab" and room_data.session_type not in (None, "LAB"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phòng thực hành phải dùng session_type LAB",
        )
    if room_data.room_type == "exam" and room_data.session_type not in (None, "MIDTERM", "FINAL"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phòng thi phải dùng session_type MIDTERM hoặc FINAL",
        )
    if room_data.room_type == "classroom" and room_data.session_type is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phòng học không nhận session_type",
        )

    if current_user.get("role") != "admin":
        is_legacy_unspecified_exam = room_data.room_type == "exam" and room_data.session_type is None
        is_final_exam = room_data.session_type == "FINAL"
        exam_title_mentions_final = (
            "cuối kỳ" in str(room_data.room_name).lower()
            or "kết thúc" in str(room_data.room_name).lower()
        )
        if is_legacy_unspecified_exam or is_final_exam or exam_title_mentions_final:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Giảng viên không có quyền tạo kỳ thi kết thúc học phần (cuối kỳ). Kỳ thi kết thúc học phần do Phòng Đào tạo & Quản trị viên khởi tạo."
            )

    if get_room_by_code(room_data.room_code):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mã phòng (room_code) đã tồn tại")
    
    livekit_room_name = f"room_{room_data.room_code}"
    # Khởi tạo LiveKit Room nếu chế độ thi yêu cầu video
    livekit_service.create_room(livekit_room_name)

    import json
    cfg_str = None
    if room_data.proctoring_config:
        if isinstance(room_data.proctoring_config, str):
            cfg_str = room_data.proctoring_config
        else:
            cfg_str = json.dumps(room_data.proctoring_config)
    
    new_room = create_room(
        room_code=room_data.room_code,
        room_name=room_data.room_name,
        room_type=room_data.room_type,
        instructor_id=current_user["user_id"],
        description=room_data.description,
        start_time=room_data.start_time,
        end_time=room_data.end_time,
        duration_minutes=room_data.duration_minutes,
        max_attempts=room_data.max_attempts,
        passcode=room_data.passcode,
        livekit_room_name=livekit_room_name,
        class_id=room_data.class_id,
        template_id=room_data.template_id,
        proctoring_config=cfg_str,
        status=room_data.status or "chua_mo",
        session_type=room_data.session_type,
        total_points=room_data.total_points,
        question_points=[qp.model_dump() for qp in room_data.question_points] if room_data.question_points else None,
    )

    return new_room

@router.post("/join", response_model=StudentJoinRoomResponse)
async def join_room_authenticated(
    join_data: JoinRoomRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Thí sinh / Sinh viên ĐÃ ĐĂNG NHẬP tham gia phòng thi bằng mã phòng và passcode.
    Kiểm tra lớp học phần, ghi nhận PhienLamBai ở trạng thái dang_lam để Giảng viên thấy ngay trên Lobby.
    """
    room_code = join_data.room_code.strip().upper()
    room = get_room_by_code(room_code)
    if not room:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Phòng với mã '{join_data.room_code}' không tồn tại"
        )
    if _is_room_expired(room):
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Phòng học/thi đã kết thúc hoặc bị hủy; mã phòng và mật khẩu đã hết hiệu lực."
        )
    existing_session = get_student_exam_session(room["room_id"], current_user["user_id"])
    if room.get("passcode") and not existing_session:
        provided_passcode = (join_data.passcode or "").strip()
        if not provided_passcode:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phòng thi này yêu cầu nhập mật khẩu vào phòng (passcode)"
            )
        if room["passcode"].strip() != provided_passcode:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Mật khẩu vào phòng (passcode) không chính xác"
            )

    # Khi giảng viên đã mở lớp (phòng đang diễn ra), đóng phòng chờ; sinh viên vào sau sẽ được ghi nhận là điểm danh muộn.
    is_late_entry = False
    if current_user.get("role") == "student":
        r_status = (room.get("status") or "").lower()
        if r_status in ("dang_dien_ra", "in_progress"):
            is_late_entry = True

    student_id = current_user["user_id"]

    # Quy chế khảo thí: Thí sinh đã nộp bài thì tuyệt đối không được phép vào lại phòng thi
    if current_user.get("role") == "student":
        if is_student_already_submitted(room["room_id"], student_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn đã hoàn thành và nộp bài thi cho phòng này. Theo quy chế khảo thí, thí sinh không thể vào lại phòng thi sau khi đã nộp bài."
            )

    class_meta = None
    if room.get("class_id"):
        if current_user.get("role") == "student" and not is_student_in_class(room["class_id"], student_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn không có tên trong danh sách lớp học phần của phòng này"
            )
        class_meta = get_class_metadata(room["class_id"])

    if not is_student_enrolled(room["room_id"], student_id):
        try:
            enroll_student(room["room_id"], student_id, enrolled_by=room.get("instructor_id") or 1)
        except Exception:
            pass

    existing_sess = get_student_exam_session(room["room_id"], student_id)
    session_id = existing_sess["session_id"] if existing_sess else None

    safe_room = sanitize_room_for_role(room, current_user.get("role"))
    return {
        **safe_room,
        "session_id": session_id,
        "class_code": class_meta.get("class_code") if class_meta else None,
        "class_name": class_meta.get("class_name") if class_meta else None,
        "course_name": class_meta.get("course_name") if class_meta else None,
        "is_late": is_late_entry,
        "attendance_status": "muon" if is_late_entry else "co_mat",
    }


def _parse_room_proctoring_config(room: Dict[str, Any]) -> Dict[str, Any]:
    import json
    raw_cfg = room.get("proctoring_config")
    if isinstance(raw_cfg, dict):
        return dict(raw_cfg)
    if isinstance(raw_cfg, str) and raw_cfg.strip():
        try:
            parsed = json.loads(raw_cfg)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {}


def _is_camera_required_for_student(room: Dict[str, Any], cfg: Dict[str, Any], student_id: int) -> bool:
    overrides = cfg.get("studentOverrides")
    if isinstance(overrides, dict):
        stu_ov = overrides.get(str(student_id))
        if isinstance(stu_ov, dict) and stu_ov.get("cameraExempt") is True:
            return False
    room_type = str(room.get("room_type") or "").lower()
    if room_type in ("lab", "classroom"):
        return cfg.get("requireCamera") is True or cfg.get("webcam_required") is True
    return cfg.get("requireCamera") is not False and cfg.get("webcam_required") is not False


@router.post("/{room_id}/device-check")
async def save_device_check_endpoint(
    room_id: int,
    payload: DeviceCheckRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lưu kết quả kiểm tra Camera/Mic của sinh viên vào bảng KiemTraThietBi và chỉ điểm danh khi SV hoàn tất bước này để vào phòng chờ/phòng thi"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user.get("role") == "student":
        verify_student_room_access(room, current_user)

    browser_info = payload.browser_info or request.headers.get("user-agent")
    r_status = str(room.get("status") or "").lower()
    is_student_user = current_user.get("role") == "student"
    room_in_progress = r_status in ("dang_dien_ra", "in_progress")
    device_res = save_student_device_check(
        room_id=room_id,
        student_id=current_user["user_id"],
        camera_ready=payload.camera_ready,
        mic_ready=payload.mic_ready,
        network_latency_ms=payload.network_latency_ms,
        os_info=payload.os_info,
        browser_info=browser_info,
        pending_late=(is_student_user and room_in_progress),
    )

    session_id = device_res.get("session_id") if isinstance(device_res, dict) else None
    if is_student_user:
        # Sinh viên đi đúng giờ (vào phòng chờ) mới điểm danh tại bước vào phòng chờ;
        # sinh viên đi trễ (phòng đã đang diễn ra, bỏ qua phòng chờ) được đánh dấu pending_late để chờ duyệt.
        if not room_in_progress:
            session_id = upsert_student_lobby_session(
                room_id=room_id,
                student_id=current_user["user_id"],
                ip_address=extract_client_ip(request),
                user_agent=request.headers.get("user-agent"),
                is_late=False,
            )
        if session_id:
            try:
                from services.face_baseline_service import attach_pending_baseline_to_session
                attach_pending_baseline_to_session(
                    student_id=int(current_user["user_id"]),
                    room_id=int(room_id),
                    session_id=int(session_id),
                )
            except Exception:
                pass

    if isinstance(device_res, dict):
        return {**device_res, "session_id": session_id}
    return {"status": "ok", "session_id": session_id}


@router.get("/{room_code}/student-status", response_model=StudentRoomStatusResponse)
async def get_student_room_status(
    room_code: str,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Endpoint nhẹ cho màn hình Phòng Chờ Sinh Viên polling trạng thái bắt đầu thi từ Giảng viên"""
    raw_identifier = room_code.strip()
    room = get_room_by_code(raw_identifier.upper())
    if not room and raw_identifier.isdigit():
        room = get_room_by_id(int(raw_identifier))
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    is_expired = _is_room_expired(room)

    # Tự động chuyển trạng thái phòng sang 'dang_dien_ra' khi đã đến start_time
    r_status_lower = str(room.get("status") or "").lower()
    if not is_expired and r_status_lower in ("chua_mo", "waiting", "scheduled"):
        raw_start = room.get("start_time")
        start_dt = None
        if isinstance(raw_start, str):
            try:
                start_dt = datetime.fromisoformat(raw_start.replace("Z", "+00:00"))
            except ValueError:
                start_dt = None
        elif isinstance(raw_start, datetime):
            start_dt = raw_start
        if start_dt and _get_current_time(start_dt.tzinfo) >= start_dt:
            update_room_status(room["room_id"], "dang_dien_ra")
            room["status"] = "dang_dien_ra"

    has_sub = False
    is_late = False
    att_status = "co_mat"
    late_approval_status = "none"

    if current_user.get("role") == "student":
        student_id = current_user["user_id"]
        has_sub = is_student_already_submitted(room["room_id"], student_id)
        sess = get_student_exam_session(room["room_id"], student_id)
        if sess:
            sess_st = str(sess.get("status", "")).lower()
            if sess_st == "pending_late":
                is_late = True
                att_status = "cho_duyet_muon"
                late_approval_status = "pending"
            elif sess_st == "rejected_late":
                is_late = True
                att_status = "tu_choi_muon"
                late_approval_status = "rejected"
            elif sess_st in ("late", "muon", "diem_danh_muon"):
                is_late = True
                att_status = "muon"
                late_approval_status = "approved"
        else:
            r_st = (room.get("status") or "").lower()
            if r_st in ("dang_dien_ra", "in_progress"):
                is_late = True
                att_status = "cho_duyet_muon"
                late_approval_status = "pending"

    return {
        "room_id": room["room_id"],
        "room_code": "" if is_expired else room["room_code"],
        "room_name": room["room_name"],
        "room_type": room["room_type"],
        "session_type": room.get("session_type"),
        "status": "completed" if is_expired else (room.get("status") or "chua_mo"),
        "is_active": bool(room.get("is_active", True)) and not is_expired,
        "duration_minutes": room.get("duration_minutes") or 60,
        "start_time": room["start_time"],
        "end_time": room["end_time"],
        "has_submitted": has_sub,
        "is_late": is_late,
        "attendance_status": att_status,
        "late_approval_status": late_approval_status,
        "has_template": bool(room.get("template_id")),
    }

@router.get("", response_model=List[RoomResponse])
async def list_rooms(
    room_type: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=100),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy danh sách các phòng khả dụng"""
    if current_user["role"] == "admin":
        return get_all_rooms(skip=skip, limit=limit, room_type=room_type)
    elif current_user["role"] == "instructor":
        return get_rooms_by_instructor(current_user["user_id"], skip=skip, limit=limit, room_type=room_type)
    else:
        # Sinh viên: Lấy danh sách phòng theo lớp học phần / phiên thi của sinh viên (ẩn passcode)
        student_rooms = get_rooms_for_student(current_user["user_id"], skip=skip, limit=limit, room_type=room_type)
        return [sanitize_room_for_role(r, "student") for r in student_rooms]


@router.get("/summary", response_model=RoomStudentSummaryResponse)
async def get_rooms_summary(
    room_type: Optional[str] = None,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required),
):
    """Lấy thống kê tổng số sinh viên duy nhất (không lặp lại giữa nhiều phòng của cùng một lớp)."""
    instructor_id = None if current_user["role"] == "admin" else current_user["user_id"]
    return get_rooms_student_summary(instructor_id=instructor_id, room_type=room_type)

@router.get("/public/{room_code}", response_model=PublicRoomResponse)
async def get_public_room_info(room_code: str):
    """Lấy thông tin công khai của phòng thi trước khi đăng nhập hoặc nhập passcode"""
    raw_identifier = room_code.strip()
    room = get_room_by_code(raw_identifier.upper())
    if not room and raw_identifier.isdigit():
        room = get_room_by_id(int(raw_identifier))
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if _is_room_expired(room):
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Phòng thi đã kết thúc hoặc bị hủy; mã phòng và mật khẩu đã hết hiệu lực."
        )
    return {
        "room_id": room["room_id"],
        "room_code": room["room_code"],
        "room_name": room["room_name"],
        "room_type": room["room_type"],
        "session_type": room.get("session_type"),
        "start_time": room["start_time"],
        "end_time": room["end_time"],
        "duration_minutes": room["duration_minutes"],
        "requires_passcode": bool(room.get("passcode")),
        "instructor_name": room.get("instructor_name"),
        "class_code": room.get("class_code"),
        "class_name": room.get("class_name"),
        "course_name": room.get("course_name"),
        "status": room.get("status") or "chua_mo",
        "is_active": bool(room.get("is_active", True)),
    }

@router.get("/{room_id}", response_model=RoomResponse)
async def get_room_details(
    room_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Xem cấu hình chi tiết của phòng (kiểm tra quyền truy cập và ẩn passcode với sinh viên)"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user.get("role") == "student":
        verify_student_room_access(room, current_user)
        return sanitize_room_for_role(room, "student")
    verify_room_access(room_id, current_user)
    return room

@router.put("/{room_id}", response_model=RoomResponse)
async def update_room_details(
    room_id: int,
    room_data: RoomUpdateRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Chỉnh sửa cấu hình phòng"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user["role"] != "admin" and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền chỉnh sửa phòng này")
    
    dumped = room_data.model_dump(exclude_unset=True)
    target_room_type = str(dumped.get("room_type") or room.get("room_type") or "").lower()
    session_type = dumped.get("session_type", room.get("session_type"))
    if target_room_type in ("lab", "practice") and session_type not in (None, "LAB"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phòng thực hành phải dùng session_type LAB",
        )
    if target_room_type == "exam" and session_type not in (None, "MIDTERM", "FINAL"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phòng thi phải dùng session_type MIDTERM hoặc FINAL",
        )
    if target_room_type == "classroom" and session_type is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phòng học không nhận session_type",
        )

    updated = update_room(room_id, **dumped)
    return updated


@router.post("/{room_id}/extend")
async def extend_room_duration(
    room_id: int,
    payload: RoomExtendRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required),
):
    """Gia hạn thời gian làm bài cho phòng thi / phòng thực hành và đồng bộ thời gian thực qua WebSocket."""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user.get("role") != "admin" and room.get("instructor_id") != current_user.get("user_id"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền gia hạn phòng này")

    cur_status = str(room.get("status") or "").lower()
    if cur_status in ("da_dong", "da_huy", "da_ket_thuc", "closed", "completed", "ended", "cancelled", "canceled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Phòng thi đã kết thúc, không thể gia hạn thêm thời gian.",
        )

    cur_end = room.get("end_time")
    if isinstance(cur_end, str):
        try:
            cur_end = datetime.fromisoformat(cur_end.replace("Z", "+00:00"))
        except ValueError:
            cur_end = None

    now = _get_current_time(cur_end.tzinfo if isinstance(cur_end, datetime) else None)
    base_end = cur_end if (isinstance(cur_end, datetime) and cur_end > now) else now
    new_end_time = base_end + timedelta(minutes=payload.extend_minutes)
    new_duration = int(room.get("duration_minutes") or 60) + payload.extend_minutes

    updated = update_room(room_id, duration_minutes=new_duration, end_time=new_end_time)

    notice_msg = (
        f"Giảng viên đã gia hạn thêm {payload.extend_minutes} phút làm bài. Lý do: {payload.reason}"
        if payload.reason
        else f"Giảng viên đã gia hạn thêm {payload.extend_minutes} phút làm bài cho cả phòng."
    )
    try:
        from database.system_log_db import create_system_log
        create_system_log(
            log_level="info",
            action="ROOM_EXTEND",
            message=f"Gia hạn phòng {room.get('room_code')} thêm +{payload.extend_minutes} phút (tổng {new_duration} phút)",
            user_id=current_user.get("user_id"),
        )
    except Exception:
        pass

    try:
        await manager.broadcast_json(
            room_id,
            {
                "type": "room_extended",
                "room_id": room_id,
                "room_code": room.get("room_code"),
                "extend_minutes": payload.extend_minutes,
                "duration_minutes": new_duration,
                "end_time": new_end_time.isoformat(),
                "reason": payload.reason,
                "notify": bool(payload.notify),
                "message": notice_msg,
            },
        )
    except Exception:
        pass

    return {
        "success": True,
        "room_id": room_id,
        "extend_minutes": payload.extend_minutes,
        "duration_minutes": new_duration,
        "end_time": new_end_time.isoformat(),
        "message": f"Đã gia hạn thêm +{payload.extend_minutes} phút thành công.",
        "room": updated,
    }

def _verify_template_assignable(
    template_id: Optional[Union[int, str]],
    current_user: Dict[str, Any],
) -> Optional[int]:
    """Giải mã và kiểm tra quyền gán bộ đề (chấp nhận cả template_id số nguyên hoặc template_code)."""
    if template_id is None:
        return None
    from database.template_db import get_template_detail
    tpl = get_template_detail(str(template_id))
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bộ đề mẫu")

    if current_user.get("role") != "admin":
        tpl_type = str(tpl.get("type") or "").lower()
        if tpl_type in ("final", "final_exam", "cuoi_ky"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Giảng viên không có quyền gán đề thi cuối kỳ niêm phong"
            )
        if tpl.get("instructor_id") and tpl.get("instructor_id") != current_user.get("user_id"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Không có quyền sử dụng bộ đề của giảng viên khác"
            )

    return int(tpl["template_id"])


@router.patch("/{room_id}/template")
async def assign_room_template(
    room_id: int,
    payload: RoomTemplateAssignRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Gán hoặc đổi đề thi cho phòng thi / phòng chờ theo ID"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user["role"] != "admin" and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền chỉnh sửa phòng này")
    resolved_tpl_id = _verify_template_assignable(payload.template_id, current_user)

    updated = update_room(room_id, template_id=resolved_tpl_id)
    return {
        "success": True,
        "message": "Đã cập nhật bộ đề thành công cho phòng",
        "room": updated
    }

@router.patch("/by-code/{room_code}/template")
async def assign_room_template_by_code(
    room_code: str,
    payload: RoomTemplateAssignRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Gán hoặc đổi đề thi cho phòng thi / phòng chờ theo room_code"""
    room = get_room_by_code(room_code)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user["role"] != "admin" and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền chỉnh sửa phòng này")
    resolved_tpl_id = _verify_template_assignable(payload.template_id, current_user)

    updated = update_room(room["room_id"], template_id=resolved_tpl_id)
    return {
        "success": True,
        "message": "Đã cập nhật bộ đề thành công cho phòng",
        "room": updated
    }


@router.get("/{room_id}/publish")
async def get_room_publish_state(
    room_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy trạng thái công bố điểm của phòng thi / thực hành"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    import json
    cfg = {}
    raw_cfg = room.get("proctoring_config")
    if isinstance(raw_cfg, dict):
        cfg = dict(raw_cfg)
    elif isinstance(raw_cfg, str) and raw_cfg.strip():
        try:
            cfg = json.loads(raw_cfg)
        except Exception:
            cfg = {}
    default_published = cfg.get("autoPublishResults", str(room.get("room_type") or "").lower() != "exam")
    return {
        "room_id": room_id,
        "results_published": cfg.get("results_published", default_published),
        "published_student_ids": cfg.get("published_student_ids") or [],
        "hidden_student_ids": cfg.get("hidden_student_ids") or [],
    }


@router.patch("/{room_id}/publish")
async def update_room_publish_state(
    room_id: int,
    payload: RoomPublishStateUpdateRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Lưu trạng thái công bố điểm toàn phòng hoặc từng sinh viên vào SQL Server"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user["role"] != "admin" and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền cập nhật công bố điểm của phòng này")

    import json
    cfg = {}
    raw_cfg = room.get("proctoring_config")
    if isinstance(raw_cfg, dict):
        cfg = dict(raw_cfg)
    elif isinstance(raw_cfg, str) and raw_cfg.strip():
        try:
            cfg = json.loads(raw_cfg)
        except Exception:
            cfg = {}

    if payload.results_published is not None:
        cfg["results_published"] = bool(payload.results_published)
        cfg["published_student_ids"] = []
        cfg["hidden_student_ids"] = []
    if payload.student_id is not None and payload.is_published is not None:
        sid = str(payload.student_id)
        pub_ids = set(str(x) for x in (cfg.get("published_student_ids") or []))
        hid_ids = set(str(x) for x in (cfg.get("hidden_student_ids") or []))
        if payload.is_published:
            pub_ids.add(sid)
            hid_ids.discard(sid)
        else:
            hid_ids.add(sid)
            pub_ids.discard(sid)
        cfg["published_student_ids"] = list(pub_ids)
        cfg["hidden_student_ids"] = list(hid_ids)

    update_room(room_id, proctoring_config=json.dumps(cfg, ensure_ascii=False))
    return {
        "success": True,
        "room_id": room_id,
        "results_published": cfg.get("results_published", str(room.get("room_type") or "").lower() != "exam"),
        "published_student_ids": cfg.get("published_student_ids") or [],
        "hidden_student_ids": cfg.get("hidden_student_ids") or [],
    }


@router.delete("/by-code/{room_code}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_room_by_code(
    room_code: str,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Xóa phòng thi theo mã phòng (room_code)"""
    room = get_room_by_code(room_code)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user["role"] != "admin" and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền xóa phòng này")
    
    if room.get("livekit_room_name"):
        livekit_service.delete_room(room["livekit_room_name"])
    delete_room(room["room_id"])
    return None

@router.delete("/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_room(
    room_id: int,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Xóa phòng thi"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user["role"] != "admin" and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền xóa phòng này")
    
    if room.get("livekit_room_name"):
        livekit_service.delete_room(room["livekit_room_name"])
    delete_room(room_id)
    return None

@router.get("/{room_id}/dashboard", response_model=RoomDashboardResponse)
async def get_room_dashboard(
    room_id: int,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Dữ liệu Panoptic Grid View tổng hợp giám sát phòng thi thời gian thực (Zero N+1 query)"""
    room = verify_room_access(room_id, current_user)
        
    dashboard_data = get_room_dashboard_data(room_id)
    students_list = [
        RoomDashboardStudentItem(
            student_id=st["student_id"],
            student_name=st.get("student_name") or f"Student #{st['student_id']}",
            status=st.get("status", "offline"),
            violation_count=st.get("violation_count", 0),
            duration_minutes=st.get("duration_minutes", 0),
            last_snapshot_url=st.get("last_snapshot_url")
        )
        for st in dashboard_data
    ]
        
    return {
        "room_id": room["room_id"],
        "room_code": room["room_code"],
        "room_name": room["room_name"],
        "room_type": room["room_type"],
        "session_type": room.get("session_type"),
        "active_students_count": len([st for st in students_list if st.status == "active"]),
        "students": students_list
    }

@router.get("/{room_id}/scoreboard")
async def get_scoreboard(
    room_id: int,
    sort_by: str = Query("score", pattern="^(score|violations_desc|violations_asc)$"),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Bảng điểm thời gian thực tổng hợp kết quả và xếp hạng vi phạm của sinh viên trong phòng"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if current_user.get("role") == "student":
        verify_student_room_access(room, current_user)
        import json
        cfg = {}
        raw_cfg = room.get("proctoring_config")
        if isinstance(raw_cfg, dict):
            cfg = raw_cfg
        elif isinstance(raw_cfg, str) and raw_cfg.strip():
            try:
                cfg = json.loads(raw_cfg)
            except Exception:
                cfg = {}
        default_pub = cfg.get("autoPublishResults", str(room.get("room_type") or "").lower() != "exam")
        if not cfg.get("results_published", default_pub):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Bảng điểm phòng thi chưa được công bố")
    else:
        verify_room_access(room_id, current_user)
    return get_room_scoreboard(room_id, sort_by=sort_by)

@router.get("/{room_id}/exam-content")
async def get_room_exam_content(
    room_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy danh sách câu hỏi và test case công khai cho phòng thi (/student/exam-room)"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")

    # Quy chế khảo thí: Chặn sinh viên chưa ghi danh, phòng chưa mở, đã nộp bài, hoặc đang bị khóa
    if current_user.get("role") == "student":
        student_id = current_user["user_id"]
        if is_student_already_submitted(room_id, student_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn đã hoàn thành và nộp bài thi cho phòng này. Không thể truy cập lại môi trường làm bài."
            )
        # Kiểm tra phiên thi của sinh viên có đang chờ duyệt vào trễ, bị từ chối, hoặc bị khóa hay không
        sess = get_student_exam_session(room_id, student_id)
        if sess:
            sess_st = str(sess.get("status") or "").lower()
            if sess_st == "pending_late":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "code": "LATE_APPROVAL_PENDING",
                        "message": "Bạn vào phòng trễ giờ. Yêu cầu đã được gửi đến Giảng viên, vui lòng chờ duyệt.",
                        "room_code": room.get("room_code"),
                    },
                )
            if sess_st == "rejected_late":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "code": "LATE_ENTRY_REJECTED",
                        "message": "Giảng viên đã từ chối yêu cầu vào phòng trễ của bạn.",
                        "room_code": room.get("room_code"),
                    },
                )
            if sess_st in ("locked", "bi_khoa", "disqualified", "kicked"):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "code": "SESSION_LOCKED",
                        "message": "Bài thi của bạn đang bị khóa do vi phạm quy chế. Vui lòng liên hệ Giảng viên để được phê duyệt mở khóa từ xa.",
                        "room_code": room.get("room_code"),
                    },
                )
        verify_student_room_access(room, current_user, require_started=True, require_active_session=True)
        if not sess and str(room.get("status") or "").lower() in ("dang_dien_ra", "in_progress"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "LATE_APPROVAL_PENDING",
                    "message": "Bạn vào phòng trễ giờ. Yêu cầu đã được gửi đến Giảng viên, vui lòng chờ duyệt.",
                    "room_code": room.get("room_code"),
                },
            )
        if sess and "face_verified_at" in sess:
            cfg = _parse_room_proctoring_config(room)
            cam_required = _is_camera_required_for_student(room, cfg, student_id)
            ai_face_req = cfg.get("aiFaceDetection") is not False
            if cam_required and ai_face_req and not sess.get("face_verified_at"):
                attached = None
                try:
                    from services.face_baseline_service import attach_pending_baseline_to_session
                    attached = attach_pending_baseline_to_session(student_id, room_id, int(sess["session_id"]))
                except Exception:
                    attached = None
                if not attached or not (attached.get("embedding") or attached.get("face_verified_at")):
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail={
                            "code": "FACE_VERIFICATION_REQUIRED",
                            "message": "Phòng thi yêu cầu hoàn tất xác thực khuôn mặt AI (trừ thí sinh được miễn camera do hư cam) trước khi mở đề.",
                            "room_code": room.get("room_code"),
                        },
                    )
    else:
        verify_room_access(room_id, current_user)

    include_hidden = current_user.get("role") in ("instructor", "admin")
    return get_exam_content_for_room(room_id, include_hidden_tests=include_hidden)


@router.post("/{room_id}/submit-exam")
async def submit_exam_endpoint(
    room_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Xác nhận nộp bài thi chính thức và kết thúc phiên làm bài của thí sinh"""
    if current_user["role"] != "student":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Chỉ sinh viên mới thực hiện nộp bài thi")
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")

    # Quy chế khảo thí: Không cho phép nộp bài lại nếu thí sinh đã hoàn thành phiên nộp bài
    if is_student_already_submitted(room_id, current_user["user_id"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bạn đã hoàn thành và nộp bài thi cho phòng này rồi. Không thể nộp lại."
        )

    finalize_student_submission(room_id, current_user["user_id"])

    # Máy chấm lại 1 lần cho bài nộp mới nhất của từng câu hỏi sau khi sinh viên xác nhận nộp bài
    regraded_count = 0
    if room.get("room_type") != "classroom":
        try:
            from database.submission_db import get_submissions_by_student
            from services.grading_service import grade_submission_sync

            student_subs = get_submissions_by_student(current_user["user_id"], room_id=room_id)
            latest_by_question = {}
            for sub in student_subs:
                qid = sub.get("question_id")
                if qid is not None and qid not in latest_by_question:
                    latest_by_question[qid] = sub

            for sub in latest_by_question.values():
                try:
                    from celery_app import celery_app
                    celery_app.send_task(
                        "tasks.grading_tasks.grade_submission",
                        args=[
                            sub["submission_id"],
                            sub["question_id"],
                            sub["code_content"],
                            sub["language"],
                        ],
                        queue="grading",
                    )
                    regraded_count += 1
                except Exception:
                    grade_submission_sync(
                        sub["submission_id"],
                        sub["question_id"],
                        sub["code_content"],
                        sub["language"],
                    )
                    regraded_count += 1
        except Exception:
            pass

    # Broadcast thông báo sinh viên đã nộp bài qua WebSocket để Giảng viên giám sát cập nhật ngay
    try:
        from websocket.connection_manager import manager
        await manager.broadcast_json(room_id, {
            "type": "student_submitted",
            "student_id": current_user["user_id"],
            "full_name": current_user.get("full_name") or current_user.get("username"),
            "room_id": room_id
        })
    except Exception:
        pass

    return {
        "success": True,
        "message": "Bài thi đã được nộp thành công. Phiên làm bài kết thúc.",
        "room_id": room_id,
        "student_id": current_user["user_id"],
        "regraded_submissions": regraded_count,
    }


@router.patch("/{room_id}/proctoring-config")
async def patch_room_proctoring_config(
    room_id: int,
    payload: RoomProctoringConfigPatchRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required),
):
    """Cập nhật cấu hình giám sát phòng thi theo thời gian thực hoặc miễn camera cho sinh viên gặp sự cố."""
    import json
    room = verify_room_access(room_id, current_user)
    cfg: Dict[str, Any] = {}
    raw_cfg = room.get("proctoring_config")
    if isinstance(raw_cfg, dict):
        cfg = dict(raw_cfg)
    elif isinstance(raw_cfg, str) and raw_cfg.strip():
        try:
            parsed = json.loads(raw_cfg)
            if isinstance(parsed, dict):
                cfg = parsed
        except Exception:
            cfg = {}

    if payload.requireCamera is not None:
        cfg["requireCamera"] = payload.requireCamera
        cfg["webcam_required"] = payload.requireCamera
    if payload.lockdownFullscreen is not None:
        cfg["lockdownFullscreen"] = payload.lockdownFullscreen
    if payload.allowTabSwitch is not None:
        cfg["allowTabSwitch"] = payload.allowTabSwitch
        if payload.blockTabSwitch is None:
            cfg["blockTabSwitch"] = not payload.allowTabSwitch
    if payload.blockTabSwitch is not None:
        cfg["blockTabSwitch"] = payload.blockTabSwitch
        if payload.allowTabSwitch is None:
            cfg["allowTabSwitch"] = not payload.blockTabSwitch
    if payload.aiFaceDetection is not None:
        cfg["aiFaceDetection"] = payload.aiFaceDetection
    if payload.aiObjectDetection is not None:
        cfg["aiObjectDetection"] = payload.aiObjectDetection
    if payload.requireScreenShare is not None:
        cfg["requireScreenShare"] = payload.requireScreenShare
    if payload.autoLock is not None:
        cfg["autoLock"] = payload.autoLock
    requested_max = payload.maxViolationsAllowed if payload.maxViolationsAllowed is not None else payload.maxTabSwitches
    if requested_max is not None:
        cfg["maxTabSwitches"] = int(requested_max)
        cfg["maxViolationsAllowed"] = int(requested_max)
        if int(requested_max) >= 999 and payload.autoLock is None:
            cfg["autoLock"] = False

    if payload.student_id is not None and payload.camera_exempt is not None:
        overrides = cfg.get("studentOverrides")
        if not isinstance(overrides, dict):
            overrides = {}
        overrides[str(payload.student_id)] = {
            "cameraExempt": bool(payload.camera_exempt),
            "reason": payload.reason or ("Hư camera / sự cố thiết bị" if payload.camera_exempt else ""),
            "updatedAt": datetime.now().isoformat(),
            "updatedBy": current_user["user_id"],
        }
        cfg["studentOverrides"] = overrides

    update_room(room_id, proctoring_config=json.dumps(cfg, ensure_ascii=False))

    try:
        if payload.student_id is not None and payload.camera_exempt is not None:
            await manager.send_personal_message(
                json.dumps({
                    "type": "student_config_update",
                    "room_id": room_id,
                    "student_id": payload.student_id,
                    "cameraExempt": bool(payload.camera_exempt),
                    "proctoringConfig": cfg,
                }),
                room_id,
                str(payload.student_id),
            )
        await manager.broadcast_json(room_id, {
            "type": "room_config_update",
            "room_id": room_id,
            "requireCamera": cfg.get("requireCamera"),
            "proctoringConfig": cfg,
        })
    except Exception:
        pass

    return {"success": True, "proctoring_config": cfg}


@router.get("/{room_id}/config")
async def get_room_config(
    room_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy cấu hình runtime môi trường phòng (danh sách ngôn ngữ, giới hạn sandbox)"""
    room = get_room_by_id(room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    return {
        "room_id": room["room_id"],
        "room_code": room["room_code"],
        "room_name": room["room_name"],
        "room_type": room["room_type"],
        "session_type": room.get("session_type"),
        "duration_minutes": room["duration_minutes"],
        "max_attempts": room["max_attempts"],
        "allowed_languages": ["python", "cpp", "java"],
        "ai_proctoring_enabled": room["room_type"] == "exam",
        "proctoring_config": room.get("proctoring_config"),
        "sandbox_limits": {
            "time_limit_seconds": settings.SANDBOX_TIME_LIMIT_S,
            "memory_limit": settings.SANDBOX_MEM_LIMIT
        }
    }


@router.get("/{room_id}/enrollments")
async def list_room_enrollments(
    room_id: int,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Lấy danh sách sinh viên ghi danh trong phòng"""
    verify_room_access(room_id, current_user)
    return get_enrollments_by_room(room_id)

@router.post("/{room_id}/enrollments")
async def add_room_enrollments(
    room_id: int,
    data: RoomEnrollmentRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Ghi danh danh sách sinh viên vào phòng"""
    verify_room_access(room_id, current_user)
    added = 0
    for sid in data.student_ids:
        try:
            enroll_student(room_id, sid, enrolled_by=current_user["user_id"])
            added += 1
        except Exception:
            pass
    return {"message": f"Đã ghi danh thành công {added} sinh viên"}

@router.delete("/{room_id}/enrollments/{student_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_student_from_room(
    room_id: int,
    student_id: int,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Xóa sinh viên khỏi phòng"""
    verify_room_access(room_id, current_user)
    remove_enrollment(room_id, student_id)
    return None
