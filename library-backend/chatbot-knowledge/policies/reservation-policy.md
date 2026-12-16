---
documentId: reservation-policy
title: Quy định đặt trước sách
version: 1
effectiveDate: null
owner: Cần thư viện xác nhận
audience: [reader, staff]
status: approved
source: Quy trình ứng dụng hiện tại; cần thư viện xác nhận
---

# Quy định đặt trước sách

## Đăng ký và hàng chờ

Độc giả đăng nhập có thể đặt trước khi chức năng khả dụng. Hệ thống xử lý hàng FIFO: lượt hợp lệ đến trước được xét trước.

## Khi sách sẵn sàng

Khi bản sách được phân cho độc giả, lượt chuyển sang sẵn sàng và hệ thống gửi thông báo. Độc giả được giữ lượt có thể gửi yêu cầu mượn; khi duyệt, kho không bị trừ lần thứ hai.

## Thời gian giữ

- Cấu hình: `settings.reservationHoldDays`; mặc định schema **3 ngày**.
- Khi lượt hết hạn hoặc bị hủy, bản sách chuyển cho người tiếp theo hoặc trả về kho.
- CẦN THƯ VIỆN XÁC NHẬN cách tính thời gian, nhắc hạn và ngoại lệ.

Trạng thái/lịch sử lượt cá nhân phải lấy từ backend sau khi xác thực độc giả.
