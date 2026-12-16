# Tài liệu tri thức chính sách chatbot (bản demo)

Theo yêu cầu của người dùng dự án ngày 01/12/2026, tất cả tài liệu hiện được đặt `status: approved` để lập chỉ mục và kiểm thử chatbot. Việc này không xác nhận chúng là văn bản quy định chính thức của thư viện. Các mục ghi `CẦN THƯ VIỆN XÁC NHẬN`, owner/source còn thiếu hoặc giá trị phụ thuộc `settings` vẫn phải được chatbot trình bày có điều kiện, không khẳng định là quy định đã ban hành.

## Quy tắc nội dung

- Số ngày, số lượng, mức phí và ngưỡng lấy từ `settings` là **giá trị động**. Backend phải đọc cấu hình hiện hành khi trả lời; không dùng giá trị RAG cũ để khẳng định hiện trạng.
- Giá trị mặc định ghi trong tài liệu chỉ để đối chiếu schema hiện tại. Nếu không đọc được cấu hình, chatbot phải nói chưa xác minh được giá trị hiện hành.
- Trường `audience` giới hạn role có thể truy xuất. Backend vẫn phải kiểm tra quyền; metadata không tự cấp quyền.
- Không nạp dữ liệu cá nhân, mật khẩu, token hoặc bí mật vận hành.
- Các mục `CẦN THƯ VIỆN XÁC NHẬN` cần được bổ sung từ văn bản/quy trình thật trước khi xem là quy định chính thức.

## Tệp

Quy định độc giả: mượn/nhận, gia hạn, đặt trước, trả/phạt, tài khoản, diễn đàn và thông tin dịch vụ. Tài liệu nội bộ: quy trình nhân viên và phạm vi dữ liệu quản trị.

Khi thư viện xác nhận văn bản chính thức, cập nhật người xác nhận, ngày hiệu lực, phiên bản và nguồn. Khi nội dung đổi, tăng `version` rồi đồng bộ lại các chunk liên quan Qdrant.
