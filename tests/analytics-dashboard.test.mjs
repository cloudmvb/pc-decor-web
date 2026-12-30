import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeReorderThreshold,
  computePreviousDateRange,
  computeDeltaPct,
  computePeriodComparisonSeries,
  computeBalance7dOverview,
  computeRecentActivityFeeds,
  computeRevenueRetentionCohort,
  computeOverviewMetrics,
  computeRevenueReport,
  computeInventoryXntReport,
  computeDebtCashflowReport
} from '../scripts/server/modules/analytics-engine.mjs';
import {
  createReportStore,
  sortRowsByColumn,
  formatDeltaText,
  buildOverviewCsvData,
  buildRevenueCsvData,
  buildInventoryCsvData,
  buildDebtCashflowCsvData
} from '../scripts/pages/admin/analytics/view-models.js';

function makeDateRange(from, to, period = 'custom') {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return {
    period,
    from,
    to,
    startDate: new Date(fy, fm - 1, fd, 0, 0, 0, 0),
    endDate: new Date(ty, tm - 1, td, 23, 59, 59, 999)
  };
}

test('computeReorderThreshold centralizes global vs per-warehouse threshold', () => {
  assert.equal(computeReorderThreshold(10, null), 10);
  assert.equal(computeReorderThreshold(10, 1), 5);
  assert.equal(computeReorderThreshold(2, 1), 2);
  assert.equal(computeReorderThreshold(0, null), 5);
});

