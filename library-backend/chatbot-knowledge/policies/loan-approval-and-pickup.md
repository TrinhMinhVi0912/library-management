---
documentId: loan-approval-and-pickup
title: Duyệt yêu cầu và nhận sách
version: 1
effectiveDate: null
owner: Cần thư viện xác nhận
audience: [reader, staff]
status: approved
source: Quy trình ứng dụng hiện tại; cần thư viện xác nhận
---

# Duyệt yêu cầu và nhận sách

## Quy trình độc giả

1. Gửi yêu cầu mượn từ giỏ.
2. Theo dõi trạng thái trong lịch sử mượn; yêu cầu mới ở trạng thái chờ.
3. Chỉ đến nhận sau khi yêu cầu được duyệt và làm theo hạn nhận trên phiếu.
4. Thời hạn mượn bắt đầu khi nhân viên xác nhận đã giao sách.

## Xử lý nhân viên

Nhân viên kiểm tra độc giả, sách và tồn kho. Backend chỉ duyệt khi có thể giữ bản sách hợp lệ; cập nhật kho có điều kiện. Phiếu được duyệt có hạn nhận.

## Hạn nhận

- Cấu hình: `settings.pickupHoldDays`; mặc định schema **3 ngày**.
- Khi hết hạn, job xử lý phiếu và giải phóng/chuyển bản sách theo hàng chờ đặt trước.
- CẦN THƯ VIỆN XÁC NHẬN cách tính ngày, giờ đóng cửa và ngoại lệ.

Hạn nhận cụ thể trên phiếu là nguồn ưu tiên. Không trả ngày hạn cá nhân bằng FAQ; cần xác thực và truy vấn phiếu của chính độc giả.
