import { dbAll, dbGet, dbTransaction } from '../db.mjs';
import {
  HttpError,
  cleanStr,
  normVi,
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
  parseIdParam
} from '../http/context.mjs';
import { computeReorderThreshold } from './analytics-engine.mjs';
import { buildDuplicateConflictError } from '../pricing-rules.mjs';

export { computeReorderThreshold };

export async function handleGetInventory(req, res, url) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['INVENTORY', 'INVENTORY_VIEW', 'PURCHASES', 'SALES'], 'xem tồn kho');

  const [warehouses, stocks] = await Promise.all([
    dbAll(`SELECT * FROM warehouses ORDER BY id ASC`),
    dbAll(
      `SELECT ws.warehouse_id, ws.product_id, ws.bin_location, ws.qty_on_hand, ws.qty_reserved, ws.updated_at,
              w.code AS warehouse_code, w.name AS warehouse_name, w.region AS warehouse_region,
              p.sku, p.name AS product_name, p.unit, p.cost_price, p.retail_price, p.min_reorder_level, p.category_id,
              c.name AS category_name
       FROM warehouse_stocks ws
       JOIN warehouses w ON w.id = ws.warehouse_id
       JOIN products p ON p.id = ws.product_id
       JOIN categories c ON c.id = p.category_id
       ORDER BY ws.warehouse_id ASC, p.id ASC`
    )
  ]);

  const whId = url.searchParams.get('warehouse_id');
  const catId = url.searchParams.get('category_id');
  const q = normVi(url.searchParams.get('q') || '');
  const alertOnly = url.searchParams.get('alert_only') === '1';

  const whSummaryMap = new Map(warehouses.map((w) => [w.id, {
    ...w,
    capacity_units: Number(w.capacity_units || 5000),
    total_on_hand: 0,
    total_reserved: 0,
    total_available: 0,
    valuation: 0,
    low_stock_count: 0,
    sku_in_stock: 0
  }]));

  for (const s of stocks) {
    const onHand = Number(s.qty_on_hand || 0);
    const reserved = Number(s.qty_reserved || 0);
    const avail = onHand - reserved;
    const sum = whSummaryMap.get(s.warehouse_id);
    if (sum) {
      sum.total_on_hand += onHand;
      sum.total_reserved += reserved;
      sum.total_available += avail;
      sum.valuation += onHand * Number(s.cost_price || 0);
      if (onHand > 0) sum.sku_in_stock += 1;
      if (avail <= computeReorderThreshold(s.min_reorder_level, s.warehouse_id)) {
        sum.low_stock_count += 1;
      }
    }
  }

  const warehouse_summary = Array.from(whSummaryMap.values()).map((w) => ({
    ...w,
    utilization_pct: w.capacity_units > 0 ? Math.min(100, Math.round((w.total_on_hand / w.capacity_units) * 1000) / 10) : 0
  }));

  const items = stocks.map((s) => {
    const qty_on_hand = Number(s.qty_on_hand || 0);
    const qty_reserved = Number(s.qty_reserved || 0);
    const qty_available = qty_on_hand - qty_reserved;
    const cost_price = Number(s.cost_price || 0);
    const rop = computeReorderThreshold(s.min_reorder_level, s.warehouse_id);
    return {
      ...s,
      qty_on_hand,
      qty_reserved,
      qty_available,
      cost_price,
      retail_price: Number(s.retail_price || 0),
      min_reorder_level: Number(s.min_reorder_level || 5),
      wh_rop_threshold: rop,
      stock_value: qty_on_hand * cost_price,
      stock_status: qty_available === 0 ? 'OUT' : qty_available <= rop ? 'LOW' : 'OK'
    };
  }).filter((s) => {
    if (whId && String(s.warehouse_id) !== String(whId)) return false;
    if (catId && String(s.category_id) !== String(catId)) return false;
    if (alertOnly && s.stock_status === 'OK') return false;
    if (q && !normVi(`${s.sku} ${s.product_name} ${s.warehouse_name} ${s.bin_location} ${s.category_name}`).includes(q)) return false;
    return true;
  });

  const kpi = {
    total_units: items.reduce((a, b) => a + b.qty_on_hand, 0),
    total_available: items.reduce((a, b) => a + b.qty_available, 0),
    total_valuation: items.reduce((a, b) => a + b.stock_value, 0),
    low_stock_rows: items.filter((i) => i.stock_status === 'LOW').length,
    out_of_stock_rows: items.filter((i) => i.stock_status === 'OUT').length
  };

  return sendJson(res, 200, { items, total: items.length, warehouse_summary, kpi });
}

