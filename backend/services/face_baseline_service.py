import json
import os
import time
from datetime import datetime
from typing import Any, Dict, List, Optional

import redis

from core.config import settings
from database.session_db import get_session_face_baseline, save_session_face_baseline

_LOCAL_BASELINE_BY_SESSION: Dict[int, Dict[str, Any]] = {}
_LOCAL_BASELINE_BY_ROOM_USER: Dict[str, Dict[str, Any]] = {}
_LOCAL_BASELINE_BY_USER: Dict[int, Dict[str, Any]] = {}
_REDIS_RETRY_AFTER = 0.0


def _get_sync_redis():
    global _REDIS_RETRY_AFTER
    if time.monotonic() < _REDIS_RETRY_AFTER:
        return None
    try:
        kwargs: Dict[str, Any] = {
            "host": settings.REDIS_HOST,
            "port": settings.REDIS_PORT,
            "db": settings.REDIS_DB,
            "socket_timeout": 0.8,
            "socket_connect_timeout": 0.5,
        }
        if settings.REDIS_PASSWORD:
            kwargs["password"] = settings.REDIS_PASSWORD
        client = redis.Redis(**kwargs)
        client.ping()
        return client
    except Exception:
        _REDIS_RETRY_AFTER = time.monotonic() + 15.0
        return None


def _normalize_embedding(raw_emb: Any) -> Optional[List[float]]:
    if isinstance(raw_emb, str) and raw_emb.strip():
        try:
            raw_emb = json.loads(raw_emb)
        except Exception:
            return None
    if isinstance(raw_emb, list) and len(raw_emb) >= 64:
        try:
            return [float(x) for x in raw_emb]
        except (TypeError, ValueError):
            return None
    return None


