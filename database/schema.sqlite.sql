-- ============================================================================
-- SKYCRUMB STUDIO — ENTERPRISE MULTI-WAREHOUSE ERP & WMS DATABASE SCHEMA (SQLite)
-- Tương thích 1:1 với schema.sqlserver.sql (16 bảng, 29 FK, toàn bộ CHECK & 11 chỉ mục)
-- ============================================================================

-- 1. BẢNG VAI TRÒ & PHÂN QUYỀN (ROLES)
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) >= 2),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  permissions_json TEXT NOT NULL DEFAULT '[]'
);

-- 2. BẢNG KHO BÃI ĐA ĐIỂM (WAREHOUSES)
CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) >= 3),
  name TEXT NOT NULL,
  region TEXT NOT NULL CHECK (region IN ('Miền Bắc', 'Miền Trung', 'Miền Nam', 'Toàn Quốc')),
  warehouse_type TEXT NOT NULL CHECK (warehouse_type IN ('MEGA_HUB', 'REGIONAL_HUB', 'LAB_ASSEMBLY', 'RMA_WARRANTY')),
  address TEXT NOT NULL,
  manager_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  capacity_units INTEGER NOT NULL DEFAULT 5000 CHECK (capacity_units > 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

-- 3. BẢNG NGƯỜI DÙNG / NHÂN VIÊN (USERS)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE CHECK (length(trim(username)) >= 3),
  password_hash TEXT NOT NULL CHECK (length(password_hash) >= 4),
  full_name TEXT NOT NULL CHECK (length(trim(full_name)) >= 2),
  email TEXT NOT NULL UNIQUE CHECK (email LIKE '%_@_%._%'),
  phone TEXT NOT NULL CHECK (length(trim(phone)) >= 9),
  role_id INTEGER NOT NULL,
  warehouse_id INTEGER NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_login_at TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT FK_users_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE NO ACTION,
  CONSTRAINT FK_users_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE SET NULL
);

-- 4. BẢNG LOẠI HÀNG / DANH MỤC SẢN PHẨM (CATEGORIES)
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) >= 2),
  name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) >= 2),
  parent_group TEXT NOT NULL DEFAULT 'Linh Kiện & Thiết Bị',
  default_warranty_months INTEGER NOT NULL DEFAULT 36 CHECK (default_warranty_months >= 0),
  min_stock_default INTEGER NOT NULL DEFAULT 5 CHECK (min_stock_default >= 0),
  description TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

-- 5. BẢNG NHÀ CUNG CẤP (SUPPLIERS)
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) >= 3),
  name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
  tax_code TEXT NOT NULL DEFAULT '',
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL CHECK (length(trim(phone)) >= 9),
  email TEXT NOT NULL CHECK (email LIKE '%_@_%._%'),
  address TEXT NOT NULL DEFAULT '',
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  lead_time_days INTEGER NOT NULL DEFAULT 3 CHECK (lead_time_days >= 1),
  rating REAL NOT NULL DEFAULT 5.0 CHECK (rating >= 1.0 AND rating <= 5.0),
  payable_debt REAL NOT NULL DEFAULT 0 CHECK (payable_debt >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 6. BẢNG KHÁCH HÀNG (CUSTOMERS)
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) >= 3),
  name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
  customer_type TEXT NOT NULL DEFAULT 'RETAIL' CHECK (customer_type IN ('RETAIL', 'VIP', 'B2B')),
  tax_code TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL UNIQUE CHECK (length(trim(phone)) >= 9),
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT 'Miền Bắc',
  credit_limit REAL NOT NULL DEFAULT 20000000 CHECK (credit_limit >= 0),
  receivable_debt REAL NOT NULL DEFAULT 0 CHECK (receivable_debt >= 0),
  total_spent REAL NOT NULL DEFAULT 0 CHECK (total_spent >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  password_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 7. BẢNG SẢN PHẨM (PRODUCTS)
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE CHECK (length(trim(sku)) >= 2),
  name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
  category_id INTEGER NOT NULL,
  sub_category TEXT NOT NULL DEFAULT '',
  supplier_id INTEGER NULL,
  unit TEXT NOT NULL DEFAULT 'Chiếc',
  cost_price REAL NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  retail_price REAL NOT NULL DEFAULT 0 CHECK (retail_price >= 0),
  wholesale_price REAL NOT NULL DEFAULT 0 CHECK (wholesale_price >= 0),
  warranty_months INTEGER NOT NULL DEFAULT 36 CHECK (warranty_months >= 0),
  min_reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (min_reorder_level >= 0),
  track_serial INTEGER NOT NULL DEFAULT 0 CHECK (track_serial IN (0, 1)),
  specs_summary TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT FK_products_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE NO ACTION,
  CONSTRAINT FK_products_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
);

