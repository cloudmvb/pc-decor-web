import { dbAll, dbGet, dbRun, dbTransaction } from '../db.mjs';
import {
  HttpError,
  cleanStr,
  normVi,
  isValidEmail,
  isValidPhone,
  requireNonEmpty,
  requireNumber,
  requireEnum,
  formatCode,
  localIsoNow
} from '../validators.mjs';
import {
  sendJson,
  readJsonBody,
  requireAuth,
  requirePermission,
  parseIdParam,
  regionToDefaultWarehouseCode
} from '../http/context.mjs';
import { computeReorderThreshold } from './analytics-engine.mjs';
import {
  buildDuplicateConflictError,
  evaluatePurchaseLinePricing,
  validateSaleAntiLoss
} from '../pricing-rules.mjs';

export async function handleGetPurchases(req, res, url) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PURCHASES', 'INVENTORY'], 'xem phiếu nhập hàng');

  const rows = await dbAll(
    `SELECT pr.*, s.code AS supplier_code, s.name AS supplier_name,
            w.code AS warehouse_code, w.name AS warehouse_name,
            u.full_name AS created_by_name
     FROM purchase_receipts pr
     JOIN suppliers s ON s.id = pr.supplier_id
     JOIN warehouses w ON w.id = pr.warehouse_id
     JOIN users u ON u.id = pr.created_by
     ORDER BY pr.id DESC`
  );
  const itemCounts = await dbAll(
    `SELECT receipt_id, COUNT(*) AS line_count, COALESCE(SUM(qty), 0) AS total_qty FROM purchase_receipt_items GROUP BY receipt_id`
  );
  const countMap = new Map(itemCounts.map((r) => [r.receipt_id, r]));

  const q = normVi(url.searchParams.get('q') || '');
  const supplierId = url.searchParams.get('supplier_id');
  const warehouseId = url.searchParams.get('warehouse_id');
  const paymentStatus = url.searchParams.get('payment_status') || '';

  const items = rows.map((r) => ({
    ...r,
    subtotal: Number(r.subtotal || 0),
    discount_amount: Number(r.discount_amount || 0),
    vat_amount: Number(r.vat_amount || 0),
    total_amount: Number(r.total_amount || 0),
    paid_amount: Number(r.paid_amount || 0),
    debt_amount: Number(r.debt_amount || 0),
    line_count: Number(countMap.get(r.id)?.line_count || 0),
    total_qty: Number(countMap.get(r.id)?.total_qty || 0)
  })).filter((r) => {
    if (supplierId && String(r.supplier_id) !== String(supplierId)) return false;
    if (warehouseId && String(r.warehouse_id) !== String(warehouseId)) return false;
    if (paymentStatus && r.payment_status !== paymentStatus) return false;
    if (q && !normVi(`${r.receipt_code} ${r.supplier_invoice_no} ${r.supplier_name} ${r.warehouse_name} ${r.note}`).includes(q)) return false;
    return true;
  });

  return sendJson(res, 200, { items, total: items.length });
}

export async function handleGetPurchaseDetail(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PURCHASES', 'INVENTORY'], 'xem chi tiết phiếu nhập');
  const id = parseIdParam(idParam, 'Mã phiếu nhập');
  const header = await dbGet(
    `SELECT pr.*, s.code AS supplier_code, s.name AS supplier_name, s.phone AS supplier_phone, s.address AS supplier_address, s.tax_code AS supplier_tax_code,
            w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address,
            u.full_name AS created_by_name
     FROM purchase_receipts pr
     JOIN suppliers s ON s.id = pr.supplier_id
     JOIN warehouses w ON w.id = pr.warehouse_id
     JOIN users u ON u.id = pr.created_by
     WHERE pr.id = ?`,
    [id]
  );
  if (!header) throw new HttpError(404, 'Không tìm thấy phiếu nhập hàng.');
  const items = await dbAll(
    `SELECT pri.*, p.sku, p.name AS product_name, p.unit
     FROM purchase_receipt_items pri
     JOIN products p ON p.id = pri.product_id
     WHERE pri.receipt_id = ?
     ORDER BY pri.id ASC`,
    [id]
  );
  const payments = await dbAll(
    `SELECT * FROM payment_transactions WHERE receipt_id = ? ORDER BY id DESC`,
    [id]
  );
  return sendJson(res, 200, { item: { ...header, items, payments } });
}

export async function handleReorderSuggestions(req, res, url) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PURCHASES', 'INVENTORY', 'INVENTORY_VIEW'], 'xem gợi ý đặt hàng ROP');
  const whId = url.searchParams.get('warehouse_id') ? Number(url.searchParams.get('warehouse_id')) : null;

  const products = await dbAll(
    `SELECT p.id, p.sku, p.name, p.cost_price, p.min_reorder_level, p.supplier_id,
            c.name AS category_name, s.name AS supplier_name, s.lead_time_days
     FROM products p
     JOIN categories c ON c.id = p.category_id
     LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.is_active = 1`
  );
  const stocks = whId
    ? await dbAll(`SELECT product_id, qty_on_hand, qty_reserved, bin_location FROM warehouse_stocks WHERE warehouse_id = ?`, [whId])
    : await dbAll(`SELECT product_id, SUM(qty_on_hand) AS qty_on_hand, SUM(qty_reserved) AS qty_reserved, MIN(bin_location) AS bin_location FROM warehouse_stocks GROUP BY product_id`);
  const stMap = new Map(stocks.map((s) => [s.product_id, s]));

  const suggestions = [];
  for (const p of products) {
    const st = stMap.get(p.id) || { qty_on_hand: 0, qty_reserved: 0, bin_location: 'A01-R01-B01' };
    const avail = Number(st.qty_on_hand || 0) - Number(st.qty_reserved || 0);
    const threshold = computeReorderThreshold(p.min_reorder_level, whId);
    if (avail <= threshold) {
      const suggested_qty = Math.max(threshold * 2 - avail, 5);
      suggestions.push({
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        category_name: p.category_name,
        supplier_id: p.supplier_id,
        supplier_name: p.supplier_name || 'Chưa gắn NCC',
        lead_time_days: Number(p.lead_time_days || 3),
        cost_price: Number(p.cost_price || 0),
        qty_available: avail,
        min_reorder_level: threshold,
        suggested_qty,
        estimated_cost: suggested_qty * Number(p.cost_price || 0),
        bin_location: st.bin_location || 'A01-R01-B01',
        severity: avail === 0 ? 'OUT_OF_STOCK' : 'LOW_STOCK'
      });
    }
  }
  suggestions.sort((a, b) => a.qty_available - b.qty_available || b.estimated_cost - a.estimated_cost);
  return sendJson(res, 200, { items: suggestions, total: suggestions.length });
}

