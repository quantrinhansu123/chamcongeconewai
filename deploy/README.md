# Vận hành chấm công ECO

Trang chính thức [Chấm công ECO](https://chamcongeco.huybipttv.workers.dev) dùng tài nguyên tĩnh trên Cloudflare Workers. Các yêu cầu `/api/*` đi qua VPC Service và Tunnel đến API chỉ lắng nghe trên loopback của kết nối riêng. Máy chủ ECO đăng ký ảnh qua cùng địa chỉ với phiếu dùng một lần. Nếu đặt `ATTENDANCE_API_URL`, biến này được ưu tiên hơn địa chỉ mặc định trong ECO.

## Đưa trạm vào sử dụng

1. Trên máy thực tế tại từng bưu cục, mở [Nhân sự](https://chamcongeco.huybipttv.workers.dev/danh_sach_nhan_su) bằng trình duyệt thường. Quản trị viên tự nhập mã quản trị, không lưu mã vào trình duyệt.
2. Chọn **Quản lý trạm chấm công**, đặt tên riêng cho từng máy, ví dụ HAN Kho hoặc HCM Kho. Chọn **Đăng ký máy này** rồi **Đăng xuất quản trị**. Mã trạm chỉ tồn tại trong hồ sơ trình duyệt đó. Cấp quyền camera, mở lại trang và kiểm tra quyền trạm sau khi tải lại.
3. Mở **Tình trạng hệ thống** bằng tài khoản quản trị. Kiểm tra tên trạm, camera, lần báo gần nhất và phiên bản máy chủ. Trạm gửi trạng thái mỗi phút. Dữ liệu giám sát được lưu trong bộ nhớ, số đếm làm mới lúc 07:00 giờ Việt Nam hoặc khi khởi động lại.
4. Kiểm tra hồ sơ khuôn mặt và giờ làm riêng cho từng nhân viên. Tạo và cập nhật ảnh từ ECO khi nhân viên đồng ý. Sau khi liên kết nhân viên cũ, đồng bộ danh sách trong trang quản trị. Chỉ ghi công khi người dùng xác nhận. Kiểm tra một lượt thực tế tại mỗi bưu cục và đối chiếu với bảng công.
5. Khi thay máy, thu hồi trạm cũ. Không chấm song song trên hai trang. Giữ dịch vụ trước trong thời gian đối chiếu, kiểm tra kết nối cơ sở dữ liệu của dịch vụ đó trước khi dùng lại.

## Phát hành

- Bộ kiểm thử Verify phải thành công cho đúng commit push trên main. Timer trên VPS kiểm tra hai phút một lần. GitHub Actions xuất bản tài nguyên đã kiểm thử sau khi phiên bản API qua HTTPS khớp commit. Token chỉ sửa Worker này, kế thừa liên kết CLOCK hiện tại. Hai GitHub Actions secrets là `ECO_CLOCK_WORKER_TOKEN` và `ECO_CLOCK_ACCOUNT`. Không đưa thông tin kết nối cơ sở dữ liệu hoặc khóa SSH vào GitHub.
- Tệp `web.jsonc` dùng cho phiên bản thường xuyên. Tệp `wrangler.jsonc` dành cho khởi tạo với quyền thiết lập VPC. Giữ CLI đồng bộ với workflow khi cập nhật. Thay đổi compose, quyền PostgreSQL, tunnel, bộ model hoặc script phát hành phải được quản trị viên xem xét và cài riêng.
- Trên VPS, thư mục `/opt/eco-clock` chỉ dành cho root. Giữ `api.env` ở quyền 600, `tunnel.token` ở quyền 400 cho UID của connector. Kết nối Supabase cần chứng chỉ CA của dự án và `sslmode=verify-full`. Dùng role riêng trong `clock-role.sql`, cấp mật khẩu qua kênh bảo mật. Model nằm trong volume `eco-clock-models` chỉ đọc. Không đưa ảnh camera, chuỗi kết nối hoặc mã xác thực vào log.
- Theo dõi dung lượng đĩa VPS và hạn mức thực tế trong bảng điều khiển Cloudflare và Supabase. Số liệu từ API chỉ tính yêu cầu đã đến máy chủ. Khi có lỗi, kiểm tra lịch sử Verify, Publish clock web và các lệnh bên dưới.

```sh
cd /opt/eco-clock
docker compose ps
systemctl status eco-clock-update.timer
journalctl -u eco-clock-update.service -n 25 --no-pager
```

Khi bản mới không qua kiểm tra, API khôi phục bản trước và đánh dấu SHA lỗi trong tệp `failed`. Giao diện tự quay về phiên bản Worker trước nếu kiểm tra HTTPS sau khi xuất bản thất bại. Có thể dừng tự cập nhật bằng `touch /opt/eco-clock/paused`. Để quay lại thủ công, dừng cập nhật, kiểm tra hai mã phiên bản trong `.env` và `.env.previous`, khôi phục `.env.previous` về `.env`, chạy `docker compose up -d --no-deps --wait api` rồi chọn phiên bản tương ứng trong Cloudflare Deployments. Giữ nguyên cơ sở dữ liệu. Sau khi xử lý nguyên nhân, bỏ tệp `paused` và phát hành commit sửa lỗi.
