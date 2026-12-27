# Kiến trúc bản tối ưu

Luồng phục vụ: `backend.main` → `runtime.app` → `AttendanceApplication`. Không import dlib/DeepFace/PyTorch khi chạy engine mặc định.

```mermaid
sequenceDiagram
    participant UI as Camera trình duyệt
    participant API as FastAPI
    participant AI as ONNX + gallery RAM
    participant DB as SQLite / Supabase RPC
    participant Photo as Kho ảnh riêng
    UI->>API: POST image + request_id UUID
    API->>DB: Tra biên nhận của UUID
    alt Đã xác nhận
        DB-->>API: Biên nhận gốc
    else Lượt mới hoặc đang chờ
        API->>AI: Decode → SCRFD → chất lượng → MiniFASNet → embedding → match
        AI-->>API: Nhân viên hoặc từ chối
        API->>DB: Reserve UUID, nhân viên/ngày, action, thời gian
        DB-->>API: Pending / biên nhận trùng / lỗi
        API->>Photo: Ghi JPEG riêng, không ghi đè
        API->>DB: Complete với đường dẫn ảnh
        DB-->>API: Biên nhận confirmed đã lưu
    end
    API-->>UI: Biên nhận + giờ vào/ra
```

## Model và quyết định nhận diện

SCRFD-500MF ở 320×320, letterbox; 5 landmark căn chỉnh về 112×112; MobileFaceNet xuất vector 512 chiều chuẩn hóa. Hai MiniFASNet dùng vùng có ngữ cảnh ×2.7/×4, BGR 0–255, NHWC; softmax đã có trong ONNX. Không đưa crop đã align cho PAD vì làm mất ngữ cảnh màn hình/ảnh in.

Mỗi ảnh được giải mã/phát hiện một lần. Từ chối nhiều người, mặt quá nhỏ/mờ/tối/quá sáng trước khi match. Chất lượng `face-quality-v2` đo trên ROI chuẩn hóa 128×128; ngưỡng do server cung cấp cho camera worker. Crop chỉ dùng để đo chất lượng, không thay ảnh gốc đưa vào PAD/recognizer. Liveness mặc định 0.85; cosine 0.50 và khoảng cách với **người thứ hai** 0.08. Nhiều template của cùng một người không bị coi là ứng viên cạnh tranh. Các ngưỡng là cấu hình ban đầu, cần hiệu chỉnh trên camera thật; không phải ngưỡng bảo đảm sai số.

Đăng ký camera có preflight admin + consent cho từng ảnh được chọn; kiểm tra chất lượng và so embedding với ảnh thẳng tham chiếu trong cùng request. Không ghi profile/ảnh/lượt công hoặc trả vector về client. Một preflight mỗi process, dùng chung khóa inference, trả 429 khi bận. Cuối luồng vẫn kiểm tra cả bộ và ghi nguyên tử. Xem [AUTO_ENROLLMENT.md](AUTO_ENROLLMENT.md) về giới hạn retry và việc nhãn pose không thay cho liveness.

Không ghép OR nhiều engine. `face_model` gồm tên pack và SHA-256 của recognizer; gallery chỉ dùng template thuộc model đó. Hồ sơ dlib 128 chiều được giữ riêng trong `face_profiles`. Đổi detector/căn chỉnh/ngưỡng vẫn cần nghiệm thu lại dù recognizer giữ nguyên.

ONNX sessions nạp một lần, CPU mặc định 1 luồng/session, OpenCL và busy spinning tắt. Có khóa inference với chờ tối đa 50 ms, quá tải trả 429 để trạm backoff; không tích lũy vô hạn ảnh cũ. Mặc định một worker; nhiều worker sẽ nhân RAM/model và cần đo lại.

## Gallery và I/O

Máy chủ nạp danh sách nhận diện vào RAM khi khởi động. Ma trận float32 bất biến được thay nguyên khối sau khi kiểm tra xong. Không có lịch tự tải hoặc thời hạn 120 giây. Nếu đồng bộ lỗi, bản đang dùng được giữ nguyên.