export async function handleCreatePurchase(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PURCHASES'], 'lập phiếu nhập hàng');
  const body = await readJsonBody(req);

  const supplier_id = requireNumber(body.supplier_id, 'Nhà cung cấp', { min: 1, integer: true });
  const warehouse_id = requireNumber(body.warehouse_id, 'Kho nhận hàng', { min: 1, integer: true });
  const supplier_invoice_no = cleanStr(body.supplier_invoice_no, 100);
  const note = cleanStr(body.note, 1000);
  const vat_rate = requireNumber(body.vat_rate ?? 8, 'Thuế suất VAT (%)', { min: 0, max: 20 });
  const payment_method = cleanStr(body.payment_method || 'BANK_TRANSFER', 50);
  const autoAdjustSalePrice = Boolean(body.auto_adjust_sale_price);

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(400, 'Phiếu nhập hàng phải có ít nhất 1 dòng sản phẩm.');
  }

  const parsedLines = body.items.map((line, idx) => {
    const product_id = requireNumber(line.product_id, `Sản phẩm dòng #${idx + 1}`, { min: 1, integer: true });
    const qty = requireNumber(line.qty, `Số lượng dòng #${idx + 1}`, { min: 1, max: 100000, integer: true });
    const unit_cost = requireNumber(line.unit_cost, `Đơn giá nhập dòng #${idx + 1}`, { min: 0 });
    const discount_pct = requireNumber(line.discount_pct ?? 0, `Chiết khấu dòng #${idx + 1}`, { min: 0, max: 100 });
    const bin_location = cleanStr(line.bin_location || 'A01-R01-B01', 50);
    const gross = qty * unit_cost;
    const disc = Math.round(gross * discount_pct / 100);
    const line_total = gross - disc;
    return { product_id, qty, unit_cost, discount_pct, bin_location, gross, disc, line_total };
  });

  const subtotal = parsedLines.reduce((s, l) => s + l.gross, 0);
  const discount_amount = parsedLines.reduce((s, l) => s + l.disc, 0);
  const netBeforeVat = subtotal - discount_amount;
  const vat_amount = Math.round(netBeforeVat * vat_rate / 100);
  const total_amount = netBeforeVat + vat_amount;
  const paid_amount = body.paid_amount === undefined || body.paid_amount === ''
    ? total_amount
    : requireNumber(body.paid_amount, 'Số tiền thanh toán ngay', { min: 0, max: total_amount });
  const debt_amount = total_amount - paid_amount;
  const payment_status = debt_amount === 0 ? 'PAID' : (paid_amount > 0 ? 'PARTIAL' : 'UNPAID');

  const txResult = await dbTransaction(async (tx) => {
    const sup = await tx.get(`SELECT id, name FROM suppliers WHERE id = ?`, [supplier_id]);
    if (!sup) throw new HttpError(400, 'Nhà cung cấp không tồn tại.');
    const wh = await tx.get(`SELECT id FROM warehouses WHERE id = ?`, [warehouse_id]);
    if (!wh) throw new HttpError(400, 'Kho nhận hàng không tồn tại.');

    const receipt_code = cleanStr(body.receipt_code, 50) || `PN-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`;
    const now = localIsoNow();

    const purConflicts = [];
    const dupRec = await tx.get(
      `SELECT id, receipt_code FROM purchase_receipts WHERE LOWER(receipt_code) = LOWER(?)`,
      [receipt_code]
    );
    if (dupRec) {
      purConflicts.push({
        field: 'receipt_code',
        label: 'Mã phiếu nhập',
        value: receipt_code,
        conflict_record: `phiếu nhập ${dupRec.receipt_code}`
      });
    }
    if (supplier_invoice_no) {
      const dupSupInv = await tx.get(
        `SELECT id, receipt_code FROM purchase_receipts WHERE supplier_id = ? AND LOWER(supplier_invoice_no) = LOWER(?)`,
        [supplier_id, supplier_invoice_no]
      );
      if (dupSupInv) {
        purConflicts.push({
          field: 'supplier_invoice_no',
          label: 'Số hóa đơn / PO nhà cung cấp',
          value: supplier_invoice_no,
          conflict_record: `phiếu nhập ${dupSupInv.receipt_code} (${sup.name})`
        });
      }
    }
    if (purConflicts.length) throw buildDuplicateConflictError('Phiếu nhập hàng', purConflicts);

    const ins = await tx.run(
      `INSERT INTO purchase_receipts (receipt_code, supplier_id, warehouse_id, created_by, supplier_invoice_no, note, subtotal, discount_amount, vat_amount, total_amount, paid_amount, debt_amount, payment_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [receipt_code, supplier_id, warehouse_id, me.id, supplier_invoice_no, note, subtotal, discount_amount, vat_amount, total_amount, paid_amount, debt_amount, payment_status, now]
    );
    const rid = ins.lastInsertRowid;
    const adjustedSkus = [];

    for (let lineIndex = 0; lineIndex < parsedLines.length; lineIndex++) {
      const line = parsedLines[lineIndex];
      const prod = await tx.get(
        `SELECT id, sku, name, cost_price, retail_price, wholesale_price FROM products WHERE id = ?`,
        [line.product_id]
      );
      if (!prod) throw new HttpError(400, `Sản phẩm ID ${line.product_id} không tồn tại.`);

      const totalStockRow = await tx.get(`SELECT COALESCE(SUM(qty_on_hand), 0) AS qty FROM warehouse_stocks WHERE product_id = ?`, [line.product_id]);
      const oldTotalQty = Number(totalStockRow?.qty || 0);
      const pricing = evaluatePurchaseLinePricing({
        product: prod,
        qty: line.qty,
        unit_cost: line.unit_cost,
        discount_pct: line.discount_pct,
        line_total: line.line_total,
        oldTotalQty,
        autoAdjustSalePrice,
        lineIndex
      });

      if (pricing.adjusted) {
        await tx.run(
          `UPDATE products SET cost_price = ?, retail_price = ?, wholesale_price = ? WHERE id = ?`,
          [pricing.newAvgCost, pricing.nextRetail, pricing.nextWholesale, line.product_id]
        );
        adjustedSkus.push(prod.sku);
      } else {
        await tx.run(`UPDATE products SET cost_price = ? WHERE id = ?`, [pricing.newAvgCost, line.product_id]);
      }

      await tx.run(
        `INSERT INTO purchase_receipt_items (receipt_id, product_id, qty, unit_cost, discount_pct, line_total, bin_location)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [rid, line.product_id, line.qty, line.unit_cost, line.discount_pct, line.line_total, line.bin_location]
      );

      const st = await tx.get(`SELECT qty_on_hand, bin_location FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [warehouse_id, line.product_id]);
      let newBalance = line.qty;
      if (st) {
        newBalance = Number(st.qty_on_hand || 0) + line.qty;
        await tx.run(
          `UPDATE warehouse_stocks SET qty_on_hand = ?, bin_location = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`,
          [newBalance, line.bin_location || st.bin_location, now, warehouse_id, line.product_id]
        );
      } else {
        await tx.run(
          `INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved, updated_at)
           VALUES (?, ?, ?, ?, 0, ?)`,
          [warehouse_id, line.product_id, line.bin_location, newBalance, now]
        );
      }

      await tx.run(
        `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
         VALUES (?, ?, 'PURCHASE_IN', ?, ?, ?, ?, ?, ?, ?)`,
        [warehouse_id, line.product_id, receipt_code, line.qty, newBalance, pricing.effUnitCost, `Nhập mua hàng theo phiếu ${receipt_code}`, me.id, now]
      );
    }

    if (debt_amount > 0) {
      await tx.run(`UPDATE suppliers SET payable_debt = payable_debt + ? WHERE id = ?`, [debt_amount, supplier_id]);
    }
    if (paid_amount > 0) {
      await tx.run(
        `INSERT INTO payment_transactions (payment_code, tx_direction, category, counterparty_name, supplier_id, receipt_id, amount, payment_method, note, created_by, created_at)
         VALUES (?, 'PAYMENT_TO_SUPPLIER', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [formatCode('PC'), 'Thanh toán khi nhập hàng', sup.name, supplier_id, rid, paid_amount, payment_method, `Thanh toán khi nhập phiếu ${receipt_code}`, me.id, now]
      );
    }

    return { id: rid, adjustedSkus };
  });

  const created = await dbGet(`SELECT * FROM purchase_receipts WHERE id = ?`, [txResult.id]);
  const adjustNote = txResult.adjustedSkus.length
    ? ` Đã tự động cập nhật giá bán chống lỗ cho ${txResult.adjustedSkus.length} sản phẩm (${txResult.adjustedSkus.join(', ')}).`
    : '';
  return sendJson(res, 201, {
    item: created,
    adjusted_skus: txResult.adjustedSkus,
    message: `Đã lập phiếu nhập ${created.receipt_code}, cộng tồn kho & cập nhật giá vốn bình quân.${adjustNote}`
  });
}