def store_face_baseline(
    student_id: int,
    embedding: List[float],
    baseline_face_url: Optional[str] = None,
    room_id: Optional[int] = None,
    session_id: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Lưu mẫu khuôn mặt gốc (SFace embedding + URL ảnh check-in) vào ExamSessions (nếu có session_id)
    và cache Redis / bộ nhớ cục bộ cho quy trình device-check -> waiting-room -> exam-room.
    """
    clean_emb = _normalize_embedding(embedding)
    if not clean_emb:
        return {"stored": False}

    verified_iso = datetime.now().isoformat()
    payload: Dict[str, Any] = {
        "student_id": int(student_id),
        "room_id": int(room_id) if room_id is not None else None,
        "session_id": int(session_id) if session_id is not None else None,
        "embedding": clean_emb,
        "baseline_face_url": baseline_face_url,
        "verified_at": verified_iso,
    }
    serialized = json.dumps(payload)

    _LOCAL_BASELINE_BY_USER[int(student_id)] = payload
    if room_id is not None:
        _LOCAL_BASELINE_BY_ROOM_USER[f"{int(room_id)}:{int(student_id)}"] = payload
    if session_id is not None:
        _LOCAL_BASELINE_BY_SESSION[int(session_id)] = payload

    r = _get_sync_redis()
    if r is not None:
        try:
            r.set(f"face_baseline:user:{int(student_id)}", serialized, ex=3600)
            if room_id is not None:
                r.set(f"face_baseline:room:{int(room_id)}:user:{int(student_id)}", serialized, ex=86400)
            if session_id is not None:
                r.set(f"face_baseline:session:{int(session_id)}", serialized, ex=86400)
        except Exception:
            pass
        finally:
            try:
                r.close()
            except Exception:
                pass

    persisted_db = False
    if session_id is not None:
        try:
            persisted_db = save_session_face_baseline(
                int(session_id),
                clean_emb,
                baseline_face_url=baseline_face_url,
            )
        except Exception:
            persisted_db = False

    return {
        "stored": True,
        "persisted_db": persisted_db,
        "session_id": session_id,
        "baseline_face_url": baseline_face_url,
        "verified_at": verified_iso,
    }


def _mark_redis_unavailable():
    global _REDIS_RETRY_AFTER
    _REDIS_RETRY_AFTER = time.monotonic() + 15.0


def _read_redis_json(key: str) -> Optional[Dict[str, Any]]:
    r = _get_sync_redis()
    if r is None:
        return None
    try:
        raw = r.get(key)
        if not raw:
            return None
        parsed = json.loads(raw)
        if isinstance(parsed, dict) and _normalize_embedding(parsed.get("embedding")):
            return parsed
        return None
    except Exception:
        _mark_redis_unavailable()
        return None
    finally:
        try:
            r.close()
        except Exception:
            pass


def attach_pending_baseline_to_session(
    student_id: int,
    room_id: int,
    session_id: int,
) -> Optional[Dict[str, Any]]:
    """
    Nếu sinh viên đã xác thực khuôn mặt ở device-check trước khi ExamSessions được tạo/nạp,
    gắn ngay mẫu embedding + ảnh gốc đó vào ExamSessions và cache theo session_id.
    """
    existing = None
    try:
        existing = get_session_face_baseline(int(session_id))
    except Exception:
        existing = None
    if existing and existing.get("embedding"):
        return existing

    candidate = (
        _read_redis_json(f"face_baseline:room:{int(room_id)}:user:{int(student_id)}")
        or _LOCAL_BASELINE_BY_ROOM_USER.get(f"{int(room_id)}:{int(student_id)}")
        or _read_redis_json(f"face_baseline:user:{int(student_id)}")
        or _LOCAL_BASELINE_BY_USER.get(int(student_id))
    )
    if not candidate or not _normalize_embedding(candidate.get("embedding")):
        return existing

    # Chỉ dùng fallback user nếu cùng room hoặc room_id chưa gắn
    cand_room = candidate.get("room_id")
    if cand_room is not None and int(cand_room) != int(room_id):
        return existing

    store_face_baseline(
        student_id=int(student_id),
        embedding=candidate["embedding"],
        baseline_face_url=candidate.get("baseline_face_url"),
        room_id=int(room_id),
        session_id=int(session_id),
    )
    return {
        "session_id": int(session_id),
        "room_id": int(room_id),
        "student_id": int(student_id),
        "embedding": candidate["embedding"],
        "baseline_face_url": candidate.get("baseline_face_url"),
        "face_verified_at": candidate.get("verified_at"),
    }


def load_face_baseline_for_session(
    session_id: int,
    room_id: Optional[int] = None,
    student_id: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """Nạp vector khuôn mặt gốc theo thứ tự Redis session -> CSDL ExamSessions -> Redis pending room/user."""
    cached = _read_redis_json(f"face_baseline:session:{int(session_id)}")
    if cached and cached.get("embedding"):
        return cached

    local_sess = _LOCAL_BASELINE_BY_SESSION.get(int(session_id))
    if local_sess and _normalize_embedding(local_sess.get("embedding")):
        return local_sess

    db_data = None
    try:
        db_data = get_session_face_baseline(int(session_id))
    except Exception:
        db_data = None
    if db_data and db_data.get("embedding"):
        # Đồng bộ ngược lại lên Redis để các khung hình sau đọc tức thì
        payload = {
            "session_id": int(session_id),
            "room_id": db_data.get("room_id"),
            "student_id": db_data.get("student_id"),
            "embedding": db_data["embedding"],
            "baseline_face_url": db_data.get("baseline_face_url"),
            "verified_at": str(db_data.get("face_verified_at") or ""),
        }
        _LOCAL_BASELINE_BY_SESSION[int(session_id)] = payload
        r = _get_sync_redis()
        if r is not None:
            try:
                r.set(f"face_baseline:session:{int(session_id)}", json.dumps(payload), ex=86400)
            except Exception:
                pass
            finally:
                try:
                    r.close()
                except Exception:
                    pass
        return payload

    if room_id is not None and student_id is not None:
        return attach_pending_baseline_to_session(int(student_id), int(room_id), int(session_id))

    return None
