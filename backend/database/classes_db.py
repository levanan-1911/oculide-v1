from core.config import get_db_connection
from typing import Optional, List, Dict, Any, Union

def _resolve_class_id(cursor, class_id_or_code: Any) -> Optional[int]:
    """Phân giải ID số nguyên hoặc mã lớp học phần (VD: 'CS316-A') thành class_id (int)"""
    if class_id_or_code is None:
        return None
    val_str = str(class_id_or_code).strip()
    if val_str.isdigit():
        return int(val_str)
    cursor.execute("SELECT class_id FROM Classes WHERE class_code = ?", (val_str,))
    r = cursor.fetchone()
    if r:
        return r[0]
    # Khớp bổ sung với khoảng trắng được chuẩn hóa (ví dụ 'CS 202  D' -> 'CS 202 D')
    normalized = " ".join(val_str.split())
    if normalized != val_str:
        cursor.execute("SELECT class_id FROM Classes WHERE class_code = ?", (normalized,))
        r = cursor.fetchone()
        if r:
            return r[0]
    return None

def _resolve_user_id(cursor, student_id_or_ident: Any) -> Optional[int]:
    """Phân giải ID người dùng (int), MSSV (identifier_code), hoặc username thành user_id (int)"""
    if student_id_or_ident is None:
        return None
    val_str = str(student_id_or_ident).strip()
    if not val_str:
        return None

    # Ưu tiên khớp chính xác theo mã định danh (MSSV) hoặc username
    cursor.execute("""
        SELECT TOP 1 user_id FROM Users 
        WHERE identifier_code = ? OR username = ?
    """, (val_str, val_str))
    r = cursor.fetchone()
    if r:
        return r[0]

    # Nếu chuỗi là số, kiểm tra theo khóa chính user_id
    if val_str.isdigit():
        uid = int(val_str)
        cursor.execute("SELECT user_id FROM Users WHERE user_id = ?", (uid,))
        r = cursor.fetchone()
        if r:
            return r[0]

    return None

from datetime import datetime, date

def compute_class_status(start_date: Any, end_date: Any, current_status: Optional[str] = None) -> str:
    """Tự động tính toán trạng thái lớp học dựa theo thời gian bắt đầu và kết thúc"""
    today = date.today()
    if end_date:
        try:
            if hasattr(end_date, 'date'):
                end_d = end_date.date()
            else:
                end_d = datetime.fromisoformat(str(end_date).replace('Z', '')[:10]).date()
            if today > end_d:
                return 'Đã kết thúc'
        except Exception:
            pass

    if start_date:
        try:
            if hasattr(start_date, 'date'):
                start_d = start_date.date()
            else:
                start_d = datetime.fromisoformat(str(start_date).replace('Z', '')[:10]).date()
            if today < start_d:
                return 'Chưa mở'
        except Exception:
            pass

    return 'Hoạt động'

