---
documentId: borrowing-policy
title: Quy định mượn sách
version: 1
effectiveDate: null
owner: Cần thư viện xác nhận
audience: [guest, reader]
status: approved
source: Cần văn bản/quyết định của thư viện
---

# Quy định mượn sách

Bản nháp. Các giới hạn dưới đây là giá trị mặc định trong schema `Setting`, có thể được admin thay đổi.

## Điều kiện

Độc giả cần đăng nhập, tài khoản đang hoạt động. Hệ thống hiện từ chối yêu cầu mới nếu tài khoản bị khóa, còn phạt chưa thanh toán, có sách quá hạn hoặc vượt giới hạn mượn.

## Số lượng và thời hạn

- Giới hạn: `settings.maxBooksPerLoan`; mặc định schema **5 quyển**. Hệ thống kiểm tra tổng sách đang mượn, phiếu chờ và yêu cầu mới.
- Thời hạn: `settings.loanDays`; mặc định schema **14 ngày**.
- Thời hạn bắt đầu khi nhân viên xác nhận giao sách; ngày đến hạn lưu theo từng cuốn.
- CẦN THƯ VIỆN XÁC NHẬN: giá trị chính thức, ngoại lệ, cách tính ngày làm việc/ngày nghỉ.

## Gửi và duyệt

Độc giả thêm sách vào giỏ và gửi yêu cầu. Gửi yêu cầu không đồng nghĩa đã được mượn. Nhân viên kiểm tra yêu cầu và tồn kho; tồn kho được cập nhật khi duyệt thành công.

## Trả lời giá trị hiện tại

Khi hỏi số lượng hoặc thời hạn hiện hành, chatbot phải gọi backend đọc `settings`. Không coi giá trị mặc định trong tài liệu này là cấu hình đang áp dụng.
