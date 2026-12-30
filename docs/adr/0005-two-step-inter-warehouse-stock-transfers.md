# 0005. Quy trình điều chuyển liên kho hai bước với trạng thái đang vận chuyển

Chuyển hàng giữa các kho vùng ở khoảng cách xa không diễn ra tức thời mà cần tách biệt thời điểm trừ giữ hàng tại kho xuất với thời điểm hàng cập bến kho nhận. Hệ thống mô hình hóa chứng từ điều chuyển với hai trạng thái (`IN_TRANSIT` và `COMPLETED`) cùng ràng buộc kho xuất phải khác kho nhận (`from_warehouse_id <> to_warehouse_id`), bảo đảm số liệu tồn kho đang trên đường không bị cộng nhầm trước khi xác nhận nhận hàng.

**Các phương án đã cân nhắc**:

- Cộng trừ tồn kho đích và kho nguồn luôn hoàn tất trong một bước duy nhất: bị loại vì sai thực tế vận hành kho vận liên vùng khi hàng đang trên xe trung chuyển nhưng chưa nhập kệ kho đích.

**Hệ quả**:

- Kho nguồn ghi nhận biến động xuất khi tạo phiếu, còn kho đích chỉ ghi biến động nhập trên sổ cái thẻ kho khi trạng thái chuyển sang `COMPLETED`.
- Bộ ràng buộc ở cả ứng dụng và cơ sở dữ liệu ngăn tạo chứng từ điều chuyển tự vòng về chính cùng một kho.