def create_class(
    class_code: str,
    class_name: str,
    instructor_id: int,
    course_code: Optional[str] = None,
    section_code: Optional[str] = None,
    semester: Optional[str] = None,
    description: Optional[str] = None,
    start_date: Optional[Any] = None,
    end_date: Optional[Any] = None,
    total_sessions: Optional[int] = 15,
    credit_hours: Optional[int] = 3
) -> Dict:
    """Tạo một lớp học phần mới trong bảng Classes với thời gian bắt đầu/kết thúc bắt buộc"""
    # Chuẩn hóa khoảng trắng và viết hoa mã lớp
    class_code = " ".join(class_code.strip().split()).upper()
    if not section_code and not course_code and class_code:
        parts = class_code.strip().split()
        if len(parts) >= 2:
            section_code = parts[-1]
            course_code = ' '.join(parts[:-1])

    if not semester and start_date:
        auto_sem = calculate_semester_by_date(start_date)
        if auto_sem:
            semester = auto_sem.get("semester_name")

    calculated_status = compute_class_status(start_date, end_date)

    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        # Kiểm tra tính tồn tại của instructor_id để tránh lỗi Foreign Key Constraint
        cursor.execute("SELECT user_id FROM Users WHERE user_id = ?", (instructor_id,))
        if not cursor.fetchone():
            # Fallback sang giảng viên đầu tiên trong hệ thống
            cursor.execute("SELECT TOP 1 user_id FROM Users WHERE role_id = 2 ORDER BY user_id ASC")
            fb_inst = cursor.fetchone()
            if fb_inst:
                instructor_id = fb_inst[0]
            else:
                # Fallback sang Quản trị viên nếu chưa có giảng viên
                cursor.execute("SELECT TOP 1 user_id FROM Users WHERE role_id = 1 ORDER BY user_id ASC")
                fb_admin = cursor.fetchone()
                if fb_admin:
                    instructor_id = fb_admin[0]

        cursor.execute("""
            INSERT INTO Classes (class_code, class_name, course_code, section_code, semester_name, instructor_id, description, status, start_date, end_date, total_sessions, credit_hours)
            OUTPUT inserted.class_id, inserted.class_code, inserted.class_name, inserted.course_code,
                   inserted.section_code, inserted.semester_name, inserted.instructor_id, inserted.description,
                   inserted.status, inserted.start_date, inserted.end_date, inserted.total_sessions, inserted.credit_hours,
                   inserted.created_at, inserted.updated_at
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            class_code, class_name, course_code, section_code, semester, instructor_id, description,
            calculated_status, start_date, end_date, total_sessions or 15, credit_hours or 3
        ))
        row = cursor.fetchone()
        conn.commit()
        if row:
            created = {
                "class_id": row[0],
                "class_code": row[1],
                "class_name": row[2],
                "course_code": row[3],
                "section_code": row[4],
                "semester": row[5],
                "instructor_id": row[6],
                "description": row[7],
                "status": row[8],
                "start_date": row[9],
                "end_date": row[10],
                "total_sessions": row[11],
                "credit_hours": row[12],
                "created_at": row[13],
                "updated_at": row[14]
            }
            cursor.execute("SELECT full_name FROM Users WHERE user_id = ?", (instructor_id,))
            inst_row = cursor.fetchone()
            created["instructor_name"] = inst_row[0] if inst_row else "Giảng viên"
            created["student_count"] = 0
            return created
        raise Exception("Không thể tạo lớp học")
    finally:
        cursor.close()
        conn.close()

def get_class_by_id(class_id: Any) -> Optional[Dict]:
    """Lấy thông tin chi tiết một lớp học phần (hỗ trợ cả int ID hoặc chuỗi mã lớp như 'CS316-A')"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_id = _resolve_class_id(cursor, class_id)
        if not real_id:
            return None
        cursor.execute("""
            SELECT c.class_id, 
                   c.class_code, 
                   c.class_name, 
                   c.course_code,
                   c.section_code,
                   c.semester_name AS semester,
                   c.instructor_id,
                   c.description, 
                   c.status,
                   c.start_date,
                   c.end_date,
                   c.total_sessions,
                   c.credit_hours,
                   c.created_at, 
                   c.updated_at, 
                   COALESCE(u.full_name, N'Chưa phân công') AS instructor_name,
                   (SELECT COUNT(1) FROM ClassEnrollments svl WHERE svl.class_id = c.class_id) AS student_count
            FROM Classes c
            LEFT JOIN Users u ON c.instructor_id = u.user_id
            WHERE c.class_id = ?
        """, (real_id,))
        row = cursor.fetchone()
        if row:
            columns = [column[0] for column in cursor.description]
            item = dict(zip(columns, row))
            auto_status = compute_class_status(item.get("start_date"), item.get("end_date"), item.get("status"))
            if auto_status != item.get("status"):
                item["status"] = auto_status
                cursor.execute("UPDATE Classes SET status = ? WHERE class_id = ?", (auto_status, real_id))
                conn.commit()
            return item
        return None
    finally:
        cursor.close()
        conn.close()

def get_classes_by_instructor(instructor_id: Optional[int] = None) -> List[Dict]:
    """Lấy danh sách các lớp học (nếu admin thì có thể xem toàn bộ)"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        if instructor_id:
            cursor.execute("""
                SELECT c.class_id, 
                       c.class_code, 
                       c.class_name, 
                       c.course_code,
                       c.section_code,
                       c.semester_name AS semester,
                       c.instructor_id,
                       c.description, 
                       c.status,
                       c.start_date,
                       c.end_date,
                       c.total_sessions,
                       c.credit_hours,
                       c.created_at, 
                       c.updated_at, 
                       COALESCE(u.full_name, N'Chưa phân công') AS instructor_name,
                       (SELECT COUNT(1) FROM ClassEnrollments svl WHERE svl.class_id = c.class_id) AS student_count
                FROM Classes c
                LEFT JOIN Users u ON c.instructor_id = u.user_id
                WHERE c.instructor_id = ?
                ORDER BY c.created_at DESC
            """, (instructor_id,))
        else:
            cursor.execute("""
                SELECT c.class_id, 
                       c.class_code, 
                       c.class_name, 
                       c.course_code,
                       c.section_code,
                       c.semester_name AS semester,
                       c.instructor_id,
                       c.description, 
                       c.status,
                       c.start_date,
                       c.end_date,
                       c.total_sessions,
                       c.credit_hours,
                       c.created_at, 
                       c.updated_at, 
                       COALESCE(u.full_name, N'Chưa phân công') AS instructor_name,
                       (SELECT COUNT(1) FROM ClassEnrollments svl WHERE svl.class_id = c.class_id) AS student_count
                FROM Classes c
                LEFT JOIN Users u ON c.instructor_id = u.user_id
                ORDER BY c.created_at DESC
            """)
        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]
        items = []
        for r in rows:
            it = dict(zip(columns, r))
            auto_status = compute_class_status(it.get("start_date"), it.get("end_date"), it.get("status"))
            if auto_status != it.get("status"):
                it["status"] = auto_status
                cursor.execute("UPDATE Classes SET status = ? WHERE class_id = ?", (auto_status, it["class_id"]))
            items.append(it)
        conn.commit()
        return items
    finally:
        cursor.close()
        conn.close()

def get_classes_by_student(student_id: int) -> List[Dict]:
    """Lấy danh sách các lớp học phần mà sinh viên đang được ghi danh"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("""
            SELECT c.class_id, 
                   c.class_code, 
                   c.class_name, 
                   c.course_code,
                   c.section_code,
                   c.semester_name AS semester,
                   c.instructor_id,
                   c.description, 
                   c.status,
                   c.start_date,
                   c.end_date,
                   c.total_sessions,
                   c.credit_hours,
                   c.created_at, 
                   c.updated_at, 
                   COALESCE(u.full_name, N'Chưa phân công') AS instructor_name,
                   (SELECT COUNT(1) FROM ClassEnrollments svl WHERE svl.class_id = c.class_id) AS student_count
            FROM Classes c
            JOIN ClassEnrollments ce ON c.class_id = ce.class_id AND ce.student_id = ?
            LEFT JOIN Users u ON c.instructor_id = u.user_id
            ORDER BY c.created_at DESC
        """, (student_id,))
        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]
        items = []
        for r in rows:
            it = dict(zip(columns, r))
            auto_status = compute_class_status(it.get("start_date"), it.get("end_date"), it.get("status"))
            if auto_status != it.get("status"):
                it["status"] = auto_status
            items.append(it)
        return items
    finally:
        cursor.close()
        conn.close()

def update_class(
    class_id: Any,
    class_code: Optional[str] = None,
    class_name: Optional[str] = None,
    course_code: Optional[str] = None,
    section_code: Optional[str] = None,
    semester: Optional[str] = None,
    description: Optional[str] = None,
    instructor_id: Optional[int] = None,
    status: Optional[str] = None,
    start_date: Optional[Any] = None,
    end_date: Optional[Any] = None,
    total_sessions: Optional[int] = None,
    credit_hours: Optional[int] = None,
) -> Optional[Dict]:
    """Cập nhật thông tin lớp học phần (hỗ trợ cả int ID hoặc chuỗi mã lớp như 'CS101')"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_id = _resolve_class_id(cursor, class_id)
        if not real_id:
            return None

        if instructor_id is not None:
            cursor.execute("SELECT user_id FROM Users WHERE user_id = ?", (instructor_id,))
            if not cursor.fetchone():
                cursor.execute("SELECT TOP 1 user_id FROM Users WHERE role_id = 2 ORDER BY user_id ASC")
                fb_inst = cursor.fetchone()
                if fb_inst:
                    instructor_id = fb_inst[0]
                else:
                    cursor.execute("SELECT TOP 1 user_id FROM Users WHERE role_id = 1 ORDER BY user_id ASC")
                    fb_admin = cursor.fetchone()
                    if fb_admin:
                        instructor_id = fb_admin[0]

        db_status = None
        if status:
            s_clean = status.strip().lower()
            if s_clean in ('da_dong', 'closed', 'da_ket_thuc', 'đã kết thúc', 'khoa'):
                db_status = 'closed'
            elif s_clean in ('dang_mo', 'open', 'active', 'hoat_dong', 'hoạt động', 'chưa mở', 'chua_mo'):
                db_status = 'open'
            else:
                db_status = 'open'

        cursor.execute("""
            UPDATE Classes
            SET class_code = COALESCE(?, class_code),
                class_name = COALESCE(?, class_name),
                course_code = COALESCE(?, course_code),
                section_code = COALESCE(?, section_code),
                semester_name = COALESCE(?, semester_name),
                description = COALESCE(?, description),
                instructor_id = COALESCE(?, instructor_id),
                status = COALESCE(?, status),
                start_date = COALESCE(?, start_date),
                end_date = COALESCE(?, end_date),
                total_sessions = COALESCE(?, total_sessions),
                credit_hours = COALESCE(?, credit_hours),
                updated_at = GETDATE()
            WHERE class_id = ?
        """, (
            class_code,
            class_name,
            course_code,
            section_code,
            semester,
            description,
            instructor_id,
            db_status,
            start_date,
            end_date,
            total_sessions,
            credit_hours,
            real_id,
        ))

        # Đồng bộ số tín chỉ trên toàn hệ thống cho toàn bộ các lớp cùng môn học (cùng course_code)
        if credit_hours is not None:
            effective_course_code = course_code
            if not effective_course_code:
                cursor.execute("SELECT course_code FROM Classes WHERE class_id = ?", (real_id,))
                c_row = cursor.fetchone()
                if c_row and c_row[0]:
                    effective_course_code = c_row[0]
            
            if effective_course_code:
                cursor.execute("""
                    UPDATE Classes
                    SET credit_hours = ?, updated_at = GETDATE()
                    WHERE course_code = ? AND class_id != ?
                """, (credit_hours, effective_course_code, real_id))

        conn.commit()
        return get_class_by_id(real_id)
    finally:
        cursor.close()
        conn.close()

def get_semester_def_by_date(t: date):
    """
    Xác định thông tin học kỳ dựa trên ngày t theo quy chuẩn thực tế:
    - Năm học bắt đầu từ ngày 10/08 hàng năm (Mốc bắt đầu hệ thống: 10/08/2026).
    - HK1: 10/08/Y đến 15/01/(Y+1)
    - HK2: 16/01/(Y+1) đến 09/06/(Y+1)
    - HK hè: 10/06/(Y+1) đến 09/08/(Y+1) (kéo dài đúng 2 tháng)
    """
    year = t.year
    month = t.month
    day = t.day

    # HK1: Từ 10/08/Y đến 15/01/(Y+1)
    if (month == 8 and day >= 10) or (month in (9, 10, 11, 12)):
        ac_year = f"{year}-{year + 1}"
        term = 1
        s_date = date(year, 8, 10)
        e_date = date(year + 1, 1, 15)
        sem_code = f"HK1_{year}_{year + 1}"
        sem_name = f"HK1 {year}-{year + 1}"
    elif month == 1 and day <= 15:
        ac_year = f"{year - 1}-{year}"
        term = 1
        s_date = date(year - 1, 8, 10)
        e_date = date(year, 1, 15)
        sem_code = f"HK1_{year - 1}_{year}"
        sem_name = f"HK1 {year - 1}-{year}"
    # HK2: Từ 16/01/(Y) đến 09/06/(Y)
    elif (month == 1 and day >= 16) or (month in (2, 3, 4, 5)) or (month == 6 and day <= 9):
        ac_year = f"{year - 1}-{year}"
        term = 2
        s_date = date(year, 1, 16)
        e_date = date(year, 6, 9)
        sem_code = f"HK2_{year - 1}_{year}"
        sem_name = f"HK2 {year - 1}-{year}"
    # HK hè: Từ 10/06/(Y) đến 09/08/(Y) (kéo dài trọn vẹn 2 tháng hè)
    else:
        ac_year = f"{year - 1}-{year}"
        term = 3
        s_date = date(year, 6, 10)
        e_date = date(year, 8, 9)
        sem_code = f"HKT_{year - 1}_{year}"
        sem_name = f"HK hè {year - 1}-{year}"

    return sem_code, sem_name, ac_year, term, s_date, e_date

def sync_semesters_realtime(cursor, today: Optional[date] = None):
    """
    Đồng bộ trạng thái học kỳ thời gian thực vào bảng Semesters:
    - Năm bắt đầu hệ thống: 2026 (Năm học 2026-2027 bắt đầu từ 10/08/2026).
    - Chỉ lưu học kỳ hiện tại (và các học kỳ đã thực sự diễn ra tính đến ngày hiện tại).
    - Tuyệt đối KHÔNG sinh sẵn bất kỳ học kỳ tương lai nào trong CSDL.
    - Nếu đang là HK1 thì trong DB CHỈ CÓ DUY NHẤT HK1.
    - Khi thời gian thực tế bước qua HK2 hoặc HK hè thì hệ thống mới tự động tính toán và bổ sung sau.
    """
    if today is None:
        today = date.today()
    try:
        # Xóa mọi học kỳ cũ trước năm 2026 hoặc học kỳ tương lai chưa bắt đầu (start_date > today)
        cursor.execute("DELETE FROM Semesters WHERE start_date < '2026-08-10' OR start_date > ?", (today,))

        # Xác định thông tin học kỳ hiện tại tương ứng với ngày today
        sem_code, sem_name, ac_year, term, s_date, e_date = get_semester_def_by_date(today)

        # Đảm bảo học kỳ hiện tại có trong CSDL
        cursor.execute("""
            IF NOT EXISTS (SELECT 1 FROM Semesters WHERE semester_code = ?)
            BEGIN
                INSERT INTO Semesters (semester_code, semester_name, academic_year, term_number, start_date, end_date, is_current, status)
                VALUES (?, ?, ?, ?, ?, ?, 1, 'active')
            END
            ELSE
            BEGIN
                UPDATE Semesters
                SET semester_name = ?, academic_year = ?, term_number = ?, start_date = ?, end_date = ?, is_current = 1, status = 'active'
                WHERE semester_code = ?
            END
        """, (sem_code, sem_code, sem_name, ac_year, term, s_date, e_date, sem_name, ac_year, term, s_date, e_date, sem_code))

        # Cập nhật các học kỳ đã kết thúc trong quá khứ thành closed và is_current = 0
        cursor.execute("""
            UPDATE Semesters
            SET is_current = 0, status = 'closed'
            WHERE end_date < ?
        """, (today,))
    except Exception as e:
        print("Lỗi đồng bộ học kỳ realtime:", e)

def calculate_semester_by_date(target_date: Optional[Union[date, datetime, str]] = None) -> Dict[str, Any]:
    """
    Tự động tính toán và xác định học kỳ (Semester) cùng năm học (AcademicYear)
    dựa trên công thức toán học và thời gian thực:
        Gọi T là ngày (mặc định là ngày hiện tại):
        Semester = { S_i | StartDate_i <= T <= EndDate_i }
        AcademicYear = AcademicYear_i
        Trong đó S_i là học kỳ có khoảng thời gian chứa ngày T.
    """
    if target_date is None:
        t = date.today()
    elif isinstance(target_date, datetime):
        t = target_date.date()
    elif isinstance(target_date, date):
        t = target_date
    elif isinstance(target_date, str):
        try:
            clean_str = str(target_date).strip().replace('Z', '')[:10]
            t = datetime.strptime(clean_str, "%Y-%m-%d").date()
        except Exception:
            t = date.today()
    else:
        t = date.today()

    # 1. Tra cứu trong bảng Semesters nếu đã tồn tại
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        try:
            sync_semesters_realtime(cursor, date.today())
            conn.commit()

            cursor.execute("""
                SELECT TOP 1 semester_code, semester_name, academic_year, term_number,
                             start_date, end_date, is_current, status
                FROM Semesters
                WHERE start_date <= ? AND ? <= end_date
                ORDER BY start_date DESC
            """, (t, t))
            row = cursor.fetchone()
            if row:
                columns = [column[0] for column in cursor.description]
                res = dict(zip(columns, row))
                res["semester"] = res["semester_name"]
                res["is_current"] = bool(res.get("is_current"))
                return res
        finally:
            cursor.close()
            conn.close()
    except Exception as e:
        print("Lỗi khi tra cứu học kỳ trong CSDL:", e)

    # 2. Tính toán động qua thuật toán (không tự ý chèn các kỳ tương lai vào DB)
    sem_code, sem_name, ac_year, term, s_date, e_date = get_semester_def_by_date(t)
    is_curr = (s_date <= date.today() <= e_date)
    stat = "active" if date.today() <= e_date else "closed"

    return {
        "semester": sem_name,
        "semester_code": sem_code,
        "semester_name": sem_name,
        "academic_year": ac_year,
        "term_number": term,
        "start_date": s_date,
        "end_date": e_date,
        "is_current": is_curr,
        "status": stat
    }

def get_all_semesters() -> List[Dict]:
    """Lấy danh sách các học kỳ từ bảng Semesters trong CSDL SQL Server (tự động cập nhật thời gian thực)"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        sync_semesters_realtime(cursor)
        conn.commit()

        cursor.execute("""
            SELECT semester_code, semester_name, academic_year, term_number, 
                   start_date, end_date, is_current, status,
                   semester_code AS ma_hoc_ky, semester_name AS ten_hoc_ky,
                   academic_year AS nam_hoc, term_number AS ky_thu,
                   start_date AS ngay_bat_dau, end_date AS ngay_ket_thuc,
                   is_current AS la_hoc_ky_hien_tai, status AS trang_thai
            FROM Semesters
            ORDER BY is_current DESC, start_date DESC
        """)
        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]
        results = []
        for r in rows:
            item = dict(zip(columns, r))
            item["is_current"] = bool(item["is_current"])
            item["la_hoc_ky_hien_tai"] = bool(item["la_hoc_ky_hien_tai"])
            results.append(item)
        return results
    except Exception as e:
        print("Lỗi khi lấy danh sách học kỳ:", e)
        return []
    finally:
        cursor.close()
        conn.close()

def delete_class(class_id: Any) -> bool:
    """Xóa một lớp học phần (hỗ trợ cả int ID hoặc mã lớp)"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_id = _resolve_class_id(cursor, class_id)
        if not real_id:
            return False
        # Gỡ liên kết phòng thi trước để tránh vi phạm khóa ngoại FK_Rooms_Classes
        cursor.execute("UPDATE Rooms SET class_id = NULL WHERE class_id = ?", (real_id,))
        cursor.execute("DELETE FROM ClassEnrollments WHERE class_id = ?", (real_id,))
        cursor.execute("DELETE FROM Classes WHERE class_id = ?", (real_id,))
        conn.commit()
        return True
    finally:
        cursor.close()
        conn.close()

def search_students(
    query: str,
    class_id: Optional[Any] = None,
    class_code: Optional[str] = None,
    limit: int = 15
) -> List[Dict]:
    """
    Tìm kiếm nhanh danh sách sinh viên đang hoạt động trong hệ thống
    Hỗ trợ tìm theo MSSV (identifier_code), Họ và tên, Email, Username.
    Nếu có class_id hoặc class_code, tự động đánh dấu sinh viên đã ghi danh (is_enrolled) trong lớp đó.
    """
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        target_class_id = _resolve_class_id(cursor, class_id)
        if not target_class_id and class_code:
            target_class_id = _resolve_class_id(cursor, class_code)

        s = f"%{query.strip()}%"
        exact = query.strip().upper()

        if target_class_id:
            sql = f"""
                SELECT TOP (?)
                    u.user_id,
                    u.username,
                    u.email,
                    u.full_name,
                    u.identifier_code AS student_id,
                    u.homeroom_class AS lop_sinh_hoat,
                    u.homeroom_class,
                    u.department,
                    u.phone_number,
                    u.is_active,
                    CASE WHEN svl.enrollment_id IS NOT NULL THEN 1 ELSE 0 END AS is_enrolled
                FROM Users u
                JOIN Roles v ON u.role_id = v.role_id
                LEFT JOIN ClassEnrollments svl ON svl.student_id = u.user_id AND svl.class_id = ?
                WHERE v.role_name = 'student'
                  AND u.is_active = 1
                  AND (
                      u.identifier_code LIKE ? 
                      OR u.full_name LIKE ? 
                      OR u.email LIKE ? 
                      OR u.username LIKE ?
                  )
                ORDER BY 
                    CASE 
                        WHEN UPPER(u.identifier_code) = ? THEN 0
                        WHEN UPPER(u.identifier_code) LIKE ? THEN 1
                        ELSE 2 
                    END,
                    u.full_name ASC
            """
            cursor.execute(sql, (limit, target_class_id, s, s, s, s, exact, f"{exact}%"))
        else:
            sql = f"""
                SELECT TOP (?)
                    u.user_id,
                    u.username,
                    u.email,
                    u.full_name,
                    u.identifier_code AS student_id,
                    u.homeroom_class AS lop_sinh_hoat,
                    u.homeroom_class,
                    u.department,
                    u.phone_number,
                    u.is_active,
                    0 AS is_enrolled
                FROM Users u
                JOIN Roles v ON u.role_id = v.role_id
                WHERE v.role_name = 'student'
                  AND u.is_active = 1
                  AND (
                      u.identifier_code LIKE ? 
                      OR u.full_name LIKE ? 
                      OR u.email LIKE ? 
                      OR u.username LIKE ?
                  )
                ORDER BY 
                    CASE 
                        WHEN UPPER(u.identifier_code) = ? THEN 0
                        WHEN UPPER(u.identifier_code) LIKE ? THEN 1
                        ELSE 2 
                    END,
                    u.full_name ASC
            """
            cursor.execute(sql, (limit, s, s, s, s, exact, f"{exact}%"))

        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]
        results = []
        seen_student_ids = set()
        for r in rows:
            item = dict(zip(columns, r))
            sid = (item.get("student_id") or "").strip().upper()
            if sid and sid in seen_student_ids:
                continue
            if sid:
                seen_student_ids.add(sid)
            item["is_active"] = bool(item["is_active"])
            item["is_enrolled"] = bool(item["is_enrolled"])
            results.append(item)
        return results
    finally:
        cursor.close()
        conn.close()

