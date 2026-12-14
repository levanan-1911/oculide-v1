from fastapi import APIRouter, HTTPException, Depends, status, Request
from typing import Optional, List, Dict, Any, Literal
from pydantic import BaseModel

from schemas.session import SessionCreateRequest, SessionStatusUpdate, SessionResponse
from core.permissions import (
    get_current_user,
    instructor_or_admin_required,
    verify_room_access,
    verify_student_room_access,
    verify_instructor_student_access,
)
from database.session_db import (
    create_session, get_session_by_id, get_sessions_by_room,
    get_sessions_by_student, update_session_status, end_session,
    get_session_face_baseline, mark_session_tab_warned, record_session_unlock,
)
from database.room_db import get_room_by_id
from api.auth import extract_client_ip

router = APIRouter()

from datetime import datetime

def _enrich_session_biometric_state(session_obj: Dict[str, Any], room_id: int, student_id: int) -> Dict[str, Any]:
    """Gắn mẫu khuôn mặt đang chờ vào phiên và bổ sung cờ face_verified / tab_warned."""
    out = dict(session_obj)
    sid = out.get("session_id")
    if not sid:
        return out
    try:
        from services.face_baseline_service import attach_pending_baseline_to_session
        baseline = attach_pending_baseline_to_session(int(student_id), int(room_id), int(sid))
        meta = baseline or get_session_face_baseline(int(sid))
        if meta:
            out["face_verified"] = bool(meta.get("face_verified_at") or meta.get("embedding"))
            out["baseline_face_url"] = meta.get("baseline_face_url")
            out["tab_warned"] = bool(meta.get("tab_warned", False))
            out["last_unlocked_at"] = meta.get("last_unlocked_at")
    except Exception:
        pass
    return out


async def _broadcast_late_entry_request(room_id: int, session_id: Any, current_user: Dict[str, Any]) -> None:
    """Phát thông báo WebSocket tới giảng viên khi có sinh viên xin vào phòng muộn."""
    try:
        from websocket.connection_manager import manager
        await manager.broadcast_json(room_id, {
            "type": "late_entry_request",
            "room_id": room_id,
            "session_id": session_id,
            "student_id": current_user["user_id"],
            "student_name": current_user.get("full_name") or current_user.get("username") or f"SV #{current_user['user_id']}",
            "student_code": current_user.get("identifier_code") or current_user.get("username") or str(current_user["user_id"]),
            "requested_at": datetime.now().isoformat(),
        })
    except Exception:
        pass


