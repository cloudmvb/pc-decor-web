# 0001. Sử dụng ranh giới SQL hai Adapter thay cho ORM

Hệ thống SKYCRUMB ERP phải vận hành ổn định trên Microsoft SQL Server 2022 ở môi trường doanh nghiệp đa kho, đồng thời khởi chạy được tức thì trên SQLite cục bộ và SQLite trên bộ nhớ cho kiểm thử ranh giới. Do đó, tầng dữ liệu chọn một Module ranh giới `Database` mỏng dùng SQL thuần kết hợp hàm chuyển đổi placeholder `?` sang `@p0, @p1...` và chuẩn hóa lỗi thống nhất giữa hai Adapter, thay vì đưa một thư viện ORM vào dự án.

**Các phương án đã cân nhắc**:

- Dùng ORM đa cơ sở dữ liệu như Prisma hoặc TypeORM: bị loại vì tạo phụ thuộc nặng vào công cụ sinh mã, khó kiểm soát khóa tối ưu giao dịch lồng nhau và sai khác cú pháp chỉ mục lọc riêng của SQL Server.
- Viết nhánh truy vấn riêng theo từng loại cơ sở dữ liệu ngay trong bộ định tuyến API: bị loại vì làm rò rỉ chi tiết tầng lưu trữ lên tầng nghiệp vụ và nhân đôi logic xử lý lỗi.

**Hệ quả**:

- Toàn bộ tầng định tuyến API chỉ phụ thuộc vào giao diện `all`, `get`, `run`, `transaction` và `health` của `Database`, giúp thay thế SQL Server bằng SQLite trên bộ nhớ trong kiểm thử mà không cần giả lập.
- Mọi câu truy vấn SQL mới bắt buộc dùng placeholder dạng `?` và chỉ sử dụng tập cú pháp SQL tương thích với cả SQL Server và SQLite.
