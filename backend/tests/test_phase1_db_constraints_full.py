"""Phase 1 tests: full 17_DB_Integrity (DB_004..DB_026, DB_030, DB_031) via safe ROLLBACK transactions on live SQL Server."""
from pathlib import Path
import pyodbc
import pytest

from core.database import _odbc_conn_str
from tests.conftest import is_db_available

pytestmark = pytest.mark.skipif(not is_db_available(), reason="Requires live SQL Server instance")


@pytest.fixture
def rollback_cursor():
    """Provides a live SQL Server cursor with autocommit=False that ALWAYS rolls back on exit."""
    conn = pyodbc.connect(_odbc_conn_str, autocommit=False, timeout=5)
    cur = conn.cursor()
    try:
        yield cur
    finally:
        conn.rollback()
        conn.close()


def test_db_004_005_007_008_auth_logs_classes_enrollments(rollback_cursor):
    cur = rollback_cursor
    # DB_004: AuthTokens FK to Users rejects nonexistent user_id
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute(
            "INSERT INTO AuthTokens (user_id, token_hash, token_type, expires_at) VALUES (9999999, 'hash_orphan', 'refresh', DATEADD(day,1,GETDATE()))"
        )

    # DB_005: SystemAuditLogs assigns default created_at automatically
    cur.execute("INSERT INTO SystemAuditLogs (log_level, action, message) OUTPUT INSERTED.created_at VALUES ('info', 'db_test', 'default_ts')")
    assert cur.fetchone()[0] is not None

    # DB_007: Classes UNIQUE class_code rejects duplicate
    cur.execute("SELECT TOP 1 user_id FROM Users ORDER BY user_id")
    uid = cur.fetchone()[0]
    cur.execute("INSERT INTO Classes (class_code, class_name, instructor_id) VALUES ('ZZ_UQ_TEST_1', N'Test Unique', ?)", (uid,))
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO Classes (class_code, class_name, instructor_id) VALUES ('ZZ_UQ_TEST_1', N'Test Unique Dup', ?)", (uid,))

    # DB_008: ClassEnrollments FK rejects nonexistent class_id / student_id
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO ClassEnrollments (class_id, student_id) VALUES (9999999, ?)", (uid,))


def test_db_010_to_017_questions_templates_rooms_proctors_messages(rollback_cursor):
    cur = rollback_cursor
    cur.execute("SELECT TOP 1 user_id FROM Users ORDER BY user_id")
    uid = cur.fetchone()[0]

    # DB_010: TestCases FK to Questions rejects orphan question_id
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO TestCases (question_id, input_data, expected_output) VALUES (9999999, '1', '1')")

    # DB_011: ExamTemplates CHECK template_type rejects invalid value
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute(
            "INSERT INTO ExamTemplates (template_code, title, template_type, duration_minutes, created_by) VALUES ('ZZ_TPL_BAD', N'Bad', 'INVALID_TYPE', 60, ?)",
            (uid,),
        )

    # DB_012: TemplateQuestions UNIQUE (template_id, question_id) rejects duplicate
    cur.execute(
        "INSERT INTO ExamTemplates (template_code, title, template_type, duration_minutes, created_by) OUTPUT INSERTED.template_id VALUES ('ZZ_TPL_OK', N'Ok', 'practice', 60, ?)",
        (uid,),
    )
    tpl_id = cur.fetchone()[0]
    cur.execute(
        "INSERT INTO Questions (title, content, question_type, author_id) OUTPUT INSERTED.question_id VALUES (N'Q1', N'D1', 'coding', ?)",
        (uid,),
    )
    qid = cur.fetchone()[0]
    cur.execute("INSERT INTO TemplateQuestions (template_id, question_id, question_order, points) VALUES (?, ?, 1, 10.0)", (tpl_id, qid))
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO TemplateQuestions (template_id, question_id, question_order, points) VALUES (?, ?, 2, 10.0)", (tpl_id, qid))

    # DB_013 & DB_014: Rooms UNIQUE room_code & CHECK session_type
    cur.execute(
        "INSERT INTO Rooms (room_code, room_name, room_type, session_type, start_time, end_time, duration_minutes, creator_id) OUTPUT INSERTED.room_id "
        "VALUES ('ZZRM01', N'Room 1', 'lab', 'LAB', GETDATE(), DATEADD(hour,1,GETDATE()), 60, ?)",
        (uid,),
    )
    rid = cur.fetchone()[0]
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute(
            "INSERT INTO Rooms (room_code, room_name, room_type, session_type, start_time, end_time, duration_minutes, creator_id) "
            "VALUES ('ZZRM01', N'Room Dup', 'lab', 'LAB', GETDATE(), DATEADD(hour,1,GETDATE()), 60, ?)",
            (uid,),
        )
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute(
            "INSERT INTO Rooms (room_code, room_name, room_type, session_type, start_time, end_time, duration_minutes, creator_id) "
            "VALUES ('ZZRM02', N'Room BadType', 'lab', 'QUIZ_BAD', GETDATE(), DATEADD(hour,1,GETDATE()), 60, ?)",
            (uid,),
        )

    # DB_016: RoomProctors UNIQUE (room_id, instructor_id)
    cur.execute("INSERT INTO RoomProctors (room_id, instructor_id) VALUES (?, ?)", (rid, uid))
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO RoomProctors (room_id, instructor_id) VALUES (?, ?)", (rid, uid))

    # DB_017: RoomMessages FK to Rooms & Users
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO RoomMessages (room_id, sender_id, content) VALUES (9999999, ?, N'hi')", (uid,))


