import crypto from 'crypto';
import { CONFIG } from '../env.mjs';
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
  parseIdParam,
  parseDateRange,
  isDateInRange,
  defaultPaymentCategory
} from '../http/context.mjs';

export function formatPaymentRow(r) {
  const dir = r.tx_direction;
  const isIncome = dir === 'RECEIPT_FROM_CUSTOMER' || dir === 'OTHER_RECEIPT';
  return {
    ...r,
    amount: Number(r.amount || 0),
    flow_type: isIncome ? 'IN' : 'OUT',
    display_category: r.category || defaultPaymentCategory(dir),
    display_counterparty: r.counterparty_name || r.customer_name || r.supplier_name || '---',
    display_ref: r.invoice_code || r.receipt_code || 'Phiếu độc lập'
  };
}

export async function handleGetPayments(req, res, url) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SALES', 'PURCHASES', 'CUSTOMERS', 'SUPPLIERS'], 'xem sổ quỹ thu chi');

  const range = parseDateRange(url);
  const dir = cleanStr(url.searchParams.get('tx_direction') || '', 40);
  const methodFilter = cleanStr(url.searchParams.get('payment_method') || '', 40);
  const q = normVi(cleanStr(url.searchParams.get('q') || '', 120));

  const rows = await dbAll(
    `SELECT pt.*, c.name AS customer_name, c.code AS customer_code,
            s.name AS supplier_name, s.code AS supplier_code,
            si.invoice_code, pr.receipt_code, u.full_name AS created_by_name
     FROM payment_transactions pt
     LEFT JOIN customers c ON c.id = pt.customer_id
     LEFT JOIN suppliers s ON s.id = pt.supplier_id
     LEFT JOIN sales_invoices si ON si.id = pt.invoice_id
     LEFT JOIN purchase_receipts pr ON pr.id = pt.receipt_id
     LEFT JOIN users u ON u.id = pt.created_by
     ORDER BY pt.id DESC`
  );

  const normalized = rows.map(formatPaymentRow);

  const periodMatched = normalized.filter((r) => {
    if (!isDateInRange(r.created_at, range)) return false;
    if (methodFilter && r.payment_method !== methodFilter) return false;
    if (q) {
      const hay = normVi(
        `${r.payment_code} ${r.display_counterparty} ${r.display_category} ${r.invoice_code || ''} ${r.receipt_code || ''} ${r.note || ''}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const by_method = {
    CASH: { in: 0, out: 0 },
    BANK_TRANSFER: { in: 0, out: 0 },
    CARD: { in: 0, out: 0 }
  };
  let total_in = 0;
  let total_out = 0;
  let receipt_count = 0;
  let expense_count = 0;

  for (const r of periodMatched) {
    const mKey = by_method[r.payment_method] ? r.payment_method : 'BANK_TRANSFER';
    if (r.flow_type === 'IN') {
      total_in += r.amount;
      receipt_count += 1;
      by_method[mKey].in += r.amount;
    } else {
      total_out += r.amount;
      expense_count += 1;
      by_method[mKey].out += r.amount;
    }
  }

  const items = periodMatched.filter((r) => {
    if (!dir) return true;
    if (dir === 'IN') return r.flow_type === 'IN';
    if (dir === 'OUT') return r.flow_type === 'OUT';
    return r.tx_direction === dir;
  });

  return sendJson(res, 200, {
    items,
    total: items.length,
    period: range.period,
    from: range.from,
    to: range.to,
    summary: {
      total_in,
      total_out,
      net_cashflow: total_in - total_out,
      receipt_count,
      expense_count,
      by_method
    }
  });
}

export async function handleGetPaymentDetail(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SALES', 'PURCHASES', 'CUSTOMERS', 'SUPPLIERS'], 'xem chi tiết phiếu thu chi');
  const id = parseIdParam(idParam, 'Mã chứng từ thu chi');

  const row = await dbGet(
    `SELECT pt.*,
            c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone,
            c.address AS customer_address, c.tax_code AS customer_tax_code,
            s.code AS supplier_code, s.name AS supplier_name, s.phone AS supplier_phone,
            s.address AS supplier_address, s.tax_code AS supplier_tax_code,
            si.invoice_code, si.total_amount AS invoice_total, si.debt_amount AS invoice_debt,
            pr.receipt_code, pr.total_amount AS receipt_total, pr.debt_amount AS receipt_debt,
            u.full_name AS created_by_name
     FROM payment_transactions pt
     LEFT JOIN customers c ON c.id = pt.customer_id
     LEFT JOIN suppliers s ON s.id = pt.supplier_id
     LEFT JOIN sales_invoices si ON si.id = pt.invoice_id
     LEFT JOIN purchase_receipts pr ON pr.id = pt.receipt_id
     LEFT JOIN users u ON u.id = pt.created_by
     WHERE pt.id = ?`,
    [id]
  );
  if (!row) throw new HttpError(404, 'Không tìm thấy phiếu thu / phiếu chi.');
  return sendJson(res, 200, { item: formatPaymentRow(row) });
}

export async function handleCreatePayment(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  const body = await readJsonBody(req);

  const tx_direction = requireEnum(
    body.tx_direction,
    ['RECEIPT_FROM_CUSTOMER', 'OTHER_RECEIPT', 'PAYMENT_TO_SUPPLIER', 'OPERATING_EXPENSE'],
    'Loại giao dịch'
  );
  const amount = requireNumber(body.amount, 'Số tiền thanh toán', { min: 1 });
  const payment_method = requireEnum(body.payment_method || 'BANK_TRANSFER', ['BANK_TRANSFER', 'CASH', 'CARD'], 'Phương thức thanh toán');
  const rawCategory = cleanStr(body.category, 100);
  const rawCounterparty = cleanStr(body.counterparty_name, 250);
  const rawNote = cleanStr(body.note, 500);

  if (tx_direction === 'RECEIPT_FROM_CUSTOMER') {
    requirePermission(me, ['SALES', 'CUSTOMERS'], 'thu hồi công nợ khách hàng');
  } else if (tx_direction === 'PAYMENT_TO_SUPPLIER') {
    requirePermission(me, ['PURCHASES', 'SUPPLIERS'], 'thanh toán công nợ nhà cung cấp');
  } else if (tx_direction === 'OTHER_RECEIPT') {
    requirePermission(me, ['SALES', 'PURCHASES', 'CUSTOMERS'], 'lập phiếu thu khác');
  } else {
    requirePermission(me, ['PURCHASES', 'SALES'], 'lập phiếu chi vận hành');
  }

  const created = await dbTransaction(async (tx) => {
    const now = localIsoNow();
    if (tx_direction === 'RECEIPT_FROM_CUSTOMER') {
      const customer_id = requireNumber(body.customer_id, 'Khách hàng', { min: 1, integer: true });
      const invoice_id = body.invoice_id ? requireNumber(body.invoice_id, 'Hóa đơn', { min: 1, integer: true }) : null;
      const cust = await tx.get(`SELECT * FROM customers WHERE id = ?`, [customer_id]);
      if (!cust) throw new HttpError(404, 'Không tìm thấy khách hàng.');
      if (amount > Number(cust.receivable_debt || 0)) {
        throw new HttpError(400, `Số tiền thu (${amount.toLocaleString('vi-VN')}đ) vượt công nợ phải thu hiện tại (${Number(cust.receivable_debt).toLocaleString('vi-VN')}đ).`);
      }

      if (invoice_id) {
        const inv = await tx.get(`SELECT * FROM sales_invoices WHERE id = ? AND customer_id = ?`, [invoice_id, customer_id]);
        if (!inv) throw new HttpError(404, 'Không tìm thấy hóa đơn của khách hàng này.');
        if (amount > Number(inv.debt_amount || 0)) {
          throw new HttpError(400, `Số tiền thu vượt số dư nợ còn lại của hóa đơn ${inv.invoice_code}.`);
        }
        const newPaid = Number(inv.paid_amount) + amount;
        const newDebt = Number(inv.debt_amount) - amount;
        const newStatus = newDebt <= 0 ? 'PAID' : 'PARTIAL';
        await tx.run(`UPDATE sales_invoices SET paid_amount = ?, debt_amount = ?, payment_status = ? WHERE id = ?`, [newPaid, Math.max(0, newDebt), newStatus, invoice_id]);
      } else {
        let rem = amount;
        const unpaid = await tx.all(`SELECT id, paid_amount, debt_amount FROM sales_invoices WHERE customer_id = ? AND debt_amount > 0 ORDER BY id ASC`, [customer_id]);
        for (const inv of unpaid) {
          if (rem <= 0) break;
          const payHere = Math.min(rem, Number(inv.debt_amount));
          const newDebt = Number(inv.debt_amount) - payHere;
          await tx.run(`UPDATE sales_invoices SET paid_amount = ?, debt_amount = ?, payment_status = ? WHERE id = ?`, [Number(inv.paid_amount) + payHere, newDebt, newDebt <= 0 ? 'PAID' : 'PARTIAL', inv.id]);
          rem -= payHere;
        }
      }

      await tx.run(`UPDATE customers SET receivable_debt = receivable_debt - ? WHERE id = ?`, [amount, customer_id]);
      const pcode = formatCode('PT');
      const category = rawCategory || 'Thu công nợ / Bán hàng';
      const counterparty = rawCounterparty || cust.name;
      const ins = await tx.run(
        `INSERT INTO payment_transactions (payment_code, tx_direction, category, counterparty_name, customer_id, invoice_id, amount, payment_method, note, created_by, created_at)
         VALUES (?, 'RECEIPT_FROM_CUSTOMER', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [pcode, category, counterparty, customer_id, invoice_id, amount, payment_method, rawNote || `Thu hồi công nợ khách hàng ${cust.name}`, me.id, now]
      );
      return tx.get(`SELECT * FROM payment_transactions WHERE id = ?`, [ins.lastInsertRowid]);
    }

    if (tx_direction === 'PAYMENT_TO_SUPPLIER') {
      const supplier_id = requireNumber(body.supplier_id, 'Nhà cung cấp', { min: 1, integer: true });
      const receipt_id = body.receipt_id ? requireNumber(body.receipt_id, 'Phiếu nhập', { min: 1, integer: true }) : null;
      const sup = await tx.get(`SELECT * FROM suppliers WHERE id = ?`, [supplier_id]);
      if (!sup) throw new HttpError(404, 'Không tìm thấy nhà cung cấp.');
      if (amount > Number(sup.payable_debt || 0)) {
        throw new HttpError(400, `Số tiền chi (${amount.toLocaleString('vi-VN')}đ) vượt công nợ phải trả hiện tại (${Number(sup.payable_debt).toLocaleString('vi-VN')}đ).`);
      }

      if (receipt_id) {
        const pr = await tx.get(`SELECT * FROM purchase_receipts WHERE id = ? AND supplier_id = ?`, [receipt_id, supplier_id]);
        if (!pr) throw new HttpError(404, 'Không tìm thấy phiếu nhập của nhà cung cấp này.');
        if (amount > Number(pr.debt_amount || 0)) {
          throw new HttpError(400, `Số tiền chi vượt công nợ còn lại của phiếu nhập ${pr.receipt_code}.`);
        }
        const newPaid = Number(pr.paid_amount) + amount;
        const newDebt = Number(pr.debt_amount) - amount;
        await tx.run(`UPDATE purchase_receipts SET paid_amount = ?, debt_amount = ?, payment_status = ? WHERE id = ?`, [newPaid, Math.max(0, newDebt), newDebt <= 0 ? 'PAID' : 'PARTIAL', receipt_id]);
      } else {
        let rem = amount;
        const unpaid = await tx.all(`SELECT id, paid_amount, debt_amount FROM purchase_receipts WHERE supplier_id = ? AND debt_amount > 0 ORDER BY id ASC`, [supplier_id]);
        for (const pr of unpaid) {
          if (rem <= 0) break;
          const payHere = Math.min(rem, Number(pr.debt_amount));
          const newDebt = Number(pr.debt_amount) - payHere;
          await tx.run(`UPDATE purchase_receipts SET paid_amount = ?, debt_amount = ?, payment_status = ? WHERE id = ?`, [Number(pr.paid_amount) + payHere, newDebt, newDebt <= 0 ? 'PAID' : 'PARTIAL', pr.id]);
          rem -= payHere;
        }
      }

      await tx.run(`UPDATE suppliers SET payable_debt = payable_debt - ? WHERE id = ?`, [amount, supplier_id]);
      const pcode = formatCode('PC');
      const category = rawCategory || 'Thanh toán công nợ NCC';
      const counterparty = rawCounterparty || sup.name;
      const ins = await tx.run(
        `INSERT INTO payment_transactions (payment_code, tx_direction, category, counterparty_name, supplier_id, receipt_id, amount, payment_method, note, created_by, created_at)
         VALUES (?, 'PAYMENT_TO_SUPPLIER', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [pcode, category, counterparty, supplier_id, receipt_id, amount, payment_method, rawNote || `Thanh toán công nợ NCC ${sup.name}`, me.id, now]
      );
      return tx.get(`SELECT * FROM payment_transactions WHERE id = ?`, [ins.lastInsertRowid]);
    }

    const isOtherReceipt = tx_direction === 'OTHER_RECEIPT';
    const counterparty = requireNonEmpty(
      rawCounterparty,
      isOtherReceipt ? 'Người nộp tiền / Đơn vị nộp' : 'Người nhận tiền / Đơn vị nhận',
      2
    );
    const category = requireNonEmpty(
      rawCategory,
      isOtherReceipt ? 'Hạng mục thu' : 'Hạng mục chi',
      2
    );
    const note = requireNonEmpty(
      rawNote,
      isOtherReceipt ? 'Nội dung / Lý do thu' : 'Nội dung / Lý do chi',
      3
    );
    const pcode = formatCode(isOtherReceipt ? 'PT' : 'PC');
    const ins = await tx.run(
      `INSERT INTO payment_transactions (payment_code, tx_direction, category, counterparty_name, amount, payment_method, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [pcode, tx_direction, category, counterparty, amount, payment_method, note, me.id, now]
    );
    return tx.get(`SELECT * FROM payment_transactions WHERE id = ?`, [ins.lastInsertRowid]);
  });

  const normalized = formatPaymentRow(created);
  return sendJson(res, 201, { item: normalized, message: `Đã ghi nhận chứng từ ${normalized.payment_code} (${normalized.amount.toLocaleString('vi-VN')}đ) vào Sổ quỹ.` });
}

function verifySepayApiKey(req) {
  const configuredKey = CONFIG.SEPAY?.apiKey || '';
  if (!configuredKey) {
    throw new HttpError(503, 'Chưa cấu hình SEPAY_API_KEY trên máy chủ.');
  }
  const auth = String(req.headers.authorization || '').trim();
  const m = auth.match(/^Apikey\s+(.+)$/i);
  if (!m) return false;
  const provided = Buffer.from(m[1].trim(), 'utf8');
  const expected = Buffer.from(configuredKey, 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

function extractOrderCodeCandidates(body) {
  const sources = [body?.code, body?.content, body?.description];
  const seen = new Set();
  const out = [];

  const pushCandidate = (canonical, compact) => {
    const cleanCompact = String(compact || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanCompact || seen.has(cleanCompact)) return;
    seen.add(cleanCompact);
    out.push({ canonical: String(canonical || cleanCompact).toUpperCase(), compact: cleanCompact });
  };

  sources.forEach((raw, idx) => {
    const str = cleanStr(raw || '', 1000);
    if (!str) return;

    for (const m of str.matchAll(/SKY[\s\-_]?(\d{4,6})(?=$|[^0-9])/gi)) {
      const digits = m[1];
      pushCandidate(`SKY-${digits}`, `SKY${digits}`);
    }

    for (const m of str.matchAll(/\b(HD|WEB|POS|B2B)[\s\-_]?(\d{4})[\s\-_]?(\d{4})\b/gi)) {
      const p = m[1].toUpperCase();
      pushCandidate(`${p}-${m[2]}-${m[3]}`, `${p}${m[2]}${m[3]}`);
    }

    if (idx === 0 && str.length >= 4 && /^[A-Z0-9\-]+$/i.test(str)) {
      pushCandidate(str.toUpperCase(), str.toUpperCase().replace(/[^A-Z0-9]/g, ''));
    }
  });

  return out;
}

export async function handleSepayWebhook(req, res) {
  if (!verifySepayApiKey(req)) {
    return sendJson(res, 401, { success: false, error: 'Invalid SePay API key' });
  }

  const body = await readJsonBody(req);
  const sepayId = body?.id;
  const gateway = cleanStr(body?.gateway || 'MBBank', 60);
  const transactionDate = cleanStr(body?.transactionDate || '', 60);
  const accountNumber = String(body?.accountNumber || '').replace(/\s+/g, '');
  const content = cleanStr(body?.content || '', 1000);
  const transferType = String(body?.transferType || '').trim().toLowerCase();
  const transferAmount = Math.round(Number(body?.transferAmount || 0));
  const referenceCode = cleanStr(body?.referenceCode || '', 100);

  if (transferType !== 'in') {
    return sendJson(res, 200, { success: true, ignored: true, reason: 'not_incoming_transfer' });
  }
  if (CONFIG.SEPAY?.accountNumber && accountNumber && accountNumber !== CONFIG.SEPAY.accountNumber) {
    return sendJson(res, 200, { success: true, ignored: true, reason: 'account_mismatch' });
  }
  if (!Number.isFinite(transferAmount) || transferAmount <= 0) {
    return sendJson(res, 200, { success: true, ignored: true, reason: 'invalid_amount' });
  }

  const candidates = extractOrderCodeCandidates(body);
  if (!candidates.length) {
    return sendJson(res, 200, { success: true, ignored: true, reason: 'no_order_code' });
  }

  let externalRef;
  if (sepayId !== undefined && sepayId !== null && String(sepayId).trim() !== '') {
    externalRef = `SEPAY:${String(sepayId).trim()}`;
  } else if (referenceCode) {
    externalRef = `SEPAY_REF:${referenceCode}`;
  } else {
    externalRef = `SEPAY_HASH:${crypto
      .createHash('sha256')
      .update(`${transactionDate}|${accountNumber}|${transferAmount}|${content}`)
      .digest('hex')
      .slice(0, 24)}`;
  }

  let result;
  try {
    result = await dbTransaction(async (tx) => {
      const existing = await tx.get(
        `SELECT id, payment_code, invoice_id FROM payment_transactions WHERE external_ref = ?`,
        [externalRef]
      );
      if (existing) {
        return { duplicate: true, payment_code: existing.payment_code };
      }

      let inv = null;
      for (const cand of candidates) {
        inv = await tx.get(
          `SELECT * FROM sales_invoices WHERE LOWER(invoice_code) = LOWER(?) OR REPLACE(UPPER(invoice_code), '-', '') = UPPER(?)`,
          [cand.canonical, cand.compact]
        );
        if (inv) break;
      }

      if (!inv) {
        return { ignored: true, reason: 'order_not_found', extracted_code: candidates[0].canonical };
      }

      const currentDebt = Number(inv.debt_amount || 0);
      const currentPaid = Number(inv.paid_amount || 0);
      const totalAmount = Number(inv.total_amount || 0);

      if (currentDebt <= 0 || inv.payment_status === 'PAID') {
        return {
          already_paid: true,
          invoice_code: inv.invoice_code,
          payment_status: 'PAID',
          paid_amount: currentPaid,
          debt_amount: 0,
          total_amount: totalAmount
        };
      }

      const appliedAmount = Math.min(transferAmount, currentDebt);
      const overpaidAmount = Math.max(0, transferAmount - currentDebt);
      const newPaid = currentPaid + appliedAmount;
      const newDebt = Math.max(0, currentDebt - appliedAmount);
      const newStatus = newDebt <= 0 ? 'PAID' : 'PARTIAL';
      const now = localIsoNow();

      await tx.run(
        `UPDATE sales_invoices SET paid_amount = ?, debt_amount = ?, payment_status = ? WHERE id = ?`,
        [newPaid, newDebt, newStatus, inv.id]
      );

      await tx.run(
        `UPDATE customers
         SET receivable_debt = CASE WHEN receivable_debt >= ? THEN receivable_debt - ? ELSE 0 END
         WHERE id = ?`,
        [appliedAmount, appliedAmount, inv.customer_id]
      );

      const cust = await tx.get(`SELECT name FROM customers WHERE id = ?`, [inv.customer_id]);
      const sysUser = await tx.get(`SELECT id FROM users ORDER BY id ASC`);
      const pcode = formatCode('PT');
      const overpaidNote = overpaidAmount > 0 ? ` (Khách chuyển dư ${overpaidAmount.toLocaleString('vi-VN')}đ)` : '';
      const note = `[SePay ${gateway}] Tự động xác nhận đơn ${inv.invoice_code} — Ref: ${referenceCode || sepayId || 'N/A'} — ND: ${content}${overpaidNote}`;

      await tx.run(
        `INSERT INTO payment_transactions
          (payment_code, tx_direction, category, counterparty_name, customer_id, invoice_id, amount, payment_method, note, external_ref, created_by, created_at)
         VALUES (?, 'RECEIPT_FROM_CUSTOMER', ?, ?, ?, ?, ?, 'BANK_TRANSFER', ?, ?, ?, ?)`,
        [
          pcode,
          'Thu chuyển khoản tự động (SePay)',
          cust?.name || 'Khách hàng Storefront',
          inv.customer_id,
          inv.id,
          appliedAmount,
          note,
          externalRef,
          sysUser?.id ?? null,
          now
        ]
      );

      return {
        settled: true,
        invoice_code: inv.invoice_code,
        payment_status: newStatus,
        paid_amount: newPaid,
        debt_amount: newDebt,
        total_amount: totalAmount,
        applied_amount: appliedAmount,
        overpaid_amount: overpaidAmount,
        payment_code: pcode
      };
    });
  } catch (err) {
    if (err instanceof HttpError && err.status === 409) {
      const dup = await dbGet(`SELECT payment_code FROM payment_transactions WHERE external_ref = ?`, [externalRef]);
      if (dup) {
        return sendJson(res, 200, { success: true, duplicate: true, payment_code: dup.payment_code });
      }
    }
    throw err;
  }

  if (result?.settled) {
    console.log(`[SEPAY] Confirmed payment ${result.payment_code} for ${result.invoice_code}: +${result.applied_amount} (${result.payment_status})`);
  }

  return sendJson(res, 200, { success: true, ...result });
}