-- 8. BẢNG TỒN KHO CHI TIẾT THEO TỪNG KHO & VỊ TRÍ KỆ BIN (WAREHOUSE_STOCKS)
CREATE TABLE IF NOT EXISTS warehouse_stocks (
  warehouse_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  bin_location TEXT NOT NULL DEFAULT 'A01-R01-B01',
  qty_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
  qty_reserved INTEGER NOT NULL DEFAULT 0 CHECK (qty_reserved >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT PK_warehouse_stocks PRIMARY KEY (warehouse_id, product_id),
  CONSTRAINT CHK_warehouse_stocks_avail CHECK (qty_on_hand >= qty_reserved),
  CONSTRAINT FK_stocks_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE,
  CONSTRAINT FK_stocks_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

-- 9. BẢNG PHIẾU NHẬP HÀNG — MODULE MUA HÀNG (PURCHASE_RECEIPTS)
CREATE TABLE IF NOT EXISTS purchase_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_code TEXT NOT NULL UNIQUE CHECK (length(trim(receipt_code)) >= 4),
  supplier_id INTEGER NOT NULL,
  warehouse_id INTEGER NOT NULL,
  created_by INTEGER NOT NULL,
  supplier_invoice_no TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount REAL NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  vat_amount REAL NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),
  total_amount REAL NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  debt_amount REAL NOT NULL DEFAULT 0 CHECK (debt_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'PAID' CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT CHK_pr_paid_le_total CHECK (paid_amount <= total_amount),
  CONSTRAINT CHK_pr_debt_balance CHECK (ROUND(debt_amount, 2) = ROUND(total_amount - paid_amount, 2)),
  CONSTRAINT FK_pr_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE NO ACTION,
  CONSTRAINT FK_pr_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE NO ACTION,
  CONSTRAINT FK_pr_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE NO ACTION
);

-- 10. BẢNG CHI TIẾT PHIẾU NHẬP (PURCHASE_RECEIPT_ITEMS)
CREATE TABLE IF NOT EXISTS purchase_receipt_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
  discount_pct REAL NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  line_total REAL NOT NULL CHECK (line_total >= 0),
  bin_location TEXT NOT NULL DEFAULT 'A01-R01-B01',
  CONSTRAINT FK_pri_receipt FOREIGN KEY (receipt_id) REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  CONSTRAINT FK_pri_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION
);

-- 11. BẢNG HÓA ĐƠN BÁN HÀNG — MODULE BÁN HÀNG (SALES_INVOICES)
CREATE TABLE IF NOT EXISTS sales_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_code TEXT NOT NULL UNIQUE CHECK (length(trim(invoice_code)) >= 4),
  customer_id INTEGER NOT NULL,
  warehouse_id INTEGER NOT NULL,
  created_by INTEGER NOT NULL,
  sales_channel TEXT NOT NULL DEFAULT 'POS' CHECK (sales_channel IN ('POS', 'B2B', 'WEB3D')),
  payment_method TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
  promo_code TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount REAL NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  shipping_fee REAL NOT NULL DEFAULT 0 CHECK (shipping_fee >= 0),
  vat_amount REAL NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),
  total_amount REAL NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  debt_amount REAL NOT NULL DEFAULT 0 CHECK (debt_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'PAID' CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID')),
  fulfillment_status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (fulfillment_status IN ('COMPLETED', 'PROCESSING', 'DELIVERED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT CHK_si_paid_le_total CHECK (paid_amount <= total_amount),
  CONSTRAINT CHK_si_debt_balance CHECK (ROUND(debt_amount, 2) = ROUND(total_amount - paid_amount, 2)),
  CONSTRAINT FK_si_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE NO ACTION,
  CONSTRAINT FK_si_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE NO ACTION,
  CONSTRAINT FK_si_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE NO ACTION
);

-- 12. BẢNG CHI TIẾT HÓA ĐƠN BÁN (SALES_INVOICE_ITEMS)
CREATE TABLE IF NOT EXISTS sales_invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  unit_cost_snapshot REAL NOT NULL DEFAULT 0 CHECK (unit_cost_snapshot >= 0),
  discount_pct REAL NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  serial_numbers TEXT NOT NULL DEFAULT '',
  line_total REAL NOT NULL CHECK (line_total >= 0),
  CONSTRAINT FK_sii_invoice FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE,
  CONSTRAINT FK_sii_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION
);

-- 13. BẢNG PHIẾU ĐIỀU CHUYỂN LIÊN KHO (STOCK_TRANSFERS)
CREATE TABLE IF NOT EXISTS stock_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_code TEXT NOT NULL UNIQUE CHECK (length(trim(transfer_code)) >= 4),
  from_warehouse_id INTEGER NOT NULL,
  to_warehouse_id INTEGER NOT NULL,
  created_by INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'IN_TRANSIT')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT CHK_st_diff_wh CHECK (from_warehouse_id <> to_warehouse_id),
  CONSTRAINT FK_st_from_wh FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id) ON DELETE NO ACTION,
  CONSTRAINT FK_st_to_wh FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id) ON DELETE NO ACTION,
  CONSTRAINT FK_st_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE NO ACTION
);

