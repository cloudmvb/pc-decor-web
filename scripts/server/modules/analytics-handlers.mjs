import { dbAll, dbGet, getActiveDbClient } from '../db.mjs';
import { HttpError, cleanStr, requireEnum } from '../validators.mjs';
import {
  isDateInRange,
  parseDateRange,
  parseIdParam,
  requireAuth,
  sendJson
} from '../http/context.mjs';
import {
  computeDebtCashflowReport,
  computeInventoryXntReport,
  computeOverviewMetrics,
  computeRevenueReport
} from './analytics-engine.mjs';

export async function handleAnalyticsOverview(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const range = parseDateRange(url);
  const whId = url.searchParams.get('warehouse_id') ? Number(url.searchParams.get('warehouse_id')) : null;

  const [sales, saleItems, purchases, payments, customers, suppliers, warehouses, stocks, products, transfers, inTransitItems] = await Promise.all([
    dbAll(
      `SELECT si.id, si.invoice_code, si.customer_id, si.warehouse_id, si.sales_channel,
              si.payment_method, si.payment_status, si.fulfillment_status,
              si.total_amount, si.paid_amount, si.debt_amount, si.created_at,
              c.name AS customer_name, c.code AS customer_code, c.phone AS customer_phone, c.customer_type
       FROM sales_invoices si
       LEFT JOIN customers c ON c.id = si.customer_id
       ORDER BY si.created_at ASC`
    ),
    dbAll(
      `SELECT sii.invoice_id, sii.product_id, sii.qty, sii.unit_cost_snapshot, sii.line_total,
              p.sku, p.name AS product_name, si.warehouse_id, si.created_at
       FROM sales_invoice_items sii
       JOIN sales_invoices si ON si.id = sii.invoice_id
       JOIN products p ON p.id = sii.product_id`
    ),
    dbAll(`SELECT id, warehouse_id, total_amount, created_at FROM purchase_receipts ORDER BY created_at ASC`),
    dbAll(
      `SELECT pt.id, pt.payment_code, pt.tx_direction, pt.category, pt.counterparty_name,
              pt.payment_method, pt.amount, pt.note, pt.created_at,
              c.name AS customer_name, s.name AS supplier_name,
              si.invoice_code, si.warehouse_id AS invoice_warehouse_id,
              pr.receipt_code, pr.warehouse_id AS receipt_warehouse_id
       FROM payment_transactions pt
       LEFT JOIN customers c ON c.id = pt.customer_id
       LEFT JOIN suppliers s ON s.id = pt.supplier_id
       LEFT JOIN sales_invoices si ON si.id = pt.invoice_id
       LEFT JOIN purchase_receipts pr ON pr.id = pt.receipt_id
       ORDER BY pt.created_at DESC, pt.id DESC`
    ),
    dbAll(`SELECT id, code, name, phone, email, receivable_debt, total_spent, customer_type, created_at FROM customers`),
    dbAll(`SELECT id, payable_debt FROM suppliers`),
    dbAll(`SELECT id, code, name, region, capacity_units FROM warehouses ORDER BY id ASC`),
    dbAll(
      `SELECT ws.warehouse_id, ws.product_id, ws.qty_on_hand, ws.qty_reserved, p.cost_price
       FROM warehouse_stocks ws
       JOIN products p ON p.id = ws.product_id`
    ),
    dbAll(`SELECT id, sku, name, min_reorder_level, cost_price, retail_price, wholesale_price FROM products WHERE is_active = 1`),
    dbAll(`SELECT id, from_warehouse_id, to_warehouse_id, status FROM stock_transfers WHERE status = 'IN_TRANSIT'`),
    dbAll(
      `SELECT sti.transfer_id, sti.qty, p.cost_price, st.from_warehouse_id, st.to_warehouse_id
       FROM stock_transfer_items sti
       JOIN stock_transfers st ON st.id = sti.transfer_id
       JOIN products p ON p.id = sti.product_id
       WHERE st.status = 'IN_TRANSIT'`
    )
  ]);

  const result = computeOverviewMetrics({
    sales,
    saleItems,
    purchases,
    payments,
    customers,
    suppliers,
    warehouses,
    stocks,
    products,
    transfers,
    inTransitItems,
    range,
    whId
  });

  return sendJson(res, 200, {
    db_client: getActiveDbClient(),
    period: range.period,
    from: range.from,
    to: range.to,
    warehouse_id: whId,
    ...result
  });
}

