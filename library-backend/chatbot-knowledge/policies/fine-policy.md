---
documentId: fine-policy
title: Quy định tiền phạt
version: 1
effectiveDate: null
owner: Cần thư viện xác nhận
audience: [reader, staff, admin]
status: approved
source: Giá trị mặc định trong Setting; cần văn bản thư viện xác nhận
---

# Quy định tiền phạt

Bản nháp. Mức dưới đây là giá trị mặc định trong schema và có thể thay đổi qua `settings`.

## Trễ hạn

- `settings.lateFeePerDay`; mặc định **2.000 đồng/ngày/quyển**.
- Số ngày trễ và khoản phạt được tính khi nhân viên xử lý trả. Trước thời điểm đó giao diện có thể hiển thị phạt tạm tính.
- CẦN THƯ VIỆN XÁC NHẬN cách làm tròn ngày, mốc bắt đầu và miễn trừ ngày nghỉ.

## Sách mất

- `settings.lostBookFeeRate`; mặc định **1.0 (100%)**.
- `settings.lostBookProcessingFee`; mặc định **20.000 đồng**.
- Công thức hiện tại: giá snapshot × tỷ lệ + phí xử lý. Giá trị thực tế phải lấy từ settings và phiếu cụ thể.
- CẦN THƯ VIỆN XÁC NHẬN công thức, căn cứ giá và trường hợp thay sách.

## Sách hỏng

Ứng dụng cho phép nhân viên nhập mức phạt khi ghi nhận tình trạng hỏng. Digest hiện ghi khoảng 30–100% đơn giá nhưng schema Setting không có trường cấu hình riêng cho mức này. CẦN XÁC NHẬN bảng mức và tiêu chí trước khi đưa vào chatbot.

## Thanh toán và miễn

Ứng dụng có thao tác ghi nhận/ xác nhận thu; chỉ admin có quyền miễn phạt. Quy trình dự án định hướng thu trực tiếp tại quầy. CẦN THƯ VIỆN XÁC NHẬN phương thức, biên nhận, thời điểm cập nhật và điều kiện miễn.

Khoản tiền/trạng thái cá nhân phải truy vấn backend sau xác thực; không dùng RAG để trả số dư.