def enroll_student_to_class(
    class_id: Any,
    student_user_id: Any,
    student_name: Optional[str] = None,
    email: Optional[str] = None,
    added_by: Optional[int] = None,
    status: str = 'enrolled'
) -> Dict:
    """Ghi danh một sinh viên vào lớp học phần (ClassEnrollments)"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_class_id = _resolve_class_id(cursor, class_id)
        if not real_class_id:
            raise ValueError(f"Không tìm thấy lớp học với mã hoặc ID '{class_id}'.")

        real_student_id = _resolve_user_id(cursor, student_user_id)
        if not real_student_id:
            if student_name and student_name.strip():
                mssv = str(student_user_id).strip()
                if not email or not email.strip() or "@" not in email:
                    raise ValueError(f"Thiếu địa chỉ email hợp lệ cho sinh viên '{student_name}' ({mssv}). Hệ thống không thể tự sinh email.")
                student_email = email.strip().lower()
                from services.system_settings_manager import is_email_domain_allowed
                if not is_email_domain_allowed(student_email):
                    raise ValueError(f"Email '{student_email}' không thuộc tên miền được hệ thống cho phép.")
                cursor.execute(
                    "SELECT username, identifier_code FROM Users WHERE LOWER(email) = ?",
                    (student_email,),
                )
                dup_email = cursor.fetchone()
                if dup_email:
                    raise ValueError(
                        f"Email '{student_email}' đã thuộc về tài khoản '{dup_email[0]}' (mã {dup_email[1] or 'N/A'}). "
                        "Vui lòng nhập email khác hoặc chọn đúng MSSV của sinh viên đó."
                    )
                cursor.execute("SELECT TOP 1 role_id FROM Roles WHERE LOWER(role_name) = 'student'")
                role_row = cursor.fetchone()
                student_role_id = role_row[0] if role_row else 3
                from core.security import get_password_hash
                default_pwd_hash = get_password_hash(f"{mssv}@123")
                cursor.execute("""
                    INSERT INTO Users (username, password_hash, email, full_name, role_id, identifier_code, is_active)
                    OUTPUT inserted.user_id
                    VALUES (?, ?, ?, ?, ?, ?, 1)
                """, (mssv, default_pwd_hash, student_email, student_name.strip(), student_role_id, mssv))
                new_u = cursor.fetchone()
                if new_u:
                    real_student_id = new_u[0]
            if not real_student_id:
                raise ValueError(f"Không tìm thấy sinh viên với mã định danh hoặc ID '{student_user_id}'.")

        # Kiểm tra vai trò của người dùng: Chỉ cho phép tài khoản Sinh viên (role_id = 3 hoặc role_name = 'student')
        cursor.execute("""
            SELECT r.role_name 
            FROM Users u 
            JOIN Roles r ON u.role_id = r.role_id 
            WHERE u.user_id = ?
        """, (real_student_id,))
        role_row = cursor.fetchone()
        if role_row and str(role_row[0]).lower() != 'student':
            raise ValueError(f"Tài khoản '{student_user_id}' là {role_row[0]}, không thể ghi danh vào lớp học phần. Chỉ tài khoản sinh viên mới được ghi danh.")

        # Kiểm tra đã có chưa
        cursor.execute("""
            SELECT enrollment_id, status FROM ClassEnrollments 
            WHERE class_id = ? AND student_id = ?
        """, (real_class_id, real_student_id))
        existing = cursor.fetchone()
        if existing:
            return {
                "enrollment_id": existing[0],
                "ma_dong": existing[0],
                "class_id": real_class_id,
                "student_id": real_student_id,
                "status": existing[1],
                "already_enrolled": True,
            }

        cursor.execute("""
            INSERT INTO ClassEnrollments (class_id, student_id, enrolled_by, status, enrolled_at)
            OUTPUT inserted.enrollment_id, inserted.class_id, inserted.student_id, inserted.status, inserted.enrolled_at
            VALUES (?, ?, ?, ?, GETDATE())
        """, (real_class_id, real_student_id, added_by, status))
        row = cursor.fetchone()
        conn.commit()
        return {
            "enrollment_id": row[0],
            "ma_dong": row[0],
            "class_id": row[1],
            "student_id": row[2],
            "status": row[3],
            "enrolled_at": row[4],
            "already_enrolled": False
        }
    finally:
        cursor.close()
        conn.close()

def enroll_students_batch(
    class_id: Any,
    student_identifiers: List[Any],
    added_by: Optional[int] = None,
    status: str = 'enrolled'
) -> int:
    """Ghi danh hàng loạt sinh viên vào lớp học phần (ClassEnrollments)"""
    if not student_identifiers:
        return 0
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_class_id = _resolve_class_id(cursor, class_id)
        if not real_class_id:
            raise ValueError(f"Không tìm thấy lớp học với mã hoặc ID '{class_id}'.")

        enrolled_count = 0
        for sid in student_identifiers:
            real_student_id = _resolve_user_id(cursor, sid)
            if not real_student_id:
                continue

            # Chỉ ghi danh nếu là tài khoản sinh viên
            cursor.execute("""
                SELECT r.role_name 
                FROM Users u 
                JOIN Roles r ON u.role_id = r.role_id 
                WHERE u.user_id = ?
            """, (real_student_id,))
            role_row = cursor.fetchone()
            if role_row and str(role_row[0]).lower() != 'student':
                continue

            cursor.execute("""
                SELECT 1 FROM ClassEnrollments WHERE class_id = ? AND student_id = ?
            """, (real_class_id, real_student_id))
            if not cursor.fetchone():
                cursor.execute("""
                    INSERT INTO ClassEnrollments (class_id, student_id, enrolled_by, status, enrolled_at)
                    VALUES (?, ?, ?, ?, GETDATE())
                """, (real_class_id, real_student_id, added_by, status))
                enrolled_count += 1
        conn.commit()
        return enrolled_count
    except Exception as e:
        conn.rollback()
        raise e
    finally:
        cursor.close()
        conn.close()

def remove_student_from_class(class_id: Any, student_user_id: Any) -> bool:
    """Xóa sinh viên khỏi lớp học phần"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_class_id = _resolve_class_id(cursor, class_id)
        if not real_class_id:
            return False

        real_student_id = _resolve_user_id(cursor, student_user_id)
        if not real_student_id:
            return False

        cursor.execute("""
            DELETE FROM ClassEnrollments 
            WHERE class_id = ? AND student_id = ?
        """, (real_class_id, real_student_id))
        conn.commit()
        return cursor.rowcount > 0
    finally:
        cursor.close()
        conn.close()

