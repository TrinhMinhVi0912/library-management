# FAQ chatbot thư viện

Bộ FAQ này phục vụ rà soát và demo RAG. Theo yêu cầu của người dùng dự án ngày 01/12/2026, toàn bộ FAQ đã được chuyển sang `approved` để kiểm thử chatbot. Trạng thái này cho phép lập chỉ mục demo, không thay thế việc ban hành quy định chính thức; câu trả lời có ghi chú cần xác nhận vẫn phải được xem là thông tin chưa chính thức.

## Quy tắc biên tập

- Mỗi FAQ chỉ xử lý một ý định; có câu hỏi chuẩn và ba cách hỏi tương đương.
- `audience` giới hạn role được phép truy xuất: `guest`, `reader`, `staff`, `admin`.
- Quy trình suy ra từ chức năng đang có ghi nguồn `project_behavior`; quy định thư viện chưa có văn bản duyệt ghi `needs_library_confirmation`.
- Câu hỏi cần dữ liệu thay đổi theo thời gian (số phiếu chờ, tồn kho hiện tại, khoản nợ cụ thể...) không có câu trả lời cố định trong FAQ. Chúng cần được backend truy vấn trực tiếp và kiểm tra quyền.
- Không đưa dữ liệu cá nhân, mật khẩu, token hoặc nội dung bí mật vào bộ FAQ.
- Nội dung liên quan con số mặc định phải được đối chiếu với cấu hình đang chạy; chatbot lấy giá trị hiện hành từ `settings` khi người dùng hỏi.

## Định dạng

`faq.v1.json` là mảng JSON gồm 140 bản ghi. Các trường `question`, `paraphrases`, `answer`, `category`, `audience`, `source`, `status`, `version` được giữ riêng để dễ kiểm duyệt, lọc quyền và lập chỉ mục. Các mẫu có thể chứa nội dung chờ thư viện xác nhận; trạng thái approved hiện tại chỉ phục vụ kiểm thử truy xuất, không khẳng định chúng là quy định chính thức.

## Phân bổ

Tra cứu sách 20; tài khoản 12; mượn 18; gia hạn/đặt trước 16; trả sách/tiền phạt 18; kệ/đánh giá 10; diễn đàn 10; thông báo/hỗ trợ 8; nghiệp vụ nhân viên 18; giải thích số liệu quản trị 10.
