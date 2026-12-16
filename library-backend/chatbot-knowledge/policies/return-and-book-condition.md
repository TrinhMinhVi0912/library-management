---
documentId: return-and-book-condition
title: Quy trình trả sách và ghi nhận tình trạng
version: 1
effectiveDate: null
owner: Cần thư viện xác nhận
audience: [reader, staff]
status: approved
source: Quy trình ứng dụng hiện tại; cần thư viện xác nhận
---

# Quy trình trả sách và ghi nhận tình trạng

Độc giả mang sách đến thư viện theo hướng dẫn. Nhân viên mở phiếu, ghi nhận tình trạng từng cuốn và xác nhận trả. Trạng thái/ngày trả được lưu riêng theo cuốn; phiếu kết thúc khi các cuốn đã được trả hoặc xử lý ở trạng thái cuối.

Ứng dụng hỗ trợ tình trạng tốt, hỏng hoặc mất. Nhân viên xác minh và nhập tình trạng; chatbot không tự kết luận tình trạng từ lời kể hay ảnh.

Backend cập nhật tồn kho theo tình trạng: sách còn lưu thông được đưa lại vào tồn; sách mất làm giảm tổng số bản. Nhân viên cần xử lý cảnh báo hệ thống nếu cập nhật thất bại.

**CẦN THƯ VIỆN XÁC NHẬN:** địa điểm/giờ trả, quy trình ngoài giờ, biên nhận, giấy tờ cần xuất trình và tiêu chí phân loại tình trạng.