export async function handleReportsSummary(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const type = requireEnum(url.searchParams.get('type') || 'revenue', ['revenue', 'inventory', 'debt_cashflow'], 'Loại báo cáo');
  const range = parseDateRange(url);
  const whId = url.searchParams.get('warehouse_id') ? Number(url.searchParams.get('warehouse_id')) : null;
  const qRaw = cleanStr(url.searchParams.get('q') || '', 120);

  if (type === 'revenue') {
    const [sales, items, warehouses] = await Promise.all([
      dbAll(
        `SELECT si.*, c.name AS customer_name, c.code AS customer_code,
                w.code AS warehouse_code, w.name AS warehouse_name,
                u.full_name AS created_by_name
         FROM sales_invoices si
         JOIN customers c ON c.id = si.customer_id
         JOIN warehouses w ON w.id = si.warehouse_id
         JOIN users u ON u.id = si.created_by
         ORDER BY si.created_at DESC, si.id DESC`
      ),
      dbAll(`SELECT sii.invoice_id, sii.qty, sii.unit_cost_snapshot FROM sales_invoice_items sii`),
      dbAll(`SELECT id, code, name FROM warehouses ORDER BY id ASC`)
    ]);

    const rep = computeRevenueReport({ sales, items, warehouses, range, whId, q: qRaw });
    return sendJson(res, 200, {
      type,
      period: range.period,
      from: range.from,
      to: range.to,
      warehouse_id: whId,
      ...rep
    });
  }

  if (type === 'inventory') {
    const [products, stocks, ledger, inTransitRows] = await Promise.all([
      dbAll(
        `SELECT p.id, p.sku, p.name, p.unit, p.cost_price, p.retail_price, p.min_reorder_level,
                c.name AS category_name
         FROM products p
         JOIN categories c ON c.id = p.category_id
         WHERE p.is_active = 1
         ORDER BY p.id ASC`
      ),
      dbAll(`SELECT warehouse_id, product_id, qty_on_hand, qty_reserved FROM warehouse_stocks`),
      dbAll(`SELECT warehouse_id, product_id, tx_type, ref_code, qty_change, unit_price, created_at FROM inventory_ledger ORDER BY id ASC`),
      dbAll(
        `SELECT st.to_warehouse_id, sti.product_id, sti.qty
         FROM stock_transfer_items sti
         JOIN stock_transfers st ON st.id = sti.transfer_id
         WHERE st.status = 'IN_TRANSIT'`
      )
    ]);

    const inTransitByProduct = new Map();
    for (const r of inTransitRows) {
      if (whId && Number(r.to_warehouse_id) !== Number(whId)) continue;
      inTransitByProduct.set(r.product_id, (inTransitByProduct.get(r.product_id) || 0) + Number(r.qty || 0));
    }

    const rep = computeInventoryXntReport({ products, stocks, ledger, inTransitByProduct, range, whId, q: qRaw });
    return sendJson(res, 200, {
      type,
      period: range.period,
      from: range.from,
      to: range.to,
      warehouse_id: whId,
      ...rep
    });
  }

  // type === 'debt_cashflow'
  const [customers, suppliers, payments] = await Promise.all([
    dbAll(`SELECT id, code, name, customer_type, phone, credit_limit, receivable_debt, total_spent FROM customers ORDER BY receivable_debt DESC, id ASC`),
    dbAll(`SELECT id, code, name, contact_person, phone, payment_terms_days, payable_debt FROM suppliers ORDER BY payable_debt DESC, id ASC`),
    dbAll(
      `SELECT pt.*, c.name AS customer_name, s.name AS supplier_name,
              si.invoice_code, si.warehouse_id AS invoice_warehouse_id,
              pr.receipt_code, pr.warehouse_id AS receipt_warehouse_id,
              u.full_name AS created_by_name
       FROM payment_transactions pt
       LEFT JOIN customers c ON c.id = pt.customer_id
       LEFT JOIN suppliers s ON s.id = pt.supplier_id
       LEFT JOIN sales_invoices si ON si.id = pt.invoice_id
       LEFT JOIN purchase_receipts pr ON pr.id = pt.receipt_id
       LEFT JOIN users u ON u.id = pt.created_by
       ORDER BY pt.id DESC`
    )
  ]);

  const rep = computeDebtCashflowReport({ customers, suppliers, payments, range, whId, q: qRaw });
  return sendJson(res, 200, {
    type,
    period: range.period,
    from: range.from,
    to: range.to,
    warehouse_id: whId,
    ...rep
  });
}

export async function handleAnalyticsSkuLedger(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const productId = parseIdParam(url.searchParams.get('product_id'), 'Mã sản phẩm');
  const range = parseDateRange(url);
  const whId = url.searchParams.get('warehouse_id') ? Number(url.searchParams.get('warehouse_id')) : null;

  const product = await dbGet(
    `SELECT p.id, p.sku, p.name, p.unit, p.cost_price, p.min_reorder_level, c.name AS category_name
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = ?`,
    [productId]
  );
  if (!product) throw new HttpError(404, 'Không tìm thấy sản phẩm.');

  const [stocks, ledgerRows] = await Promise.all([
    dbAll(
      `SELECT ws.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
              ws.bin_location, ws.qty_on_hand, ws.qty_reserved
       FROM warehouse_stocks ws
       JOIN warehouses w ON w.id = ws.warehouse_id
       WHERE ws.product_id = ?
       ORDER BY ws.warehouse_id ASC`,
      [productId]
    ),
    dbAll(
      `SELECT l.id, l.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
              l.tx_type, l.ref_code, l.qty_change, l.balance_after, l.unit_price, l.note, l.created_at,
              u.full_name AS created_by_name
       FROM inventory_ledger l
       JOIN warehouses w ON w.id = l.warehouse_id
       LEFT JOIN users u ON u.id = l.created_by
       WHERE l.product_id = ?
       ORDER BY l.id DESC`,
      [productId]
    )
  ]);

  const scopedStocks = whId ? stocks.filter((s) => Number(s.warehouse_id) === whId) : stocks;
  const scopedLedger = ledgerRows.filter((l) => {
    if (whId && Number(l.warehouse_id) !== whId) return false;
    return isDateInRange(l.created_at, range);
  });

  return sendJson(res, 200, {
    product,
    stocks: scopedStocks,
    ledger: scopedLedger.slice(0, 120),
    total_ledger: scopedLedger.length
  });
}
