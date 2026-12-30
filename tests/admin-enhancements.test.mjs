import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  parseVndInput,
  formatVndInput,
  validateVndAmount,
  clampNumericValue,
  computePosChange
} from '../scripts/pages/admin/shared/form-inputs.js';
import {
  renderChannelDonutSvg,
  renderStackedStatusBar,
  renderMiniGaugeSvg,
  renderComboTrendChartSvg,
  renderFinancialFlowChartSvg,
  renderTopProductsBarsHtml,
  renderDualComparisonChartSvg,
  renderBalance7dBarsHtml,
  renderTopCustomersListHtml,
  renderRetentionCohortHtml
} from '../scripts/pages/admin/analytics/charts.js';
import {
  initDatabase,
  closeDatabase,
  dbGet,
  dbAll,
  dbRun,
  signSessionToken
} from '../scripts/server/db.mjs';
import { handlePosQuickCheckout } from '../scripts/server/modules/commerce-ops.mjs';
import { HttpError } from '../scripts/server/validators.mjs';

function makeMockReq(body, token) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  stream.headers = token ? { authorization: `Bearer ${token}` } : {};
  return stream;
}

function makeMockRes() {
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

test('parseVndInput & formatVndInput parse Vietnamese shorthands, dots, commas, and reject invalid text', () => {
  assert.equal(parseVndInput('15.000.000'), 15000000);
  assert.equal(parseVndInput('15,000,000 đ'), 15000000);
  assert.equal(parseVndInput('500k'), 500000);
  assert.equal(parseVndInput('1.5tr'), 1500000);
  assert.equal(parseVndInput('1,5tr'), 1500000);
  assert.equal(parseVndInput('2m'), 2000000);
  assert.equal(parseVndInput('1.2tỷ'), 1200000000);
  assert.equal(parseVndInput(''), null);
  assert.equal(parseVndInput('   '), null);
  assert.ok(Number.isNaN(parseVndInput('abc')));

  assert.equal(formatVndInput(15000000), '15.000.000');
  assert.equal(formatVndInput(-250000), '-250.000');
  assert.equal(formatVndInput(''), '');
});

test('validateVndAmount, clampNumericValue & computePosChange enforce bounds and change math', () => {
  assert.deepEqual(validateVndAmount('', { required: true, label: 'Số tiền' }), {
    ok: false,
    value: null,
    error: 'Số tiền không được để trống.'
  });
  assert.deepEqual(validateVndAmount('400k', { required: true, min: 500000, label: 'Số tiền' }), {
    ok: false,
    value: 400000,
    error: 'Số tiền phải lớn hơn hoặc bằng 500.000đ.'
  });
  assert.deepEqual(validateVndAmount('1.5tr', { required: true, min: 0, max: 1000000, label: 'Số tiền' }), {
    ok: false,
    value: 1500000,
    error: 'Số tiền không được vượt quá 1.000.000đ.'
  });
  assert.deepEqual(validateVndAmount('1.5tr', { required: true, min: 0, max: 5000000, label: 'Số tiền' }), {
    ok: true,
    value: 1500000,
    error: ''
  });

  assert.equal(clampNumericValue('250', { min: 1, max: 100, integer: true, fallback: 1 }), 100);
  assert.equal(clampNumericValue('bad', { min: 1, max: 100, integer: true, fallback: 5 }), 5);

  assert.deepEqual(computePosChange(1200000, 1200000), { sufficient: true, change: 0, missing: 0 });
  assert.deepEqual(computePosChange(1200000, '1.5tr'), { sufficient: true, change: 300000, missing: 0 });
  assert.deepEqual(computePosChange(1200000, '1tr'), { sufficient: false, change: 0, missing: 200000 });
});

test('Dashboard SVG chart renderers produce valid SVG/HTML with interactive attributes and negative profit support', () => {
  const donut = renderChannelDonutSvg({
    POS: { count: 4, revenue: 4000000 },
    B2B: { count: 2, revenue: 6000000 },
    WEB3D: { count: 0, revenue: 0 }
  }, 6);
  assert.match(donut, /<svg[^>]*class="erp-donut-svg"/);
  assert.match(donut, /6<\/text>/);
  assert.match(donut, /40%/);

  const stacked = renderStackedStatusBar([
    { label: 'Hoàn tất', count: 3, color: '#059669', badge: 'ok' },
    { label: 'Đang xử lý', count: 1, color: '#d97706', badge: 'warn' }
  ]);
  assert.match(stacked, /75\.0%/);
  assert.match(stacked, /Hoàn tất: 3/);

  const gauge = renderMiniGaugeSvg(85, 'WH-HN');
  assert.match(gauge, /85%/);
  assert.match(gauge, /#d97706/);

  const combo = renderComboTrendChartSvg([
    { date: '2026-12-01', revenue: 3000000, gross_profit: 600000, orders: 2 },
    { date: '2026-12-02', revenue: 2000000, gross_profit: -400000, orders: 1 }
  ]);
  assert.match(combo, /data-trend-date="2026-12-01"/);
  assert.match(combo, /data-trend-date="2026-12-02"/);
  assert.match(combo, /polyline/);
  assert.match(combo, /#be123c/);

  const flow = renderFinancialFlowChartSvg({
    total_revenue: 5000000,
    total_cogs: 3200000,
    gross_profit: 1800000,
    cash_in_period: 4000000,
    cash_out_period: 1200000,
    net_cashflow_period: 2800000,
    net_profit_estimate: 1500000
  });
  assert.match(flow, /Doanh thu/);
  assert.match(flow, /Quỹ ròng/);

  const top = renderTopProductsBarsHtml([
    { product_id: 7, sku: 'GPU-5090', name: 'RTX 5090', qty: 3, revenue: 150000000, gross_profit: 15000000 }
  ]);
  assert.match(top, /data-top-sku-id="7"/);
  assert.match(top, /Lãi: 10%/);

  const dual = renderDualComparisonChartSvg({
    current_label: 'Kỳ hiện tại',
    previous_label: 'Kỳ trước',
    current_total: 2500000,
    previous_total: 1800000,
    max_value: 1500000,
    min_value: 0,
    start_label: '01/11',
    end_label: '07/11',
    points: [
      { label: '01/11', prev_label: '25/10', current: 1000000, previous: 900000 },
      { label: '07/11', prev_label: '31/10', current: 1500000, previous: 900000 }
    ]
  });
  assert.match(dual, /data-dual-chart/);
  assert.match(dual, /data-cmp-idx="0"/);
  assert.match(dual, /erp-line-draw/);

  const balHtml = renderBalance7dBarsHtml({
    available_balance: 5200000,
    in_transit_amount: 1400000,
    daily_bars_7d: Array.from({ length: 7 }, (_, i) => ({
      date: `2026-11-0${i + 1}`,
      day_label: String(i + 1),
      short_date: `0${i + 1}/11`,
      cash_in: (i + 1) * 100000,
      cash_out: 0,
      net: (i + 1) * 100000,
      height_pct: (i + 1) * 14,
      is_highlight: i === 6
    }))
  });
  assert.match(balHtml, /erp-bal-bar is-hi/);
  assert.match(balHtml, /Khả dụng sổ quỹ/);

  const cohortHtml = renderRetentionCohortHtml({
    max_offset: 2,
    rows: [
      {
        cohort_label: '10/26',
        customers_count: 3,
        cells: [
          { offset: 0, month: '2026-10', revenue: 1000000, retention_pct: 100, bucket: 1 },
          { offset: 1, month: '2026-11', revenue: 500000, retention_pct: 50, bucket: 4 }
        ]
      }
    ]
  });
  assert.match(cohortHtml, /data-cohort-cell/);
  assert.match(cohortHtml, /erp-cohort-cell h4/);

  assert.match(renderTopCustomersListHtml([]), /erp-empty-panel/);
});

test('POST /api/sales/pos-checkout (handlePosQuickCheckout) handles guest walk-in, named walk-in reuse, change calc, and atomic rollback', async (t) => {
  await initDatabase({ client: 'sqlite', sqlitePath: ':memory:' });
  t.after(async () => {
    await closeDatabase();
  });

  await dbRun(
    `INSERT INTO roles (code, name, description, permissions_json) VALUES (?, ?, ?, ?)`,
    ['ADMIN', 'Quản trị hệ thống', 'Toàn quyền', '["ALL"]']
  );
  await dbRun(
    `INSERT INTO warehouses (code, name, region, warehouse_type, address) VALUES (?, ?, ?, ?, ?)`,
    ['WH-HN-HUB', 'Kho Trung Tâm Hà Nội', 'Miền Bắc', 'MEGA_HUB', '128 Cầu Giấy, Hà Nội']
  );
  await dbRun(
    `INSERT INTO users (username, password_hash, full_name, email, phone, role_id, warehouse_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['pos_cashier', 'scrypt:salt:hash', 'Nhân viên Quầy', 'cashier@skycrumb.vn', '0901000002', 1, 1]
  );
  await dbRun(`INSERT INTO categories (code, name) VALUES (?, ?)`, ['CASE', 'Vỏ máy tính 3D']);
  await dbRun(
    `INSERT INTO suppliers (code, name, phone, email) VALUES (?, ?, ?, ?)`,
    ['SUP-1', 'NZXT VN', '02438889999', 'sup@nzxt.vn']
  );
  await dbRun(
    `INSERT INTO products (sku, name, category_id, supplier_id, cost_price, retail_price, wholesale_price) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['SKU-POS-1', 'Case Panorama White', 1, 1, 1000000, 1500000, 1350000]
  );
  await dbRun(
    `INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved) VALUES (?, ?, ?, ?, ?)`,
    [1, 1, 'A01-R01-B01', 10, 0]
  );

  const token = signSessionToken({ sub: 1, role: 'ADMIN' });

  // 1. Anonymous guest walk-in CASH checkout with overpaid cash_received -> calculates change & deducts stock
  const res1 = makeMockRes();
  await handlePosQuickCheckout(makeMockReq({
    warehouse_id: 1,
    payment_method: 'CASH',
    vat_rate: 0,
    extra_discount: 100000,
    cash_received: 3000000,
    items: [{ product_id: 1, qty: 2, unit_price: 1500000, discount_pct: 0 }]
  }, token), res1);

  assert.equal(res1.out.status, 201);
  assert.equal(res1.out.body.item.customer_code, 'KH-WALKIN');
  assert.equal(res1.out.body.item.total_amount, 2900000);
  assert.equal(res1.out.body.cash_received, 3000000);
  assert.equal(res1.out.body.change_amount, 100000);
  assert.equal(res1.out.body.item.payment_status, 'PAID');

  const stAfter1 = await dbGet(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = 1 AND product_id = 1`);
  assert.equal(Number(stAfter1.qty_on_hand), 8);

  const ledger1 = await dbAll(`SELECT tx_type, qty_change FROM inventory_ledger WHERE product_id = 1`);
  assert.equal(ledger1.length, 1);
  assert.equal(ledger1[0].tx_type, 'SALE_OUT');
  assert.equal(Number(ledger1[0].qty_change), -2);

  // 2. Named walk-in customer creates a customer row, and second purchase with same phone reuses it
  const res2 = makeMockRes();
  await handlePosQuickCheckout(makeMockReq({
    warehouse_id: 1,
    payment_method: 'BANK_TRANSFER',
    vat_rate: 10,
    extra_discount: 0,
    walk_in: { name: 'Lê Hoàng Nam', phone: '0987654321', email: 'nam@example.com' },
    items: [{ product_id: 1, qty: 1, unit_price: 1500000, discount_pct: 0 }]
  }, token), res2);

  assert.equal(res2.out.status, 201);
  assert.equal(res2.out.body.item.customer_phone, '0987654321');
  assert.equal(res2.out.body.item.total_amount, 1650000);

  const res3 = makeMockRes();
  await handlePosQuickCheckout(makeMockReq({
    warehouse_id: 1,
    payment_method: 'CARD',
    vat_rate: 0,
    extra_discount: 0,
    walk_in: { name: 'Lê Hoàng Nam', phone: '0987654321' },
    items: [{ product_id: 1, qty: 1, unit_price: 1500000, discount_pct: 0 }]
  }, token), res3);

  assert.equal(res3.out.status, 201);
  assert.equal(res3.out.body.item.customer_id, res2.out.body.item.customer_id);

  // 3. Underpaid cash -> 400 Bad Request, stock stays at 6
  await assert.rejects(
    () => handlePosQuickCheckout(makeMockReq({
      warehouse_id: 1,
      payment_method: 'CASH',
      vat_rate: 0,
      extra_discount: 0,
      cash_received: 500000,
      items: [{ product_id: 1, qty: 1, unit_price: 1500000, discount_pct: 0 }]
    }, token), makeMockRes()),
    (err) => err instanceof HttpError && err.status === 400
  );

  // 4. Over-export -> 409 Conflict and atomic rollback leaves qty_on_hand untouched at 6
  await assert.rejects(
    () => handlePosQuickCheckout(makeMockReq({
      warehouse_id: 1,
      payment_method: 'CASH',
      vat_rate: 0,
      extra_discount: 0,
      cash_received: 150000000,
      items: [{ product_id: 1, qty: 99, unit_price: 1500000, discount_pct: 0 }]
    }, token), makeMockRes()),
    (err) => err instanceof HttpError && err.status === 409
  );

  const stAfterErr = await dbGet(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = 1 AND product_id = 1`);
  assert.equal(Number(stAfterErr.qty_on_hand), 6);
});
