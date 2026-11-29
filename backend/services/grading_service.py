import math
from typing import Dict, Any, List
from database.submission_db import (
    get_submission_by_id,
    update_submission_status,
    save_grading_results,
)
from database.question_db import get_question_by_id
from database.system_log_db import create_system_log
from core.config import settings
from services.docker_sandbox_service import sandbox_service


def allocate_test_case_points(test_cases: List[Dict[str, Any]], max_points: float) -> List[float]:
    """
    Phân bổ chính xác `max_points` cho từng test case theo đơn vị 0.01 (khớp DECIMAL(5,2))
    bằng thuật toán Largest Remainder sao cho tổng điểm toàn bộ test case LUÔN bằng đúng `max_points`
    (tránh lỗi làm tròn 3.33 * 3 = 9.99 thay vì 10.00).
    """
    n = len(test_cases)
    if n == 0:
        return []

    total_cents = int(round(max(0.0, float(max_points or 0.0)) * 100))
    if total_cents == 0:
        return [0.0] * n

    raw_weights = [max(0.0, float(tc.get("points") or 0.0)) for tc in test_cases]
    weight_sum = sum(raw_weights)
    weights = raw_weights if weight_sum > 0 else [1.0] * n
    weight_sum = sum(weights)

    exact_shares = [(w / weight_sum) * total_cents for w in weights]
    floor_cents = [
        int(round(val)) if abs(val - round(val)) < 1e-9 else int(math.floor(val))
        for val in exact_shares
    ]

    remainder = total_cents - sum(floor_cents)
    if remainder > 0:
        order = sorted(
            range(n),
            key=lambda i: (exact_shares[i] - floor_cents[i], -i),
            reverse=True,
        )
        for idx in order[:remainder]:
            floor_cents[idx] += 1
    elif remainder < 0:
        order = sorted(
            range(n),
            key=lambda i: (exact_shares[i] - floor_cents[i], i),
        )
        for idx in order[:-remainder]:
            if floor_cents[idx] > 0:
                floor_cents[idx] -= 1

    return [round(c / 100.0, 2) for c in floor_cents]


def grade_submission_sync(
    submission_id: int,
    question_id: int,
    code_content: str,
    language: str,
) -> Dict[str, Any]:
    """
    Chấm điểm đồng bộ (không phụ thuộc Celery) dùng DockerSandboxService
    (tự fallback sang Subprocess Runner nếu Docker chưa bật).
    """
    update_submission_status(submission_id, "grading")

    submission = get_submission_by_id(submission_id)
    if not submission:
        create_system_log(
            log_level="error",
            module="AutoGrader",
            message=f"Không tìm thấy bài nộp ID {submission_id} khi tiến hành chấm bài",
        )
        return {"status": "failed", "error": "Submission not found"}

    question = get_question_by_id(question_id)
    if not question:
        update_submission_status(submission_id, "failed")
        return {"status": "failed", "error": "Question not found"}

    test_cases = question.get("test_cases", [])
    q_max_points = float(question.get("max_points") or 10.0)
    allocated_points = allocate_test_case_points(test_cases, q_max_points)
    time_limit_ms = question.get("time_limit_ms") or 2000
    time_limit_per_tc = max(1, min(int(time_limit_ms / 1000) + 1, settings.SANDBOX_TIME_LIMIT_S))
    mem_limit_mb = question.get("memory_limit_mb") or 128

    results_list = []
    total_earned_points = 0.0

    try:
        for idx, tc in enumerate(test_cases):
            tc_input = tc.get("input_data", "")
            tc_expected = tc.get("expected_output", "")
            tc_points = allocated_points[idx] if idx < len(allocated_points) else 0.0

            exec_result = sandbox_service.execute_code(
                code=code_content,
                language=language,
                stdin_data=tc_input,
                time_limit=time_limit_per_tc,
                memory_limit_mb=mem_limit_mb,
            )

            is_match = (
                exec_result.get("is_passed", False)
                and sandbox_service.compare_output(exec_result.get("stdout", ""), tc_expected)
            )
            earned = tc_points if is_match else 0.0
            total_earned_points = round(total_earned_points + earned, 2)

            results_list.append(
                {
                    "test_case_id": tc["test_case_id"],
                    "is_passed": is_match,
                    "actual_output": (exec_result.get("stdout") or "")[:2000],
                    "execution_time_ms": exec_result.get("execution_ms", 0.0),
                    "memory_used_mb": exec_result.get("memory_mb", 0.0),
                    "error_message": exec_result.get("error"),
                    "points_earned": earned,
                }
            )

        if results_list and all(r["is_passed"] for r in results_list):
            total_earned_points = round(q_max_points, 2)

        save_grading_results(submission_id, results_list, final_status="completed")
        return {
            "status": "completed",
            "submission_id": submission_id,
            "total_points": total_earned_points,
            "passed_tests": len([r for r in results_list if r["is_passed"]]),
            "total_tests": len(results_list),
        }
    except Exception as e:
        update_submission_status(submission_id, "failed")
        create_system_log(
            log_level="error",
            module="AutoGrader",
            message=f"Lỗi khi chấm bài nộp ID {submission_id}: {str(e)}",
            extra_data={"submission_id": submission_id, "error": str(e)},
        )
        return {"status": "failed", "error": str(e)}
