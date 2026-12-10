import base64
import hashlib
import hmac
import json
from datetime import datetime, timedelta
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, HTTPException, Depends, status, Request
import jwt
try:
    import redis
except ImportError:
    redis = None

from schemas.livekit import LiveKitTokenRequest, LiveKitTokenResponse, LiveKitRoomResponse
from core.permissions import (
    get_current_user,
    instructor_or_admin_required,
    instructor_required,
    verify_room_access,
)
from core.config import settings
from database.room_db import (
    get_room_by_id,
    get_room_by_code,
    is_student_in_class,
    get_student_exam_session,
)
from database.enrollment_db import is_student_enrolled
from database.livekit_token_db import (
    save_livekit_token, revoke_token, revoke_user_tokens_in_room
)
from services.livekit_service import livekit_service

router = APIRouter()


def _verify_livekit_webhook_signature(raw_body: bytes, auth_header: Optional[str]) -> bool:
    """Xác thực chữ ký JWT LiveKit Webhook (HS256 + đối chiếu SHA-256 body hash)."""
    if not auth_header or not settings.LIVEKIT_API_SECRET:
        return False
    token = auth_header.strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if not token:
        return False
    try:
        claims = jwt.decode(
            token,
            settings.LIVEKIT_API_SECRET,
            algorithms=["HS256"],
            options={"verify_aud": False},
        )
        if settings.LIVEKIT_API_KEY and claims.get("iss") != settings.LIVEKIT_API_KEY:
            return False
        claimed_sha = claims.get("sha256")
        if not claimed_sha:
            return False
        expected_b64 = base64.b64encode(hashlib.sha256(raw_body).digest()).decode("ascii")
        return hmac.compare_digest(str(claimed_sha), expected_b64)
    except Exception:
        return False

def _get_redis_client():
    if redis is None:
        return None
    try:
        if settings.REDIS_PASSWORD:
            return redis.Redis(
                host=settings.REDIS_HOST,
                port=settings.REDIS_PORT,
                password=settings.REDIS_PASSWORD,
                db=settings.REDIS_DB,
                socket_timeout=2
            )
        return redis.Redis(
            host=settings.REDIS_HOST,
            port=settings.REDIS_PORT,
            db=settings.REDIS_DB,
            socket_timeout=2
        )
    except Exception:
        return None