test('computeOverviewMetrics preserves negative gross_profit and computes period-over-period deltas & warehouse-scoped cashflow', () => {
  const sales = [
    // Previous period (Nov 1-7)
    { id: 1, warehouse_id: 1, sales_channel: 'POS', payment_status: 'PAID', fulfillment_status: 'COMPLETED', total_amount: 1000000, paid_amount: 1000000, debt_amount: 0, created_at: '2026-11-05 10:00:00' },
    // Current period (Nov 8-14) - WH 1 sold below cost!
    { id: 2, warehouse_id: 1, sales_channel: 'B2B', payment_status: 'PARTIAL', fulfillment_status: 'PROCESSING', total_amount: 1500000, paid_amount: 500000, debt_amount: 1000000, created_at: '2026-11-10 14:00:00' },
    // Current period - WH 2
    { id: 3, warehouse_id: 2, sales_channel: 'WEB3D', payment_status: 'PAID', fulfillment_status: 'DELIVERED', total_amount: 500000, paid_amount: 500000, debt_amount: 0, created_at: '2026-11-12 09:00:00' }
  ];
  const saleItems = [
    { invoice_id: 1, product_id: 1, sku: 'SKU-A', product_name: 'Case A', warehouse_id: 1, qty: 1, unit_cost_snapshot: 700000, line_total: 1000000, created_at: '2026-11-05 10:00:00' },
    { invoice_id: 2, product_id: 1, sku: 'SKU-A', product_name: 'Case A', warehouse_id: 1, qty: 2, unit_cost_snapshot: 900000, line_total: 1500000, created_at: '2026-11-10 14:00:00' },
    { invoice_id: 3, product_id: 2, sku: 'SKU-B', product_name: 'Fan B', warehouse_id: 2, qty: 1, unit_cost_snapshot: 300000, line_total: 500000, created_at: '2026-11-12 09:00:00' }
  ];
  const purchases = [
    { id: 1, warehouse_id: 1, total_amount: 800000, created_at: '2026-11-09 08:00:00' },
    { id: 2, warehouse_id: 2, total_amount: 200000, created_at: '2026-11-09 08:00:00' }
  ];
  const payments = [
    // Linked to WH 1 invoice
    { id: 1, tx_direction: 'RECEIPT_FROM_CUSTOMER', amount: 500000, invoice_warehouse_id: 1, receipt_warehouse_id: null, created_at: '2026-11-10 14:05:00' },
    // Linked to WH 2 invoice
    { id: 2, tx_direction: 'RECEIPT_FROM_CUSTOMER', amount: 500000, invoice_warehouse_id: 2, receipt_warehouse_id: null, created_at: '2026-11-12 09:05:00' },
    // Linked to WH 1 purchase
    { id: 3, tx_direction: 'PAYMENT_TO_SUPPLIER', amount: 200000, invoice_warehouse_id: null, receipt_warehouse_id: 1, created_at: '2026-11-11 11:00:00' },
    // Unallocated operating expense
    { id: 4, tx_direction: 'OPERATING_EXPENSE', amount: 100000, invoice_warehouse_id: null, receipt_warehouse_id: null, created_at: '2026-11-11 12:00:00' }
  ];
  const customers = [
    { id: 1, receivable_debt: 1000000, customer_type: 'B2B' },
    { id: 2, receivable_debt: 0, customer_type: 'RETAIL' }
  ];
  const suppliers = [{ id: 1, payable_debt: 600000 }];
  const warehouses = [
    { id: 1, code: 'WH-HN', name: 'Kho HN', region: 'Bắc', capacity_units: 100 },
    { id: 2, code: 'WH-HCM', name: 'Kho HCM', region: 'Nam', capacity_units: 100 }
  ];
  const stocks = [
    { warehouse_id: 1, product_id: 1, qty_on_hand: 10, qty_reserved: 7, cost_price: 900000 },
    { warehouse_id: 2, product_id: 2, qty_on_hand: 20, qty_reserved: 0, cost_price: 300000 }
  ];
  const products = [
    { id: 1, sku: 'SKU-A', name: 'Case A', min_reorder_level: 8, cost_price: 900000 },
    { id: 2, sku: 'SKU-B', name: 'Fan B', min_reorder_level: 5, cost_price: 300000 }
  ];
  const range = makeDateRange('2026-11-08', '2026-11-14');

  // Scoped to WH 1: revenue=1.5M, COGS=1.8M -> gross_profit MUST be -300k (NOT clamped to 0!)
  // WH 1 linked cashflow: +500k - 200k = +300k (excludes WH 2 +500k receipt and unallocated 100k when whId=1)
  const wh1Overview = computeOverviewMetrics({
    sales, saleItems, purchases, payments, customers, suppliers, warehouses, stocks, products,
    transfers: [{ id: 1, status: 'IN_TRANSIT', from_warehouse_id: 1, to_warehouse_id: 2 }],
    range,
    whId: 1
  });

  assert.equal(wh1Overview.kpi.total_revenue, 1500000);
  assert.equal(wh1Overview.kpi.total_cogs, 1800000);
  assert.equal(wh1Overview.kpi.gross_profit, -300000);
  assert.equal(wh1Overview.kpi.gross_margin_pct, -20);
  assert.equal(wh1Overview.kpi.cash_in_period, 500000);
  assert.equal(wh1Overview.kpi.cash_out_period, 200000);
  assert.equal(wh1Overview.kpi.net_cashflow_period, 300000);
  assert.equal(wh1Overview.kpi.in_transit_transfer_count, 1);
  // Previous period (Nov 1-7) for WH 1 had revenue=1,000,000 -> +50%
  assert.equal(wh1Overview.kpi.revenue_delta_pct, 50);
  assert.equal(wh1Overview.kpi.orders_delta_pct, 0);
  // Global SKU-A min_reorder_level=8 -> whId=1 threshold is ceil(8/2)=4, avail=3 <= 4
  const alertA = wh1Overview.low_stock_alerts.find((a) => a.sku === 'SKU-A');
  assert.ok(alertA);
  assert.equal(alertA.qty_available, 3);
  assert.equal(alertA.min_reorder_level, 4);
});

test('computePreviousDateRange computes exact contiguous prior interval or null for unbounded all', () => {
  assert.equal(computePreviousDateRange({ period: 'all', startDate: null, endDate: null }), null);
  const curr = makeDateRange('2026-11-10', '2026-11-16'); // 7 days
  const prev = computePreviousDateRange(curr);
  assert.ok(prev);
  assert.equal(prev.startDate.getFullYear(), 2026);
  assert.equal(prev.startDate.getMonth(), 10);
  assert.equal(prev.startDate.getDate(), 3);
  assert.equal(prev.endDate.getDate(), 9);
  assert.equal(computeDeltaPct(150, 100), 50);
  assert.equal(computeDeltaPct(50, 0), null);
});

