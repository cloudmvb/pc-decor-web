# SKYCRUMB — 3D Interactive PC Studio & Multi-Warehouse ERP / WMS

Hệ thống **Thương mại điện tử cấu hình PC 3D tương tác** kết hợp **Quản trị Nguồn lực Doanh nghiệp & Kho vận đa kho (ERP / WMS / POS / Kế toán công nợ & Sổ quỹ)**, hỗ trợ song song hai hệ quản trị cơ sở dữ liệu quan hệ **Microsoft SQL Server (`mssql`)** và **SQLite**.

![Kiến trúc hệ thống SKYCRUMB ERP](docs/images/architecture_skycrumb_erp.png)

---

## Điểm nổi bật về Kỹ thuật & Nghiệp vụ

- **Storefront & Cấu hình PC 3D trực quan (`WebGL / 3D Studio`):**
  - Trải nghiệm xoay, tương tác linh kiện 3D thời gian thực (`studio-engine.js`, `pc-case-3d-game.js`), tra cứu danh mục sản phẩm, giỏ hàng, thanh toán VietQR và trợ lý Chatbot tra cứu trạng thái đơn hàng trực tiếp từ CSDL.
- **Quản trị Đa kho, Bán hàng POS & Kế toán Nội bộ (`admin.html`):**
  - **Quản lý Tồn kho theo kệ & Sổ cái thẻ kho bất biến (*Append-only Inventory Ledger*):** Tách bạch tồn thực tế (`qty_on_hand`) và tồn giữ chỗ (`qty_reserved`), chặn xuất vượt tồn và hỗ trợ điều chuyển liên kho 2 bước (*Đang vận chuyển → Nhập kho đích*).
  - **Mua hàng, Bán hàng đa kênh & POS tại quầy:** Tự động hạch toán **Phiếu nhập kho – Công nợ phải trả**, **Hóa đơn bán hàng – Công nợ phải thu** và kiểm soát quy tắc chống bán dưới giá vốn (`pricing-rules.mjs`).
  - **Sổ quỹ & Đối soát Thanh toán bất biến (*Webhook Idempotency*):** Chống ghi nhận trùng giao dịch thanh toán ngân hàng qua khóa đối soát duy nhất (`uq_pt_external_ref` trả mã `HTTP 409 Conflict`).
  - **Báo cáo Phân tích & Xuất Excel chuẩn OOXML (`.xlsx`):** Tự động tổng hợp báo cáo Doanh thu – Lợi nhuận, Xuất – Nhập – Tồn (XNT), Công nợ – Dòng tiền, Cohort Retention và kết xuất file Excel đa sheet kèm công thức `SUM`, Freeze Panes, AutoFilter không cần thư viện ngoài.
- **Kiến trúc Deep-Module & Kiểm thử Tự động (`36 Automated Tests`):**
  - Thiết kế lớp trừu tượng CSDL thống nhất (*Dual-Adapter SQL Seam*) cho **SQL Server** và **SQLite** với **16 bảng + 11 chỉ mục**, giao dịch nguyên tử ACID và ràng buộc toàn vẹn kế toán ở tầng CSDL (`CHECK` constraints).
  - Tài liệu hóa mô hình miền nghiệp vụ tại [`GLOSSARY.md`](GLOSSARY.md) và các quyết định kiến trúc tại [`docs/adr/`](docs/adr/).

![Sơ đồ ERD 16 bảng SKYCRUMB ERP](docs/images/erd_skycrumb_16_tables.png)

---

## Công nghệ Sử dụng (Tech Stack)

| Tầng | Công nghệ & Kỹ thuật |
| :--- | :--- |
| **Backend** | Node.js (ES Modules), HTTP REST API Router tự xây dựng, HMAC Session Auth & Salted Password Hashing (`auth-crypto.mjs`), Nodemailer |
| **Cơ sở dữ liệu** | **Microsoft SQL Server (`mssql`)** & **SQLite** (16 bảng quan hệ, ACID Transactions, Filtered Unique Index, Accounting `CHECK` Constraints) |
| **Frontend** | Vanilla JavaScript (Modular ES6+), 3D PC Case Studio, Interactive SVG Analytics Charts, Custom OOXML `.xlsx` Workbook Builder |
| **Kiểm thử (QA)** | Node.js Native Test Runner (`node --test`, **36 integration & unit tests** kiểm thử DB invariants, POS rollback, pricing rules, chatbot & Excel export) |

---

## Hướng dẫn Cài đặt & Chạy Dự án

```bash
# 1. Cài đặt dependencies
npm install

# 2. Khởi chạy máy chủ (mặc định dùng SQLite tự động khởi tạo schema & dữ liệu mẫu)
npm start

# Hoặc chạy với Microsoft SQL Server (cấu hình kết nối trong file .env dựa trên .env.example)
npm run start:mssql

# Di chuyển dữ liệu từ SQLite sang SQL Server
npm run db:migrate-mssql

# 3. Chạy toàn bộ 36 bài kiểm thử tự động (Unit & Integration Tests)
npm test
```

---

## Cấu trúc Thư mục Chính

```text
pc-decor-web/
├── database/               # Schema SQL chuẩn cho SQL Server & SQLite (16 bảng)
├── docs/
│   ├── adr/                # 5 Architecture Decision Records (0001 -> 0005)
│   └── images/             # Sơ đồ kiến trúc 3 tầng, ERD 16 bảng & ảnh giao diện
├── scripts/
│   ├── home/               # Engine 3D Studio, hiệu ứng camera & trang chủ
│   ├── pages/              # Storefront (shop, cart, checkout) & ERP Admin (POS, kho, công nợ, báo cáo)
│   ├── server/             # API Router, Dual-DB Seam, Auth Crypto, Modules nghiệp vụ ERP
│   └── shared/             # Thư viện dùng chung
├── styles/                 # Giao diện Storefront & ERP Admin Dashboard
├── tests/                  # 6 bộ kiểm thử tự động (36 test cases)
├── GLOSSARY.md             # Từ điển chuẩn hóa ngôn ngữ miền nghiệp vụ (DDD Ubiquitous Language)
└── server.mjs              # Điểm khởi chạy máy chủ ứng dụng
```

---

**Tác giả:** Mai Văn Bình — Viện Công nghệ thông tin, Trường Đại học Tài chính – Ngân hàng Hà Nội (FBU).
