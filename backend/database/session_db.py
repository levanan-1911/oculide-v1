from core.config import get_db_connection
from datetime import datetime
from typing import Optional, List, Dict, Any
import json
import time
from database.room_db import get_current_vn_time

_SESSION_PROCTORING_COLS_ENSURED = False
_SESSION_COLS_RETRY_AFTER = 0.0


def ensure_session_proctoring_columns() -> bool:
    """Bổ sung cột lưu mẫu khuôn mặt, mốc mở khóa và cờ nhắc nhở thoát tab trên bảng ExamSessions (chỉ thêm cột, không tạo bảng mới)."""
    global _SESSION_PROCTORING_COLS_ENSURED, _SESSION_COLS_RETRY_AFTER
    if _SESSION_PROCTORING_COLS_ENSURED:
        return True
    now_mono = time.monotonic()
    if now_mono < _SESSION_COLS_RETRY_AFTER:
        return False
    conn = None
    cursor = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        ddl_statements = [
            "IF COL_LENGTH('ExamSessions', 'face_embedding') IS NULL ALTER TABLE ExamSessions ADD face_embedding NVARCHAR(MAX) NULL;",
            "IF COL_LENGTH('ExamSessions', 'baseline_face_url') IS NULL ALTER TABLE ExamSessions ADD baseline_face_url NVARCHAR(500) NULL;",
            "IF COL_LENGTH('ExamSessions', 'face_verified_at') IS NULL ALTER TABLE ExamSessions ADD face_verified_at DATETIME2 NULL;",
            "IF COL_LENGTH('ExamSessions', 'last_unlocked_at') IS NULL ALTER TABLE ExamSessions ADD last_unlocked_at DATETIME2 NULL;",
            "IF COL_LENGTH('ExamSessions', 'tab_warned') IS NULL ALTER TABLE ExamSessions ADD tab_warned BIT DEFAULT 0 NOT NULL;",
            "IF COL_LENGTH('ExamSessions', 'is_late') IS NULL ALTER TABLE ExamSessions ADD is_late BIT DEFAULT 0 NOT NULL;",
        ]
        for stmt in ddl_statements:
            cursor.execute(stmt)
        conn.commit()
        _SESSION_PROCTORING_COLS_ENSURED = True
        return True
    except Exception:
        # Cho phép unit test mock DB hoặc môi trường chưa có SQL Server tiếp tục chạy nhanh mà không bị timeout lặp
        _SESSION_COLS_RETRY_AFTER = time.monotonic() + 60.0
        return False
    finally:
        if cursor:
            try:
                cursor.close()
            except Exception:
                pass
        if conn:
            try:
                conn.close()
            except Exception:
                pass


def save_session_face_baseline(
    session_id: int,
    face_embedding: Any,
    baseline_face_url: Optional[str] = None,
) -> bool:
    """Lưu vector đặc trưng khuôn mặt (SFace 128-D) và ảnh xác thực check-in vào ExamSessions."""
    if not ensure_session_proctoring_columns():
        return False
    emb_json = (
        face_embedding
        if isinstance(face_embedding, str)
        else json.dumps(list(face_embedding))
    )
    now_vn = get_current_vn_time()
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            """
            UPDATE ExamSessions
            SET face_embedding = ?,
                baseline_face_url = COALESCE(?, baseline_face_url),
                face_verified_at = ?
            WHERE session_id = ?
            """,
            (emb_json, baseline_face_url, now_vn, session_id),
        )
        conn.commit()
        return cursor.rowcount > 0
    finally:
        cursor.close()
        conn.close()


