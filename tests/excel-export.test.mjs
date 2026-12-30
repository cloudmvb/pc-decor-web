import test from 'node:test';
import assert from 'node:assert/strict';
import { buildXlsxWorkbook } from '../scripts/pages/admin/shared/xlsx-workbook.js';
import {
  buildOverviewExcelSpec,
  buildRevenueExcelSpec,
  buildInventoryExcelSpec,
  buildDebtCashflowExcelSpec,
  buildCashbookExcelSpec,
  buildProductsExcelSpec,
  buildSalesExcelSpec,
  buildPurchasesExcelSpec
} from '../scripts/pages/admin/analytics/excel-reports.js';

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Minimal strict ZIP reader (Central Directory + Local File Header + CRC-32 verify).
 */
function readZipEntries(buf) {
  assert.ok(buf instanceof Uint8Array, 'Workbook output must be Uint8Array');
  assert.equal(buf[0], 0x50, 'Missing ZIP PK signature byte 0');
  assert.equal(buf[1], 0x4B, 'Missing ZIP PK signature byte 1');

  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054B50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'Missing ZIP End of Central Directory record');

  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  const cdOffset = dv.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map();

  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    assert.equal(dv.getUint32(ptr, true), 0x02014B50, `Invalid Central Directory signature at #${idx}`);
    const method = dv.getUint16(ptr + 10, true);
    assert.equal(method, 0, 'Expected STORE (method 0) ZIP compression');
    const expectedCrc = dv.getUint32(ptr + 16, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const lfhOffset = dv.getUint32(ptr + 42, true);
    const name = decoder.decode(buf.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    assert.equal(dv.getUint32(lfhOffset, true), 0x04034B50, `Invalid Local File Header for ${name}`);
    const lfhNameLen = dv.getUint16(lfhOffset + 26, true);
    const lfhExtraLen = dv.getUint16(lfhOffset + 28, true);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    assert.equal(crc32(raw), expectedCrc, `CRC-32 mismatch for ZIP entry ${name}`);
    entries.set(name, decoder.decode(raw));
  }
  return entries;
}

test('buildXlsxWorkbook produces a valid OOXML ZIP package with all required parts', () => {
  const bytes = buildXlsxWorkbook({
    title: 'Báo cáo Kiểm thử',
    creator: 'Mai Bình',
    sheets: [
      {
        name: 'Tổng quan',
        title: 'BÁO CÁO TEST',
        columns: [
          { key: 'code', header: 'Mã', type: 'text' },
          { key: 'amount', header: 'Giá trị', type: 'vnd', sum: true }
        ],
        rows: [
          { code: 'HD-01', amount: 1500000 }
        ]
      }
    ]
  });

  const files = readZipEntries(bytes);
  for (const required of [
    '[Content_Types].xml',
    '_rels/.rels',
    'docProps/core.xml',
    'docProps/app.xml',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/worksheets/sheet1.xml'
  ]) {
    assert.ok(files.has(required), `Missing OOXML part: ${required}`);
  }

  const contentTypesXml = files.get('[Content_Types].xml');
  assert.match(contentTypesXml, /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet\.main\+xml/);
  assert.match(contentTypesXml, /application\/vnd\.openxmlformats-officedocument\.extended-properties\+xml/);
  assert.match(contentTypesXml, /application\/vnd\.openxmlformats-package\.core-properties\+xml/);

  assert.match(files.get('xl/workbook.xml'), /<calcPr[^>]*fullCalcOnLoad="1"/);
  assert.match(files.get('xl/styles.xml'), /patternType="none"/);
  assert.match(files.get('xl/styles.xml'), /patternType="gray125"/);
  assert.match(files.get('xl/styles.xml'), /0\.0%/);
  assert.match(files.get('xl/styles.xml'), /style="double"/i);
});