test('computeInventoryXntReport enforces opening + in - out + adj === closing and tracks in_transit_qty', () => {
  const products = [
    { id: 1, sku: 'SKU-1', name: 'SSD 1TB', category_name: 'SSD', unit: 'Cái', cost_price: 1500000, min_reorder_level: 6 }
  ];
  const stocks = [
    { warehouse_id: 1, product_id: 1, qty_on_hand: 25, qty_reserved: 5 }
  ];
  const ledger = [
    { warehouse_id: 1, product_id: 1, tx_type: 'PURCHASE_IN', ref_code: 'INIT-OPENING-2026', qty_change: 15, unit_price: 1500000, created_at: '2026-10-01 08:00:00' },
    { warehouse_id: 1, product_id: 1, tx_type: 'PURCHASE_IN', ref_code: 'PN-01', qty_change: 10, unit_price: 1500000, created_at: '2026-11-10 09:00:00' },
    { warehouse_id: 1, product_id: 1, tx_type: 'SALE_OUT', ref_code: 'HD-01', qty_change: -4, unit_price: 2000000, created_at: '2026-11-12 10:00:00' },
    { warehouse_id: 1, product_id: 1, tx_type: 'ADJUSTMENT', ref_code: 'ADJ-01', qty_change: 2, unit_price: 1500000, created_at: '2026-11-13 11:00:00' },
    // After range end (Nov 15): +2
    { warehouse_id: 1, product_id: 1, tx_type: 'PURCHASE_IN', ref_code: 'PN-02', qty_change: 2, unit_price: 1500000, created_at: '2026-11-18 10:00:00' }
  ];
  const range = makeDateRange('2026-11-01', '2026-11-15');
  const inTransitByProduct = new Map([[1, 3]]);

  const rep = computeInventoryXntReport({ products, stocks, ledger, inTransitByProduct, range, whId: null, q: '' });
  assert.equal(rep.rows.length, 1);
  const r = rep.rows[0];
  assert.equal(r.closing_qty, 23); // 25 current - 2 after Nov 15
  assert.equal(r.in_qty, 10);
  assert.equal(r.out_qty, 4);
  assert.equal(r.adj_qty, 2);
  assert.equal(r.opening_qty, 15);
  assert.equal(r.opening_qty + r.in_qty - r.out_qty + r.adj_qty, r.closing_qty);
  assert.equal(r.in_transit_qty, 3);
});

test('computeRevenueReport and computeDebtCashflowReport enrich channel share, credit utilization, and warehouse filtering', () => {
  const warehouses = [{ id: 1, code: 'WH-HN', name: 'Kho HN' }];
  const sales = [
    { id: 1, invoice_code: 'HD-1', warehouse_id: 1, warehouse_code: 'WH-HN', warehouse_name: 'Kho HN', customer_name: 'Anh A', customer_code: 'CUS-1', sales_channel: 'B2B', total_amount: 1000, paid_amount: 400, debt_amount: 600, created_at: '2026-11-10 10:00:00' },
    { id: 2, invoice_code: 'HD-2', warehouse_id: 1, warehouse_code: 'WH-HN', warehouse_name: 'Kho HN', customer_name: 'Chị B', customer_code: 'CUS-2', sales_channel: 'POS', total_amount: 1000, paid_amount: 1000, debt_amount: 0, created_at: '2026-11-10 12:00:00' }
  ];
  const items = [
    { invoice_id: 1, qty: 1, unit_cost_snapshot: 700 },
    { invoice_id: 2, qty: 1, unit_cost_snapshot: 600 }
  ];
  const rev = computeRevenueReport({ sales, items, warehouses, range: { period: 'all', startDate: null, endDate: null }, whId: null, q: '' });
  assert.equal(rev.summary.total_revenue, 2000);
  assert.equal(rev.summary.gross_profit, 700);
  assert.equal(rev.summary.collection_rate_pct, 70);
  const b2b = rev.by_channel.find((c) => c.channel === 'B2B');
  assert.equal(b2b.revenue_share_pct, 50);

  const customers = [
    { id: 1, code: 'CUS-1', name: 'Anh A', customer_type: 'B2B', phone: '0901234567', credit_limit: 2000000, receivable_debt: 1500000, total_spent: 5000000 }
  ];
  const debtRep = computeDebtCashflowReport({
    customers,
    suppliers: [],
    payments: [],
    range: { period: 'all', startDate: null, endDate: null },
    whId: null,
    q: ''
  });
  assert.equal(debtRep.receivables[0].credit_utilization_pct, 75);
});

