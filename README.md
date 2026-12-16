# Hệ thống quản lý mượn sách

Đồ án xây dựng website thư viện trực tuyến, hỗ trợ độc giả tra cứu và mượn sách; nhân viên, quản trị viên quản lý hoạt động thư viện trên giao diện riêng.

## Công nghệ

- **Frontend:** Vue 3, Vite, Pinia, Vue Router, Axios.
- **Backend:** Node.js, Express, MongoDB/Mongoose, Socket.IO.
- **Dịch vụ bổ trợ:** Python, FastAPI, Qdrant, Cloudinary.

## Chức năng chính

- Đăng ký, đăng nhập thông thường và đăng nhập Google; quản lý hồ sơ và phân quyền độc giả, nhân viên, quản trị viên.
- Tra cứu sách, quản lý giỏ mượn, gửi yêu cầu mượn, đặt trước, gia hạn, trả sách và theo dõi tiền phạt.
- Quản lý danh mục sách, độc giả, yêu cầu mượn, thông báo, diễn đàn và thống kê trên trang quản trị.
- Gửi email về duyệt mượn, sách đặt trước sẵn sàng, nhắc hạn và khoản phạt khi cấu hình SMTP.
- Thanh toán tiền phạt qua PayOS; giao diện checkout được hiển thị trong trang và backend kiểm tra trạng thái giao dịch.
- Các mô-đun AI tùy chọn: tìm kiếm ngữ nghĩa và gợi ý sách bằng vector trên Qdrant, chatbot thư viện kết hợp RAG, và phân loại nội dung diễn đàn có dấu hiệu độc hại. Việc bật các mô-đun phụ thuộc cấu hình triển khai.

## Cấu trúc dự án

- `library-backend/` — API, nghiệp vụ, dữ liệu và các dịch vụ hỗ trợ.
- `library-frontend-user/` — giao diện độc giả và khách.
- `library-frontend-admin/` — giao diện nhân viên và quản trị viên.
- `library-backend/vectorization/` — tạo embedding và kết nối Qdrant.
- `library-backend/moderation/` — dịch vụ phân loại nội dung diễn đàn.