export async function handleGetLedger(req, res, url) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['INVENTORY', 'INVENTORY_VIEW', 'PURCHASES', 'SALES'], 'xem sổ cái thẻ kho');

  const rows = await dbAll(
    `SELECT l.*, w.code AS warehouse_code, w.name AS warehouse_name,
            p.sku, p.name AS product_name, u.full_name AS created_by_name
     FROM inventory_ledger l
     JOIN warehouses w ON w.id = l.warehouse_id
     JOIN products p ON p.id = l.product_id
     LEFT JOIN users u ON u.id = l.created_by
     ORDER BY l.id DESC`
  );

  const whId = url.searchParams.get('warehouse_id');
  const prodId = url.searchParams.get('product_id');
  const txType = url.searchParams.get('tx_type') || '';
  const q = normVi(url.searchParams.get('q') || '');

  const filtered = rows.filter((r) => {
    if (whId && String(r.warehouse_id) !== String(whId)) return false;
    if (prodId && String(r.product_id) !== String(prodId)) return false;
    if (txType && r.tx_type !== txType) return false;
    if (q && !normVi(`${r.ref_code} ${r.sku} ${r.product_name} ${r.warehouse_name} ${r.note}`).includes(q)) return false;
    return true;
  });

  return sendJson(res, 200, { items: filtered.slice(0, 250), total: filtered.length });
}

export async function handleAdjustInventory(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['INVENTORY'], 'kiểm kê & điều chỉnh tồn kho');
  const body = await readJsonBody(req);

  const warehouse_id = requireNumber(body.warehouse_id, 'Kho kiểm kê', { min: 1, integer: true });
  const product_id = requireNumber(body.product_id, 'Sản phẩm', { min: 1, integer: true });
  const new_qty = requireNumber(body.new_qty_on_hand, 'Số lượng thực tế kiểm kê', { min: 0, max: 500000, integer: true });
  const bin_location = cleanStr(body.bin_location || '', 50);
  const reason = requireNonEmpty(body.reason, 'Lý do điều chỉnh kiểm kê', 3);

  const result = await dbTransaction(async (tx) => {
    const wh = await tx.get(`SELECT id, name FROM warehouses WHERE id = ?`, [warehouse_id]);
    if (!wh) throw new HttpError(400, 'Kho không tồn tại.');
    const prod = await tx.get(`SELECT id, sku, name, cost_price FROM products WHERE id = ?`, [product_id]);
    if (!prod) throw new HttpError(400, 'Sản phẩm không tồn tại.');

    const st = await tx.get(`SELECT * FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [warehouse_id, product_id]);
    const oldQty = Number(st?.qty_on_hand || 0);
    const reserved = Number(st?.qty_reserved || 0);
    if (new_qty < reserved) {
      throw new HttpError(409, `Không thể điều chỉnh tồn xuống ${new_qty} vì đang có ${reserved} sản phẩm đã giữ chỗ cho đơn hàng.`);
    }

    const delta = new_qty - oldQty;
    const now = localIsoNow();
    const ref_code = formatCode('KK');

    if (st) {
      await tx.run(
        `UPDATE warehouse_stocks SET qty_on_hand = ?, bin_location = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`,
        [new_qty, bin_location || st.bin_location, now, warehouse_id, product_id]
      );
    } else {
      await tx.run(
        `INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved, updated_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
        [warehouse_id, product_id, bin_location || 'A01-R01-B01', new_qty, now]
      );
    }

    await tx.run(
      `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
       VALUES (?, ?, 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?)`,
      [warehouse_id, product_id, ref_code, delta, new_qty, Number(prod.cost_price || 0), `Kiểm kê kho: ${reason}`, me.id, now]
    );

    return { ref_code, warehouse_id, product_id, old_qty: oldQty, new_qty, delta };
  });

  return sendJson(res, 200, { item: result, message: `Đã cập nhật tồn kho kiểm kê (${result.ref_code}): ${result.old_qty} → ${result.new_qty}.` });
}

