# Hệ thống Quản trị Nguồn lực Doanh nghiệp và Kho vận SKYCRUMB ERP

Ngữ cảnh nghiệp vụ của SKYCRUMB ERP quản lý vận hành đa kho, mua hàng, bán hàng đa kênh, công nợ và sổ quỹ cho doanh nghiệp phân phối linh kiện máy tính và phụ kiện trang trí góc làm việc. Tài liệu này thống nhất ngôn ngữ nghiệp vụ chung giữa mã nguồn, cơ sở dữ liệu và báo cáo phân tích.

## Tổ chức và Đối tác

**Vai trò**:
Tập hợp quyền hạn nghiệp vụ được cấp cho **Nhân viên** để giới hạn phạm vi thao tác trong hệ thống.
_Avoid_: Nhóm người dùng, chức vụ, phân cấp

**Nhân viên**:
Người vận hành nội bộ được định danh trong hệ thống, gắn với một **Vai trò** xác định và có thể phụ trách trực tiếp một **Kho hàng**.
_Avoid_: Tài khoản nội bộ, nhân sự, quản trị viên

**Kho hàng**:
Địa điểm vật lý lưu trữ và luân chuyển **Sản phẩm**, được phân loại theo vai trò vận hành như tổng kho vùng, phòng lắp ráp hoặc trung tâm bảo hành.
_Avoid_: Chi nhánh, điểm bán, bãi hàng

**Nhà cung cấp**:
Đối tác cung ứng hàng hóa cho doanh nghiệp, là chủ thể phát sinh **Phiếu nhập kho** và **Công nợ phải trả**.
_Avoid_: Hãng sản xuất, nguồn hàng, đầu mối nhập

**Khách hàng**:
Cá nhân hoặc tổ chức mua **Sản phẩm** từ doanh nghiệp qua bán lẻ trực tiếp, kênh doanh nghiệp hoặc cấu hình trực tuyến 3D, là chủ thể phát sinh **Hóa đơn bán hàng** và **Công nợ phải thu**.
_Avoid_: Người mua, đối tác đầu ra, tài khoản thành viên

## Danh mục và Tồn kho

**Danh mục sản phẩm**:
Nhóm phân loại chuẩn để gom các **Sản phẩm** cùng chủng loại, kèm thời hạn bảo hành mặc định và ngưỡng tồn kho tối thiểu đề xuất.
_Avoid_: Ngành hàng, bộ sưu tập, thẻ phân loại

**Sản phẩm**:
Mặt hàng kinh doanh cụ thể gắn mã định danh riêng, gồm đơn giá nhập, giá bán lẻ, giá bán sỉ, chính sách bảo hành và quy tắc theo dõi số sê-ri nếu có.
_Avoid_: Mặt hàng, mã hàng hóa, thiết bị

**Tồn kho theo kệ**:
Số lượng **Sản phẩm** thực tế đang có tại từng **Kho hàng** gắn với một vị trí kệ cụ thể, phân tách rõ phần đang khả dụng và phần đã giữ chỗ cho đơn đang xử lý.
_Avoid_: Số lượng kho, hàng sẵn có, tồn tổng

**Sổ cái thẻ kho**:
Nhật ký biến động số lượng không cho phép xóa sửa của mọi nghiệp vụ làm tăng hoặc giảm **Tồn kho theo kệ**, luôn ghi kèm số dư sau biến động và chứng từ gốc.
_Avoid_: Lịch sử kho, log xuất nhập, nhật ký thay đổi

**Phiếu điều chuyển kho**:
Chứng từ ghi nhận quá trình dịch chuyển **Sản phẩm** giữa hai **Kho hàng** khác nhau, phản ánh trạng thái đang vận chuyển trên đường và trạng thái đã hoàn tất nhập kho đích.
_Avoid_: Phiếu xuất nội bộ, lệnh chuyển hàng, đơn luân chuyển

## Mua bán, Thanh toán và Công nợ

**Phiếu nhập kho**:
Chứng từ kế toán xác nhận hàng hóa nhập từ **Nhà cung cấp** vào một **Kho hàng**, làm tăng **Tồn kho theo kệ** và cập nhật **Công nợ phải trả** nếu chưa thanh toán đủ.
_Avoid_: Đơn mua hàng, phiếu nhận hàng, biên bản nhập

**Hóa đơn bán hàng**:
Chứng từ kế toán ghi nhận giao dịch bán **Sản phẩm** cho **Khách hàng** từ một **Kho hàng**, làm giảm **Tồn kho theo kệ** và cập nhật **Công nợ phải thu** cho phần còn thiếu.
_Avoid_: Đơn hàng, phiếu xuất bán, hóa đơn tạm

**Giao dịch thu chi**:
Bút toán dòng tiền thực thu hoặc thực chi phát sinh từ **Hóa đơn bán hàng**, **Phiếu nhập kho** hoặc các khoản thu chi vận hành khác ngoài công nợ mua bán.
_Avoid_: Phiếu quỹ, thanh toán, lịch sử chuyển khoản

**Công nợ phải thu**:
Tổng số tiền **Khách hàng** còn nghĩa vụ thanh toán cho doanh nghiệp sau khi đối trừ phần đã trả trên các **Hóa đơn bán hàng** và các **Giao dịch thu chi** tương ứng.
_Avoid_: Nợ khách hàng, tiền chưa thu, hạn mức còn lại

**Công nợ phải trả**:
Tổng số tiền doanh nghiệp còn nghĩa vụ thanh toán cho **Nhà cung cấp** sau khi đối trừ phần đã trả trên các **Phiếu nhập kho** và các **Giao dịch thu chi** tương ứng.
_Avoid_: Nợ đầu vào, tiền chưa chi, khoản phải thanh toán

**Mã tham chiếu đối soát**:
Định danh duy nhất từ cổng thanh toán hoặc giao dịch ngân hàng bên ngoài gắn vào **Giao dịch thu chi** nhằm ngăn hệ thống ghi nhận trùng một khoản tiền khi thông báo giao dịch gửi lặp.
_Avoid_: Mã giao dịch ngân hàng, khóa chống trùng, mã webhook
