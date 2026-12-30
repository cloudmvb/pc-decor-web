# 0004. Thực thi bất biến kế toán và chống trùng webhook ngay tại cơ sở dữ liệu

Các quy tắc kiểm tra dữ liệu ở tầng HTTP chỉ bảo vệ từng điểm gọi riêng lẻ, dễ bị phá vỡ nếu có lệnh nhập liệu hàng loạt, kịch bản chuyển đổi dữ liệu hoặc hai thông báo webhook thanh toán gửi đến cùng lúc. Do đó, cơ sở dữ liệu cưỡng chế trực tiếp các bất biến kế toán (`paid_amount <= total_amount`, `debt_amount = total_amount - paid_amount`, mã thanh toán tối thiểu 4 ký tự) bằng ràng buộc `CHECK`, đồng thời cưỡng chế tính duy nhất của `external_ref` khác null bằng chỉ mục duy nhất có lọc.

**Các phương án đã cân nhắc**:

- Chỉ kiểm tra công nợ và mã tham chiếu ở tầng JavaScript trước khi chèn bản ghi: bị loại vì tồn tại cửa sổ tranh chấp khi hai yêu cầu ghi song song cùng một `external_ref` và dễ phát sinh dữ liệu lệch công nợ khi nạp trực tiếp từ script.

**Hệ quả**:

- Cả SQL Server và SQLite đều từ chối mọi giao dịch làm sai lệch cân bằng `total_amount = paid_amount + debt_amount` ngay ở mức động cơ lưu trữ và trả mã lỗi xung đột chuẩn hóa.
- Dữ liệu hiện có trước khi nâng cấp lược đồ phải sạch mọi sai lệch thì lệnh áp dụng ràng buộc kiểm tra mới thông qua.
