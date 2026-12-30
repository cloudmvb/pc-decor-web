import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  buildDuplicateConflictError,
  computeSafeDefaultWholesale,
  validateProductPricing,
  evaluatePurchaseLinePricing,
  validateSaleAntiLoss
} from '../scripts/server/pricing-rules.mjs';
import { computeOverviewMetrics } from '../scripts/server/modules/analytics-engine.mjs';
import {
  initDatabase,
  closeDatabase,
  dbGet,
  dbRun,
  signSessionToken
} from '../scripts/server/db.mjs';
import {
  handleCreateUser,
  handleCreateCategory,
  handleCreateSupplier,
  handleCreateCustomer,
  handleCreateProduct,
  handleUpdateProduct
} from '../scripts/server/modules/partners-catalog.mjs';
import {
  handleCreatePurchase,
  handleCreateSale,
  handlePosQuickCheckout
} from '../scripts/server/modules/commerce-ops.mjs';
import { handleCreateTransfer } from '../scripts/server/modules/warehouse-ledger.mjs';
import { handleRegister } from '../scripts/server/modules/auth.mjs';
import { HttpError } from '../scripts/server/validators.mjs';

function makeReq(body, token) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  stream.headers = token ? { authorization: `Bearer ${token}` } : {};
  return stream;
}

function makeRes() {
  const out = { status: null, headers: null, body: null };
  return {
    out,
    writeHead(status, headers) {
      out.status = status;
      out.headers = headers;
    },
    end(raw) {
      out.body = raw ? JSON.parse(raw) : null;
    }
  };
}