test('frontend dashboard view-models prevent cross-mode stale cache, sort cleanly, and build full overview CSV', () => {
  const store = createReportStore();
  store.set('overview', {
    kpi: { total_revenue: 5000000, gross_profit: 1200000, gross_margin_pct: 24, total_orders: 4, net_cashflow_period: 900000, inventory_valuation: 3000000, total_receivable_debt: 500000, total_payable_debt: 200000 },
    warehouse_performance: [{ code: 'WH-HN', name: 'Kho HN', region: 'Bắc', orders: 4, revenue: 5000000, units: 10, capacity: 100, utilization_pct: 10, valuation: 3000000 }],
    top_products: [{ sku: 'SKU-1', name: 'Case H9', qty: 3, revenue: 4500000 }],
    low_stock_alerts: []
  });
  store.set('inventory', { summary: { sku_count: 1 }, rows: [{ sku: 'SKU-1', closing_value: 3000000 }] });
  // Reading 'revenue' when only 'inventory' & 'overview' exist returns null (no stale crash!)
  assert.equal(store.get('revenue'), null);
  assert.ok(store.get('overview'));

  const sorted = sortRowsByColumn(
    [{ code: 'B', revenue: 100 }, { code: 'A', revenue: 300 }, { code: 'C', revenue: 200 }],
    { key: 'revenue', dir: 'desc' },
    new Set(['revenue'])
  );
  assert.deepEqual(sorted.map((r) => r.code), ['A', 'C', 'B']);

  assert.equal(formatDeltaText(12.5), '↑ +12.5% so với kỳ trước');
  assert.equal(formatDeltaText(-4.2), '↓ -4.2% so với kỳ trước');
  assert.equal(formatDeltaText(null), '');

  const ovCsv = buildOverviewCsvData(store.get('overview'));
  assert.ok(ovCsv.rows.some((r) => r[0] === 'Kho hàng' && r[1] === 'WH-HN'));
  assert.ok(ovCsv.rows.some((r) => r[0] === 'Sản phẩm bán chạy' && r[1] === 'SKU-1'));

  const revCsv = buildRevenueCsvData({ invoices: [] });
  assert.equal(revCsv.rows.length, 0);
  const invCsv = buildInventoryCsvData({ rows: [] });
  assert.equal(invCsv.rows.length, 0);
  const dcCsv = buildDebtCashflowCsvData({ receivables: [], payables: [], cashflow_by_category: [] }, () => ({ label: 'Thu' }));
  assert.equal(dcCsv.rows.length, 0);
});

test('computePeriodComparisonSeries aligns current vs prior period metrics accurately', () => {
  const sales = [
    { id: 1, customer_id: 1, warehouse_id: 1, total_amount: 1000000, created_at: '2026-11-05 10:00:00' },
    { id: 2, customer_id: 2, warehouse_id: 1, total_amount: 1500000, created_at: '2026-11-12 14:00:00' }
  ];
  const saleItems = [
    { invoice_id: 1, warehouse_id: 1, qty: 1, unit_cost_snapshot: 700000 },
    { invoice_id: 2, warehouse_id: 1, qty: 1, unit_cost_snapshot: 900000 }
  ];
  const customers = [
    { id: 1, created_at: '2026-11-04 09:00:00' },
    { id: 2, created_at: '2026-11-11 09:00:00' },
    { id: 3, created_at: '2026-11-13 09:00:00' }
  ];
  const range = makeDateRange('2026-11-08', '2026-11-14');

  const cmp = computePeriodComparisonSeries({ sales, saleItems, customers, range, whId: null });
  assert.equal(cmp.gross_volume.current_total, 1500000);
  assert.equal(cmp.gross_volume.previous_total, 1000000);
  assert.equal(cmp.gross_volume.delta_pct, 50);
  assert.equal(cmp.net_profit.current_total, 600000);
  assert.equal(cmp.net_profit.previous_total, 300000);
  assert.equal(cmp.net_profit.delta_pct, 100);
  assert.equal(cmp.new_customers.current_total, 2);
  assert.equal(cmp.new_customers.previous_total, 1);
  assert.equal(cmp.gross_volume.points.length, 7);
});

