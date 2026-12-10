from typing import Optional, List, Dict, Any
from core.database import get_db_cursor, row_to_dict, rows_to_dicts
from database.room_db import get_current_vn_time

def create_snapshot(
    session_id: int,
    student_id: int,
    image_url: str,
    face_detected: bool = False,
    face_count: int = 0,
    looking_at_screen: bool = True,
    confidence_score: Optional[float] = None
) -> Dict[str, Any]:
    """Lưu bản ghi ảnh chụp webcam định kỳ từ sinh viên vào bảng Snapshots"""
    now_vn = get_current_vn_time()
    sql = """
        INSERT INTO Snapshots (
            session_id, student_id, image_url, 
            has_face, face_count, looking_at_screen, confidence_score, captured_at
        )
        OUTPUT inserted.snapshot_id, 
               inserted.session_id, 
               inserted.student_id,
               inserted.image_url, 
               inserted.has_face AS face_detected, 
               inserted.face_count,
               inserted.looking_at_screen, 
               inserted.confidence_score, 
               inserted.captured_at
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    """
    with get_db_cursor(commit=True) as cursor:
        cursor.execute(sql, (
            session_id, student_id, image_url,
            1 if face_detected else 0, face_count,
            1 if looking_at_screen else 0, confidence_score or 1.000,
            now_vn
        ))
        row = cursor.fetchone()
        result = row_to_dict(cursor, row)
        if result:
            result["face_detected"] = bool(result["face_detected"])
            result["looking_at_screen"] = bool(result["looking_at_screen"])
            result["confidence_score"] = float(result["confidence_score"]) if result["confidence_score"] is not None else 1.0
            return result
        raise RuntimeError("Không thể lưu bản ghi snapshot")

def get_snapshots_by_session(session_id: int, limit: int = 50) -> List[Dict[str, Any]]:
    """Lấy danh sách snapshot của một phiên thi, sắp xếp mới nhất trước"""
    sql = """
        SELECT TOP (?) 
            snapshot_id, 
            session_id, 
            student_id, 
            image_url,
            has_face AS face_detected, 
            face_count, 
            looking_at_screen, 
            confidence_score, 
            captured_at
        FROM Snapshots
        WHERE session_id = ?
        ORDER BY captured_at DESC
    """
    with get_db_cursor(commit=False) as cursor:
        cursor.execute(sql, (limit, session_id))
        rows = cursor.fetchall()
        results = rows_to_dicts(cursor, rows)
        for r in results:
            r["face_detected"] = bool(r["face_detected"])
            r["looking_at_screen"] = bool(r["looking_at_screen"])
            r["confidence_score"] = float(r["confidence_score"]) if r["confidence_score"] is not None else 1.0
        return results

def get_latest_snapshot_by_student(session_id: int, student_id: int) -> Optional[Dict[str, Any]]:
    """Lấy ảnh snapshot gần nhất của sinh viên trong phiên thi"""
    sql = """
        SELECT TOP 1
            snapshot_id, 
            session_id, 
            student_id, 
            image_url,
            has_face AS face_detected, 
            face_count, 
            looking_at_screen, 
            confidence_score, 
            captured_at
        FROM Snapshots
        WHERE session_id = ? AND student_id = ?
        ORDER BY captured_at DESC
    """
    with get_db_cursor(commit=False) as cursor:
        cursor.execute(sql, (session_id, student_id))
        row = cursor.fetchone()
        res = row_to_dict(cursor, row)
        if res:
            res["face_detected"] = bool(res["face_detected"])
            res["looking_at_screen"] = bool(res["looking_at_screen"])
            res["confidence_score"] = float(res["confidence_score"]) if res["confidence_score"] is not None else 1.0
        return res

def cleanup_old_snapshots(days: int = 30) -> int:
    """Dọn dẹp các snapshot cũ hơn số ngày chỉ định cả trong CSDL lẫn tệp ảnh vật lý trên ổ cứng"""
    import os
    urls_to_delete: List[str] = []
    with get_db_cursor(commit=True) as cursor:
        cursor.execute(
            """
            SELECT image_url FROM Snapshots
            WHERE captured_at < DATEADD(day, -?, GETDATE())
            """,
            (days,),
        )
        urls_to_delete = [str(r[0]) for r in cursor.fetchall() if r and r[0]]
        cursor.execute(
            """
            DELETE FROM Snapshots
            WHERE captured_at < DATEADD(day, -?, GETDATE())
            """,
            (days,),
        )
        deleted_count = cursor.rowcount

    backend_dir = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    uploads_root = os.getenv("UPLOADS_DIR") or os.path.join(backend_dir, "uploads")
    snapshots_root = os.path.realpath(os.path.join(uploads_root, "snapshots"))
    for url in urls_to_delete:
        if url.startswith("/uploads/snapshots/"):
            fname = os.path.basename(url)
            target = os.path.realpath(os.path.join(snapshots_root, fname))
            if target.startswith(snapshots_root + os.sep) and os.path.isfile(target):
                try:
                    os.remove(target)
                except OSError:
                    pass
    return deleted_count

def get_snapshot_by_id(snapshot_id: int) -> Optional[Dict[str, Any]]:
    """Lấy thông tin chi tiết một bản ghi snapshot theo snapshot_id"""
    sql = """
        SELECT snapshot_id, 
               session_id, 
               student_id, 
               image_url,
               has_face AS face_detected, 
               face_count, 
               looking_at_screen, 
               confidence_score, 
               captured_at
        FROM Snapshots
        WHERE snapshot_id = ?
    """
    with get_db_cursor(commit=False) as cursor:
        cursor.execute(sql, (snapshot_id,))
        row = cursor.fetchone()
        res = row_to_dict(cursor, row)
        if res:
            res["face_detected"] = bool(res["face_detected"])
            res["looking_at_screen"] = bool(res["looking_at_screen"])
            res["confidence_score"] = float(res["confidence_score"]) if res["confidence_score"] is not None else 1.0
        return res
