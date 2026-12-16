---
documentId: admin-data-access
title: Phạm vi dữ liệu và báo cáo quản trị
version: 1
effectiveDate: null
owner: Quản trị viên hệ thống
audience: [admin]
status: approved
source: Phân quyền và endpoint hiện tại; cần rà soát bảo mật trước khi dùng
---

# Phạm vi dữ liệu và báo cáo quản trị

Tài liệu nội bộ dành cho admin; không được lập chỉ mục công khai hoặc trả cho role khác.

## Truy vấn chatbot

- LLM không được tự tạo/thực thi MongoDB query.
- Backend chỉ cung cấp hàm thống kê đọc đã định nghĩa, validate tham số và kiểm tra role.
- Số liệu hiện thời phải lấy tại thời điểm hỏi, không lấy từ FAQ/RAG.
- Staff/admin chỉ nhận nhóm số liệu được cấp quyền; yêu cầu vượt quyền phải bị từ chối.
- Không trả password hash, refresh token, reset code, API key, secret hoặc dữ liệu cá nhân không cần thiết.

## Nhóm thống kê hiện có

Backend có thống kê về mượn, gia hạn, phạt, độc giả, nhân viên, diễn đàn, thông báo và danh mục. Dashboard hỗ trợ 7 ngày, 30 ngày, 12 tháng. Định nghĩa chỉ số phải đối chiếu endpoint/phiên bản đang triển khai.

## Hành động ghi dữ liệu

Chatbot bản đầu chỉ hỏi đáp và truy vấn đọc. Duyệt phiếu, đổi role, khóa tài khoản, miễn phạt, sửa cấu hình hoặc xóa dữ liệu phải thực hiện qua giao diện nghiệp vụ có xác nhận.

**CẦN QUẢN TRỊ VIÊN XÁC NHẬN:** ma trận role–metric, ngưỡng ẩn danh báo cáo nhóm nhỏ, audit truy vấn, thời gian lưu chat và xử lý câu trả lời sai.