def get_class_enrolled_students(class_id: Any) -> List[Dict]:
    """Lấy danh sách sinh viên ghi danh trong lớp kèm thông tin cá nhân từ Users"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_class_id = _resolve_class_id(cursor, class_id)
        if not real_class_id:
            return []

        cursor.execute("""
            SELECT 
                svl.enrollment_id,
                svl.enrollment_id AS ma_dong,
                svl.status,
                svl.enrolled_at,
                u.user_id,
                u.username,
                u.full_name,
                u.email,
                u.identifier_code AS student_id,
                u.homeroom_class AS lop_sinh_hoat,
                u.homeroom_class,
                u.department,
                u.phone_number
            FROM ClassEnrollments svl
            JOIN Users u ON svl.student_id = u.user_id
            JOIN Roles r ON u.role_id = r.role_id
            WHERE svl.class_id = ? AND LOWER(r.role_name) = 'student'
            ORDER BY svl.enrollment_id ASC
        """, (real_class_id,))
        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]
        return [dict(zip(columns, r)) for r in rows]
    finally:
        cursor.close()
        conn.close()

def get_class_rooms(class_id: Any) -> Dict[str, List[Dict[str, Any]]]:
    """Lấy danh sách các phòng Lab và Bài kiểm tra/Thi của một lớp học phần"""
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        real_class_id = _resolve_class_id(cursor, class_id)
        if not real_class_id:
            return {"labs": [], "exams": []}

        cursor.execute("""
            SELECT 
                p.room_id,
                p.room_code,
                p.room_name AS title,
                p.room_type,
                p.session_type,
                p.start_time,
                p.end_time,
                p.duration_minutes,
                p.passcode,
                p.proctoring_config AS proctor_config,
                p.status,
                p.is_active,
                (SELECT COUNT(DISTINCT bn.student_id) FROM Submissions bn WHERE bn.room_id = p.room_id) AS submission_count,
                COALESCE(
                    NULLIF((SELECT COUNT(1) FROM TemplateQuestions tq WHERE tq.template_id = p.template_id), 0),
                    (SELECT COUNT(1) FROM Questions q WHERE q.room_id = p.room_id)
                ) AS question_count
            FROM Rooms p
            WHERE p.class_id = ?
            ORDER BY p.start_time ASC, p.created_at ASC
        """, (real_class_id,))
        rows = cursor.fetchall()
        columns = [column[0] for column in cursor.description]

        from datetime import datetime, timezone, timedelta
        now_vn = datetime.now(timezone(timedelta(hours=7))).replace(tzinfo=None)

        labs = []
        exams = []

        for r_raw in rows:
            r = dict(zip(columns, r_raw))
            r_type = (r.get("room_type") or "lab").lower()
            status_db = str(r.get("status") or "scheduled").lower().strip()
            start_dt = r.get("start_time")
            end_dt = r.get("end_time")
            is_active_flag = r.get("is_active")
            is_expired = bool(end_dt and end_dt.replace(tzinfo=None) <= now_vn)
            is_inactive = is_active_flag is False or is_active_flag == 0
            is_finished = (
                status_db in ("completed", "da_dong", "ended", "da_ket_thuc", "closed", "cancelled", "da_huy")
                or is_expired
                or (status_db in ("in_progress", "dang_dien_ra") and is_inactive)
            )

            # Xác định trạng thái thân thiện cho UI
            if r_type == "exam":
                ui_status = "Đã kết thúc" if is_finished else ("Đang diễn ra" if status_db in ("in_progress", "dang_dien_ra") else "Sắp diễn ra")
                start_dt = r.get("start_time")
                end_dt = r.get("end_time")
                sched_str = ""
                if start_dt and end_dt:
                    sched_str = f"{start_dt.strftime('%H:%M')} - {end_dt.strftime('%H:%M, %d/%m/%Y')}"
                elif start_dt:
                    sched_str = start_dt.strftime('%H:%M, %d/%m/%Y')

                exams.append({
                    "room_id": r.get("room_id"),
                    "id": r.get("room_code") or str(r.get("room_id")),
                    "title": r.get("title") or "Bài kiểm tra",
                    "type": (
                        "Thi kết thúc học phần"
                        if r.get("session_type") == "FINAL"
                        else "Thi giữa kỳ"
                        if r.get("session_type") == "MIDTERM"
                        else "Kiểm tra quá trình"
                    ),
                    "room_type": r_type,
                    "sessionType": r.get("session_type"),
                    "language": "C++",
                    "durationMinutes": r.get("duration_minutes") or 60,
                    "scheduledAt": sched_str,
                    "questionCount": r.get("question_count") or 0,
                    "isProctored": True,
                    "roomCode": r.get("room_code") or "",
                    "roomPassword": r.get("passcode") or "",
                    "status": ui_status,
                    "submissionCount": r.get("submission_count") or 0,
                })
            else:
                ui_status = "Đã kết thúc" if is_finished else ("Đang mở" if status_db in ("in_progress", "dang_dien_ra") else "Chưa mở")
                start_dt = r.get("start_time")
                end_dt = r.get("end_time")

                labs.append({
                    "room_id": r.get("room_id"),
                    "id": r.get("room_code") or str(r.get("room_id")),
                    "labNumber": len(labs) + 1,
                    "title": r.get("title") or f"Lab {len(labs) + 1}",
                    "room_type": r_type,
                    "sessionType": r.get("session_type"),
                    "language": "C++",
                    "questionCount": r.get("question_count") or 0,
                    "scheduleNote": f"Phòng {r.get('room_code')}",
                    "startTime": start_dt.strftime("%H:%M, %d/%m/%Y") if start_dt else "",
                    "endTime": end_dt.strftime("%H:%M, %d/%m/%Y") if end_dt else "",
                    "durationMinutes": r.get("duration_minutes") or 120,
                    "isProctored": bool(r.get("proctor_config")),
                    "roomCode": r.get("room_code") or "",
                    "roomPassword": r.get("passcode") or "",
                    "status": ui_status,
                    "submissionCount": r.get("submission_count") or 0,
                })

        return {"labs": labs, "exams": exams}
    finally:
        cursor.close()
        conn.close()