test('buildXlsxWorkbook renders branded header, KPIs, freeze panes, AutoFilter, percent scaling, toneBySign, and SUM formulas', () => {
  const bytes = buildXlsxWorkbook({
    title: 'Doanh thu SKYCRUMB',
    sheets: [
      {
        name: 'Doanh thu',
        title: 'BÁO CÁO DOANH THU CHI TIẾT',
        subtitle: 'Kho: Tất cả • Kỳ: Tháng 12/2026',
        kpis: [
          { label: 'Tổng Doanh thu', value: 5000000, type: 'vnd' },
          { label: 'Biên lãi gộp', value: -10.5, type: 'percent', tone: 'danger' }
        ],
        columns: [
          { key: 'code', header: 'Mã HĐ', type: 'text' },
          { key: 'date', header: 'Ngày', type: 'date' },
          { key: 'rev', header: 'Doanh thu', type: 'vnd', sum: true },
          { key: 'profit', header: 'Lãi gộp', type: 'vnd', sum: true, toneBySign: true },
          { key: 'margin', header: 'Biên lãi', type: 'percent' }
        ],
        rows: [
          { code: 'HD-001', date: '2026-12-01', rev: 3000000, profit: 500000, margin: 16.7 },
          { code: 'HD-002', date: '2026-12-02', rev: 2000000, profit: -200000, margin: -10 }
        ]
      }
    ]
  });

  const files = readZipEntries(bytes);
  const sheetXml = files.get('xl/worksheets/sheet1.xml');

  // Strict OOXML child sequence sanity check
  const tags = ['<sheetPr>', '<sheetViews>', '<sheetFormatPr', '<cols>', '<sheetData>', '<autoFilter', '<mergeCells', '<pageMargins', '<pageSetup'];
  let lastIdx = -1;
  for (const tag of tags) {
    const idx = sheetXml.indexOf(tag);
    assert.ok(idx > lastIdx, `Expected ${tag} in OOXML order after index ${lastIdx}`);
    lastIdx = idx;
  }

  // Title banner & freeze panes & landscape setup
  assert.match(sheetXml, /BÁO CÁO DOANH THU CHI TIẾT/);
  assert.match(sheetXml, /<pane [^>]*state="frozen"/);
  assert.match(sheetXml, /orientation="landscape"/);
  assert.match(sheetXml, /fitToWidth="1"/);

  // Percent scaling: 16.7% stored as 0.167, -10.5% KPI as -0.105
  assert.match(sheetXml, /<v>0\.167<\/v>/);
  assert.match(sheetXml, /<v>-0\.105<\/v>/);

  // Positive vs negative profit cells get distinct style indices
  const posProfitMatch = sheetXml.match(/<c r="D\d+" s="(\d+)" t="n"><v>500000<\/v><\/c>/);
  const negProfitMatch = sheetXml.match(/<c r="D\d+" s="(\d+)" t="n"><v>-200000<\/v><\/c>/);
  assert.ok(posProfitMatch && negProfitMatch, 'Expected both positive and negative profit cells');
  assert.notEqual(posProfitMatch[1], negProfitMatch[1], 'Positive and negative toneBySign cells should have different styles');

  // Real SUM formulas for C (rev) and D (profit) with accurate cached totals
  assert.match(sheetXml, /<f>SUM\(C\d+:C\d+\)<\/f><v>5000000<\/v>/);
  assert.match(sheetXml, /<f>SUM\(D\d+:D\d+\)<\/f><v>300000<\/v>/);
});

