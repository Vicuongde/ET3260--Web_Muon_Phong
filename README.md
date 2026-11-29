# ET3260 Web mượn phòng học

Ứng dụng đồ án ET3260 dùng Node.js, Express và SQLite. Trang tra cứu dùng danh mục phòng và lịch mẫu HUST để minh họa. Lịch nền mở đăng ký và hồ sơ được lưu ở SQLite cục bộ.

## Khởi động trên localhost

Dùng Node.js 24.x và npm. Bản bàn giao được kiểm tra với Node.js 24.15.0 và npm 11.12.1.

```powershell
git clone https://github.com/Vicuongde/ET3260--Web_Muon_Phong.git
cd ET3260--Web_Muon_Phong
npm ci
npm start
```

Mở [trang chủ](http://localhost:3000/) và bấm **Tra cứu phòng**. Lần đầu khởi động, ứng dụng tạo `data/room-bookings.sqlite`, khởi tạo danh mục và mở các ca demo. Có thể dùng biến `PORT` để đổi cổng và `BOOKING_DB_PATH` để chỉ định một tệp SQLite riêng.

## Thử các luồng demo

Các tài khoản sau dùng để trình diễn trên localhost. Khi nhập email người đăng ký, dùng địa chỉ giả như `nhom@example.test`.

| Vai trò | Tài khoản | Mật khẩu demo |
| --- | --- | --- |
| Người đăng ký | `demo01`, `demo02` | `Demo3260!` |
| Cán bộ | `canbo_demo` | `CanBo3260!` |

1. **Tra cứu phòng.** Mở [trang tra cứu](http://localhost:3000/search-room.html) và lọc theo tòa, tầng, mã phòng. Chọn D9-103 và nhập 27/11/2026, 08:30–09:00 theo giờ để xem kết quả **Có lịch học** từ lịch mẫu. Chọn ngày và ca để xem lịch nền cùng các đơn đã được duyệt.
2. **Đăng ký và xem đơn.** Đăng nhập bằng tài khoản người đăng ký, mở [trang đăng ký](http://localhost:3000/booking.html) và chọn một khung **Trống (TRONG)** trong bảng **Lịch nền demo**. Khi khởi động, hệ thống tạo khung D9-103 ca sáng 08:00–10:00 vào ngày mai theo giờ Việt Nam. Mở **Đơn của tôi** để theo dõi hoặc hủy đơn đang chờ.
3. **Xét duyệt và tra cứu hồ sơ.** Dùng hai tài khoản người đăng ký gửi vào cùng khung mở, rồi đăng nhập bằng tài khoản cán bộ. Tại [màn hình Xét duyệt](http://localhost:3000/review.html), duyệt một đơn để hệ thống từ chối đơn chờ trùng ca. Có thể từ chối trực tiếp bằng cách nhập lý do. Xem kết quả trong **Đơn của tôi** hoặc [Tra cứu hồ sơ](http://localhost:3000/booking-records.html).
4. **Nhập lịch Excel.** Từ màn hình Xét duyệt, mở [Nhập lịch phòng](http://localhost:3000/schedule-import.html), tải mẫu và nhập một ngày tương lai, chẳng hạn với mã phòng `D9-103`, mã ca `CA_SANG` và trạng thái `TRONG`. Kiểm tra lại lịch theo ca và đồng thời dùng ngày đã nhập trong biểu mẫu đăng ký.

## Thử thông báo xét duyệt bằng Mailpit

Tải và giải nén Mailpit, rồi chạy lệnh sau trong cửa sổ PowerShell riêng. [Hướng dẫn cài Mailpit](https://mailpit.axllent.org/docs/install/)

```powershell
.\mailpit.exe --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025 --smtp-allowed-recipients '^[^@]+@example\.test$'
```

Trong thư mục dự án, khởi động một bản demo riêng với tệp cấu hình SMTP mẫu.

```powershell
$env:PORT = '3110'
$env:BOOKING_DB_PATH = Join-Path $env:TEMP 'et3260-smtp-demo.sqlite'
node --env-file=.env.smtp.example server.js
```

Mở [ứng dụng demo](http://localhost:3110/) để gửi và xét duyệt đơn, rồi xem kết quả trong [hộp thư Mailpit](http://127.0.0.1:8025/). Khi dùng tên máy chủ hoặc xác thực SMTP khác, đặt cấu hình qua biến môi trường theo [tệp mẫu](.env.smtp.example). `npm start` sử dụng các biến môi trường đã được đặt trong cửa sổ chạy lệnh.

Nếu SMTP gián đoạn, kết quả xét duyệt vẫn xuất hiện trên website và thư lỗi được lưu trong SQLite. Sau khi khôi phục SMTP, dùng cùng giá trị `BOOKING_DB_PATH` và chạy lệnh sau trong một cửa sổ khác.

```powershell
$env:BOOKING_DB_PATH = Join-Path $env:TEMP 'et3260-smtp-demo.sqlite'
node --env-file=.env.smtp.example review-email.js
```

Có thể dùng `npm run email:retry` khi các biến SMTP đã được khai báo trong môi trường của cửa sổ lệnh.