async function seedTestErp() {
  await dbRun(
    `INSERT INTO roles (code, name, description, permissions_json) VALUES (?, ?, ?, ?)`,
    ['ADMIN', 'Quản trị hệ thống', 'Toàn quyền', '["ALL"]']
  );
  await dbRun(
    `INSERT INTO warehouses (code, name, region, warehouse_type, address) VALUES (?, ?, ?, ?, ?)`,
    ['WH-HN', 'Kho Hà Nội', 'Miền Bắc', 'MEGA_HUB', '128 Cầu Giấy']
  );
  await dbRun(
    `INSERT INTO warehouses (code, name, region, warehouse_type, address) VALUES (?, ?, ?, ?, ?)`,
    ['WH-HCM', 'Kho TP.HCM', 'Miền Nam', 'REGIONAL_HUB', '45 Nguyễn Huệ']
  );
  await dbRun(
    `INSERT INTO users (username, password_hash, full_name, email, phone, role_id, warehouse_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['admin', 'scrypt:salt:hash', 'Mai Văn Bình', 'admin@skycrumb.vn', '0901000001', 1, 1]
  );
  await dbRun(`INSERT INTO categories (code, name) VALUES (?, ?)`, ['CAT-GPU', 'Card đồ họa']);
  await dbRun(
    `INSERT INTO suppliers (code, name, tax_code, phone, email) VALUES (?, ?, ?, ?, ?)`,
    ['NCC-ASUS', 'ASUS Việt Nam', '0109998888', '02438889999', 'sales@asus.vn']
  );
  await dbRun(
    `INSERT INTO customers (code, name, customer_type, tax_code, phone, email, credit_limit) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['KH-0001', 'Nguyễn Minh Anh', 'VIP', '0312223334', '0912345678', 'minhanh@example.com', 500000000]
  );
  await dbRun(
    `INSERT INTO products (sku, name, category_id, supplier_id, cost_price, retail_price, wholesale_price) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['GPU-5080', 'ASUS RTX 5080 16GB', 1, 1, 20000000, 25000000, 23000000]
  );
  await dbRun(
    `INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved) VALUES (?, ?, ?, ?, ?)`,
    [1, 1, 'A01-R01-B01', 10, 0]
  );
  await dbRun(
    `INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved) VALUES (?, ?, ?, ?, ?)`,
    [2, 1, 'B01-R01-B01', 4, 0]
  );
}

test('Pure pricing-rules helpers enforce anti-loss math and format explicit duplicate factors', () => {
  const errSingle = buildDuplicateConflictError('Sản phẩm', [
    { field: 'sku', label: 'Mã sản phẩm (SKU)', value: 'GPU-5080', conflict_record: 'sản phẩm ASUS RTX 5080' }
  ]);
  assert.equal(errSingle.status, 409);
  assert.match(errSingle.message, /Mã sản phẩm \(SKU\) "GPU-5080"/);
  assert.equal(errSingle.details.duplicate_fields.length, 1);

  const errMulti = buildDuplicateConflictError('Khách hàng', [
    { field: 'phone', label: 'Số điện thoại', value: '0912345678' },
    { field: 'email', label: 'Email', value: 'minhanh@example.com' }
  ]);
  assert.equal(errMulti.status, 409);
  assert.match(errMulti.message, /trùng 2 yếu tố/);
  assert.match(errMulti.message, /Số điện thoại/);
  assert.match(errMulti.message, /Email/);

  // computeSafeDefaultWholesale never drops below cost when retail covers cost
  assert.equal(computeSafeDefaultWholesale(20000000, 20500000), 20000000);
  assert.equal(computeSafeDefaultWholesale(10000000, 20000000), 18200000);
  assert.equal(computeSafeDefaultWholesale(0, 0), 0);

  // validateProductPricing rejects below-cost retail, below-cost wholesale, and wholesale > retail
  assert.throws(
    () => validateProductPricing({ cost_price: 2000000, retail_price: 1800000, wholesale_price: 0 }),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_RETAIL'
  );
  assert.throws(
    () => validateProductPricing({ cost_price: 2000000, retail_price: 2500000, wholesale_price: 1900000 }),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_WHOLESALE'
  );
  assert.throws(
    () => validateProductPricing({ cost_price: 2000000, retail_price: 2400000, wholesale_price: 2600000 }),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'WHOLESALE_EXCEEDS_RETAIL'
  );

  // evaluatePurchaseLinePricing rejects high import price unless autoAdjustSalePrice is true
  const prod = { id: 1, sku: 'GPU-5080', name: 'RTX 5080', cost_price: 20000000, retail_price: 24000000, wholesale_price: 22000000 };
  assert.throws(
    () => evaluatePurchaseLinePricing({ product: prod, qty: 2, unit_cost: 26000000, discount_pct: 0, oldTotalQty: 5, autoAdjustSalePrice: false }),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'PURCHASE_EXCEEDS_SALE_PRICE'
  );
  const adjusted = evaluatePurchaseLinePricing({
    product: prod, qty: 2, unit_cost: 26000000, discount_pct: 0, oldTotalQty: 5, autoAdjustSalePrice: true
  });
  assert.equal(adjusted.adjusted, true);
  assert.ok(adjusted.nextRetail >= 26000000);
  assert.ok(adjusted.nextWholesale >= adjusted.newAvgCost && adjusted.nextWholesale <= adjusted.nextRetail);

  // validateSaleAntiLoss catches line-level loss and invoice-level extra discount loss
  const cache = new Map([[1, { id: 1, sku: 'GPU-5080', name: 'RTX 5080', cost_price: 20000000 }]]);
  assert.throws(
    () => validateSaleAntiLoss({ parsedLines: [{ product_id: 1, qty: 1, unit_price: 22000000, line_total: 18000000 }], prodCache: cache, extraDiscount: 0 }),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_SALE_LINE'
  );
  assert.throws(
    () => validateSaleAntiLoss({ parsedLines: [{ product_id: 1, qty: 1, unit_price: 22000000, line_total: 22000000 }], prodCache: cache, extraDiscount: 3000000 }),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_SALE_TOTAL' && e.details?.max_extra_discount === 2000000
  );
});

test('All ERP create/update endpoints name exact duplicate factor(s) on single & multi-field conflicts', async (t) => {
  await initDatabase({ client: 'sqlite', sqlitePath: ':memory:' });
  t.after(async () => { await closeDatabase(); });
  await seedTestErp();
  const token = signSessionToken({ sub: 1, kind: 'staff', role: 'ADMIN' });

  // 1. Products: duplicate SKU AND Name simultaneously
  await assert.rejects(
    () => handleCreateProduct(makeReq({
      sku: 'gpu-5080',
      name: 'asus rtx 5080 16gb',
      category_id: 1,
      cost_price: 20000000,
      retail_price: 25000000
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 409 && e.details.duplicate_fields.length === 2
      && /Mã sản phẩm \(SKU\)/.test(e.message) && /Tên sản phẩm/.test(e.message)
  );

  // 2. Categories: duplicate name only
  await assert.rejects(
    () => handleCreateCategory(makeReq({ code: 'CAT-NEW', name: 'Card đồ họa' }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 409
      && e.details.duplicate_fields.length === 1
      && e.details.duplicate_fields[0].field === 'name'
      && /Tên loại hàng/.test(e.message)
  );

  // 3. Customers: duplicate phone + email
  await assert.rejects(
    () => handleCreateCustomer(makeReq({
      code: 'KH-9999',
      name: 'Trần Văn Test',
      phone: '0912345678',
      email: 'minhanh@example.com'
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 409
      && e.details.duplicate_fields.map((d) => d.field).join(',') === 'phone,email'
      && /Số điện thoại/.test(e.message) && /Email/.test(e.message)
  );

  // 4. Suppliers: duplicate tax_code only
  await assert.rejects(
    () => handleCreateSupplier(makeReq({
      code: 'NCC-NEW',
      name: 'NCC Mới',
      tax_code: '0109998888',
      phone: '02437776666',
      email: 'new@sup.vn'
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 409
      && e.details.duplicate_fields[0].field === 'tax_code'
      && /Mã số thuế/.test(e.message)
  );

  // 5. Users: duplicate username + email + phone
  await assert.rejects(
    () => handleCreateUser(makeReq({
      username: 'ADMIN',
      password: 'password123',
      full_name: 'Admin 2',
      email: 'admin@skycrumb.vn',
      phone: '0901000001',
      role_id: 1
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 409 && e.details.duplicate_fields.length === 3
  );

  // 6. Storefront register: distinguishes Email vs Phone precisely
  await assert.rejects(
    () => handleRegister(makeReq({
      full_name: 'Khách Mới',
      email: 'unique@example.com',
      phone: '0912345678',
      password: 'password123'
    }), makeRes()),
    (e) => e instanceof HttpError && e.status === 409
      && e.details.duplicate_fields.length === 1
      && e.details.duplicate_fields[0].field === 'phone'
      && /Số điện thoại/.test(e.message)
  );
});

test('ERP API blocks below-cost products, high-cost purchases unless auto-adjusted, and loss sales/POS with rollback', async (t) => {
  await initDatabase({ client: 'sqlite', sqlitePath: ':memory:' });
  t.after(async () => { await closeDatabase(); });
  await seedTestErp();
  const token = signSessionToken({ sub: 1, kind: 'staff', role: 'ADMIN' });

  // 1. Product create/update rejects retail < cost and wholesale < cost; safe default wholesale stays >= cost
  await assert.rejects(
    () => handleCreateProduct(makeReq({
      sku: 'SSD-LOSS',
      name: 'SSD Loss Test',
      category_id: 1,
      cost_price: 2500000,
      retail_price: 2200000
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_RETAIL'
  );

  const okProdRes = makeRes();
  await handleCreateProduct(makeReq({
    sku: 'SSD-TIGHT',
    name: 'SSD Biên Mỏng',
    category_id: 1,
    cost_price: 2000000,
    retail_price: 2100000
  }, token), okProdRes);
  assert.equal(okProdRes.out.status, 201);
  // 2.1M * 0.91 = 1.911M < 2M -> safely clamped up to cost_price 2,000,000
  assert.equal(Number(okProdRes.out.body.item.wholesale_price), 2000000);

  await assert.rejects(
    () => handleUpdateProduct(makeReq({ retail_price: 1900000 }, token), makeRes(), String(okProdRes.out.body.item.id)),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_RETAIL'
  );

  // 2. Purchase receipt with import cost > current retail blocked when auto_adjust_sale_price is false
  await assert.rejects(
    () => handleCreatePurchase(makeReq({
      supplier_id: 1,
      warehouse_id: 1,
      supplier_invoice_no: 'PO-001',
      vat_rate: 0,
      items: [{ product_id: 1, qty: 2, unit_cost: 27000000, discount_pct: 0 }]
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'PURCHASE_EXCEEDS_SALE_PRICE'
  );

  // When auto_adjust_sale_price is true, purchase succeeds AND raises retail/wholesale above new cost
  const purOkRes = makeRes();
  await handleCreatePurchase(makeReq({
    supplier_id: 1,
    warehouse_id: 1,
    supplier_invoice_no: 'PO-001',
    vat_rate: 0,
    auto_adjust_sale_price: true,
    items: [{ product_id: 1, qty: 2, unit_cost: 27000000, discount_pct: 0 }]
  }, token), purOkRes);
  assert.equal(purOkRes.out.status, 201);
  assert.deepEqual(purOkRes.out.body.adjusted_skus, ['GPU-5080']);

  const updatedProd = await dbGet(`SELECT cost_price, retail_price, wholesale_price FROM products WHERE id = 1`);
  assert.ok(Number(updatedProd.retail_price) >= 27000000);
  assert.ok(Number(updatedProd.wholesale_price) >= Number(updatedProd.cost_price));

  // Duplicate supplier_invoice_no for same supplier is explicitly reported
  await assert.rejects(
    () => handleCreatePurchase(makeReq({
      supplier_id: 1,
      warehouse_id: 1,
      supplier_invoice_no: 'po-001',
      vat_rate: 0,
      items: [{ product_id: 1, qty: 1, unit_cost: 21000000, discount_pct: 0 }]
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 409 && e.details?.duplicate_fields?.[0]?.field === 'supplier_invoice_no'
  );

  // 3. Sales invoice & POS block selling below cost_price and roll back stock cleanly
  const stockBefore = await dbGet(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = 1 AND product_id = 1`);
  await assert.rejects(
    () => handleCreateSale(makeReq({
      customer_id: 1,
      warehouse_id: 1,
      sales_channel: 'B2B',
      items: [{ product_id: 1, qty: 1, unit_price: Number(updatedProd.cost_price) - 500000, discount_pct: 0 }]
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_SALE_LINE'
  );

  await assert.rejects(
    () => handlePosQuickCheckout(makeReq({
      warehouse_id: 1,
      payment_method: 'CASH',
      vat_rate: 0,
      extra_discount: 20000000,
      items: [{ product_id: 1, qty: 1, unit_price: Number(updatedProd.retail_price), discount_pct: 0 }]
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 400 && e.details?.code === 'BELOW_COST_SALE_TOTAL'
  );

  const stockAfter = await dbGet(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = 1 AND product_id = 1`);
  assert.equal(Number(stockAfter.qty_on_hand), Number(stockBefore.qty_on_hand));

  // Transfer duplicate transfer_code check
  const trOkRes = makeRes();
  await handleCreateTransfer(makeReq({
    transfer_code: 'DCK-UNIQUE-1',
    from_warehouse_id: 1,
    to_warehouse_id: 2,
    reason: 'Cân bằng tồn kho test',
    items: [{ product_id: 1, qty: 1 }]
  }, token), trOkRes);
  assert.equal(trOkRes.out.status, 201);

  await assert.rejects(
    () => handleCreateTransfer(makeReq({
      transfer_code: 'dck-unique-1',
      from_warehouse_id: 1,
      to_warehouse_id: 2,
      reason: 'Cân bằng tồn kho test trùng mã',
      items: [{ product_id: 1, qty: 1 }]
    }, token), makeRes()),
    (e) => e instanceof HttpError && e.status === 409 && e.details?.duplicate_fields?.[0]?.field === 'transfer_code'
  );
});

test('computeOverviewMetrics surfaces loss_price_alerts when any product retail or wholesale drops below cost', () => {
  const overview = computeOverviewMetrics({
    products: [
      { id: 1, sku: 'OK-1', name: 'Normal Product', min_reorder_level: 5, cost_price: 1000000, retail_price: 1300000, wholesale_price: 1150000 },
      { id: 2, sku: 'LOSS-1', name: 'Underpriced Product', min_reorder_level: 5, cost_price: 5000000, retail_price: 4500000, wholesale_price: 4200000 }
    ],
    range: { period: 'all', startDate: null, endDate: null }
  });

  assert.equal(overview.kpi.loss_price_sku_count, 1);
  assert.equal(overview.loss_price_alerts.length, 1);
  assert.equal(overview.loss_price_alerts[0].sku, 'LOSS-1');
  assert.equal(overview.loss_price_alerts[0].loss_per_unit, 800000);
});
