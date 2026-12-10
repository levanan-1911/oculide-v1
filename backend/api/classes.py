from fastapi import APIRouter, HTTPException, Depends, Query, status
from typing import Dict, Any, List, Optional

from schemas.classes import (
    ClassCreateRequest,
    ClassUpdateRequest,
    ClassResponse,
    StudentSearchItem,
    ClassEnrollRequest,
    ClassEnrollResponse,
    ClassBatchEnrollRequest,
    ClassBatchEnrollResponse
)
from core.permissions import get_current_user, instructor_or_admin_required, verify_class_access
from database.classes_db import (
    create_class,
    get_class_by_id,
    get_classes_by_instructor,
    get_classes_by_student,
    update_class,
    delete_class,
    search_students,
    enroll_student_to_class,
    enroll_students_batch,
    remove_student_from_class,
    get_class_enrolled_students,
    get_class_rooms,
    get_all_semesters,
    calculate_semester_by_date
)
from database.system_log_db import create_system_log

router = APIRouter()

@router.post("", response_model=ClassResponse, status_code=status.HTTP_201_CREATED)
async def add_class(
    data: ClassCreateRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Giảng viên hoặc Admin tạo một lớp học phần mới (buộc có thời gian bắt đầu, kết thúc, số buổi để tự động đóng lớp)"""
    if not data.start_date or not data.end_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tạo lớp buộc phải có thời gian bắt đầu và thời gian kết thúc để lớp tự động đóng khi hết thời gian học."
        )

    try:
        assigned_instructor_id = current_user["user_id"]
        if current_user["role"] == "admin" and data.instructor_id:
            assigned_instructor_id = data.instructor_id

        final_semester = data.semester
        if not final_semester and data.start_date:
            auto_sem = calculate_semester_by_date(data.start_date)
            if auto_sem:
                final_semester = auto_sem.get("semester_name")

        new_cls = create_class(
            class_code=data.class_code,
            class_name=data.class_name,
            instructor_id=assigned_instructor_id,
            course_code=data.course_code,
            section_code=data.section_code,
            semester=final_semester,
            description=data.description,
            start_date=data.start_date,
            end_date=data.end_date,
            total_sessions=data.total_sessions or 15,
            credit_hours=data.credit_hours or 3
        )
        try:
            u_name = current_user.get("full_name") or current_user.get("username") or "Quản trị viên"
            actor_prefix = f"Giảng viên {u_name}" if current_user.get("role") != "admin" else (f"Quản trị viên {u_name}" if "Quản trị viên" not in u_name else u_name)
            create_system_log(
                log_level="info",
                module="Quản lý lớp học",
                message=f"{actor_prefix} đã tạo lớp học phần mới: {new_cls.get('class_code')} ({new_cls.get('class_name')})",
                user_id=current_user["user_id"],
                extra_data={"class_code": new_cls.get("class_code"), "semester": new_cls.get("semester")}
            )
        except Exception:
            pass
        return new_cls
    except HTTPException:
        raise
    except Exception as e:
        err_str = str(e)
        if "UNIQUE" in err_str.upper() or "UQ" in err_str.upper():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mã lớp học đã tồn tại trong hệ thống")
        if "FOREIGN KEY" in err_str.upper() or "FK_" in err_str.upper():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Thông tin liên kết (giảng viên hoặc học kỳ) không hợp lệ")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Lỗi hệ thống khi tạo lớp học")

@router.get("", response_model=List[ClassResponse])
async def list_classes(
    instructor_id: Optional[int] = Query(None, description="Lọc theo mã giảng viên"),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy danh sách các lớp học (Giảng viên thấy lớp của mình, Admin thấy toàn bộ hoặc lọc theo instructor_id)"""
    if current_user["role"] == "admin":
        return get_classes_by_instructor(instructor_id)
    elif current_user["role"] == "instructor":
        # Giảng viên xem lớp của chính mình
        return get_classes_by_instructor(current_user["user_id"])
    else:
        # Sinh viên chỉ xem các lớp mình có ghi danh
        return get_classes_by_student(current_user["user_id"])

@router.get("/students/search", response_model=List[StudentSearchItem])
async def search_students_endpoint(
    q: str = Query(..., min_length=1, description="Từ khóa tìm kiếm (MSSV, Họ tên, Email, Tên đăng nhập)"),
    class_id: Optional[str] = Query(None, description="Mã lớp (CS316-A) hoặc ID lớp học để kiểm tra trạng thái ghi danh"),
    class_code: Optional[str] = Query(None, description="Mã lớp học để kiểm tra trạng thái ghi danh"),
    limit: int = Query(15, ge=1, le=50),
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """
    API tìm kiếm nhanh sinh viên trong hệ thống để thêm vào lớp học phần.
    Hỗ trợ cả Admin và Giảng viên.
    Tìm theo MSSV (ma_dinh_danh), Họ tên, Email, Tên đăng nhập.
    Tự động báo 'is_enrolled: True' nếu sinh viên đã có trong lớp được chỉ định.
    """
    if (current_user.get("role") or "").lower() == "instructor":
        target_cls = class_id or class_code
        if target_cls:
            verify_class_access(target_cls, current_user)
    return search_students(
        query=q,
        class_id=class_id,
        class_code=class_code,
        limit=limit
    )

@router.get("/semesters/current")
async def get_current_semester(
    date: Optional[str] = Query(None, description="Ngày cần tính toán học kỳ (YYYY-MM-DD), mặc định là ngày hiện tại")
):
    """
    Tự động tính toán học kỳ theo công thức:
        Gọi T là ngày hiện tại (hoặc ngày chỉ định):
        Semester = { S_i | StartDate_i <= T <= EndDate_i }
        AcademicYear = AcademicYear_i
        Trong đó S_i là học kỳ có khoảng thời gian chứa ngày hiện tại.
    """
    return calculate_semester_by_date(date)

@router.get("/semesters/list")
async def list_semesters():
    """Lấy danh sách các học kỳ từ bảng Semesters trong CSDL SQL Server"""
    return get_all_semesters()

@router.get("/{class_id}", response_model=ClassResponse)
async def get_class_details(
    class_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Lấy thông tin chi tiết một lớp học (có kiểm tra quyền truy cập theo vai trò)"""
    return verify_class_access(class_id, current_user)

@router.put("/{class_id}", response_model=ClassResponse)
async def edit_class(
    class_id: str,
    data: ClassUpdateRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Giảng viên hoặc Admin cập nhật thông tin lớp học"""
    cls = get_class_by_id(class_id)
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lớp học")
    if current_user["role"] != "admin" and cls["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền chỉnh sửa lớp của giảng viên khác")
        
    try:
        assigned_instructor = data.instructor_id if (current_user["role"] == "admin" and data.instructor_id is not None) else None
        updated = update_class(
            class_id,
            class_code=data.class_code,
            class_name=data.class_name,
            course_code=data.course_code,
            section_code=data.section_code,
            semester=data.semester,
            description=data.description,
            instructor_id=assigned_instructor,
            status=data.status,
            start_date=data.start_date,
            end_date=data.end_date,
            total_sessions=data.total_sessions,
            credit_hours=data.credit_hours,
        )
        if not updated:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lớp học")
        try:
            u_name = current_user.get("full_name") or current_user.get("username") or "Quản trị viên"
            actor_prefix = f"Giảng viên {u_name}" if current_user.get("role") != "admin" else (f"Quản trị viên {u_name}" if "Quản trị viên" not in u_name else u_name)
            create_system_log(
                log_level="info",
                module="Quản lý lớp học",
                message=f"{actor_prefix} đã cập nhật thông tin lớp học phần: {cls.get('class_code')} ({cls.get('class_name')})",
                user_id=current_user["user_id"]
            )
        except Exception:
            pass
        return updated
    except HTTPException:
        raise
    except HTTPException:
        raise
    except Exception as e:
        err_str = str(e)
        if "UNIQUE" in err_str.upper() or "UQ" in err_str.upper():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mã lớp học đã tồn tại trong hệ thống")
        if "FOREIGN KEY" in err_str.upper() or "FK_" in err_str.upper():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Thông tin liên kết (giảng viên hoặc học kỳ) không hợp lệ")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Lỗi hệ thống khi tạo lớp học")

@router.delete("/{class_id}", status_code=status.HTTP_200_OK)
async def remove_class(
    class_id: str,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Giảng viên xóa lớp học"""
    cls = get_class_by_id(class_id)
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lớp học")
    if current_user["role"] != "admin" and cls["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền xóa lớp của giảng viên khác")
        
    delete_class(class_id)
    try:
        u_name = current_user.get("full_name") or current_user.get("username") or "Quản trị viên"
        actor_prefix = f"Giảng viên {u_name}" if current_user.get("role") != "admin" else (f"Quản trị viên {u_name}" if "Quản trị viên" not in u_name else u_name)
        create_system_log(
            log_level="warning",
            module="Quản lý lớp học",
            message=f"{actor_prefix} đã xóa lớp học phần: {cls.get('class_code')} ({cls.get('class_name')})",
            user_id=current_user["user_id"]
        )
    except Exception:
        pass
    return {"status": "success", "message": "Đã xóa lớp học"}

@router.get("/{class_id}/students")
async def list_class_students(
    class_id: str,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Lấy danh sách sinh viên ghi danh trong lớp học phần (kiểm tra quyền sở hữu lớp)"""
    verify_class_access(class_id, current_user)
    return get_class_enrolled_students(class_id)

@router.get("/{class_id}/rooms")
async def list_class_rooms(
    class_id: str,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Lấy danh sách các bài Lab và Bài kiểm tra/Thi của lớp học phần (kiểm tra quyền sở hữu lớp)"""
    verify_class_access(class_id, current_user)
    return get_class_rooms(class_id)

@router.post("/{class_id}/students", response_model=ClassEnrollResponse)
async def enroll_student(
    class_id: str,
    data: ClassEnrollRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Ghi danh một sinh viên vào lớp học phần"""
    cls = get_class_by_id(class_id)
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lớp học")
    if current_user["role"] != "admin" and cls["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền chỉnh sửa lớp của giảng viên khác")
    
    try:
        result = enroll_student_to_class(
            class_id=class_id,
            student_user_id=data.student_user_id,
            student_name=data.student_name,
            email=data.email,
            added_by=current_user["user_id"],
            status=data.status
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        err_u = str(e).upper()
        if any(k in err_u for k in ("UNIQUE", "DUPLICATE", "2627", "2601", "UQ_")):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Sinh viên này đã được ghi danh trong lớp học phần.",
            )
        raise
    if result.get("already_enrolled"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Sinh viên này đã được ghi danh trong lớp học phần.",
        )
    try:
        u_name = current_user.get("full_name") or current_user.get("username") or "Quản trị viên"
        actor_prefix = f"Giảng viên {u_name}" if current_user.get("role") != "admin" else (f"Quản trị viên {u_name}" if "Quản trị viên" not in u_name else u_name)
        create_system_log(
            log_level="info",
            module="Quản lý lớp học",
            message=f"{actor_prefix} đã thêm sinh viên {data.student_name or data.student_user_id} vào lớp học phần {cls.get('class_code')} ({cls.get('class_name')})",
            user_id=current_user["user_id"],
            extra_data={"class_code": cls.get("class_code"), "student_id": data.student_user_id}
        )
    except Exception:
        pass
    return result

@router.post("/{class_id}/students/batch", response_model=ClassBatchEnrollResponse)
async def enroll_students_batch_endpoint(
    class_id: str,
    data: ClassBatchEnrollRequest,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Ghi danh hàng loạt sinh viên vào lớp học phần"""
    cls = get_class_by_id(class_id)
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lớp học")
    if current_user["role"] != "admin" and cls["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền chỉnh sửa lớp của giảng viên khác")

    try:
        enrolled = enroll_students_batch(
            class_id=class_id,
            student_identifiers=data.student_ids,
            added_by=current_user["user_id"],
            status=data.status or "dang_hoc"
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    try:
        u_name = current_user.get("full_name") or current_user.get("username") or "Quản trị viên"
        actor_prefix = f"Giảng viên {u_name}" if current_user.get("role") != "admin" else (f"Quản trị viên {u_name}" if "Quản trị viên" not in u_name else u_name)
        create_system_log(
            log_level="info",
            module="Quản lý lớp học",
            message=f"{actor_prefix} đã thêm {enrolled} sinh viên vào lớp học phần {cls.get('class_code')} ({cls.get('class_name')})",
            user_id=current_user["user_id"],
            extra_data={"class_code": cls.get("class_code"), "enrolled_count": enrolled}
        )
    except Exception:
        pass
    return {
        "status": "success",
        "enrolled_count": enrolled,
        "total_requested": len(data.student_ids)
    }

@router.delete("/{class_id}/students/{student_user_id}")
async def unenroll_student(
    class_id: str,
    student_user_id: str,
    current_user: Dict[str, Any] = Depends(instructor_or_admin_required)
):
    """Xóa sinh viên khỏi lớp học phần"""
    cls = get_class_by_id(class_id)
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lớp học")
    if current_user["role"] != "admin" and cls["instructor_id"] != current_user["user_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền xóa sinh viên khỏi lớp của giảng viên khác")
    
    success = remove_student_from_class(class_id, student_user_id)
    if not success:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sinh viên không có trong lớp này")
    try:
        u_name = current_user.get("full_name") or current_user.get("username") or "Quản trị viên"
        actor_prefix = f"Giảng viên {u_name}" if current_user.get("role") != "admin" else (f"Quản trị viên {u_name}" if "Quản trị viên" not in u_name else u_name)
        create_system_log(
            log_level="warning",
            module="Quản lý lớp học",
            message=f"{actor_prefix} đã xóa sinh viên ({student_user_id}) khỏi lớp học phần {cls.get('class_code')} ({cls.get('class_name')})",
            user_id=current_user["user_id"],
            extra_data={"class_code": cls.get("class_code"), "student_user_id": student_user_id}
        )
    except Exception:
        pass
    return {"status": "success", "message": "Đã xóa sinh viên khỏi lớp học"}