@router.post("/tokens", response_model=LiveKitTokenResponse)
async def generate_livekit_token(
    token_req: LiveKitTokenRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Cấp phát Token kết nối máy chủ LiveKit SFU theo đúng vai trò và quyền vào phòng."""
    room = get_room_by_id(token_req.room_id)
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")

    role = (current_user.get("role") or "").lower()
    uid = int(current_user["user_id"])

    if role in ("instructor", "admin"):
        verify_room_access(token_req.room_id, current_user)
        can_publish = False
        can_subscribe = True
        can_publish_data = (role == "instructor")
        ttl_minutes = 240
    else:
        # Sinh viên phải thuộc lớp/ghi danh vào phòng và không bị khóa/trục xuất
        class_id = room.get("class_id")
        enrolled = is_student_enrolled(token_req.room_id, uid) or (
            class_id is not None and is_student_in_class(class_id, uid)
        )
        if not enrolled:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn chưa được ghi danh vào phòng thi này"
            )
        sess = get_student_exam_session(token_req.room_id, uid)
        if sess and str(sess.get("status") or "").lower() in ("locked", "bi_khoa", "disqualified", "kicked", "terminated"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phiên thi của bạn đang bị khóa hoặc đã kết thúc"
            )
        # Sinh viên chỉ được phát camera/màn hình của chính mình, TUYỆT ĐỐI không được subscribe xem thí sinh khác
        can_publish = True
        can_subscribe = False
        can_publish_data = False
        ttl_minutes = max(30, min(int(room.get("duration_minutes") or 90) + 30, 240))

    room_name = room.get("livekit_room_name") or f"room_{room['room_code']}"
    participant_identity = f"user_{uid}"

    token = livekit_service.generate_token(
        room_name=room_name,
        participant_identity=participant_identity,
        participant_name=current_user["full_name"],
        can_publish=can_publish,
        can_subscribe=can_subscribe,
        can_publish_data=can_publish_data,
        ttl_minutes=ttl_minutes,
    )

    expires_at = datetime.utcnow() + timedelta(minutes=ttl_minutes)
    try:
        save_livekit_token(
            room_id=token_req.room_id,
            user_id=uid,
            token=token,
            participant_identity=participant_identity,
            expires_at=expires_at
        )
    except Exception as e:
        print(f"Lưu ý: Không thể lưu token LiveKit vào CSDL ({e})")

    return {
        "token": token,
        "server_url": settings.LIVEKIT_URL,
        "participant_identity": participant_identity,
        "room_name": room_name
    }

@router.post("/tokens/revoke", status_code=status.HTTP_200_OK)
async def revoke_tokens_endpoint(
    data: Dict[str, Any],
    current_user: Dict[str, Any] = Depends(instructor_required)
):
    """Thu hồi quyền truyền phát video và ngắt ngay participant trên LiveKit SFU (Quyền độc quyền của Giảng viên)"""
    room_id = data.get("room_id")
    student_id = data.get("student_id")
    if not room_id or not student_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Yêu cầu cung cấp room_id và student_id")

    room = verify_room_access(int(room_id), current_user)
    revoked_count = revoke_user_tokens_in_room(int(room_id), int(student_id))

    # Ngắt kết nối trực tiếp trên LiveKit SFU
    lk_room_name = room.get("livekit_room_name") or f"room_{room['room_code']}"
    livekit_service.remove_participant(lk_room_name, f"user_{int(student_id)}")

    # Phát tín hiệu cắt stream qua Redis Pub/Sub nếu Redis khả dụng
    try:
        r = _get_redis_client()
        if r is not None:
            r.publish("ws_updates", json.dumps({
                "type": "token_revoked",
                "room_id": int(room_id),
                "student_id": int(student_id)
            }))
            r.close()
    except Exception:
        pass

    return {"status": "success", "revoked_tokens_count": revoked_count}

@router.post("/webhook")
async def livekit_webhook(request: Request):
    """Tiếp nhận sự kiện thời gian thực từ LiveKit SFU sau khi xác thực chữ ký Webhook JWT."""
    body = await request.body()
    auth_header = request.headers.get("authorization") or request.headers.get("authorize")
    if not _verify_livekit_webhook_signature(body, auth_header):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Chữ ký LiveKit Webhook không hợp lệ",
        )

    try:
        data = json.loads(body.decode("utf-8"))
        event = data.get("event")
        room_obj = data.get("room", {})
        participant = data.get("participant", {})
        room_name = room_obj.get("name")
        identity = participant.get("identity")

        if event and room_name:
            # Định tuyến sự kiện đúng về room_id tương ứng thay vì phát tán toàn hệ thống
            resolved_room_id = None
            code_candidate = room_name[5:] if isinstance(room_name, str) and room_name.startswith("room_") else room_name
            if code_candidate:
                db_room = get_room_by_code(code_candidate)
                if db_room:
                    resolved_room_id = db_room.get("room_id")

            try:
                r = _get_redis_client()
                if r is not None and resolved_room_id is not None:
                    event_payload = {
                        "type": "livekit_stream_event",
                        "room_id": int(resolved_room_id),
                        "event": event,
                        "room_name": room_name,
                        "identity": identity,
                        "timestamp": datetime.now().isoformat()
                    }
                    r.publish("ws_updates", json.dumps(event_payload))
                    r.close()
            except Exception:
                pass

        return {"status": "received"}
    except HTTPException:
        raise
    except Exception:
        return {"status": "ignored"}

@router.post("/rooms", status_code=status.HTTP_201_CREATED)
async def create_livekit_room(
    data: Dict[str, str],
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Khởi tạo phòng LiveKit SFU (kiểm tra quyền sở hữu phòng thi)"""
    room_name = (data.get("room_name") or "").strip()
    if not room_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Thiếu trường room_name")
    if (current_user.get("role") or "").lower() != "admin":
        code_candidate = room_name[5:] if room_name.startswith("room_") else room_name
        db_room = get_room_by_code(code_candidate)
        if not db_room:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không tìm thấy phòng thi tương ứng để khởi tạo LiveKit")
        verify_room_access(int(db_room["room_id"]), current_user)
    return livekit_service.create_room(room_name)

@router.delete("/rooms/{room_name}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_livekit_room(
    room_name: str,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Đóng phòng LiveKit SFU (có kiểm tra quyền sở hữu phòng đối với Giảng viên)"""
    if current_user.get("role") != "admin":
        code_candidate = room_name[5:] if room_name.startswith("room_") else room_name
        db_room = get_room_by_code(code_candidate)
        if not db_room:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phòng")
        verify_room_access(int(db_room["room_id"]), current_user)
    livekit_service.delete_room(room_name)
    return None
