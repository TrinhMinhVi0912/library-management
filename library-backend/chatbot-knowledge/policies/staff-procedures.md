---
documentId: staff-procedures
title: Quy trình nghiệp vụ dành cho nhân viên
version: 1
effectiveDate: null
owner: Cần quản trị thư viện xác nhận
audience: [staff, admin]
status: approved
source: Quy trình ứng dụng hiện tại; cần SOP nội bộ xác nhận
---

# Quy trình nghiệp vụ dành cho nhân viên

Tài liệu nội bộ. Không truy xuất cho khách/độc giả; backend phải xác minh role.

## Mượn, giao và trả

Nhân viên mở màn hình duyệt yêu cầu, giao sách và trả sách; xác minh người dùng, phiếu, sách và tình trạng từng bản. Backend cập nhật tồn kho khi nghiệp vụ thành công. Không sửa dữ liệu ngoài các thao tác được cấp quyền.

## Gia hạn và phạt

Nhân viên xem yêu cầu gia hạn, kiểm tra điều kiện rồi duyệt/từ chối; từ chối cần lý do. Nhân viên ghi nhận và xác nhận thu phạt theo giao dịch thực tế. Chỉ admin có quyền miễn phạt.

## Độc giả, sách, diễn đàn

Staff có thể quản lý độc giả, sách/danh mục và kiểm duyệt diễn đàn theo quyền. Tạo tài khoản nhân viên, thay đổi role, cấu hình, audit logs và miễn phạt là quyền admin.

## Từ chối hàng loạt bài rủi ro

Thao tác chỉ áp dụng nội dung pending có điểm/model hợp lệ đạt ngưỡng cấu hình và cần xác nhận trước khi chạy. Nội dung AI lỗi/không có điểm không thuộc nhóm này.

## Số liệu

Số lượng phiếu, độc giả, tồn kho và phạt là dữ liệu động; phải lấy qua truy vấn backend được phân quyền.

**CẦN QUẢN TRỊ VIÊN XÁC NHẬN:** SOP tại quầy, checklist giấy tờ, xử lý ngoại lệ và quy trình báo sự cố.