export async function handleGetTransfers(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['INVENTORY', 'INVENTORY_VIEW'], 'xem phiếu điều chuyển liên kho');

  const rows = await dbAll(
    `SELECT st.*, wf.code AS from_warehouse_code, wf.name AS from_warehouse_name,
            wt.code AS to_warehouse_code, wt.name AS to_warehouse_name,
            u.full_name AS created_by_name
     FROM stock_transfers st
     JOIN warehouses wf ON wf.id = st.from_warehouse_id
     JOIN warehouses wt ON wt.id = st.to_warehouse_id
     JOIN users u ON u.id = st.created_by
     ORDER BY st.id DESC`
  );
  const itemsAll = await dbAll(
    `SELECT sti.*, p.sku, p.name AS product_name
     FROM stock_transfer_items sti
     JOIN products p ON p.id = sti.product_id
     ORDER BY sti.id ASC`
  );
  const byTransfer = new Map();
  for (const it of itemsAll) {
    if (!byTransfer.has(it.transfer_id)) byTransfer.set(it.transfer_id, []);
    byTransfer.get(it.transfer_id).push(it);
  }
  const items = rows.map((r) => ({
    ...r,
    items: byTransfer.get(r.id) || [],
    total_qty: (byTransfer.get(r.id) || []).reduce((s, x) => s + Number(x.qty || 0), 0)
  }));
  return sendJson(res, 200, { items, total: items.length });
}