def get_session_face_baseline(session_id: int) -> Optional[Dict[str, Any]]:
    """Truy vấn thông tin sinh trắc học & trạng thái nhắc nhở/mở khóa của phiên thi."""
    if not ensure_session_proctoring_columns():
        return None
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            """
            SELECT session_id, room_id, student_id, status,
                   face_embedding, baseline_face_url, face_verified_at,
                   last_unlocked_at, tab_warned
            FROM ExamSessions
            WHERE session_id = ?
            """,
            (session_id,),
        )
        row = cursor.fetchone()
        if not row:
            return None
        emb_raw = row[4]
        emb_list: Optional[List[float]] = None
        if isinstance(emb_raw, str) and emb_raw.strip():
            try:
                parsed = json.loads(emb_raw)
                if isinstance(parsed, list) and len(parsed) > 0:
                    emb_list = [float(x) for x in parsed]
            except Exception:
                emb_list = None
        return {
            "session_id": row[0],
            "room_id": row[1],
            "student_id": row[2],
            "status": row[3],
            "embedding": emb_list,
            "baseline_face_url": row[5],
            "face_verified_at": row[6],
            "last_unlocked_at": row[7],
            "tab_warned": bool(row[8]) if row[8] is not None else False,
        }
    except Exception:
        return None
    finally:
        cursor.close()
        conn.close()


def mark_session_tab_warned(session_id: int) -> bool:
    """Đánh dấu sinh viên đã sử dụng lượt nhắc nhở thoát tab lần 1 để F5 không reset lượt nhắc."""
    if not ensure_session_proctoring_columns():
        return False
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            "UPDATE ExamSessions SET tab_warned = 1 WHERE session_id = ?",
            (session_id,),
        )
        conn.commit()
        return cursor.rowcount > 0
    except Exception:
        return False
    finally:
        cursor.close()
        conn.close()


def record_session_unlock(session_id: int) -> bool:
    """Mở khóa phiên thi và ghi nhận mốc thời gian last_unlocked_at để đếm vi phạm chu kỳ mới."""
    if not ensure_session_proctoring_columns():
        return False
    now_vn = get_current_vn_time()
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            """
            UPDATE ExamSessions
            SET status = CASE WHEN COALESCE(is_late, 0) = 1 THEN 'late' ELSE 'active' END,
                last_unlocked_at = ?
            WHERE session_id = ?
            """,
            (now_vn, session_id),
        )
        conn.commit()
        return cursor.rowcount > 0
    finally:
        cursor.close()
        conn.close()

def _normalize_session_row(d: Dict[str, Any], has_extra_cols: bool) -> Dict[str, Any]:
    if has_extra_cols:
        d["is_late"] = bool(d.get("is_late", False))
    else:
        d["is_late"] = str(d.get("status") or "").lower() in ("late", "pending_late", "muon", "diem_danh_muon")
        d.setdefault("last_unlocked_at", None)
    return d


def get_session_by_id(session_id: int) -> Optional[Dict]:
    has_extra_cols = ensure_session_proctoring_columns()
    extra_select = ",\n                   COALESCE(is_late, 0) AS is_late,\n                   last_unlocked_at" if has_extra_cols else ""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(f"""
            SELECT session_id, 
                   room_id, 
                   student_id, 
                   start_time AS started_at, 
                   COALESCE(end_time, submitted_at) AS ended_at,
                   ip_address, 
                   user_agent, 
                   browser_fingerprint, 
                   status{extra_select}
            FROM ExamSessions 
            WHERE session_id = ?
        """, (session_id,))
        row = cursor.fetchone()
        if row:
            columns = [column[0] for column in cursor.description]
            return _normalize_session_row(dict(zip(columns, row)), has_extra_cols)
        return None
    finally:
        cursor.close()
        conn.close()

def get_sessions_by_room(room_id: int, active_only: bool = False) -> List[Dict]:
    has_extra_cols = ensure_session_proctoring_columns()
    extra_select = ",\n                   COALESCE(is_late, 0) AS is_late,\n                   last_unlocked_at" if has_extra_cols else ""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        where_sql = "WHERE room_id = ? AND status IN ('active', 'dang_lam', 'late')" if active_only else "WHERE room_id = ?"
        cursor.execute(f"""
            SELECT session_id, 
                   room_id, 
                   student_id, 
                   start_time AS started_at, 
                   COALESCE(end_time, submitted_at) AS ended_at,
                   ip_address, 
                   user_agent, 
                   browser_fingerprint, 
                   status{extra_select}
            FROM ExamSessions 
            {where_sql}
            ORDER BY start_time DESC
        """, (room_id,))
        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]
        return [_normalize_session_row(dict(zip(columns, row)), has_extra_cols) for row in rows]
    finally:
        cursor.close()
        conn.close()

