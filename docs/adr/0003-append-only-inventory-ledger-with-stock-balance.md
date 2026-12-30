# 0003. Sổ cái thẻ kho chỉ ghi nối tiếp kết hợp bảng tồn kho hiện hành

Nghiệp vụ bán hàng và kiểm tra giữ chỗ cần biết tức thì số lượng khả dụng tại từng kho và từng kệ hàng dưới áp lực giao dịch đồng thời, trong khi nghiệp vụ kiểm toán kế toán đòi hỏi truy vết được từng lần xuất nhập. Vì vậy, hệ thống duy trì bảng tồn kho hiện hành (`warehouse_stocks`) cập nhật nguyên tử theo giao dịch, song song với bảng nhật ký chỉ ghi nối tiếp (`inventory_ledger`) lưu biến động khác không và số dư ngay sau mỗi chứng từ.

**Các phương án đã cân nhắc**:

- Tính tồn kho động bằng phép tổng `SUM(qty_change)` từ bảng nhật ký mỗi khi đọc: bị loại vì truy vấn chậm dần theo thời gian và không khóa được dòng giữ chỗ cục bộ theo kho và sản phẩm.
- Chỉ lưu số tồn hiện tại mà không ghi sổ cái: bị loại vì mất dấu vết kiểm toán kế toán khi xảy ra chênh lệch kiểm kê.

**Hệ quả**:

- Mọi nghiệp vụ thay đổi tồn kho bắt buộc chạy trong một giao dịch nguyên tử cập nhật đồng thời cả số dư kệ và dòng nhật ký có `qty_change <> 0`.
- Ràng buộc `qty_on_hand >= qty_reserved` ở mức bảng ngăn hệ thống bán vượt quá số lượng khả dụng ngay cả khi nhiều yêu cầu gửi đồng thời.