export async function handleGetSales(req, res, url) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SALES', 'INVENTORY', 'INVENTORY_VIEW'], 'xem danh sách hóa đơn bán hàng');

  const rows = await dbAll(
    `SELECT si.*, c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone, c.customer_type,
            w.code AS warehouse_code, w.name AS warehouse_name,
            u.full_name AS created_by_name
     FROM sales_invoices si
     JOIN customers c ON c.id = si.customer_id
     JOIN warehouses w ON w.id = si.warehouse_id
     JOIN users u ON u.id = si.created_by
     ORDER BY si.id DESC`
  );
  const itemStats = await dbAll(
    `SELECT invoice_id, COUNT(*) AS line_count, COALESCE(SUM(qty), 0) AS total_qty,
            COALESCE(SUM(line_total - qty * unit_cost_snapshot), 0) AS est_profit
     FROM sales_invoice_items GROUP BY invoice_id`
  );
  const statMap = new Map(itemStats.map((s) => [s.invoice_id, s]));

  const q = normVi(url.searchParams.get('q') || '');
  const customerId = url.searchParams.get('customer_id');
  const warehouseId = url.searchParams.get('warehouse_id');
  const channel = url.searchParams.get('sales_channel') || '';
  const payStatus = url.searchParams.get('payment_status') || '';
  const fulStatus = url.searchParams.get('fulfillment_status') || '';

  const items = rows.map((r) => ({
    ...r,
    subtotal: Number(r.subtotal || 0),
    discount_amount: Number(r.discount_amount || 0),
    shipping_fee: Number(r.shipping_fee || 0),
    vat_amount: Number(r.vat_amount || 0),
    total_amount: Number(r.total_amount || 0),
    paid_amount: Number(r.paid_amount || 0),
    debt_amount: Number(r.debt_amount || 0),
    line_count: Number(statMap.get(r.id)?.line_count || 0),
    total_qty: Number(statMap.get(r.id)?.total_qty || 0),
    est_profit: Number(statMap.get(r.id)?.est_profit || 0)
  })).filter((r) => {
    if (customerId && String(r.customer_id) !== String(customerId)) return false;
    if (warehouseId && String(r.warehouse_id) !== String(warehouseId)) return false;
    if (channel && r.sales_channel !== channel) return false;
    if (payStatus && r.payment_status !== payStatus) return false;
    if (fulStatus && r.fulfillment_status !== fulStatus) return false;
    if (q && !normVi(`${r.invoice_code} ${r.customer_name} ${r.customer_phone} ${r.warehouse_name} ${r.sales_channel} ${r.note}`).includes(q)) return false;
    return true;
  });

  return sendJson(res, 200, { items, total: items.length });
}

export async function handleGetSaleDetail(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SALES', 'INVENTORY', 'INVENTORY_VIEW'], 'xem chi tiết hóa đơn');
  const id = parseIdParam(idParam, 'Mã hóa đơn');

  const header = await dbGet(
    `SELECT si.*, c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email, c.address AS customer_address, c.customer_type, c.tax_code AS customer_tax_code,
            w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address,
            u.full_name AS created_by_name
     FROM sales_invoices si
     JOIN customers c ON c.id = si.customer_id
     JOIN warehouses w ON w.id = si.warehouse_id
     JOIN users u ON u.id = si.created_by
     WHERE si.id = ?`,
    [id]
  );
  if (!header) throw new HttpError(404, 'Không tìm thấy hóa đơn bán hàng.');

  const items = await dbAll(
    `SELECT sii.*, p.sku, p.name AS product_name, p.unit, p.warranty_months
     FROM sales_invoice_items sii
     JOIN products p ON p.id = sii.product_id
     WHERE sii.invoice_id = ?
     ORDER BY sii.id ASC`,
    [id]
  );
  const payments = await dbAll(
    `SELECT * FROM payment_transactions WHERE invoice_id = ? ORDER BY id DESC`,
    [id]
  );
  return sendJson(res, 200, { item: { ...header, items, payments } });
}

