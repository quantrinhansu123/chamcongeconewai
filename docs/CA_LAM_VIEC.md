# Giờ làm việc và tăng ca

Trong **Bảng công**, quản trị viên chọn **Giờ làm việc** cạnh tên nhân viên. Chọn ngày áp dụng, giờ vào và ra từ thứ Hai đến thứ Sáu, khoảng nghỉ trưa và giờ thứ Bảy. Xóa cả hai giờ thứ Bảy nếu nhân viên nghỉ ngày đó. Chủ nhật nghỉ. Lưu cùng ngày hiệu lực sẽ thay thế lịch của ngày đó. Những ngày trước lần cài đầu tiên giữ cách tính cũ.

- Ca đã cài tính phần thời gian có mặt trong ca, trừ khoảng nghỉ trưa. Tối đa 480 phút là 1 công. Đi muộn và về sớm tính theo mốc đầu và cuối ca.
- Mỗi ngày chấm **Vào → Ra → Bắt đầu tăng ca → Kết thúc tăng ca**. Hai lượt sau chỉ dùng khi có tăng ca. Lượt 3 phải sau khi chấm ra và không sớm hơn giờ hết ca. Chấm ra muộn không tự phát sinh tăng ca.
- Hệ thống tính một khoảng tăng ca trong cùng ngày theo giờ Việt Nam. Lượt chưa kết thúc được cảnh báo và chưa cộng giờ. Hệ thống cộng số phút trọn vẹn từng ngày rồi đổi tổng tháng sang giờ với hai chữ số thập phân.
- Chọn tên nhân viên để đối chiếu từng ngày, điều chỉnh và duyệt. Nếu đã lưu nháp hoặc duyệt trước đó, chọn **Lấy lại số liệu chấm công gốc** để cập nhật từ dữ liệu mới. Nháp và thay đổi lịch không tự thay đổi lương đã duyệt. Chọn **Duyệt và chuyển sang ECO** để ECO dùng số giờ được duyệt theo đơn giá của nhân viên. Các điều chỉnh lương đã nhập trong ECO vẫn được ưu tiên.

## Triển khai

Với Supabase, chạy `backend/supabase/006_shifts_overtime.sql` sau migration 004 và trước khi cập nhật API. Bản SQLite tự nâng cấp khi khởi động. Kiểm tra bằng `node tools/test-supabase.mjs`, bộ kiểm thử backend và hai kịch bản trình duyệt `eco-time.mjs`, `kiosk-multiface-queue.mjs`.

Trên Render, chọn dịch vụ API `chamcongeconewai` và triển khai commit mới nhất của nhánh `main`. Kiểm tra `/readyz` báo sẵn sàng và `/openapi.json` có `/api/attendance/schedule`, hai thao tác `ot_in`, `ot_out` cùng trường `overtime_allowed_from`. Khi API chưa trả mốc giờ này, nút bắt đầu tăng ca sẽ bị khóa.

Nghiệm thu với ca 08:00–18:00. Chấm vào lúc 08:00 và ra lúc 15:00. Lúc 16:00 nút tăng ca phải bị khóa và API từ chối lượt 3. Từ 18:00 có thể chấm lượt 3. Chấm tăng ca từ 18:01 đến 19:00 được 59 phút, về sớm 180 phút.
