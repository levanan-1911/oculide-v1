from typing import List, Dict, Any, Optional
from core.database import get_db_cursor, rows_to_dicts

def get_student_exam_results(room_id: int, student_id: int) -> List[Dict[str, Any]]:
    """Gọi Stored Procedure sp_GetStudentExamResults lấy kết quả thi chi tiết theo câu hỏi"""
    sql = "EXEC sp_GetStudentExamResults @room_id = ?, @student_id = ?"
    with get_db_cursor(commit=False) as cursor:
        cursor.execute(sql, (room_id, student_id))
        rows = cursor.fetchall()
        return rows_to_dicts(cursor, rows)

def get_online_students_in_room(room_id: int) -> List[Dict[str, Any]]:
    """Gọi Stored Procedure sp_GetOnlineStudents lấy danh sách sinh viên đang online và số vi phạm"""
    sql = "EXEC sp_GetOnlineStudents @room_id = ?"
    with get_db_cursor(commit=False) as cursor:
        cursor.execute(sql, (room_id,))
        rows = cursor.fetchall()
        return rows_to_dicts(cursor, rows)

def get_room_scoreboard(room_id: int, sort_by: str = "score") -> List[Dict[str, Any]]:
    """
    Tính toán bảng điểm thời gian thực (Scoreboard) của toàn bộ sinh viên trong phòng:
    Tổng điểm đạt được, số câu đã giải, số lần nộp bài, thời gian nộp bài cuối cùng,
    cùng thống kê và thứ hạng theo số lần vi phạm.
    """
    sql = """
        SELECT 
            u.user_id AS student_id,
            u.username,
            u.full_name AS student_name,
            u.identifier_code AS student_code,
            COALESCE(sub_summary.total_score, 0) AS total_score,
            COALESCE(sub_summary.solved_questions, 0) AS solved_questions,
            COALESCE(sub_summary.submission_count, 0) AS total_submissions,
            sub_summary.last_submission_time,
            COALESCE(vio_summary.violation_count, 0) AS violation_count,
            COALESCE(vio_summary.confirmed_violation_count, 0) AS confirmed_violation_count,
            COALESCE(vio_summary.pending_violation_count, 0) AS pending_violation_count,
            COALESCE(vio_summary.risk_score, 0) AS risk_score
        FROM Users u
        JOIN Roles r ON u.role_id = r.role_id
        JOIN (
            SELECT svl.student_id
            FROM ClassEnrollments svl
            JOIN Rooms pt ON pt.class_id = svl.class_id
            WHERE pt.room_id = ?
            UNION
            SELECT student_id FROM ExamSessions WHERE room_id = ?
        ) enr ON u.user_id = enr.student_id
        LEFT JOIN (
            SELECT
                best_per_q.student_id,
                SUM(best_per_q.best_points) AS total_score,
                COUNT(DISTINCT CASE WHEN best_per_q.best_points > 0 THEN best_per_q.question_id END) AS solved_questions,
                SUM(best_per_q.attempt_count) AS submission_count,
                MAX(best_per_q.last_time) AS last_submission_time
            FROM (
                SELECT
                    s.student_id,
                    s.question_id,
                    MAX(gr_points.points_earned) AS best_points,
                    COUNT(s.submission_id) AS attempt_count,
                    MAX(s.submitted_at) AS last_time
                FROM Submissions s
                JOIN Questions q ON s.question_id = q.question_id
                CROSS APPLY (
                    SELECT COALESCE(
                        CASE
                            WHEN COUNT(*) > 0
                                 AND SUM(CASE WHEN gr.is_passed = 1 THEN 1 ELSE 0 END) = COUNT(*)
                                 AND COUNT(*) >= (SELECT COUNT(*) FROM TestCases tc_all WHERE tc_all.question_id = s.question_id)
                            THEN q.max_points
                            ELSE CASE
                                WHEN SUM(CASE WHEN gr.is_passed = 1 THEN COALESCE(gr.score_awarded, tc.points) ELSE 0 END) > q.max_points
                                THEN q.max_points
                                ELSE SUM(CASE WHEN gr.is_passed = 1 THEN COALESCE(gr.score_awarded, tc.points) ELSE 0 END)
                            END
                        END, 0
                    ) AS points_earned
                    FROM GradingResults gr
                    JOIN TestCases tc ON gr.test_case_id = tc.test_case_id
                    WHERE gr.submission_id = s.submission_id
                ) gr_points
                WHERE s.room_id = ?
                GROUP BY s.student_id, s.question_id
            ) best_per_q
            GROUP BY best_per_q.student_id
        ) sub_summary ON u.user_id = sub_summary.student_id
        LEFT JOIN (
            SELECT
                v.student_id,
                COUNT(CASE
                    WHEN (v.review_status IS NULL OR v.review_status != 'rejected')
                     AND LOWER(COALESCE(v.severity, 'warning')) != 'low'
                    THEN 1
                END) AS violation_count,
                COUNT(CASE WHEN v.review_status = 'confirmed' THEN 1 END) AS confirmed_violation_count,
                COUNT(CASE WHEN v.review_status IS NULL OR v.review_status = 'pending' THEN 1 END) AS pending_violation_count,
                COALESCE(SUM(
                    CASE
                        WHEN v.review_status = 'rejected' THEN 0
                        WHEN LOWER(v.severity) = 'critical' THEN 6
                        WHEN LOWER(v.severity) = 'high' THEN 4
                        WHEN LOWER(v.severity) IN ('medium', 'warning') THEN 2
                        ELSE 0
                    END
                ), 0) AS risk_score
            FROM Violations v
            WHERE v.room_id = ?
            GROUP BY v.student_id
        ) vio_summary ON u.user_id = vio_summary.student_id
        WHERE LOWER(r.role_name) = 'student'
        ORDER BY total_score DESC, last_submission_time ASC
    """
    with get_db_cursor(commit=False) as cursor:
        cursor.execute("""
            SELECT COALESCE(q_tpl.max_pts, q_room.max_pts, 0) AS max_room_points,
                   COALESCE(NULLIF(q_tpl.total_q, 0), NULLIF(q_room.total_q, 0), 0) AS total_questions
            FROM (SELECT 1 AS dummy) d
            OUTER APPLY (
                SELECT SUM(COALESCE(ctd.points, q.max_points)) AS max_pts,
                       COUNT(*) AS total_q
                FROM Rooms p
                JOIN TemplateQuestions ctd ON p.template_id = ctd.template_id
                JOIN Questions q ON ctd.question_id = q.question_id
                WHERE p.room_id = ?
            ) q_tpl
            OUTER APPLY (
                SELECT SUM(max_points) AS max_pts,
                       COUNT(*) AS total_q
                FROM Questions
                WHERE room_id = ? AND is_active = 1
            ) q_room
        """, (room_id, room_id))
        max_pts_row = cursor.fetchone()
        max_room_points = float(max_pts_row[0]) if max_pts_row and max_pts_row[0] is not None else 0.0
        total_questions = (
            int(max_pts_row[1])
            if max_pts_row and len(max_pts_row) > 1 and max_pts_row[1] is not None
            else 0
        )

        cursor.execute(sql, (room_id, room_id, room_id, room_id))
        rows = cursor.fetchall()
        scoreboard = rows_to_dicts(cursor, rows)
        
        # Gán thứ hạng điểm (Rank), tổng số câu, điểm quy đổi thang 10 & chuẩn hóa số vi phạm
        for rank, item in enumerate(scoreboard, start=1):
            item["rank"] = rank
            raw_score = float(item["total_score"]) if item["total_score"] is not None else 0.0
            item["total_score"] = raw_score
            item["max_room_points"] = max_room_points
            item["total_questions"] = total_questions
            item["score_scale_10"] = (
                round((raw_score / max_room_points) * 10.0, 1)
                if max_room_points > 0
                else raw_score
            )
            item["violation_count"] = int(item.get("violation_count") or 0)
            item["confirmed_violation_count"] = int(item.get("confirmed_violation_count") or 0)
            item["pending_violation_count"] = int(item.get("pending_violation_count") or 0)
            item["risk_score"] = int(item.get("risk_score") or 0)

        # Gán hạng vi phạm (#1 = vi phạm nhiều nhất trong phòng; thí sinh 0 vi phạm không gắn hạng vi phạm)
        violators = sorted(
            [it for it in scoreboard if it["violation_count"] > 0],
            key=lambda x: (-x["violation_count"], -x["risk_score"], -x["total_score"]),
        )
        prev_key = None
        current_v_rank = 0
        v_rank_by_sid: Dict[Any, int] = {}
        for idx, it in enumerate(violators, start=1):
            key = (it["violation_count"], it["risk_score"])
            if key != prev_key:
                current_v_rank = idx
                prev_key = key
            v_rank_by_sid[it["student_id"]] = current_v_rank

        for item in scoreboard:
            item["violation_rank"] = v_rank_by_sid.get(item["student_id"])

        if sort_by == "violations_desc":
            scoreboard.sort(
                key=lambda x: (-x["violation_count"], -x["risk_score"], -x["total_score"])
            )
        elif sort_by == "violations_asc":
            scoreboard.sort(
                key=lambda x: (x["violation_count"], x["risk_score"], -x["total_score"])
            )
        return scoreboard
