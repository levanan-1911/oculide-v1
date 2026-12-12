from fastapi import APIRouter, HTTPException, Depends, status as http_status
from typing import Dict, Any, List, Optional

from schemas.support import SupportRequestCreate, SupportStatusUpdate, SupportRequestResponse
from core.permissions import get_current_user, instructor_or_admin_required, verify_room_access, verify_student_room_access
from database.support_db import (
    create_support_request,
    get_support_request_by_id,
    get_support_requests_by_student,
    get_support_requests_by_room,
    update_support_request_status
)
from database.room_db import get_room_by_id
from websocket.connection_manager import manager

router = APIRouter()

@router.post("", response_model=SupportRequestResponse, status_code=http_status.HTTP_201_CREATED)
async def submit_support_request(
    data: SupportRequestCreate,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Sinh viên gửi yêu cầu hỗ trợ kỹ thuật khẩn cấp trong phòng thi/thực hành"""
    room = get_room_by_id(data.room_id)
    if not room:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
    if (current_user.get("role") or "").lower() == "student":
        verify_student_room_access(room, current_user)
    else:
        verify_room_access(data.room_id, current_user)
        
    request_data = create_support_request(
        room_id=data.room_id,
        student_id=current_user["user_id"],
        session_id=data.session_id,
        issue_type=data.issue_type,
        message=data.message
    )
    request_data["student_name"] = current_user.get("full_name")
    request_data["student_code"] = (
        current_user.get("student_id")
        or current_user.get("identifier_code")
        or current_user.get("username")
        or str(current_user["user_id"])
    )

    ws_payload = {
        **request_data,
        "created_at": request_data["created_at"].isoformat() if hasattr(request_data.get("created_at"), "isoformat") else request_data.get("created_at"),
        "resolved_at": request_data["resolved_at"].isoformat() if hasattr(request_data.get("resolved_at"), "isoformat") else request_data.get("resolved_at"),
    }

    # Phát sự kiện Real-time thông báo cho giám thị phụ trách phòng
    try:
        await manager.broadcast_json(data.room_id, {
            "type": "support_request_alert",
            "data": ws_payload
        })
    except Exception:
        pass

    return request_data

@router.get("/my-requests", response_model=List[SupportRequestResponse])
async def list_my_support_requests(
    room_id: Optional[int] = None,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Sinh viên xem danh sách các yêu cầu hỗ trợ kỹ thuật của mình"""
    return get_support_requests_by_student(current_user["user_id"], room_id=room_id)

@router.get("/room/{room_id}", response_model=List[SupportRequestResponse])
async def list_room_support_requests(
    room_id: int,
    status: Optional[str] = None,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Giám thị / Giảng viên xem các yêu cầu cứu hộ trong phòng thi"""
    verify_room_access(room_id, current_user)
    return get_support_requests_by_room(room_id, status_filter=status)

@router.patch("/{request_id}/status", response_model=SupportRequestResponse)
async def change_support_status(
    request_id: int,
    body: SupportStatusUpdate,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Giám thị cập nhật trạng thái xử lý yêu cầu (in_progress, resolved, rejected)"""
    req = get_support_request_by_id(request_id)
    if not req:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Không tìm thấy yêu cầu hỗ trợ")
        
    room = get_room_by_id(req["room_id"])
    if current_user["role"] != "admin" and room and room["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=http_status.HTTP_403_FORBIDDEN, detail="Không có quyền xử lý yêu cầu của phòng này")

    updated = update_support_request_status(
        request_id=request_id,
        new_status=body.status,
        resolved_by=current_user["user_id"]
    )
    if not updated:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Không tìm thấy yêu cầu hỗ trợ")

    ws_updated = {
        **updated,
        "created_at": updated["created_at"].isoformat() if hasattr(updated.get("created_at"), "isoformat") else updated.get("created_at"),
        "resolved_at": updated["resolved_at"].isoformat() if hasattr(updated.get("resolved_at"), "isoformat") else updated.get("resolved_at"),
    }

    # Phát thông báo Real-time cập nhật trạng thái cho sinh viên trong phòng
    try:
        await manager.broadcast_json(req["room_id"], {
            "type": "support_status_update",
            "data": ws_updated
        })
    except Exception:
        pass

    return updated
