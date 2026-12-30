# 0002. Tách hàm băm mật khẩu và chữ ký phiên khỏi ranh giới cơ sở dữ liệu

Module kết nối cơ sở dữ liệu trước đây chứa cả hai lý do thay đổi hoàn toàn độc lập: quản trị vòng đời kết nối SQL và xử lý mật mã xác thực (`scrypt` cho mật khẩu, `HMAC` cho token phiên). Theo nguyên tắc thiết kế module sâu, các hàm xác thực được tách sang `auth-crypto.mjs`, giữ `scripts/server/db/` chuyên trách duy nhất giao tiếp cơ sở dữ liệu và bảo toàn xuất khẩu tương thích tạm thời tại mặt tiền `db.mjs`.

**Các phương án đã cân nhắc**:

- Giữ nguyên toàn bộ hàm mật mã trong `db.mjs`: bị loại vì vi phạm tính đơn trách nhiệm ở ranh giới module, buộc tầng kiểm thử xác thực phải kéo theo ngữ cảnh khởi tạo cơ sở dữ liệu.
- Chuyển hẳn hàm mật mã vào `api-router.mjs`: bị loại vì làm phình to bộ định tuyến HTTP và cản trở tái sử dụng độc lập trong kiểm thử đơn vị.

**Hệ quả**:

- Thay đổi thuật toán băm hoặc vòng đời phiên đăng nhập chỉ tác động tới `auth-crypto.mjs` mà không chạm tới tầng Adapter SQLite hoặc SQL Server.
- Tệp `db.mjs` giữ vai trò composition root và cầu nối re-export ổn định để các điểm gọi hiện hữu không bị gãy giao diện.