async function suggestBestWarehouse(region, requestedItems = []) {
  const warehouses = await dbAll(`SELECT * FROM warehouses WHERE is_active = 1 ORDER BY id ASC`);
  const preferredCode = regionToDefaultWarehouseCode(region);
  const stocks = await dbAll(`SELECT warehouse_id, product_id, qty_on_hand, qty_reserved FROM warehouse_stocks`);

  const stockMap = new Map();
  for (const s of stocks) {
    stockMap.set(`${s.warehouse_id}:${s.product_id}`, Number(s.qty_on_hand || 0) - Number(s.qty_reserved || 0));
  }

  const aggReq = new Map();
  for (const it of requestedItems) {
    const pid = Number(it.product_id);
    const qty = Math.max(1, Number(it.qty || 1));
    if (pid > 0) aggReq.set(pid, (aggReq.get(pid) || 0) + qty);
  }

  const scored = warehouses.map((w) => {
    let canFulfillAll = true;
    const shortages = [];
    for (const [pid, need] of aggReq.entries()) {
      const avail = stockMap.get(`${w.id}:${pid}`) || 0;
      if (avail < need) {
        canFulfillAll = false;
        shortages.push({ product_id: pid, need, avail });
      }
    }
    let score = 0;
    if (canFulfillAll) score += 100;
    if (w.code === preferredCode) score += 40;
    if (w.warehouse_type === 'MEGA_HUB') score += 15;
    if (w.warehouse_type === 'REGIONAL_HUB') score += 10;
    if (w.warehouse_type === 'RMA_WARRANTY') score -= 50;
    return { warehouse: w, canFulfillAll, shortages, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return {
    recommended: scored[0]?.warehouse || warehouses[0],
    canFulfillAll: Boolean(scored[0]?.canFulfillAll),
    candidates: scored.map((s) => ({
      warehouse_id: s.warehouse.id,
      code: s.warehouse.code,
      name: s.warehouse.name,
      region: s.warehouse.region,
      can_fulfill_all: s.canFulfillAll,
      shortage_count: s.shortages.length,
      score: s.score
    }))
  };
}

export async function handleSuggestWarehouse(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const region = url.searchParams.get('region') || 'Miền Bắc';
  let items = [];
  try {
    const raw = url.searchParams.get('items');
    if (raw) items = JSON.parse(raw);
  } catch {
    items = [];
  }
  const result = await suggestBestWarehouse(region, Array.isArray(items) ? items : []);
  return sendJson(res, 200, result);
}

function parseAndPriceSaleLines(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new HttpError(400, 'Hóa đơn bán hàng phải có ít nhất 1 sản phẩm.');
  }
  return items.map((line, idx) => {
    const product_id = requireNumber(line.product_id, `Sản phẩm dòng #${idx + 1}`, { min: 1, integer: true });
    const qty = requireNumber(line.qty, `Số lượng dòng #${idx + 1}`, { min: 1, max: 100000, integer: true });
    const unit_price = requireNumber(line.unit_price, `Đơn giá bán dòng #${idx + 1}`, { min: 0 });
    const discount_pct = requireNumber(line.discount_pct ?? 0, `Chiết khấu dòng #${idx + 1}`, { min: 0, max: 100 });
    const serial_numbers = cleanStr(line.serial_numbers, 500);
    const gross = qty * unit_price;
    const disc = Math.round(gross * discount_pct / 100);
    const line_total = gross - disc;
    return { product_id, qty, unit_price, discount_pct, serial_numbers, gross, disc, line_total };
  });
}

async function executeInvoiceSaleTx(tx, {
  me,
  customer_id,
  warehouse_id,
  sales_channel,
  payment_method,
  fulfillment_status,
  promo_code = '',
  note = '',
  subtotal,
  discount_amount,
  extra_discount = 0,
  shipping_fee,
  vat_amount,
  total_amount,
  paid_amount,
  debt_amount,
  payment_status,
  invoice_code = '',
  codePrefix = 'HD',
  parsedLines
}) {
  const cust = await tx.get(`SELECT * FROM customers WHERE id = ?`, [customer_id]);
  if (!cust) throw new HttpError(400, 'Khách hàng không tồn tại.');
  const wh = await tx.get(`SELECT * FROM warehouses WHERE id = ?`, [warehouse_id]);
  if (!wh) throw new HttpError(400, 'Kho xuất hàng không tồn tại.');

  if (debt_amount > 0) {
    const nextDebt = Number(cust.receivable_debt || 0) + debt_amount;
    const limit = Number(cust.credit_limit || 0);
    if (nextDebt > limit) {
      throw new HttpError(400, `Vượt hạn mức công nợ cho khách "${cust.name}": nợ mới ${nextDebt.toLocaleString('vi-VN')}đ > hạn mức ${limit.toLocaleString('vi-VN')}đ.`);
    }
  }

  const reqQtyByProd = new Map();
  for (const l of parsedLines) {
    reqQtyByProd.set(l.product_id, (reqQtyByProd.get(l.product_id) || 0) + l.qty);
  }

  const prodCache = new Map();
  for (const [pid, needQty] of reqQtyByProd.entries()) {
    const prod = await tx.get(`SELECT id, sku, name, cost_price FROM products WHERE id = ?`, [pid]);
    if (!prod) throw new HttpError(400, `Sản phẩm ID ${pid} không tồn tại.`);
    prodCache.set(pid, prod);

    const st = await tx.get(`SELECT qty_on_hand, qty_reserved FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [warehouse_id, pid]);
    const onHand = Number(st?.qty_on_hand || 0);
    const reserved = Number(st?.qty_reserved || 0);
    const available = onHand - reserved;

    if (needQty > available) {
      throw new HttpError(
        409,
        `Không đủ tồn kho khả dụng cho [${prod.sku}] ${prod.name} tại ${wh.name}: yêu cầu xuất ${needQty}, tồn khả dụng chỉ còn ${available} (tồn vật lý ${onHand}, giữ chỗ ${reserved}). Không thể xuất vượt quá số lượng tồn khả dụng.`
      );
    }
  }

  validateSaleAntiLoss({ parsedLines, prodCache, extraDiscount: extra_discount });

  const finalCode = cleanStr(invoice_code, 50) || `${codePrefix}-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`;
  const dupInv = await tx.get(
    `SELECT id, invoice_code FROM sales_invoices WHERE LOWER(invoice_code) = LOWER(?)`,
    [finalCode]
  );
  if (dupInv) {
    throw buildDuplicateConflictError('Hóa đơn bán hàng', [{
      field: 'invoice_code',
      label: 'Mã hóa đơn',
      value: finalCode,
      conflict_record: `hóa đơn ${dupInv.invoice_code}`
    }]);
  }
  const now = localIsoNow();

  const ins = await tx.run(
    `INSERT INTO sales_invoices (invoice_code, customer_id, warehouse_id, created_by, sales_channel, payment_method, promo_code, note, subtotal, discount_amount, shipping_fee, vat_amount, total_amount, paid_amount, debt_amount, payment_status, fulfillment_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [finalCode, customer_id, warehouse_id, me.id, sales_channel, payment_method, promo_code, note, subtotal, discount_amount, shipping_fee, vat_amount, total_amount, paid_amount, debt_amount, payment_status, fulfillment_status, now]
  );
  const iid = ins.lastInsertRowid;

  for (const line of parsedLines) {
    const prod = prodCache.get(line.product_id);
    await tx.run(
      `INSERT INTO sales_invoice_items (invoice_id, product_id, qty, unit_price, unit_cost_snapshot, discount_pct, serial_numbers, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [iid, line.product_id, line.qty, line.unit_price, Number(prod.cost_price || 0), line.discount_pct, line.serial_numbers, line.line_total]
    );
  }

  for (const [pid, needQty] of reqQtyByProd.entries()) {
    const st = await tx.get(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [warehouse_id, pid]);
    const newBal = Number(st.qty_on_hand) - needQty;
    await tx.run(
      `UPDATE warehouse_stocks SET qty_on_hand = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`,
      [newBal, now, warehouse_id, pid]
    );
    const lineMatch = parsedLines.find((l) => l.product_id === pid);
    await tx.run(
      `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
       VALUES (?, ?, 'SALE_OUT', ?, ?, ?, ?, ?, ?, ?)`,
      [warehouse_id, pid, finalCode, -needQty, newBal, lineMatch?.unit_price || 0, `Xuất bán kênh ${sales_channel} theo hóa đơn ${finalCode}`, me.id, now]
    );
  }

  await tx.run(
    `UPDATE customers SET total_spent = total_spent + ?, receivable_debt = receivable_debt + ? WHERE id = ?`,
    [total_amount, debt_amount, customer_id]
  );

  if (paid_amount > 0) {
    await tx.run(
      `INSERT INTO payment_transactions (payment_code, tx_direction, category, counterparty_name, customer_id, invoice_id, amount, payment_method, note, created_by, created_at)
       VALUES (?, 'RECEIPT_FROM_CUSTOMER', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [formatCode('PT'), 'Thu tiền bán hàng', cust.name, customer_id, iid, paid_amount, payment_method, `Thu tiền hóa đơn ${finalCode}`, me.id, now]
    );
  }

  return iid;
}

export async function handleCreateSale(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SALES'], 'lập hóa đơn bán hàng');
  const body = await readJsonBody(req);

  const customer_id = requireNumber(body.customer_id, 'Khách hàng', { min: 1, integer: true });
  const warehouse_id = requireNumber(body.warehouse_id, 'Kho xuất hàng', { min: 1, integer: true });
  const sales_channel = requireEnum(body.sales_channel || 'POS', ['POS', 'B2B', 'WEB3D'], 'Kênh bán hàng');
  const payment_method = cleanStr(body.payment_method || 'BANK_TRANSFER', 50);
  const fulfillment_status = requireEnum(body.fulfillment_status || (sales_channel === 'POS' ? 'COMPLETED' : 'PROCESSING'), ['COMPLETED', 'PROCESSING', 'DELIVERED'], 'Trạng thái giao vận');
  const promo_code = cleanStr(body.promo_code, 50).toUpperCase();
  const note = cleanStr(body.note, 1000);
  const shipping_fee = requireNumber(body.shipping_fee ?? 0, 'Phí vận chuyển', { min: 0 });
  const vat_rate = requireNumber(body.vat_rate ?? 0, 'Thuế suất VAT (%)', { min: 0, max: 20 });

  const parsedLines = parseAndPriceSaleLines(body.items);

  const subtotal = parsedLines.reduce((s, l) => s + l.gross, 0);
  const lineDiscount = parsedLines.reduce((s, l) => s + l.disc, 0);
  const extraDiscount = requireNumber(body.extra_discount ?? 0, 'Giảm giá thêm', { min: 0 });
  const discount_amount = Math.min(subtotal, lineDiscount + extraDiscount);
  const netBeforeVat = Math.max(0, subtotal - discount_amount);
  const vat_amount = Math.round(netBeforeVat * vat_rate / 100);
  const total_amount = netBeforeVat + vat_amount + shipping_fee;
  const paid_amount = body.paid_amount === undefined || body.paid_amount === ''
    ? total_amount
    : requireNumber(body.paid_amount, 'Số tiền khách thanh toán', { min: 0, max: total_amount });
  const debt_amount = total_amount - paid_amount;
  const payment_status = debt_amount === 0 ? 'PAID' : (paid_amount > 0 ? 'PARTIAL' : 'UNPAID');
  const codePrefix = sales_channel === 'B2B' ? 'HD-B2B' : sales_channel === 'WEB3D' ? 'SKY' : 'HD';

  const invoiceId = await dbTransaction((tx) => executeInvoiceSaleTx(tx, {
    me,
    customer_id,
    warehouse_id,
    sales_channel,
    payment_method,
    fulfillment_status,
    promo_code,
    note,
    subtotal,
    discount_amount,
    extra_discount: Math.max(0, discount_amount - lineDiscount),
    shipping_fee,
    vat_amount,
    total_amount,
    paid_amount,
    debt_amount,
    payment_status,
    invoice_code: body.invoice_code,
    codePrefix,
    parsedLines
  }));

  const created = await dbGet(`SELECT * FROM sales_invoices WHERE id = ?`, [invoiceId]);
  return sendJson(res, 201, { item: created, message: `Đã xuất hóa đơn ${created.invoice_code}, trừ tồn kho và ghi sổ cái thành công.` });
}

export async function handlePosQuickCheckout(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SALES'], 'bán hàng trực tiếp tại quầy');
  const body = await readJsonBody(req);

  const warehouse_id = requireNumber(body.warehouse_id, 'Showroom / Kho bán hàng', { min: 1, integer: true });
  const payment_method = requireEnum(body.payment_method || 'CASH', ['CASH', 'BANK_TRANSFER', 'CARD'], 'Phương thức thanh toán tại quầy');
  const vat_rate = requireNumber(body.vat_rate ?? 0, 'Thuế suất VAT (%)', { min: 0, max: 20 });
  const extra_discount = requireNumber(body.extra_discount ?? 0, 'Giảm giá thêm tại quầy', { min: 0 });
  const note = cleanStr(body.note, 1000) || 'Mua hàng trực tiếp tại Showroom';

  const parsedLines = parseAndPriceSaleLines(body.items);
  const subtotal = parsedLines.reduce((s, l) => s + l.gross, 0);
  const lineDiscount = parsedLines.reduce((s, l) => s + l.disc, 0);
  const discount_amount = Math.min(subtotal, lineDiscount + extra_discount);
  const netBeforeVat = Math.max(0, subtotal - discount_amount);
  const vat_amount = Math.round(netBeforeVat * vat_rate / 100);
  const total_amount = netBeforeVat + vat_amount;
  const paid_amount = total_amount;

  let cash_received = paid_amount;
  let change_amount = 0;
  if (payment_method === 'CASH' && body.cash_received !== undefined && body.cash_received !== '' && body.cash_received !== null) {
    cash_received = requireNumber(body.cash_received, 'Tiền khách đưa', { min: 0 });
    if (cash_received < paid_amount) {
      throw new HttpError(400, `Tiền khách đưa (${cash_received.toLocaleString('vi-VN')}đ) chưa đủ thanh toán hóa đơn (${paid_amount.toLocaleString('vi-VN')}đ).`);
    }
    change_amount = Math.max(0, cash_received - paid_amount);
  }

  const invoiceId = await dbTransaction(async (tx) => {
    const wh = await tx.get(`SELECT id, region FROM warehouses WHERE id = ?`, [warehouse_id]);
    if (!wh) throw new HttpError(400, 'Kho bán hàng không tồn tại.');

    let customerId = body.customer_id ? requireNumber(body.customer_id, 'Khách hàng', { min: 1, integer: true }) : null;
    if (!customerId) {
      const walkIn = body.walk_in && typeof body.walk_in === 'object' ? body.walk_in : {};
      const walkPhone = cleanStr(walkIn.phone || '', 30).replace(/[\s.-]/g, '');
      const walkName = cleanStr(walkIn.name || '', 150);

      if (walkPhone || walkName) {
        if (!walkPhone) {
          throw new HttpError(400, 'Vui lòng nhập Số điện thoại (9–11 số) để lưu thông tin bảo hành cho khách mới, hoặc chọn Khách vãng lai.');
        }
        if (!isValidPhone(walkPhone)) {
          throw new HttpError(400, 'Số điện thoại khách hàng không hợp lệ (bắt đầu bằng 0 hoặc +84, gồm 9–11 chữ số).');
        }
        const existingCust = await tx.get(`SELECT id FROM customers WHERE phone = ?`, [walkPhone]);
        if (existingCust) {
          customerId = existingCust.id;
        } else {
          const custEmail = cleanStr(walkIn.email || '', 150).toLowerCase();
          if (custEmail && !isValidEmail(custEmail)) {
            throw new HttpError(400, 'Email khách hàng không hợp lệ.');
          }
          const insCust = await tx.run(
            `INSERT INTO customers (code, name, customer_type, tax_code, phone, email, address, region, credit_limit, receivable_debt, total_spent, is_active, created_at)
             VALUES (?, ?, 'RETAIL', '', ?, ?, '', ?, 20000000, 0, 0, 1, ?)`,
            [formatCode('KH'), walkName || `Khách ${walkPhone}`, walkPhone, custEmail, wh.region || 'Miền Bắc', localIsoNow()]
          );
          customerId = insCust.lastInsertRowid;
        }
      } else {
        const guest = await tx.get(`SELECT id FROM customers WHERE code = ?`, ['KH-WALKIN']);
        if (guest) {
          customerId = guest.id;
        } else {
          const insGuest = await tx.run(
            `INSERT INTO customers (code, name, customer_type, tax_code, phone, email, address, region, credit_limit, receivable_debt, total_spent, is_active, created_at)
             VALUES (?, ?, 'RETAIL', '', ?, '', '', ?, 20000000, 0, 0, 1, ?)`,
            ['KH-WALKIN', 'Khách vãng lai tại quầy', '0900000000', wh.region || 'Miền Bắc', localIsoNow()]
          );
          customerId = insGuest.lastInsertRowid;
        }
      }
    }

    return executeInvoiceSaleTx(tx, {
      me,
      customer_id: customerId,
      warehouse_id,
      sales_channel: 'POS',
      payment_method,
      fulfillment_status: 'COMPLETED',
      promo_code: '',
      note,
      subtotal,
      discount_amount,
      extra_discount: Math.max(0, discount_amount - lineDiscount),
      shipping_fee: 0,
      vat_amount,
      total_amount,
      paid_amount,
      debt_amount: 0,
      payment_status: 'PAID',
      invoice_code: body.invoice_code,
      codePrefix: 'POS',
      parsedLines
    });
  });

  const [header, items] = await Promise.all([
    dbGet(
      `SELECT si.*, c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone,
              w.code AS warehouse_code, w.name AS warehouse_name, u.full_name AS created_by_name
       FROM sales_invoices si
       JOIN customers c ON c.id = si.customer_id
       JOIN warehouses w ON w.id = si.warehouse_id
       JOIN users u ON u.id = si.created_by
       WHERE si.id = ?`,
      [invoiceId]
    ),
    dbAll(
      `SELECT sii.*, p.sku, p.name AS product_name, p.unit, p.warranty_months
       FROM sales_invoice_items sii
       JOIN products p ON p.id = sii.product_id
       WHERE sii.invoice_id = ?
       ORDER BY sii.id ASC`,
      [invoiceId]
    )
  ]);

  return sendJson(res, 201, {
    item: { ...header, items, cash_received, change_amount },
    cash_received,
    change_amount,
    message: `Thanh toán tại quầy thành công (${header.invoice_code})!`
  });
}

export async function handleUpdateFulfillment(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SALES', 'INVENTORY'], 'cập nhật trạng thái giao vận');
  const id = parseIdParam(idParam, 'Mã hóa đơn');
  const existing = await dbGet(`SELECT * FROM sales_invoices WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy hóa đơn.');

  const body = await readJsonBody(req);
  const fulfillment_status = requireEnum(body.fulfillment_status, ['PROCESSING', 'DELIVERED', 'COMPLETED'], 'Trạng thái giao vận');
  const note = body.note !== undefined ? cleanStr(body.note, 1000) : existing.note;

  await dbRun(`UPDATE sales_invoices SET fulfillment_status = ?, note = ? WHERE id = ?`, [fulfillment_status, note, id]);
  const updated = await dbGet(`SELECT * FROM sales_invoices WHERE id = ?`, [id]);
  return sendJson(res, 200, { item: updated, message: `Đã chuyển trạng thái đơn ${updated.invoice_code} sang ${fulfillment_status}.` });
}

const STOREFRONT_PROMOS = {
  SKY10: { freeProt: false, calc: (sub) => Math.min(Math.round(sub * 0.10), 2000000) },
  SKYVIP: { freeProt: false, calc: (sub) => (sub >= 3000000 ? 500000 : 0) },
  FREESHIP: { freeProt: true, calc: () => 0 },
  CASE100: { freeProt: false, calc: (sub) => (sub >= 2000000 ? 100000 : 0) },
  CASE200: { freeProt: false, calc: (sub) => (sub >= 3000000 ? 200000 : 0) },
  CASE500: { freeProt: false, calc: (sub) => (sub >= 10000000 ? 500000 : 0) },
  CASE1TR: { freeProt: false, calc: (sub) => (sub >= 25000000 ? 1000000 : 0) }
};

function normalizeStorefrontPaymentMethod(raw) {
  const s = cleanStr(raw || 'COD', 50);
  if (s === 'BankTransfer') return 'BANK_TRANSFER';
  if (s === 'EWallet') return 'EWALLET';
  const upper = s.toUpperCase();
  if (upper === 'BANKTRANSFER') return 'BANK_TRANSFER';
  return upper;
}

export async function handleStorefrontCheckout(req, res) {
  const body = await readJsonBody(req);
  const custIn = body.customer || {};
  const name = requireNonEmpty(custIn.name || body.name, 'Họ tên người nhận', 2).slice(0, 150);
  const phone = requireNonEmpty(custIn.phone || body.phone, 'Số điện thoại nhận hàng', 10).replace(/[\s.-]/g, '');
  if (!/^(0[35789])\d{8}$/.test(phone)) {
    throw new HttpError(400, 'Số điện thoại phải gồm 10 chữ số hợp lệ (bắt đầu bằng 03, 05, 07, 08, 09).');
  }
  const email = requireNonEmpty(custIn.email || body.email || '', 'Địa chỉ Email nhận mã vận đơn', 3).slice(0, 150).toLowerCase();
  if (!isValidEmail(email)) {
    throw new HttpError(400, 'Địa chỉ email không hợp lệ.');
  }
  const address = requireNonEmpty(custIn.address || body.address || '', 'Địa chỉ giao hàng chi tiết', 5).slice(0, 300);
  const region = cleanStr(
    custIn.region || (normVi(address).includes('ho chi minh') || normVi(address).includes('hcm') || normVi(address).includes('sai gon') ? 'Miền Nam' : normVi(address).includes('da nang') ? 'Miền Trung' : 'Miền Bắc'),
    50
  );
  const payment_method = requireEnum(
    normalizeStorefrontPaymentMethod(body.payment_method || 'COD'),
    ['COD', 'BANK_TRANSFER', 'EWALLET', 'CARD'],
    'Phương thức thanh toán'
  );
  const promo_code = cleanStr(body.promo_code || '', 50).toUpperCase();
  if (promo_code && !Object.prototype.hasOwnProperty.call(STOREFRONT_PROMOS, promo_code)) {
    throw new HttpError(400, 'Mã voucher không hợp lệ hoặc đã hết hạn.');
  }
  const rawShippingFee = Math.max(0, Number(body.shipping_fee || 0));
  const rawNote = cleanStr(body.note || custIn.note || '', 800);
  let note = rawNote ? `${rawNote} • Giao tới: ${address}` : `Đơn Web3D Storefront • Giao tới: ${address}`;
  if (payment_method === 'BANK_TRANSFER') note += ' • [Chờ đối soát chuyển khoản VietQR]';
  else if (payment_method === 'EWALLET') note += ' • [Chờ đối soát Ví điện tử]';
  note = cleanStr(note, 1000);

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(400, 'Giỏ hàng đang trống.');
  }

  const allProducts = await dbAll(`SELECT * FROM products WHERE is_active = 1`);
  const allStocks = await dbAll(`SELECT product_id, SUM(qty_on_hand - qty_reserved) AS avail FROM warehouse_stocks GROUP BY product_id`);
  const availByPid = new Map(allStocks.map((s) => [Number(s.product_id), Number(s.avail || 0)]));
  const fallbackProd = [...allProducts].sort((a, b) => (availByPid.get(b.id) || 0) - (availByPid.get(a.id) || 0))[0] || allProducts[0];

  const resolvedLines = [];
  for (const it of body.items) {
    const qty = Math.max(1, Math.floor(Number(it.qty || 1)));
    const skuKey = cleanStr(it.sku || it.id || '', 100);
    let prod = skuKey ? allProducts.find((p) => String(p.sku).toLowerCase() === skuKey.toLowerCase()) : null;
    if (!prod && it.name) {
      const target = normVi(it.name);
      prod = allProducts.find((p) => normVi(p.name) === target || normVi(p.name).includes(target.slice(0, 24)));
    }
    if (!prod) prod = fallbackProd;
    const unit_price = Number(it.price || prod.retail_price || 0);
    resolvedLines.push({
      product_id: prod.id,
      sku: prod.sku,
      name: it.name || prod.name,
      qty,
      unit_price,
      cost_price: Number(prod.cost_price || 0),
      line_total: qty * unit_price
    });
  }

  const routing = await suggestBestWarehouse(region, resolvedLines.map((l) => ({ product_id: l.product_id, qty: l.qty })));
  const chosenWh = routing.recommended;

  const subtotal = resolvedLines.reduce((s, l) => s + l.line_total, 0);
  const promoObj = promo_code ? STOREFRONT_PROMOS[promo_code] : null;
  const clampedDisc = promoObj ? Math.min(subtotal, promoObj.calc(subtotal)) : 0;
  const effectiveShippingFee = (promoObj && promoObj.freeProt) ? 0 : Math.min(Math.max(0, rawShippingFee), 690000);
  const total_amount = Math.max(0, subtotal - clampedDisc + effectiveShippingFee);
  const paid_amount = 0;
  const debt_amount = total_amount;
  const payment_status = 'UNPAID';

  const created = await dbTransaction(async (tx) => {
    const now = localIsoNow();
    let cust = await tx.get(`SELECT * FROM customers WHERE phone = ?`, [phone]);
    if (!cust && email) {
      cust = await tx.get(`SELECT * FROM customers WHERE LOWER(email) = LOWER(?)`, [email]);
    }
    let customerId;
    if (cust) {
      customerId = cust.id;
      await tx.run(
        `UPDATE customers SET name = ?, email = COALESCE(NULLIF(?, ''), email), address = COALESCE(NULLIF(?, ''), address), region = ? WHERE id = ?`,
        [name, email, address, region, customerId]
      );
    } else {
      const insCust = await tx.run(
        `INSERT INTO customers (code, name, customer_type, tax_code, phone, email, address, region, credit_limit, receivable_debt, total_spent, is_active, created_at)
         VALUES (?, ?, 'RETAIL', '', ?, ?, ?, ?, 50000000, 0, 0, 1, ?)`,
        [formatCode('KH'), name, phone, email, address, region, now]
      );
      customerId = insCust.lastInsertRowid;
    }

    const reqQty = new Map();
    for (const l of resolvedLines) reqQty.set(l.product_id, (reqQty.get(l.product_id) || 0) + l.qty);
    for (const [pid, need] of reqQty.entries()) {
      const st = await tx.get(`SELECT qty_on_hand, qty_reserved FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [chosenWh.id, pid]);
      const avail = Number(st?.qty_on_hand || 0) - Number(st?.qty_reserved || 0);
      if (need > avail) {
        const p = await tx.get(`SELECT name FROM products WHERE id = ?`, [pid]);
        throw new HttpError(409, `Sản phẩm "${p?.name || pid}" hiện chỉ còn ${avail} sản phẩm khả dụng tại ${chosenWh.name}. Vui lòng giảm số lượng.`);
      }
    }

    const invoice_code = cleanStr(body.invoice_code, 50) || formatCode('SKY');
    const insInv = await tx.run(
      `INSERT INTO sales_invoices (invoice_code, customer_id, warehouse_id, created_by, sales_channel, payment_method, promo_code, note, subtotal, discount_amount, shipping_fee, vat_amount, total_amount, paid_amount, debt_amount, payment_status, fulfillment_status, created_at)
       VALUES (?, ?, ?, 1, 'WEB3D', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'PROCESSING', ?)`,
      [invoice_code, customerId, chosenWh.id, payment_method, promo_code, note, subtotal, clampedDisc, effectiveShippingFee, total_amount, paid_amount, debt_amount, payment_status, now]
    );
    const iid = insInv.lastInsertRowid;

    for (const l of resolvedLines) {
      await tx.run(
        `INSERT INTO sales_invoice_items (invoice_id, product_id, qty, unit_price, unit_cost_snapshot, discount_pct, serial_numbers, line_total)
         VALUES (?, ?, ?, ?, ?, 0, '', ?)`,
        [iid, l.product_id, l.qty, l.unit_price, l.cost_price, l.line_total]
      );
    }

    for (const [pid, need] of reqQty.entries()) {
      const st = await tx.get(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [chosenWh.id, pid]);
      const newBal = Number(st.qty_on_hand) - need;
      await tx.run(
        `UPDATE warehouse_stocks SET qty_on_hand = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`,
        [newBal, now, chosenWh.id, pid]
      );
      const l = resolvedLines.find((x) => x.product_id === pid);
      await tx.run(
        `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
         VALUES (?, ?, 'SALE_OUT', ?, ?, ?, ?, ?, 1, ?)`,
        [chosenWh.id, pid, invoice_code, -need, newBal, l?.unit_price || 0, `Đơn hàng Storefront WEB3D ${invoice_code}`, now]
      );
    }

    await tx.run(
      `UPDATE customers SET total_spent = total_spent + ?, receivable_debt = receivable_debt + ? WHERE id = ?`,
      [total_amount, debt_amount, customerId]
    );

    return {
      id: iid,
      invoice_code,
      subtotal,
      discount_amount: clampedDisc,
      shipping_fee: effectiveShippingFee,
      total_amount,
      paid_amount,
      debt_amount,
      payment_method,
      payment_status,
      promo_code,
      warehouse_name: chosenWh.name,
      warehouse_code: chosenWh.code,
      fulfillment_status: 'PROCESSING',
      created_at: now
    };
  });

  return sendJson(res, 201, {
    invoice_code: created.invoice_code,
    order: created,
    message: `Đặt hàng thành công! Mã đơn ${created.invoice_code} đã điều phối về ${created.warehouse_name}.`
  });
}

export async function handleTrackStorefrontOrder(req, res, url) {
  const code = cleanStr(url.searchParams.get('code') || '', 60);
  const phone = cleanStr(url.searchParams.get('phone') || '', 30).replace(/[\s.-]/g, '');
  if (!code && !phone) throw new HttpError(400, 'Vui lòng nhập Mã đơn hàng hoặc Số điện thoại để tra cứu.');

  let rows;
  if (code) {
    rows = await dbAll(
      `SELECT si.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address,
              w.code AS warehouse_code, w.name AS warehouse_name
       FROM sales_invoices si
       JOIN customers c ON c.id = si.customer_id
       JOIN warehouses w ON w.id = si.warehouse_id
       WHERE LOWER(si.invoice_code) = LOWER(?)
       ORDER BY si.id DESC`,
      [code]
    );
  } else {
    rows = await dbAll(
      `SELECT si.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address,
              w.code AS warehouse_code, w.name AS warehouse_name
       FROM sales_invoices si
       JOIN customers c ON c.id = si.customer_id
       JOIN warehouses w ON w.id = si.warehouse_id
       WHERE c.phone = ?
       ORDER BY si.id DESC`,
      [phone]
    );
  }

  if (!rows.length) {
    throw new HttpError(404, 'Không tìm thấy đơn hàng khớp với thông tin đã nhập.');
  }

  const enriched = [];
  for (const r of rows.slice(0, 10)) {
    const items = await dbAll(
      `SELECT sii.qty, sii.unit_price, sii.line_total, p.sku, p.name AS product_name, p.image_url
       FROM sales_invoice_items sii
       JOIN products p ON p.id = sii.product_id
       WHERE sii.invoice_id = ?`,
      [r.id]
    );
    enriched.push({
      id: r.id,
      invoice_code: r.invoice_code,
      sales_channel: r.sales_channel,
      customer_name: r.customer_name,
      customer_phone: r.customer_phone,
      customer_address: r.customer_address,
      warehouse_name: r.warehouse_name,
      payment_method: r.payment_method,
      payment_status: r.payment_status,
      fulfillment_status: r.fulfillment_status,
      subtotal: Number(r.subtotal || 0),
      discount_amount: Number(r.discount_amount || 0),
      shipping_fee: Number(r.shipping_fee || 0),
      total_amount: Number(r.total_amount || 0),
      paid_amount: Number(r.paid_amount || 0),
      debt_amount: Number(r.debt_amount || 0),
      created_at: r.created_at,
      items
    });
  }

  return sendJson(res, 200, { order: enriched[0], items: enriched });
}

export async function handleStorefrontOrderPaymentStatus(req, res, url) {
  const code = cleanStr(url.searchParams.get('code') || '', 60);
  if (code.length < 4) {
    throw new HttpError(400, 'Thiếu mã đơn hàng hợp lệ.');
  }

  const inv = await dbGet(
    `SELECT si.id, si.invoice_code, si.payment_method, si.payment_status, si.fulfillment_status,
            si.total_amount, si.paid_amount, si.debt_amount, si.created_at,
            w.name AS warehouse_name
     FROM sales_invoices si
     JOIN warehouses w ON w.id = si.warehouse_id
     WHERE LOWER(si.invoice_code) = LOWER(?)`,
    [code]
  );
  if (!inv) {
    throw new HttpError(404, 'Không tìm thấy đơn hàng.');
  }

  const txRows = await dbAll(
    `SELECT payment_code, amount, payment_method, created_at
     FROM payment_transactions
     WHERE invoice_id = ? AND tx_direction = 'RECEIPT_FROM_CUSTOMER'
     ORDER BY id DESC`,
    [inv.id]
  );
  const latest = txRows[0]
    ? {
        payment_code: txRows[0].payment_code,
        amount: Number(txRows[0].amount || 0),
        payment_method: txRows[0].payment_method,
        created_at: txRows[0].created_at
      }
    : null;

  return sendJson(res, 200, {
    invoice_code: inv.invoice_code,
    payment_method: inv.payment_method,
    payment_status: inv.payment_status,
    fulfillment_status: inv.fulfillment_status,
    total_amount: Number(inv.total_amount || 0),
    paid_amount: Number(inv.paid_amount || 0),
    debt_amount: Number(inv.debt_amount || 0),
    warehouse_name: inv.warehouse_name,
    created_at: inv.created_at,
    last_payment: latest
  });
}

export async function handleMyStorefrontOrders(req, res) {
  const me = await requireAuth(req, { staffOnly: false });
  let rows = [];
  if (!me.is_staff) {
    rows = await dbAll(
      `SELECT si.*, w.code AS warehouse_code, w.name AS warehouse_name, c.name AS customer_name, c.phone AS customer_phone
       FROM sales_invoices si
       JOIN customers c ON c.id = si.customer_id
       JOIN warehouses w ON w.id = si.warehouse_id
       WHERE si.customer_id = ?
       ORDER BY si.id DESC`,
      [me.customer_id]
    );
  } else {
    rows = await dbAll(
      `SELECT si.*, w.code AS warehouse_code, w.name AS warehouse_name, c.name AS customer_name, c.phone AS customer_phone
       FROM sales_invoices si
       JOIN customers c ON c.id = si.customer_id
       JOIN warehouses w ON w.id = si.warehouse_id
       WHERE LOWER(c.email) = LOWER(?) OR c.phone = ? OR si.created_by = ?
       ORDER BY si.id DESC`,
      [me.email || '', me.phone || '', me.id]
    );
  }

  const enriched = [];
  for (const r of rows.slice(0, 30)) {
    const items = await dbAll(
      `SELECT sii.qty, sii.unit_price, sii.line_total, p.sku, p.name AS product_name, p.image_url
       FROM sales_invoice_items sii
       JOIN products p ON p.id = sii.product_id
       WHERE sii.invoice_id = ?`,
      [r.id]
    );
    enriched.push({
      ...r,
      total_amount: Number(r.total_amount || 0),
      paid_amount: Number(r.paid_amount || 0),
      debt_amount: Number(r.debt_amount || 0),
      items
    });
  }
  return sendJson(res, 200, { items: enriched, total: enriched.length });
}