@router.post("", response_model=SessionResponse, status_code=status.HTTP_201_CREATED)
async def start_session(
    session_data: SessionCreateRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Bắt đầu phiên làm bài thi / học của sinh viên với ràng buộc máy trạng thái an toàn"""
    room = get_room_by_id(session_data.room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if not room["is_active"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Phòng thi đã bị đóng")

    # 1. Chống spam sinh session rác: Nếu đã có phiên đang làm, chờ duyệt trễ hoặc bị khóa, tiếp tục phiên hiện có
    existing_sessions = get_sessions_by_student(current_user["user_id"], room_id=session_data.room_id, active_only=False)
    for s in existing_sessions:
        s_status = str(s.get("status") or "").lower()
        if s_status in ("active", "dang_lam", "late", "pending_late", "rejected_late", "locked", "bi_khoa", "disqualified", "kicked"):
            if s_status == "pending_late":
                await _broadcast_late_entry_request(session_data.room_id, s.get("session_id"), current_user)
            return _enrich_session_biometric_state(s, session_data.room_id, current_user["user_id"])

    # Kiểm tra sinh viên đã ghi danh vào lớp/phòng (và đã vào phòng qua /join nếu có passcode)
    if current_user.get("role") == "student":
        verify_student_room_access(room, current_user, require_started=False, require_active_session=False)

    now = datetime.now()
    # Kiểm tra khung giờ thi hợp lệ nếu là phòng thi (exam)
    if room.get("room_type") == "exam":
        if room.get("start_time") and now < room["start_time"]:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Phòng thi chưa đến giờ bắt đầu")
        if room.get("end_time") and now > room["end_time"]:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Phòng thi đã hết giờ làm bài")

    # 2. Kiểm soát giới hạn số lần làm bài (max_attempts)
    past_sessions = existing_sessions
    max_attempts = room.get("max_attempts") or 1
    if len(past_sessions) >= max_attempts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Bạn đã sử dụng hết số lần tham gia thi cho phép ({len(past_sessions)}/{max_attempts})"
        )
        
    client_ip = extract_client_ip(request)
    user_agent = request.headers.get("user-agent")
    r_status = str(room.get("status") or "").lower()
    is_late_room = r_status in ("dang_dien_ra", "in_progress")
    initial_status = "pending_late" if is_late_room else "active"

    created = create_session(
        room_id=session_data.room_id,
        student_id=current_user["user_id"],
        ip_address=client_ip,
        user_agent=user_agent,
        browser_fingerprint=session_data.browser_fingerprint,
        status=initial_status
    )
    created = _enrich_session_biometric_state(created, session_data.room_id, current_user["user_id"])

    if is_late_room:
        await _broadcast_late_entry_request(session_data.room_id, created.get("session_id"), current_user)

    return created

@router.get("/room/{room_id}", response_model=List[SessionResponse])
async def list_room_sessions(
    room_id: int,
    active_only: bool = False,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Lấy danh sách các phiên thi của toàn bộ sinh viên trong phòng"""
    verify_room_access(room_id, current_user)
    return get_sessions_by_room(room_id, active_only=active_only)

@router.get("/student/{student_id}", response_model=List[SessionResponse])
async def list_student_sessions(
    student_id: int,
    room_id: Optional[int] = None,
    active_only: bool = False,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy lịch sử các phiên thi của sinh viên (Chống IDOR)"""
    role = (current_user.get("role") or "").lower()
    if role == "student" and student_id != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền xem phiên của sinh viên khác")
    if role == "instructor":
        if room_id is not None:
            verify_room_access(room_id, current_user)
        else:
            verify_instructor_student_access(student_id, current_user)
    return get_sessions_by_student(student_id, room_id=room_id, active_only=active_only)

@router.get("/{session_id}", response_model=SessionResponse)
async def get_session_details(
    session_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy thông tin chi tiết phiên thi (Chống IDOR)"""
    sess = get_session_by_id(session_id)
    if not sess:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phiên thi")
    role = (current_user.get("role") or "").lower()
    if role == "student" and sess["student_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền truy cập phiên thi của người khác")
    if role == "instructor":
        verify_room_access(int(sess["room_id"]), current_user)
    return sess

@router.patch("/{session_id}/status")
async def change_session_status(
    session_id: int,
    status_update: SessionStatusUpdate,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Cập nhật trạng thái phiên thi (chặn sinh viên tự mở khóa phiên bị locked/disqualified/kicked)"""
    sess = get_session_by_id(session_id)
    if not sess:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phiên thi")

    role = (current_user.get("role") or "").lower()
    curr_status = str(sess.get("status") or "").lower()
    target_status = str(status_update.status or "").lower()

    if role == "student":
        if sess["student_id"] != current_user["user_id"]:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền can thiệp phiên thi này")
        # Sinh viên chỉ được chuyển 1 chiều từ phiên đang hoạt động sang locked/completed/abandoned (tuyệt đối không tự mở khóa)
        if curr_status in ("locked", "bi_khoa", "disqualified", "kicked", "terminated", "completed", "da_nop"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phiên thi đã bị khóa hoặc kết thúc; chỉ Giảng viên/Admin mới có quyền thay đổi trạng thái"
            )
        if target_status not in ("locked", "completed", "abandoned"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Sinh viên không có quyền đặt trạng thái phiên thi này"
            )
    elif role == "instructor":
        verify_room_access(int(sess["room_id"]), current_user)

    update_session_status(session_id, status_update.status)
    return {"message": f"Đã cập nhật trạng thái phiên thành '{status_update.status}'"}

@router.post("/{session_id}/tab-warned")
async def mark_tab_warned_endpoint(
    session_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Lưu trạng thái đã nhắc nhở thoát tab lần đầu để F5 không đặt lại lượt nhắc."""
    sess = get_session_by_id(session_id)
    if not sess:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phiên thi")
    if current_user.get("role") == "student" and sess["student_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền cập nhật phiên thi này")
    mark_session_tab_warned(session_id)
    return {"success": True, "session_id": session_id, "tab_warned": True}


@router.post("/{session_id}/end")
async def finish_session(
    session_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Kết thúc phiên làm bài thi (Chống IDOR)"""
    sess = get_session_by_id(session_id)
    if not sess:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phiên thi")
    role = (current_user.get("role") or "").lower()
    if role == "student" and sess["student_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền kết thúc phiên thi của người khác")
    if role == "instructor":
        verify_room_access(int(sess["room_id"]), current_user)
    end_session(session_id)
    return {"message": "Phiên thi đã kết thúc thành công"}

@router.post("/room/{room_id}/unlock/{student_id}")
async def unlock_student_exam(
    room_id: int,
    student_id: int,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Giảng viên mở khóa bài thi cho sinh viên từ xa qua WebSocket và khôi phục trạng thái phiên trong CSDL"""
    verify_room_access(room_id, current_user)
    unlocked_session_ids: List[int] = []
    unlocked_is_late = False
    try:
        student_sessions = get_sessions_by_student(student_id, room_id=room_id, active_only=False)
        for s in student_sessions:
            if bool(s.get("is_late")) or str(s.get("status") or "").lower() in ("late", "muon", "diem_danh_muon"):
                unlocked_is_late = True
            if str(s.get("status") or "").lower() in ("locked", "bi_khoa"):
                restored_status = "late" if s.get("is_late") else "active"
                update_session_status(s["session_id"], restored_status)
                try:
                    record_session_unlock(int(s["session_id"]))
                except Exception:
                    pass
                try:
                    from services.face_baseline_service import _get_sync_redis
                    rc = _get_sync_redis()
                    if rc is not None:
                        rc.set(f"face_unlock_grace:{int(s['session_id'])}", "1", ex=8)
                        rc.delete(f"proctor:state:{int(s['session_id'])}")
                        rc.close()
                except Exception:
                    pass
                unlocked_session_ids.append(int(s["session_id"]))
    except Exception:
        pass

    import json
    from websocket.connection_manager import manager
    unlock_payload = {
        "type": "student_unlocked",
        "room_id": room_id,
        "student_id": student_id,
        "unlocked_by": current_user["user_id"],
        "is_late": unlocked_is_late,
        "status": "late" if unlocked_is_late else "active",
    }
    await manager.send_personal_message(
        json.dumps(unlock_payload),
        room_id,
        str(student_id),
    )
    try:
        await manager.broadcast_json(room_id, unlock_payload)
    except Exception:
        pass
    return {
        "message": "Đã gửi lệnh mở khóa bài thi cho sinh viên",
        "room_id": room_id,
        "student_id": student_id,
        "unlocked_sessions": len(unlocked_session_ids),
    }


class LateApprovalRequest(BaseModel):
    action: Literal["approve", "reject"]
    reason: Optional[str] = None


@router.post("/room/{room_id}/late-approval/{student_id}")
async def resolve_late_entry(
    room_id: int,
    student_id: int,
    payload: LateApprovalRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required),
):
    """Giảng viên duyệt hoặc từ chối sinh viên vào phòng trễ giờ."""
    verify_room_access(room_id, current_user)
    sessions = get_sessions_by_student(student_id, room_id=room_id, active_only=False)
    if not sessions:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy yêu cầu vào phòng của sinh viên")

    target_sess = next(
        (s for s in sessions if str(s.get("status") or "").lower() in ("pending_late", "rejected_late", "late")),
        sessions[0],
    )
    new_status = "late" if payload.action == "approve" else "rejected_late"
    update_session_status(target_sess["session_id"], new_status)

    import json
    from websocket.connection_manager import manager
    ws_event_type = "late_entry_approved" if payload.action == "approve" else "late_entry_rejected"
    try:
        await manager.send_personal_message(
            json.dumps({
                "type": ws_event_type,
                "room_id": room_id,
                "student_id": student_id,
                "session_id": target_sess["session_id"],
                "reason": payload.reason or "",
            }),
            room_id,
            str(student_id),
        )
        await manager.broadcast_json(room_id, {
            "type": "late_entry_resolved",
            "room_id": room_id,
            "student_id": student_id,
            "session_id": target_sess["session_id"],
            "action": payload.action,
            "status": new_status,
        })
    except Exception:
        pass

    return {
        "success": True,
        "status": new_status,
        "room_id": room_id,
        "student_id": student_id,
        "session_id": target_sess["session_id"],
    }

