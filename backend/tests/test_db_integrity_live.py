"""Live SQL Server 2022 schema, views, constraints, and Unicode integrity tests (17_DB_Integrity)."""
import pytest
from core.database import get_db_cursor
from tests.conftest import is_db_available

pytestmark = pytest.mark.skipif(not is_db_available(), reason="Requires live SQL Server instance")

EXPECTED_TABLES = {
    "Roles",
    "Users",
    "AuthTokens",
    "SystemAuditLogs",
    "ExamProctoringLogs",
    "Semesters",
    "Classes",
    "ClassEnrollments",
    "Questions",
    "TestCases",
    "ExamTemplates",
    "TemplateQuestions",
    "Rooms",
    "RoomProctors",
    "RoomMessages",
    "ExamSessions",
    "DeviceChecks",
    "Snapshots",
    "CodeDrafts",
    "SupportRequests",
    "Violations",
    "Submissions",
    "GradingResults",
}

EXPECTED_VIEWS = {"vw_RoomOverview", "vw_ViolationReport"}


def test_db_all_23_tables_and_2_views_exist():
    with get_db_cursor(commit=False) as cursor:
        cursor.execute(
            "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE'"
        )
        tables = {row[0] for row in cursor.fetchall()}
        cursor.execute("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.VIEWS")
        views = {row[0] for row in cursor.fetchall()}

    missing_tables = EXPECTED_TABLES - tables
    missing_views = EXPECTED_VIEWS - views
    assert not missing_tables, f"Missing tables: {missing_tables}"
    assert not missing_views, f"Missing views: {missing_views}"


def test_db_roles_seeded_and_constraints_indexes_present():
    with get_db_cursor(commit=False) as cursor:
        cursor.execute("SELECT LOWER(role_name) FROM Roles")
        roles = {row[0] for row in cursor.fetchall()}
        assert {"admin", "instructor", "student"}.issubset(roles)

        cursor.execute(
            "SELECT CONSTRAINT_TYPE, COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS GROUP BY CONSTRAINT_TYPE"
        )
        counts = dict(cursor.fetchall())
        assert counts.get("PRIMARY KEY", 0) == 23
        assert counts.get("FOREIGN KEY", 0) >= 30
        assert counts.get("UNIQUE", 0) >= 9
        assert counts.get("CHECK", 0) >= 4

        cursor.execute("SELECT COUNT(*) FROM sys.indexes WHERE is_hypothetical = 0 AND type > 0")
        assert cursor.fetchone()[0] >= 25


def test_db_views_queryable_and_vietnamese_nvarchar_roundtrip():
    with get_db_cursor(commit=False) as cursor:
        cursor.execute("SELECT TOP 5 room_id, room_code FROM vw_RoomOverview")
        cursor.fetchall()
        cursor.execute("SELECT TOP 5 violation_id, violation_type FROM vw_ViolationReport")
        cursor.fetchall()

        sample = "Lập trình hướng đối tượng — Đại học Duy Tân 🧪"
        cursor.execute("SELECT CAST(? AS NVARCHAR(200))", (sample,))
        assert cursor.fetchone()[0] == sample