test('buildXlsxWorkbook sanitizes sheet names, escapes XML entities, and strips illegal control characters', () => {
  const bytes = buildXlsxWorkbook({
    sheets: [
      {
        name: 'Báo:cáo/Năm*2026?[Thử]\\Quá Dài Hơn 31 Ký Tự',
        title: 'Title & "Quotes" <Tag>',
        columns: [{ key: 'note', header: 'Ghi chú & Chi tiết', type: 'text' }],
        rows: [{ note: "Dòng\u0000 có ký\u000B tự đặc biệt & <script> 'ok'" }]
      },
      {
        name: 'Báo:cáo/Năm*2026?[Thử]\\Quá Dài Hơn 31 Ký Tự',
        title: 'Trùng tên sheet',
        columns: [{ key: 'note', header: 'Ghi chú', type: 'text' }],
        rows: [{ note: 'Row 2' }]
      }
    ]
  });

  const files = readZipEntries(bytes);
  const wbXml = files.get('xl/workbook.xml');
  const names = [...wbXml.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(names.length, 2);
  assert.notEqual(names[0], names[1], 'Duplicate sanitized sheet names must be deduplicated');
  for (const nm of names) {
    assert.ok(nm.length <= 31, `Sheet name exceeds 31 chars: ${nm}`);
    assert.ok(!/[:\\/?*\[\]]/.test(nm), `Sheet name contains forbidden chars: ${nm}`);
  }

  const sheet1 = files.get('xl/worksheets/sheet1.xml');
  const sheet2 = files.get('xl/worksheets/sheet2.xml');
  assert.ok(!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(sheet1), 'Illegal XML control chars must be stripped');
  assert.match(sheet1, /&amp; &lt;script&gt;/);
  assert.match(sheet1, /tabSelected="1"/);
  assert.doesNotMatch(sheet2, /tabSelected="1"/);
});

test('buildOverviewExcelSpec creates a 4-sheet SKYCRUMB workbook with formulas and KPI strip', () => {
  const spec = buildOverviewExcelSpec({
    kpi: {
      total_revenue: 15000000,
      total_cogs: 10500000,
      gross_profit: 4500000,
      gross_margin_pct: 30,
      collection_rate_pct: 88,
      net_cashflow_period: 9200000,
      total_orders: 4,
      avg_order_value: 3750000,
      total_purchases: 6000000,
      total_receivable_debt: 1800000,
      total_payable_debt: 500000,
      inventory_valuation: 42000000,
      total_units_in_stock: 35,
      low_stock_sku_count: 1,
      total_products: 12,
      total_customers: 20,
      warehouse_scoped_cashflow: false
    },
    warehouse_performance: [
      { code: 'WH-HN', name: 'Kho Hà Nội', region: 'Miền Bắc', orders: 3, revenue: 12000000, units: 25, capacity: 100, utilization_pct: 25, valuation: 30000000 },
      { code: 'WH-HCM', name: 'Kho TP.HCM', region: 'Miền Nam', orders: 1, revenue: 3000000, units: 10, capacity: 100, utilization_pct: 10, valuation: 12000000 }
    ],
    top_products: [
      { sku: 'GPU-5090', name: 'RTX 5090', qty: 2, revenue: 12000000, gross_profit: 2400000 }
    ],
    low_stock_alerts: [
      { sku: 'FAN-01', name: 'Quạt RGB', qty_available: 1, min_reorder_level: 5 }
    ]
  }, { whText: 'Toàn hệ thống', dateText: 'Tháng 12/2026', creator: 'Admin' });

  assert.equal(spec.sheets.length, 4);
  const files = readZipEntries(buildXlsxWorkbook(spec));
  const wbXml = files.get('xl/workbook.xml');
  assert.match(wbXml, /Tổng quan KPI/);
  assert.match(wbXml, /Hiệu suất Kho/);
  assert.match(wbXml, /Top Sản phẩm/);
  assert.match(wbXml, /Cảnh báo Tồn kho/);

  const whSheet = files.get('xl/worksheets/sheet2.xml');
  assert.match(whSheet, /<f>SUM\(E\d+:E\d+\)<\/f><v>15000000<\/v>/);
  assert.match(whSheet, /<f>SUM\(H\d+:H\d+\)<\/f><v>42000000<\/v>/);
});

test('buildRevenueExcelSpec, buildInventoryExcelSpec, buildDebtCashflowExcelSpec & operational specs handle data & empty rows safely', () => {
  const ctx = { whText: 'WH-HN', dateText: '2026-12-01 đến 2026-12-12', creator: 'Kế toán' };

  const revSpec = buildRevenueExcelSpec({
    summary: { total_orders: 2, total_qty: 3, total_revenue: 5000000, total_cogs: 4800000, gross_profit: 200000, gross_margin_pct: 4 },
    invoices: [
      { invoice_code: 'HD-1', created_at: '2026-12-01', sales_channel: 'POS', warehouse_code: 'WH-HN', warehouse_name: 'Kho HN', customer_name: 'Anh An', total_qty: 2, total_amount: 3500000, cogs: 2500000, gross_profit: 1000000, margin_pct: 28.6, paid_amount: 3500000, debt_amount: 0 },
      { invoice_code: 'HD-2', created_at: '2026-12-02', sales_channel: 'B2B', warehouse_code: 'WH-HN', warehouse_name: 'Kho HN', customer_name: 'Công ty X', total_qty: 1, total_amount: 1500000, cogs: 2300000, gross_profit: -800000, margin_pct: -53.3, paid_amount: 500000, debt_amount: 1000000 }
    ],
    by_channel: [
      { label: 'Bán tại Showroom', orders: 1, qty: 2, revenue: 3500000, revenue_share_pct: 70, cogs: 2500000, gross_profit: 1000000, margin_pct: 28.6 }
    ]
  }, ctx);
  assert.equal(revSpec.sheets.length, 2);
  const revFiles = readZipEntries(buildXlsxWorkbook(revSpec));
  assert.match(revFiles.get('xl/worksheets/sheet1.xml'), /<f>SUM\(G\d+:G\d+\)<\/f><v>5000000<\/v>/);
  assert.match(revFiles.get('xl/worksheets/sheet1.xml'), /<v>-800000<\/v>/);

  const invSpec = buildInventoryExcelSpec({
    summary: { sku_count: 1, total_opening_qty: 5, total_in_qty: 10, total_out_qty: 3, total_adj_qty: 0, total_closing_qty: 12, total_closing_value: 24000000 },
    rows: [
      { sku: 'CASE-01', name: 'NZXT H9', category_name: 'Case', unit: 'Chiếc', opening_qty: 5, in_qty: 10, out_qty: 3, adj_qty: 0, closing_qty: 12, qty_available: 10, in_transit_qty: 2, unit_cost: 2000000, closing_value: 24000000 }
    ]
  }, ctx);
  const invFiles = readZipEntries(buildXlsxWorkbook(invSpec));
  assert.match(invFiles.get('xl/worksheets/sheet1.xml'), /<f>SUM\(M\d+:M\d+\)<\/f><v>24000000<\/v>/);

  const debtSpec = buildDebtCashflowExcelSpec({
    summary: { total_receivable_debt: 1000000, receivable_count: 1, total_payable_debt: 400000, payable_count: 1, total_in: 3500000, total_out: 1200000, net_cashflow: 2300000 },
    receivables: [{ code: 'KH-1', name: 'Anh An', phone: '0901234567', customer_type: 'RETAIL', credit_limit: 20000000, receivable_debt: 1000000 }],
    payables: [{ code: 'NCC-1', name: 'Corsair VN', phone: '02411112222', payment_terms_days: 30, payable_debt: 400000 }],
    cashflow_by_category: [{ tx_direction: 'RECEIPT_FROM_CUSTOMER', category: 'Thu nợ', count: 1, flow_type: 'IN', amount: 3500000 }]
  }, (dir) => ({ label: dir }), ctx);
  assert.equal(debtSpec.sheets.length, 3);
  readZipEntries(buildXlsxWorkbook(debtSpec));

  const cbSpec = buildCashbookExcelSpec([
    { payment_code: 'PT-01', created_at: '2026-12-01', tx_direction: 'OTHER_RECEIPT', flow_type: 'IN', display_category: 'Thu dịch vụ', display_counterparty: 'Khách A', display_ref: '---', payment_method: 'CASH', amount: 500000, created_by_name: 'Admin', note: 'Lắp PC' },
    { payment_code: 'PC-01', created_at: '2026-12-02', tx_direction: 'OPERATING_EXPENSE', flow_type: 'OUT', display_category: 'Điện nước', display_counterparty: 'EVN', display_ref: '---', payment_method: 'BANK_TRANSFER', amount: 200000, created_by_name: 'Admin', note: 'Tiền điện' }
  ], { total_in: 500000, total_out: 200000, net_cashflow: 300000 }, { directionMetaFn: (d) => ({ label: d }), methodLabelFn: (m) => m, ...ctx });
  const cbFiles = readZipEntries(buildXlsxWorkbook(cbSpec));
  assert.match(cbFiles.get('xl/worksheets/sheet1.xml'), /<f>SUM\(I\d+:I\d+\)<\/f><v>300000<\/v>/);

  const prodSpec = buildProductsExcelSpec([
    { sku: 'CPU-99', name: 'Ryzen 9', category_name: 'CPU', supplier_name: 'AMD', unit: 'Chiếc', cost_price: 10000000, retail_price: 13000000, wholesale_price: 12000000, wh_qty_available: 4, min_reorder_level: 2, is_active: 1 }
  ], ctx);
  readZipEntries(buildXlsxWorkbook(prodSpec));

  const salesSpec = buildSalesExcelSpec([
    { invoice_code: 'HD-9', created_at: '2026-12-05', customer_name: 'Minh', customer_phone: '0911222333', customer_type: 'VIP', sales_channel: 'POS', warehouse_code: 'WH-HN', total_qty: 1, total_amount: 5000000, est_profit: 800000, debt_amount: 0, payment_status: 'PAID', fulfillment_status: 'COMPLETED' }
  ], ctx);
  readZipEntries(buildXlsxWorkbook(salesSpec));

  const purSpec = buildPurchasesExcelSpec([
    { receipt_code: 'PN-9', supplier_invoice_no: 'INV-88', created_at: '2026-12-04', supplier_name: 'NZXT', warehouse_code: 'WH-HN', warehouse_name: 'Kho HN', total_qty: 5, total_amount: 10000000, debt_amount: 2000000, payment_status: 'PARTIAL' }
  ], ctx);
  readZipEntries(buildXlsxWorkbook(purSpec));

  // Empty data edge case must produce valid .xlsx with zero inverted SUM ranges
  const emptySpec = buildRevenueExcelSpec({ summary: {}, invoices: [], by_channel: [] }, ctx);
  const emptyFiles = readZipEntries(buildXlsxWorkbook(emptySpec));
  const emptyXml = emptyFiles.get('xl/worksheets/sheet1.xml');
  assert.match(emptyXml, /Không có dữ liệu/);
  assert.doesNotMatch(emptyXml, /<f>SUM\(/);
});
