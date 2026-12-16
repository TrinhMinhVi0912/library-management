---
documentId: renewal-policy
title: Quy định gia hạn sách
version: 1
effectiveDate: null
owner: Cần thư viện xác nhận
audience: [reader, staff]
status: approved
source: Quy tắc nghiệp vụ ứng dụng; cần văn bản thư viện xác nhận
---

# Quy định gia hạn sách

## Gửi và xét duyệt

Độc giả gửi yêu cầu cho từng cuốn đang mượn. Nhân viên duyệt hoặc từ chối; trong khi chờ, hạn trả hiện tại vẫn có hiệu lực.

## Điều kiện hiện có

Cuốn sách phải đang được mượn, chưa quá hạn, còn lượt gia hạn, không có lượt đặt trước đang chờ và không có yêu cầu gia hạn khác chờ xử lý cho cùng cuốn.

## Giá trị cấu hình

- Số lần tối đa: `settings.maxRenewals`; mặc định schema **2 lần**.
- Số ngày cộng mỗi lần duyệt: `settings.renewDays`; mặc định schema **7 ngày**.
- Ngày trả chỉ đổi sau khi được duyệt.
- CẦN THƯ VIỆN XÁC NHẬN giá trị chính thức, cách tính ngày và ngoại lệ.

Độc giả có thể hủy yêu cầu còn chờ nếu hệ thống cho phép. Khi từ chối, nhân viên nhập lý do. Trạng thái và số lượt còn lại phải lấy từ backend theo tài khoản đã xác thực.