test('computeBalance7dOverview and computeRecentActivityFeeds compute split balance, 7d peak, feeds & top customers', () => {
  const payments = [
    { id: 1, payment_code: 'PT-01', tx_direction: 'RECEIPT_FROM_CUSTOMER', amount: 2000000, customer_name: 'Anh A', invoice_code: 'HD-1', invoice_warehouse_id: 1, created_at: '2026-11-10 09:00:00' },
    { id: 2, payment_code: 'PT-02', tx_direction: 'PAYMENT_TO_SUPPLIER', amount: 500000, supplier_name: 'NCC Asus', receipt_warehouse_id: 1, created_at: '2026-11-13 15:00:00' },
    { id: 3, payment_code: 'PT-03', tx_direction: 'RECEIPT_FROM_CUSTOMER', amount: 3000000, customer_name: 'Chị B', invoice_code: 'HD-2', invoice_warehouse_id: 1, created_at: '2026-11-14 11:00:00' }
  ];
  const sales = [
    { id: 1, invoice_code: 'HD-1', customer_id: 1, customer_name: 'Anh A', warehouse_id: 1, payment_status: 'PARTIAL', total_amount: 4000000, paid_amount: 2000000, debt_amount: 2000000, created_at: '2026-11-10 09:00:00' },
    { id: 2, invoice_code: 'HD-2', customer_id: 2, customer_name: 'Chị B', warehouse_id: 1, payment_status: 'PAID', total_amount: 3000000, paid_amount: 3000000, debt_amount: 0, created_at: '2026-11-14 11:00:00' }
  ];
  const inTransitItems = [{ transfer_id: 1, from_warehouse_id: 1, to_warehouse_id: 2, qty: 2, cost_price: 600000 }];
  const range = makeDateRange('2026-11-08', '2026-11-14');

  const bal = computeBalance7dOverview({ payments, sales, inTransitItems, range, whId: 1 });
  assert.equal(bal.available_balance, 4500000);
  assert.equal(bal.in_transit_transfer_valuation, 1200000);
  assert.equal(bal.pending_receivables_period, 2000000);
  assert.equal(bal.in_transit_amount, 3200000);
  assert.equal(bal.daily_bars_7d.length, 7);
  assert.equal(bal.daily_bars_7d[6].is_highlight, true);

  const feeds = computeRecentActivityFeeds({ payments, sales, range, whId: 1 });
  assert.equal(feeds.recent_payments.length, 3);
  assert.equal(feeds.recent_payments[0].payment_code, 'PT-03');
  assert.equal(feeds.unpaid_alerts.length, 1);
  assert.equal(feeds.unpaid_alerts[0].invoice_code, 'HD-1');
  assert.equal(feeds.top_customers[0].name, 'Anh A');
  assert.equal(feeds.top_customers[0].total_spent, 4000000);

  const emptyFeeds = computeRecentActivityFeeds({ payments: [], sales: [], range, whId: null });
  assert.equal(emptyFeeds.top_customers.length, 0);
});

test('computeRevenueRetentionCohort constructs triangular cohort retention matrix with accurate % and buckets', () => {
  const sales = [
    // Cohort 2026-09: cust 1 spends 1,000,000 in 09, 500,000 in 10 (50%), 200,000 in 11 (20%)
    { id: 1, customer_id: 1, warehouse_id: 1, total_amount: 1000000, created_at: '2026-09-05 10:00:00' },
    { id: 2, customer_id: 1, warehouse_id: 1, total_amount: 500000, created_at: '2026-10-08 10:00:00' },
    { id: 3, customer_id: 1, warehouse_id: 1, total_amount: 200000, created_at: '2026-11-12 10:00:00' },
    // Cohort 2026-10: cust 2 spends 800,000 in 10, 600,000 in 11 (75%)
    { id: 4, customer_id: 2, warehouse_id: 1, total_amount: 800000, created_at: '2026-10-14 10:00:00' },
    { id: 5, customer_id: 2, warehouse_id: 1, total_amount: 600000, created_at: '2026-11-20 10:00:00' },
    // Cohort 2026-11: cust 3 spends 400,000 in 11
    { id: 6, customer_id: 3, warehouse_id: 1, total_amount: 400000, created_at: '2026-11-21 10:00:00' }
  ];

  const cohort = computeRevenueRetentionCohort({ sales, whId: 1, maxMonths: 12 });
  assert.equal(cohort.rows.length, 3);
  assert.equal(cohort.rows[0].cohort_month, '2026-09');
  assert.equal(cohort.rows[0].cells.length, 3);
  assert.equal(cohort.rows[0].cells[0].retention_pct, 100);
  assert.equal(cohort.rows[0].cells[0].bucket, 1);
  assert.equal(cohort.rows[0].cells[1].retention_pct, 50);
  assert.equal(cohort.rows[0].cells[1].bucket, 4);
  assert.equal(cohort.rows[0].cells[2].retention_pct, 20);
  assert.equal(cohort.rows[1].cells.length, 2);
  assert.equal(cohort.rows[1].cells[1].retention_pct, 75);
  assert.equal(cohort.rows[1].cells[1].bucket, 2);
  assert.equal(cohort.rows[2].cells.length, 1);
});
