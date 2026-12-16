# Vector hóa sách và tìm kiếm ngữ nghĩa

Pipeline đọc catalog từ MongoDB, tạo embedding tiếng Việt và đồng bộ lên collection `library_books_v1` trong Qdrant. MongoDB vẫn là nguồn dữ liệu hiển thị chính. Dịch vụ Python giữ model trong bộ nhớ, nhận câu truy vấn từ backend Node và trả ID sách theo mức độ tương đồng.

## Chạy local

Tại thư mục gốc repository, khởi chạy MongoDB replica set và Qdrant:

```powershell
docker compose up -d mongo qdrant
```

Tại `library-backend`, cài dependencies Python (nếu chưa cài) và đồng bộ toàn bộ sách đang `active`:

```powershell
py -m venv vectorization/.venv
vectorization/.venv/Scripts/python -m pip install -r vectorization/requirements.txt
vectorization/.venv/Scripts/python vectorization/scripts/vectorize_books.py
```

Lệnh `--limit 5` chỉ dùng để kiểm tra thử, còn lệnh không có `--limit` sẽ đồng bộ toàn bộ sách active và dọn vector của sách đã ẩn/xóa trong collection chuyên dụng. Chạy lại lệnh sau khi cập nhật mô tả sách. Upsert dùng ID ổn định nên không tạo vector trùng.

Sau khi đồng bộ xong, cài gói HTTP phục vụ model nếu chưa có:

```powershell
vectorization/.venv/Scripts/python -m pip install fastapi "uvicorn[standard]"
```

Trong `library-backend/.env`, đặt `EMBEDDING_SERVICE_URL=http://localhost:8000`, rồi chạy API model từ thư mục `library-backend`:

```powershell
vectorization/.venv/Scripts/python -m uvicorn vectorization.api:app --host 127.0.0.1 --port 8000
```

Khởi động lại backend. Kiểm tra API model tại `http://localhost:8000/health`. Endpoint tìm kiếm của backend là `GET /api/v1/books?q=...&mode=semantic`. Trang chủ và trang danh mục có nút bật tìm theo ngữ nghĩa; mặc định vẫn tìm theo từ khóa. Bộ lọc thể loại, tác giả, nhà xuất bản và năm được áp dụng trong Qdrant; tình trạng còn sách được kiểm tra lại từ MongoDB.

Lần đầu chạy script/API sẽ tải model từ Hugging Face và giữ model trong cache Hugging Face của người dùng. Cần Python 3.10+; API local chỉ bind vào loopback. Qdrant dashboard: `http://localhost:6333/dashboard`.

## Kho tri thức chatbot

Chatbot dùng chung model embedding nhưng lưu FAQ/chính sách ở collection riêng `library_chat_knowledge_v1`; collection sách không bị thay đổi. Trước khi chạy đồng bộ, người phụ trách cần đổi `status` của các FAQ hoặc chính sách đã xác nhận từ `draft` sang `approved`. Script chỉ vector hóa tài liệu có trạng thái `approved`, audience được giữ trong payload để API lọc theo `guest`, `reader`, `staff` hoặc `admin`.

Tại thư mục `library-backend`, dùng cùng môi trường Python đã cài requirements:

```powershell
vectorization/.venv/Scripts/python vectorization/scripts/vectorize_knowledge.py
```

Sau đó khởi động lại dịch vụ embedding như trên. API Node tra cứu qua `POST /knowledge/search` nội bộ; client chỉ gọi `POST /api/v1/chat/messages`. Nếu chưa có tài liệu được duyệt, câu hỏi kiến thức thư viện được trả lời bằng thông báo chưa có căn cứ thay vì gửi câu hỏi cho LLM đoán. Script giới hạn mỗi chunk theo kích thước position embedding thực tế của checkpoint (model này hiện chỉ nhận tối đa 256 token tổng, gồm token đặc biệt), kể cả khi metadata tokenizer khai báo 512.

## API LLM và quyền dữ liệu

Node backend định tuyến Gemini trước, OpenAI làm dự phòng (Gemini Interactions API và OpenAI Responses API, đều tắt lưu response). Khóa API chỉ được đặt ở `.env` backend (`GEMINI_API_KEY`, `OPENAI_API_KEY`) hoặc secret của hosting; không đặt trong frontend. `CHATBOT_PRIMARY_PROVIDER`, `CHATBOT_FALLBACK_PROVIDER`, tên model và timeout có thể cấu hình bằng biến môi trường. Trước khi gửi câu hỏi cho LLM, backend ẩn email, số điện thoại và chuỗi mã dài có dạng token. Thống kê nhân viên là số liệu tổng hợp; câu hỏi về khoản phạt/phiếu mượn cá nhân được backend trả lời trực tiếp từ dữ liệu thuộc chính tài khoản đó, không gửi sang nhà cung cấp LLM.

Tối đa sáu tin nhắn trước đó chỉ nằm trong state của giao diện hiện tại để hiểu câu hỏi nối tiếp; backend không lưu nội dung hội thoại. Lịch sử của độc giả không được chuyển đến LLM. API giới hạn độ dài câu hỏi và tần suất gửi. Tài khoản staff/admin chỉ truy vấn những nhóm thống kê được service hiện có cho phép; LLM không thực thi truy vấn MongoDB hoặc thay đổi dữ liệu.

## Deploy

Tạo dịch vụ Python riêng từ `Dockerfile` tại thư mục này. Cấu hình dịch vụ với `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION`, `QDRANT_KNOWLEDGE_COLLECTION`, `EMBEDDING_MODEL`, `EMBEDDING_SCORE_THRESHOLD` và `EMBEDDING_SERVICE_API_KEY`. Đồng bộ sách và tri thức bằng script tương ứng với cùng cấu hình Qdrant/model. Backend Node cấu hình `EMBEDDING_SERVICE_URL` tới URL nội bộ của dịch vụ và cùng `EMBEDDING_SERVICE_API_KEY`. Không đưa khóa API vào frontend, Git hoặc log. Dịch vụ cần đủ RAM để giữ Sentence Transformers trong bộ nhớ; Docker image dùng PyTorch CPU.

## Văn bản được vector hóa

Script ghép tên sách, tác giả, thể loại và mô tả; chuẩn hóa tiếng Việt bằng PyVi. Model `dangvantuan/vietnamese-embedding` xuất vector 768 chiều và giới hạn đầu vào 512 token; script cảnh báo nếu văn bản vượt giới hạn vì model sẽ cắt phần vượt quá. Văn bản sách và truy vấn luôn dùng cùng model và cùng cách chuẩn hóa. Payload Qdrant lưu ID/mã sách cùng thông tin lọc; không chứa dữ liệu độc giả.