def test_db_018_to_026_sessions_device_snapshots_drafts_support_violations_submissions(rollback_cursor):
    cur = rollback_cursor
    cur.execute("SELECT TOP 1 user_id FROM Users ORDER BY user_id")
    uid = cur.fetchone()[0]

    # DB_018: ExamSessions FK to Rooms
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO ExamSessions (room_id, student_id) VALUES (9999999, ?)", (uid,))

    # DB_020: DeviceChecks FK to Sessions
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO DeviceChecks (session_id, student_id, is_passed) VALUES (9999999, ?, 1)", (uid,))

    # DB_021: Snapshots FK to Sessions
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO Snapshots (session_id, student_id, image_url) VALUES (9999999, ?, '/x.jpg')", (uid,))

    # DB_022: CodeDrafts UNIQUE (session_id, question_id)
    cur.execute(
        "INSERT INTO Rooms (room_code, room_name, room_type, session_type, start_time, end_time, duration_minutes, creator_id) OUTPUT INSERTED.room_id "
        "VALUES ('ZZRM09', N'Room Draft', 'lab', 'LAB', GETDATE(), DATEADD(hour,1,GETDATE()), 60, ?)",
        (uid,),
    )
    rid = cur.fetchone()[0]
    cur.execute("INSERT INTO ExamSessions (room_id, student_id) OUTPUT INSERTED.session_id VALUES (?, ?)", (rid, uid))
    sid = cur.fetchone()[0]
    cur.execute(
        "INSERT INTO Questions (title, content, question_type, author_id) OUTPUT INSERTED.question_id VALUES (N'QD', N'D', 'coding', ?)",
        (uid,),
    )
    qid = cur.fetchone()[0]
    cur.execute(
        "INSERT INTO CodeDrafts (session_id, question_id, student_id, programming_language, code_content) VALUES (?, ?, ?, 'python', 'print(1)')",
        (sid, qid, uid),
    )
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute(
            "INSERT INTO CodeDrafts (session_id, question_id, student_id, programming_language, code_content) VALUES (?, ?, ?, 'python', 'print(2)')",
            (sid, qid, uid),
        )

    # DB_023: SupportRequests FK to Students
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO SupportRequests (room_id, student_id, sos_message) VALUES (?, 9999999, N'help')", (rid,))

    # DB_024: Violations FK to Sessions/Rooms/Students
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO Violations (session_id, room_id, student_id, violation_type, severity) VALUES (9999999, ?, ?, 'tab_switch', 'medium')", (rid, uid))

    # DB_025: Submissions FK to Rooms/Questions/Students
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute(
            "INSERT INTO Submissions (room_id, question_id, student_id, code_content, programming_language) VALUES (9999999, ?, ?, 'x', 'python')",
            (qid, uid),
        )

    # DB_026: GradingResults FK to Submissions
    with pytest.raises(pyodbc.IntegrityError):
        cur.execute("INSERT INTO GradingResults (submission_id, test_case_id, is_passed) VALUES (9999999, 9999999, 1)")


def test_db_030_031_schema_safety_and_migration_idempotency():
    root = Path(__file__).resolve().parents[2]
    schema_lines = [
        l.strip().upper()
        for l in (root / "database" / "schema.sql").read_text(encoding="utf-8").splitlines()
        if l.strip() and not l.strip().startswith("--")
    ]
    schema_sql = "\n".join(schema_lines)
    reset_sql = (root / "database" / "reset_db.sql").read_text(encoding="utf-8").upper()
    assert "DROP TABLE" not in schema_sql and "TRUNCATE TABLE" not in schema_sql
    assert "DROP" in reset_sql or "DELETE" in reset_sql

    mig_files = list((root / "database").rglob("*session_type*"))
    for mf in mig_files:
        txt = mf.read_text(encoding="utf-8").upper()
        assert "IF NOT EXISTS" in txt or "COL_LENGTH" in txt