-- 14. BẢNG CHI TIẾT ĐIỀU CHUYỂN LIÊN KHO (STOCK_TRANSFER_ITEMS)
CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  CONSTRAINT FK_sti_transfer FOREIGN KEY (transfer_id) REFERENCES stock_transfers(id) ON DELETE CASCADE,
  CONSTRAINT FK_sti_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION
);

-- 15. BẢNG SỔ CÁI THẺ KHO (INVENTORY_LEDGER)
CREATE TABLE IF NOT EXISTS inventory_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('PURCHASE_IN', 'SALE_OUT', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT')),
  ref_code TEXT NOT NULL,
  qty_change INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  unit_price REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT CHK_ledger_nonzero CHECK (qty_change <> 0),
  CONSTRAINT FK_ledger_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE NO ACTION,
  CONSTRAINT FK_ledger_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION,
  CONSTRAINT FK_ledger_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE NO ACTION
);

-- 16. BẢNG GIAO DỊCH THU CHI & CÔNG NỢ (PAYMENT_TRANSACTIONS)
CREATE TABLE IF NOT EXISTS payment_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_code TEXT NOT NULL UNIQUE,
  tx_direction TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  counterparty_name TEXT NOT NULL DEFAULT '',
  customer_id INTEGER NULL,
  supplier_id INTEGER NULL,
  invoice_id INTEGER NULL,
  receipt_id INTEGER NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
  note TEXT NOT NULL DEFAULT '',
  external_ref TEXT NULL,
  created_by INTEGER NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CONSTRAINT CK_pt_tx_direction CHECK (tx_direction IN ('RECEIPT_FROM_CUSTOMER', 'OTHER_RECEIPT', 'PAYMENT_TO_SUPPLIER', 'OPERATING_EXPENSE')),
  CONSTRAINT CHK_pt_code_len CHECK (length(trim(payment_code)) >= 4),
  CONSTRAINT FK_pt_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE NO ACTION,
  CONSTRAINT FK_pt_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE NO ACTION,
  CONSTRAINT FK_pt_invoice FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE NO ACTION,
  CONSTRAINT FK_pt_receipt FOREIGN KEY (receipt_id) REFERENCES purchase_receipts(id) ON DELETE NO ACTION,
  CONSTRAINT FK_pt_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE NO ACTION
);

-- CHỈ MỤC TỐI ƯU TRUY VẤN
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_supplier ON products(supplier_id);
CREATE INDEX IF NOT EXISTS idx_stocks_product ON warehouse_stocks(product_id);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchase_receipts(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_created_at ON purchase_receipts(created_at);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales_invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales_invoices(created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_wh_prod ON inventory_ledger(warehouse_id, product_id);
CREATE INDEX IF NOT EXISTS idx_ledger_created_at ON inventory_ledger(created_at);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payment_transactions(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pt_external_ref ON payment_transactions(external_ref) WHERE external_ref IS NOT NULL;