Với Supabase, máy chủ đọc thông tin nhân sự và phiên bản trước. Chỉ những nhân sự đang hoạt động, đã đăng ký và chưa có mẫu phù hợp trong RAM mới cần tải dữ liệu nhận diện. Mẫu chỉ được tái sử dụng khi mã, ngày tạo, phiên bản model và `face_updated_at` khớp. Luồng ghi ảnh ECO vẫn cập nhật danh sách khi kiểm tra trùng và sau khi lưu.

Quản trị viên dùng `GET /api/gallery` để xem danh sách đang nạp, thời điểm đồng bộ và số hồ sơ sẵn sàng. `POST /api/gallery/sync` cập nhật từ nguồn dữ liệu và trả cùng cấu trúc. Một yêu cầu đồng bộ đồng thời với đăng ký hoặc đồng bộ khác nhận HTTP 409. Các phản hồi này không chứa vector, tệp ảnh hay lịch sử công.

Trước khi cấp hoặc sử dụng phiên cá nhân, máy chủ xác minh đúng liên kết, trạng thái làm việc và phiên bản khuôn mặt của người đã khớp. Truy vấn này chỉ nhận mã nhân viên. Khi tài khoản ngừng hoạt động hoặc phiên bản ảnh đã thay đổi, phiên cũ không thể ghi công. Lịch sử dùng cho bảng công vẫn giữ nhân sự đã nghỉ.

SQLite dùng WAL, foreign keys và `BEGIN IMMEDIATE` cho ghi. Giao dịch ngắn, không giữ khóa DB trong lúc ONNX hoặc lưu ảnh. Supabase dùng một HTTPX Client pooling; reserve/complete là RPC với khóa giao dịch theo UUID và nhân viên/ngày. Không retry ghi tự động ở transport.

## Nhất quán và khôi phục lỗi

UUID tồn tại xuyên retry/reload của tab; biên nhận confirmed bất biến. Máy chủ chọn giờ và loại vào/ra khi reserve lần đầu. Ảnh lưu theo `ngày/employee_id/in|out/uuid.jpg`; local fsync + tạo file nguyên tử, remote không upsert. Sau ảnh mới commit công và biên nhận. Supabase RPC kiểm tra object tương ứng trong `storage.objects`.

Ảnh và DB không có giao dịch phân tán chung: nếu chết sau khi ghi ảnh có thể còn ảnh mồ côi/pending, nhưng không báo thành công trước commit. Retry cùng UUID giữ ảnh đầu và hoàn tất. Pending quá 120 giây được abandon khi truy vấn lại hoặc có lượt mới; UUID cũ không được dùng lại. Giữ ảnh mồ côi để kiểm tra trước khi dọn, không tự xóa dữ liệu.

Hai ý định khác nhau cùng lúc được điều phối; mặc định auto trong 30 giây sau giờ vào trả lại giờ vào. Explicit `out` không áp dụng cooldown; endpoint dành cho tích hợp có chủ đích. Muốn nhiều ca/ca qua đêm cần mở rộng mô hình nghiệp vụ, không chỉ chỉnh cooldown.

## Bảo vệ dữ liệu

Production bắt buộc admin key ≥32 ký tự; kiosk key khác admin và không được đăng ký/cập nhật mặt. Mỗi API nghiệp vụ kiểm tra bearer; consent kiểm tra phía server. SQLite/ảnh không được phục vụ như static files. Supabase chỉ server giữ secret, bảng/RPC khóa quyền anon/authenticated, bucket riêng tư.

CORS là danh sách origin rõ ràng; không thay thế xác thực. UI giữ key ở sessionStorage, nhập riêng khi chạy; không có secret trong Vite bundle. Backend chỉ log tên route, trạng thái và thời gian; không log ảnh/vector/mã truy cập. Hạn chế tiếp cận máy trạm, dùng HTTPS và phân quyền thư mục dữ liệu khi vận hành.