export async function handleCreateTransfer(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['INVENTORY'], 'tạo phiếu điều chuyển liên kho');
  const body = await readJsonBody(req);

  const from_warehouse_id = requireNumber(body.from_warehouse_id, 'Kho xuất', { min: 1, integer: true });
  const to_warehouse_id = requireNumber(body.to_warehouse_id, 'Kho nhận', { min: 1, integer: true });
  if (from_warehouse_id === to_warehouse_id) {
    throw new HttpError(400, 'Kho xuất và Kho nhận phải khác nhau.');
  }
  const status = requireEnum(body.status || 'IN_TRANSIT', ['IN_TRANSIT', 'COMPLETED'], 'Trạng thái điều chuyển');
  const reason = requireNonEmpty(body.reason || 'Điều chuyển cân bằng tồn kho liên vùng', 'Lý do điều chuyển', 3);

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(400, 'Phiếu điều chuyển cần ít nhất 1 sản phẩm.');
  }

  const aggMap = new Map();
  for (let i = 0; i < body.items.length; i++) {
    const pid = requireNumber(body.items[i].product_id, `Sản phẩm dòng #${i + 1}`, { min: 1, integer: true });
    const qty = requireNumber(body.items[i].qty, `Số lượng dòng #${i + 1}`, { min: 1, max: 50000, integer: true });
    aggMap.set(pid, (aggMap.get(pid) || 0) + qty);
  }

  const transferId = await dbTransaction(async (tx) => {
    const wf = await tx.get(`SELECT * FROM warehouses WHERE id = ?`, [from_warehouse_id]);
    const wt = await tx.get(`SELECT * FROM warehouses WHERE id = ?`, [to_warehouse_id]);
    if (!wf || !wt) throw new HttpError(400, 'Kho xuất hoặc kho nhận không tồn tại.');

    const now = localIsoNow();
    const customTransferCode = cleanStr(body.transfer_code || '', 50);
    if (customTransferCode) {
      const dupTransfer = await tx.get(
        `SELECT id, transfer_code FROM stock_transfers WHERE LOWER(transfer_code) = LOWER(?)`,
        [customTransferCode]
      );
      if (dupTransfer) {
        throw buildDuplicateConflictError('Phiếu điều chuyển kho', [{
          field: 'transfer_code',
          label: 'Mã phiếu điều chuyển',
          value: customTransferCode,
          conflict_record: `phiếu ${dupTransfer.transfer_code}`
        }]);
      }
    }
    const transfer_code = customTransferCode || `DCK-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`;

    for (const [pid, qty] of aggMap.entries()) {
      const prod = await tx.get(`SELECT id, sku, name, cost_price FROM products WHERE id = ?`, [pid]);
      if (!prod) throw new HttpError(400, `Sản phẩm ID ${pid} không tồn tại.`);
      const st = await tx.get(`SELECT qty_on_hand, qty_reserved FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [from_warehouse_id, pid]);
      const avail = Number(st?.qty_on_hand || 0) - Number(st?.qty_reserved || 0);
      if (qty > avail) {
        throw new HttpError(409, `Không đủ tồn kho điều chuyển cho [${prod.sku}] ${prod.name} tại ${wf.name}: cần chuyển ${qty}, khả dụng chỉ còn ${avail}.`);
      }
    }

    const ins = await tx.run(
      `INSERT INTO stock_transfers (transfer_code, from_warehouse_id, to_warehouse_id, created_by, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [transfer_code, from_warehouse_id, to_warehouse_id, me.id, reason, status, now]
    );
    const tid = ins.lastInsertRowid;

    for (const [pid, qty] of aggMap.entries()) {
      const prod = await tx.get(`SELECT cost_price FROM products WHERE id = ?`, [pid]);
      await tx.run(`INSERT INTO stock_transfer_items (transfer_id, product_id, qty) VALUES (?, ?, ?)`, [tid, pid, qty]);

      const stFrom = await tx.get(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [from_warehouse_id, pid]);
      const balFrom = Number(stFrom.qty_on_hand) - qty;
      await tx.run(`UPDATE warehouse_stocks SET qty_on_hand = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`, [balFrom, now, from_warehouse_id, pid]);
      await tx.run(
        `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
         VALUES (?, ?, 'TRANSFER_OUT', ?, ?, ?, ?, ?, ?, ?)`,
        [from_warehouse_id, pid, transfer_code, -qty, balFrom, Number(prod.cost_price || 0), `Xuất điều chuyển sang ${wt.name}`, me.id, now]
      );

      if (status === 'COMPLETED') {
        const stTo = await tx.get(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [to_warehouse_id, pid]);
        let balTo = qty;
        if (stTo) {
          balTo = Number(stTo.qty_on_hand) + qty;
          await tx.run(`UPDATE warehouse_stocks SET qty_on_hand = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`, [balTo, now, to_warehouse_id, pid]);
        } else {
          await tx.run(`INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved, updated_at) VALUES (?, ?, 'A01-R01-B01', ?, 0, ?)`, [to_warehouse_id, pid, balTo, now]);
        }
        await tx.run(
          `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
           VALUES (?, ?, 'TRANSFER_IN', ?, ?, ?, ?, ?, ?, ?)`,
          [to_warehouse_id, pid, transfer_code, qty, balTo, Number(prod.cost_price || 0), `Nhận điều chuyển từ ${wf.name}`, me.id, now]
        );
      }
    }
    return tid;
  });

  const created = await dbGet(`SELECT * FROM stock_transfers WHERE id = ?`, [transferId]);
  return sendJson(res, 201, {
    item: created,
    message: created.status === 'IN_TRANSIT'
      ? `Đã xuất kho đi đường phiếu ${created.transfer_code}. Kho đích cần xác nhận nhận hàng để cộng tồn.`
      : `Đã hoàn tất điều chuyển liên kho ${created.transfer_code}.`
  });
}

export async function handleCompleteTransfer(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['INVENTORY'], 'xác nhận nhận hàng điều chuyển');
  const id = parseIdParam(idParam, 'Mã phiếu điều chuyển');

  const updated = await dbTransaction(async (tx) => {
    const tr = await tx.get(`SELECT * FROM stock_transfers WHERE id = ?`, [id]);
    if (!tr) throw new HttpError(404, 'Không tìm thấy phiếu điều chuyển.');
    if (tr.status === 'COMPLETED') {
      throw new HttpError(409, 'Phiếu điều chuyển này đã được xác nhận hoàn tất trước đó.');
    }
    const wf = await tx.get(`SELECT name FROM warehouses WHERE id = ?`, [tr.from_warehouse_id]);
    const items = await tx.all(`SELECT * FROM stock_transfer_items WHERE transfer_id = ?`, [id]);
    const now = localIsoNow();

    for (const it of items) {
      const prod = await tx.get(`SELECT cost_price FROM products WHERE id = ?`, [it.product_id]);
      const stTo = await tx.get(`SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`, [tr.to_warehouse_id, it.product_id]);
      let balTo = Number(it.qty);
      if (stTo) {
        balTo = Number(stTo.qty_on_hand) + Number(it.qty);
        await tx.run(`UPDATE warehouse_stocks SET qty_on_hand = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`, [balTo, now, tr.to_warehouse_id, it.product_id]);
      } else {
        await tx.run(`INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved, updated_at) VALUES (?, ?, 'A01-R01-B01', ?, 0, ?)`, [tr.to_warehouse_id, it.product_id, balTo, now]);
      }
      await tx.run(
        `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
         VALUES (?, ?, 'TRANSFER_IN', ?, ?, ?, ?, ?, ?, ?)`,
        [tr.to_warehouse_id, it.product_id, tr.transfer_code, Number(it.qty), balTo, Number(prod?.cost_price || 0), `Xác nhận nhận hàng điều chuyển từ ${wf?.name || 'kho nguồn'}`, me.id, now]
      );
    }

    await tx.run(`UPDATE stock_transfers SET status = 'COMPLETED' WHERE id = ?`, [id]);
    return tx.get(`SELECT * FROM stock_transfers WHERE id = ?`, [id]);
  });

  return sendJson(res, 200, { item: updated, message: `Kho đích đã xác nhận nhận đủ hàng cho phiếu ${updated.transfer_code}.` });
}