def get_sessions_by_student(student_id: int, room_id: Optional[int] = None, active_only: bool = False) -> List[Dict]:
    has_extra_cols = ensure_session_proctoring_columns()
    extra_select = ",\n                   COALESCE(is_late, 0) AS is_late,\n                   last_unlocked_at" if has_extra_cols else ""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        where = ["student_id = ?"]
        params = [student_id]
        if room_id:
            where.append("room_id = ?")
            params.append(room_id)
        if active_only:
            where.append("status IN ('active', 'dang_lam', 'late')")
        where_sql = f"WHERE {' AND '.join(where)}"
        
        cursor.execute(f"""
            SELECT session_id, 
                   room_id, 
                   student_id, 
                   start_time AS started_at, 
                   COALESCE(end_time, submitted_at) AS ended_at,
                   ip_address, 
                   user_agent, 
                   browser_fingerprint, 
                   status{extra_select}
            FROM ExamSessions 
            {where_sql}
            ORDER BY start_time DESC
        """, tuple(params))
        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]
        return [_normalize_session_row(dict(zip(columns, row)), has_extra_cols) for row in rows]
    finally:
        cursor.close()
        conn.close()

def create_session(
    room_id: int,
    student_id: int,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
    browser_fingerprint: Optional[str] = None,
    status: str = "active",
    is_late: Optional[bool] = None,
) -> Dict:
    has_extra_cols = ensure_session_proctoring_columns()
    late_flag = bool(is_late) if is_late is not None else (str(status or "").lower() in ("late", "pending_late", "muon", "diem_danh_muon"))
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        if has_extra_cols:
            cursor.execute("""
                INSERT INTO ExamSessions (room_id, student_id, ip_address, user_agent, browser_fingerprint, status, is_late)
                OUTPUT inserted.session_id, inserted.room_id, inserted.student_id, 
                       inserted.start_time, inserted.end_time, inserted.ip_address, 
                       inserted.user_agent, inserted.browser_fingerprint, inserted.status,
                       inserted.is_late, inserted.last_unlocked_at
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (room_id, student_id, ip_address, user_agent, browser_fingerprint, status, 1 if late_flag else 0))
        else:
            cursor.execute("""
                INSERT INTO ExamSessions (room_id, student_id, ip_address, user_agent, browser_fingerprint, status)
                OUTPUT inserted.session_id, inserted.room_id, inserted.student_id, 
                       inserted.start_time, inserted.end_time, inserted.ip_address, 
                       inserted.user_agent, inserted.browser_fingerprint, inserted.status
                VALUES (?, ?, ?, ?, ?, ?)
            """, (room_id, student_id, ip_address, user_agent, browser_fingerprint, status))
        row = cursor.fetchone()
        conn.commit()
        if row:
            return {
                "session_id": row[0],
                "room_id": row[1],
                "student_id": row[2],
                "started_at": row[3],
                "ended_at": row[4],
                "ip_address": row[5],
                "user_agent": row[6],
                "browser_fingerprint": row[7],
                "status": row[8],
                "is_late": bool(row[9]) if has_extra_cols and len(row) > 9 else late_flag,
                "last_unlocked_at": row[10] if has_extra_cols and len(row) > 10 else None,
            }
        raise Exception("Không thể tạo phiên làm bài")
    finally:
        cursor.close()
        conn.close()

def update_session_status(session_id: int, status: str) -> bool:
    has_extra_cols = ensure_session_proctoring_columns()
    is_late_status = str(status or "").lower() in ("late", "pending_late", "muon", "diem_danh_muon")
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        if has_extra_cols and is_late_status:
            cursor.execute("UPDATE ExamSessions SET status = ?, is_late = 1 WHERE session_id = ?", (status, session_id))
        else:
            cursor.execute("UPDATE ExamSessions SET status = ? WHERE session_id = ?", (status, session_id))
        conn.commit()
        return cursor.rowcount > 0
    finally:
        cursor.close()
        conn.close()

def end_session(session_id: int) -> bool:
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("""
            UPDATE ExamSessions 
            SET end_time = GETDATE(), 
                submitted_at = GETDATE(), 
                status = 'completed' 
            WHERE session_id = ?
        """, (session_id,))
        conn.commit()
        return cursor.rowcount > 0
    finally:
        cursor.close()
        conn.close()
