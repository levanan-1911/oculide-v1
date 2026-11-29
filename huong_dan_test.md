---
name: test-fix
description: Tự động viết lại các test yếu/test giả và bổ sung test còn thiếu dựa trên kết quả từ báo cáo test-audit. Kích hoạt khi người dùng yêu cầu sửa test, bổ sung test thiếu hoặc nâng cao chất lượng test suite sau khi audit.
---

# Quy trình Sửa & Bổ sung Test Suite (Test Remediation)

Khi được yêu cầu sửa hoặc bổ sung test, đóng vai **Senior QA Engineer & Software Engineer**. Thực hiện nghiêm ngặt 4 bước dưới đây để đảm bảo mọi test mới đều có giá trị kiểm chứng thực sự.

## Bước 1: Lập kế hoạch theo Thứ tự Ưu tiên
Dựa trên báo cáo `test-audit` (hoặc phạm vi người dùng chỉ định), xử lý theo đúng thứ tự:
1. **Ưu tiên 1 (Sửa test hỏng/giả):** Viết lại các test pass ảo, gỡ bỏ mock quá đà, khắc phục async thiếu `await` và khôi phục các test bị `skip`/`Disabled` không có lý do chính đáng.
2. **Ưu tiên 2 (Bổ sung luồng cốt lõi - Cao):** Viết test cho các module nghiệp vụ chính, xác thực/phân quyền (Auth), xử lý thanh toán/dữ liệu quan trọng và các API endpoint chưa có test.
3. **Ưu tiên 3 (Edge cases - Trung bình/Thấp):** Bổ sung các case biên (`null`, rỗng, giá trị âm/cực đại, trùng lặp, lỗi mạng/DB).

> **Nguyên tắc thực thi:** Xử lý cuốn chiếu theo từng file/module (sửa xong file nào chạy kiểm chứng file đó) thay vì sửa hàng loạt cùng lúc.

## Bước 2: Tiêu chuẩn Viết Test Bắt buộc
Mọi test được viết lại hoặc thêm mới phải tuân thủ các quy tắc sau:

### 2.1. Quy tắc chung
- **Cấu trúc AAA:** Chia rõ 3 phần *Arrange* (chuẩn bị dữ liệu) → *Act* (gọi hàm/hành động) → *Assert* (kiểm chứng kết quả).
- **Mock tối thiểu (Minimal Mocking):** Chỉ mock các ranh giới bên ngoài (API bên thứ 3, dịch vụ email/SMS, thời gian hệ thống, filesystem). **Tuyệt đối không** mock chính hàm/class đang test (SUT) hoặc logic nghiệp vụ nội bộ.
- **Assertion cụ thể:** Kiểm tra chính xác giá trị trả về, mã trạng thái HTTP, nội dung lỗi, sự thay đổi trong database hoặc trạng thái hiển thị trên UI. Cấm dùng assertion lỏng lẻo như `toBeDefined()`, `is not None` làm assertion duy nhất.
- **Độc lập dữ liệu:** Mỗi test case phải tự dọn dẹp trạng thái/mock sau khi chạy, không phụ thuộc vào thứ tự chạy của test khác.

### 2.2. Quy tắc đặc thù theo Framework
- **Vitest:** Luôn dùng `await` cho async test và `expect(fn).rejects.toThrow(...)` cho lỗi bất đồng bộ; gọi `vi.restoreAllMocks()` trong `afterEach`.
- **Playwright:** Chỉ dùng web-first assertions (`await expect(locator).toBeVisible()`, `toHaveText()`...); cấm dùng `page.waitForTimeout()`; hạn chế `page.route()` chỉ dùng cho các case mô phỏng lỗi mạng/500.
- **Pytest:** Dùng `pytest.raises(SpecificException, match=...)` để bắt lỗi; tận dụng `fixture` để khởi tạo/dọn dẹp dữ liệu sạch sẽ.
- **JUnit:** Dùng `assertThrows(SpecificException.class, ...)` thay vì `try/catch`; ưu tiên kiểm tra kết quả đầu ra/trạng thái thay vì chỉ gọi `Mockito.verify(...)`.

### 2.3. Quy tắc Chống Gian Lận (Quan trọng)
- **Không bẻ cong test để ép pass:** Nếu viết test đúng theo yêu cầu nghiệp vụ mà test bị **FAIL** do lỗi trong code sản phẩm (`src/`), **DỪNG LẠI** việc ép test pass. Giữ nguyên test đó (hoặc đánh dấu rõ) và báo cáo chi tiết lỗi code sản phẩm cho người dùng. Không tự ý sửa logic code sản phẩm trừ khi người dùng cho phép.

## Bước 3: Vòng lặp Xác minh Thực tế
Sau khi hoàn tất chỉnh sửa:
1. Chạy riêng các file test vừa sửa/thêm mới để đảm bảo pass ổn định.
2. Chạy lại **toàn bộ test suite** của dự án (kèm báo cáo coverage nếu có) để chắc chắn không gây lỗi dây chuyền (regression) cho các test cũ.
3. Đối chiếu lại các dấu hiệu trong `test-audit` để đảm bảo không vô tình tạo ra test giả mới.

## Bước 4: Định dạng Báo cáo Đầu ra
Trình bày ngắn gọn, minh bạch sau khi đã chạy lệnh xác minh:

- **[TÓM TẮT THAY ĐỔI]**: Danh sách các file test đã sửa / tạo mới.
- **[CHI TIẾT ĐÃ XỬ LÝ]**:
  - Test yếu/giả đã viết lại (ghi rõ lý do và cách sửa).
  - Các test case mới đã bổ sung (phân nhóm Happy path / Error path / Edge cases).
- **[LỖI CODE SẢN PHẨM PHÁT HIỆN ĐƯỢC]** *(nếu có)*: Ghi rõ `file:dòng`, mô tả lỗi thực tế khiến test fail và đề xuất hướng sửa.
- **[KẾT QUẢ CHẠY THỰC TẾ]**: Dán nguyên văn log tổng kết từ terminal (so sánh số lượng Pass / Fail / Skip và % Coverage trước và sau khi sửa).