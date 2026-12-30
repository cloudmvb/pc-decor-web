import { normVi } from '../validators.mjs';
import { defaultPaymentCategory, isDateInRange, parseDbDate } from '../http/context.mjs';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Computes the effective low-stock reorder threshold (ROP).
 * Per-warehouse scope halves the global threshold with a floor of 2 units.
 */
export function computeReorderThreshold(minReorderLevel, whId = null) {
  const base = Number(minReorderLevel || 5);
  return whId ? Math.max(2, Math.ceil(base / 2)) : base;
}

/**
 * Computes the immediately preceding contiguous date range for period-over-period comparison.
 * Returns null for unbounded 'all' history or open-ended start-less ranges.
 */
export function computePreviousDateRange(range) {
  if (!range || range.period === 'all' || !range.startDate) return null;
  const now = new Date();
  const start = range.startDate;
  const end = range.endDate || new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const spanDays = Math.max(1, Math.round((end.getTime() - start.getTime() + 1) / MS_PER_DAY));
  const prevEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1, 23, 59, 59, 999);
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() - (spanDays - 1), 0, 0, 0, 0);
  return {
    period: 'previous',
    from: '',
    to: '',
    startDate: prevStart,
    endDate: prevEnd
  };
}

/**
 * Percentage change vs previous baseline; null when no meaningful prior baseline exists.
 */
export function computeDeltaPct(current, previous) {
  if (previous === null || previous === undefined) return null;
  const prevNum = Number(previous);
  if (!Number.isFinite(prevNum) || prevNum === 0) return null;
  const curNum = Number(current || 0);
  return Math.round(((curNum - prevNum) / Math.abs(prevNum)) * 1000) / 10;
}

function getPaymentWarehouseId(p) {
  if (p.invoice_warehouse_id !== undefined && p.invoice_warehouse_id !== null) {
    return Number(p.invoice_warehouse_id);
  }
  if (p.receipt_warehouse_id !== undefined && p.receipt_warehouse_id !== null) {
    return Number(p.receipt_warehouse_id);
  }
  return null;
}

function summarizeCashflow(payments, range, whId) {
  let cash_in_period = 0;
  let cash_out_period = 0;
  let operating_expense_period = 0;

  for (const pt of payments) {
    if (!isDateInRange(pt.created_at, range)) continue;
    if (whId) {
      const refWh = getPaymentWarehouseId(pt);
      if (refWh === null || refWh !== Number(whId)) continue;
    }
    const amt = Number(pt.amount || 0);
    if (pt.tx_direction === 'RECEIPT_FROM_CUSTOMER' || pt.tx_direction === 'OTHER_RECEIPT') {
      cash_in_period += amt;
    } else {
      cash_out_period += amt;
      if (pt.tx_direction === 'OPERATING_EXPENSE') operating_expense_period += amt;
    }
  }

  return {
    cash_in_period,
    cash_out_period,
    net_cashflow_period: cash_in_period - cash_out_period,
    operating_expense_period
  };
}

function filterSalesInWindow(sales, saleItems, range, whId) {
  const matchRow = (row) => {
    if (whId && Number(row.warehouse_id) !== Number(whId)) return false;
    return isDateInRange(row.created_at, range);
  };
  return {
    fSales: sales.filter(matchRow),
    fSaleItems: saleItems.filter(matchRow)
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDayMonth(d) {
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
}

function formatYmd(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function buildCogsByInvoiceMap(saleItems, whId = null) {
  const map = new Map();
  for (const it of saleItems) {
    if (whId && Number(it.warehouse_id) !== Number(whId)) continue;
    const cur = map.get(it.invoice_id) || 0;
    map.set(it.invoice_id, cur + Number(it.qty || 0) * Number(it.unit_cost_snapshot || 0));
  }
  return map;
}

/**
 * Pure Larkspur-inspired Period-over-Period comparison builder (dual polyline overlays).
 * Returns { gross_volume, net_profit, new_customers } for aligned current vs prior intervals.
 */
export function computePeriodComparisonSeries({
  sales = [],
  saleItems = [],
  customers = [],
  range,
  whId = null
}) {
  const scopedSales = whId ? sales.filter((s) => Number(s.warehouse_id) === Number(whId)) : sales;
  const cogsByInv = buildCogsByInvoiceMap(saleItems, whId);

  let currStart;
  let currEnd;
  let prevStart;
  let prevEnd;
  let isFallbackWindow = false;

  if (range && range.startDate) {
    currStart = startOfDay(range.startDate);
    currEnd = range.endDate ? endOfDay(range.endDate) : endOfDay(new Date());
    const prevRange = computePreviousDateRange({ ...range, startDate: currStart, endDate: currEnd });
    prevStart = prevRange.startDate;
    prevEnd = prevRange.endDate;
  } else {
    isFallbackWindow = true;
    let latest = null;
    for (const s of scopedSales) {
      const d = parseDbDate(s.created_at);
      if (d && (!latest || d > latest)) latest = d;
    }
    const anchor = latest || new Date();
    currEnd = endOfDay(anchor);
    currStart = new Date(currEnd.getFullYear(), currEnd.getMonth(), currEnd.getDate() - 29, 0, 0, 0, 0);
    const prevRange = computePreviousDateRange({ period: '30days', startDate: currStart, endDate: currEnd });
    prevStart = prevRange.startDate;
    prevEnd = prevRange.endDate;
  }

  const totalDays = Math.max(1, Math.round((currEnd.getTime() - currStart.getTime() + 1) / MS_PER_DAY));
  const isHourly = totalDays <= 1;
  const bucketCount = isHourly ? 12 : Math.min(14, totalDays);
  const currSpanMs = Math.max(1, currEnd.getTime() - currStart.getTime() + 1);
  const prevSpanMs = Math.max(1, prevEnd.getTime() - prevStart.getTime() + 1);

  const labelsCurr = [];
  const labelsPrev = [];
  for (let i = 0; i < bucketCount; i++) {
    if (isHourly) {
      labelsCurr.push(`${pad2(i * 2)}:00`);
      labelsPrev.push(`${pad2(i * 2)}:00`);
    } else {
      const cDt = new Date(currStart.getTime() + (i / bucketCount) * currSpanMs);
      const pDt = new Date(prevStart.getTime() + (i / bucketCount) * prevSpanMs);
      labelsCurr.push(formatDayMonth(cDt));
      labelsPrev.push(formatDayMonth(pDt));
    }
  }

  const currRevBuckets = new Array(bucketCount).fill(0);
  const prevRevBuckets = new Array(bucketCount).fill(0);
  const currGpBuckets = new Array(bucketCount).fill(0);
  const prevGpBuckets = new Array(bucketCount).fill(0);
  const currCustBuckets = new Array(bucketCount).fill(0);
  const prevCustBuckets = new Array(bucketCount).fill(0);

  const idxFor = (dt, winStart, spanMs) => {
    const t = dt.getTime();
    const s = winStart.getTime();
    if (t < s || t >= s + spanMs) return -1;
    return Math.min(bucketCount - 1, Math.max(0, Math.floor(((t - s) / spanMs) * bucketCount)));
  };

  for (const s of scopedSales) {
    const dt = parseDbDate(s.created_at);
    if (!dt) continue;
    const rev = Number(s.total_amount || 0);
    const gp = rev - (cogsByInv.get(s.id) || 0);
    const ci = idxFor(dt, currStart, currSpanMs);
    if (ci >= 0) {
      currRevBuckets[ci] += rev;
      currGpBuckets[ci] += gp;
    } else {
      const pi = idxFor(dt, prevStart, prevSpanMs);
      if (pi >= 0) {
        prevRevBuckets[pi] += rev;
        prevGpBuckets[pi] += gp;
      }
    }
  }

  // First-time customers: prefer explicit customers.created_at; if missing, infer first invoice date
  const customerActiveWh = new Set(
    scopedSales.map((s) => s.customer_id).filter((id) => id !== null && id !== undefined)
  );
  const firstOrderByCust = new Map();
  for (const s of scopedSales) {
    if (s.customer_id === null || s.customer_id === undefined) continue;
    const dt = parseDbDate(s.created_at);
    if (!dt) continue;
    const prevDt = firstOrderByCust.get(s.customer_id);
    if (!prevDt || dt < prevDt) firstOrderByCust.set(s.customer_id, dt);
  }

  let usedExplicitCustomers = false;
  for (const c of customers) {
    if (whId && !customerActiveWh.has(c.id)) continue;
    const dt = parseDbDate(c.created_at);
    if (!dt) continue;
    usedExplicitCustomers = true;
    const ci = idxFor(dt, currStart, currSpanMs);
    if (ci >= 0) currCustBuckets[ci] += 1;
    else {
      const pi = idxFor(dt, prevStart, prevSpanMs);
      if (pi >= 0) prevCustBuckets[pi] += 1;
    }
  }
  if (!usedExplicitCustomers) {
    for (const dt of firstOrderByCust.values()) {
      const ci = idxFor(dt, currStart, currSpanMs);
      if (ci >= 0) currCustBuckets[ci] += 1;
      else {
        const pi = idxFor(dt, prevStart, prevSpanMs);
        if (pi >= 0) prevCustBuckets[pi] += 1;
      }
    }
  }

  const startLabel = isHourly ? '00:00' : formatDayMonth(currStart);
  const endLabel = isHourly ? '23:00' : formatDayMonth(currEnd);
  const currentLabel = isFallbackWindow ? '30 ngày gần nhất' : (isHourly ? 'Hôm nay' : 'Kỳ hiện tại');
  const previousLabel = isFallbackWindow ? '30 ngày trước' : 'Kỳ liền trước';

  const makeSeries = (key, currArr, prevArr) => {
    const current_total = currArr.reduce((a, b) => a + b, 0);
    const previous_total = prevArr.reduce((a, b) => a + b, 0);
    const points = currArr.map((val, idx) => ({
      label: labelsCurr[idx],
      prev_label: labelsPrev[idx],
      current: val,
      previous: prevArr[idx]
    }));
    const allVals = [...currArr, ...prevArr];
    return {
      key,
      is_fallback_window: isFallbackWindow,
      current_label: currentLabel,
      previous_label: previousLabel,
      current_total,
      previous_total,
      delta_pct: computeDeltaPct(current_total, previous_total),
      max_value: Math.max(0, ...allVals),
      min_value: Math.min(0, ...allVals),
      start_label: startLabel,
      end_label: endLabel,
      points
    };
  };

  return {
    gross_volume: makeSeries('gross_volume', currRevBuckets, prevRevBuckets),
    net_profit: makeSeries('net_profit', currGpBuckets, prevGpBuckets),
    new_customers: makeSeries('new_customers', currCustBuckets, prevCustBuckets)
  };
}

/**
 * Pure Larkspur-inspired Balance Split & 7-Day Cashflow Activity builder.
 */
export function computeBalance7dOverview({
  payments = [],
  sales = [],
  transfers = [],
  inTransitItems = [],
  range,
  whId = null
}) {
  const scopedPayments = whId
    ? payments.filter((pt) => getPaymentWarehouseId(pt) === Number(whId))
    : payments;

  const endBoundary = range?.endDate ? endOfDay(range.endDate) : null;
  let available_balance = 0;
  let latestPayDt = null;
  for (const pt of scopedPayments) {
    const dt = parseDbDate(pt.created_at);
    if (dt && (!latestPayDt || dt > latestPayDt)) latestPayDt = dt;
    if (endBoundary && dt && dt > endBoundary) continue;
    const amt = Number(pt.amount || 0);
    if (pt.tx_direction === 'RECEIPT_FROM_CUSTOMER' || pt.tx_direction === 'OTHER_RECEIPT') {
      available_balance += amt;
    } else {
      available_balance -= amt;
    }
  }

  let in_transit_transfer_valuation = 0;
  if (inTransitItems.length) {
    for (const it of inTransitItems) {
      if (whId && Number(it.from_warehouse_id) !== Number(whId) && Number(it.to_warehouse_id) !== Number(whId)) continue;
      in_transit_transfer_valuation += Number(it.qty || 0) * Number(it.cost_price || 0);
    }
  } else {
    in_transit_transfer_valuation = transfers
      .filter((t) => t.status === 'IN_TRANSIT' && (!whId || Number(t.from_warehouse_id) === Number(whId) || Number(t.to_warehouse_id) === Number(whId)))
      .reduce((sum, t) => sum + Number(t.valuation || 0), 0);
  }

  const pending_receivables_period = sales
    .filter((s) => (!whId || Number(s.warehouse_id) === Number(whId)) && isDateInRange(s.created_at, range))
    .reduce((sum, s) => sum + Number(s.debt_amount || 0), 0);

  const in_transit_amount = in_transit_transfer_valuation + pending_receivables_period;

  const anchorEnd = range?.endDate ? startOfDay(range.endDate) : startOfDay(latestPayDt || new Date());
  const days = [];
  const dayIndexByYmd = new Map();
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(anchorEnd.getFullYear(), anchorEnd.getMonth(), anchorEnd.getDate() - offset);
    const ymd = formatYmd(d);
    const rec = {
      date: ymd,
      day_label: String(d.getDate()),
      short_date: formatDayMonth(d),
      cash_in: 0,
      cash_out: 0,
      net: 0,
      volume: 0,
      height_pct: 8,
      is_highlight: false
    };
    dayIndexByYmd.set(ymd, days.length);
    days.push(rec);
  }

  for (const pt of scopedPayments) {
    const dt = parseDbDate(pt.created_at);
    if (!dt) continue;
    const idx = dayIndexByYmd.get(formatYmd(dt));
    if (idx === undefined) continue;
    const amt = Number(pt.amount || 0);
    if (pt.tx_direction === 'RECEIPT_FROM_CUSTOMER' || pt.tx_direction === 'OTHER_RECEIPT') {
      days[idx].cash_in += amt;
    } else {
      days[idx].cash_out += amt;
    }
  }

  let maxVol = 0;
  let peakIdx = days.length - 1;
  days.forEach((d, idx) => {
    d.net = d.cash_in - d.cash_out;
    d.volume = d.cash_in + d.cash_out;
    if (d.volume >= maxVol && d.volume > 0) {
      maxVol = d.volume;
      peakIdx = idx;
    }
  });
  days.forEach((d, idx) => {
    d.height_pct = maxVol > 0 && d.volume > 0
      ? Math.max(12, Math.round((d.volume / maxVol) * 100))
      : 8;
    d.is_highlight = idx === peakIdx;
  });

  return {
    available_balance,
    in_transit_amount,
    in_transit_transfer_valuation,
    pending_receivables_period,
    daily_bars_7d: days
  };
}

/**
 * Pure Recent Payments, Unpaid/Overdue Alerts & Top Customers feed builder.
 */
export function computeRecentActivityFeeds({ payments = [], sales = [], range, whId = null }) {
  const recent_payments = payments
    .filter((pt) => {
      if (whId && getPaymentWarehouseId(pt) !== Number(whId)) return false;
      return isDateInRange(pt.created_at, range);
    })
    .map((pt) => {
      const isIn = pt.tx_direction === 'RECEIPT_FROM_CUSTOMER' || pt.tx_direction === 'OTHER_RECEIPT';
      return {
        id: pt.id,
        payment_code: pt.payment_code || `PT-${pt.id}`,
        tx_direction: pt.tx_direction,
        flow_type: isIn ? 'IN' : 'OUT',
        category: pt.category || defaultPaymentCategory(pt.tx_direction),
        payment_method: pt.payment_method || 'BANK_TRANSFER',
        counterparty: pt.counterparty_name || pt.customer_name || pt.supplier_name || 'Giao dịch sổ quỹ',
        ref_code: pt.invoice_code || pt.receipt_code || pt.payment_code || '',
        amount: Number(pt.amount || 0),
        created_at: pt.created_at || '',
        status_label: isIn ? 'Đã thu' : 'Đã chi',
        status_cls: isIn ? 'ok' : 'pending'
      };
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || (Number(b.id || 0) - Number(a.id || 0)))
    .slice(0, 6);

  const scopedSales = sales.filter((s) => (!whId || Number(s.warehouse_id) === Number(whId)) && isDateInRange(s.created_at, range));

  const allUnpaid = scopedSales
    .filter((s) => Number(s.debt_amount || 0) > 0 || s.payment_status === 'UNPAID' || s.payment_status === 'PARTIAL')
    .map((s) => ({
      id: s.id,
      invoice_code: s.invoice_code || `HD-${s.id}`,
      customer_id: s.customer_id || null,
      customer_name: s.customer_name || s.customer_code || 'Khách hàng',
      customer_phone: s.customer_phone || '',
      warehouse_id: s.warehouse_id,
      payment_status: s.payment_status,
      total_amount: Number(s.total_amount || 0),
      paid_amount: Number(s.paid_amount || 0),
      debt_amount: Number(s.debt_amount || 0),
      created_at: s.created_at || ''
    }))
    .sort((a, b) => b.debt_amount - a.debt_amount || String(a.created_at).localeCompare(String(b.created_at)));

  const custMap = new Map();
  for (const s of scopedSales) {
    const key = s.customer_id ? `id:${s.customer_id}` : `name:${s.customer_name || 'Khách lẻ'}`;
    const cur = custMap.get(key) || {
      customer_id: s.customer_id || null,
      code: s.customer_code || '',
      name: s.customer_name || 'Khách vãng lai',
      customer_type: s.customer_type || 'RETAIL',
      orders: 0,
      total_spent: 0,
      paid_amount: 0,
      debt_amount: 0
    };
    cur.orders += 1;
    cur.total_spent += Number(s.total_amount || 0);
    cur.paid_amount += Number(s.paid_amount || 0);
    cur.debt_amount += Number(s.debt_amount || 0);
    custMap.set(key, cur);
  }
  const top_customers = Array.from(custMap.values())
    .sort((a, b) => b.total_spent - a.total_spent || b.orders - a.orders)
    .slice(0, 6);

  return {
    recent_payments,
    unpaid_alerts: allUnpaid.slice(0, 6),
    unpaid_alerts_total: allUnpaid.length,
    unpaid_alerts_amount: allUnpaid.reduce((sum, x) => sum + x.debt_amount, 0),
    top_customers
  };
}

function toYm(str) {
  const m = String(str || '').match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : null;
}

function addMonthsYm(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, (m - 1) + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function diffMonthsYm(a, b) {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}

function cohortIntensityBucket(pct) {
  if (!pct || pct <= 0) return 0;
  if (pct >= 90) return 1;
  if (pct >= 75) return 2;
  if (pct >= 60) return 3;
  if (pct >= 45) return 4;
  if (pct >= 32) return 5;
  if (pct >= 20) return 6;
  if (pct >= 12) return 7;
  if (pct >= 5) return 8;
  return 9;
}

/**
 * Pure Larkspur 12-Month Customer Revenue Retention Cohort Matrix.
 * Oldest cohort appears at top (longest horizon), newest cohort at bottom (M0 only).
 */
export function computeRevenueRetentionCohort({ sales = [], whId = null, maxMonths = 12 }) {
  const scoped = whId ? sales.filter((s) => Number(s.warehouse_id) === Number(whId)) : sales;
  const firstMonthByCust = new Map();
  let minYm = null;
  let maxYm = null;

  for (const s of scoped) {
    if (s.customer_id === null || s.customer_id === undefined) continue;
    const ym = toYm(s.created_at);
    if (!ym) continue;
    if (!minYm || ym < minYm) minYm = ym;
    if (!maxYm || ym > maxYm) maxYm = ym;
    const prev = firstMonthByCust.get(s.customer_id);
    if (!prev || ym < prev) firstMonthByCust.set(s.customer_id, ym);
  }

  if (!minYm || !maxYm) {
    return { max_offset: 0, months: [], rows: [] };
  }

  const totalSpan = diffMonthsYm(minYm, maxYm) + 1;
  const cappedLen = Math.min(maxMonths, Math.max(1, totalSpan));
  const startYm = addMonthsYm(maxYm, -(cappedLen - 1));
  const months = [];
  for (let i = 0; i < cappedLen; i++) {
    months.push(addMonthsYm(startYm, i));
  }

  // Revenue accumulated by cohortMonth -> targetMonth
  const revMatrix = new Map();
  const cohortCustomers = new Map();
  for (const [cid, cohortYm] of firstMonthByCust.entries()) {
    if (cohortYm < startYm || cohortYm > maxYm) continue;
    if (!cohortCustomers.has(cohortYm)) cohortCustomers.set(cohortYm, new Set());
    cohortCustomers.get(cohortYm).add(cid);
  }

  for (const s of scoped) {
    if (s.customer_id === null || s.customer_id === undefined) continue;
    const cohortYm = firstMonthByCust.get(s.customer_id);
    const saleYm = toYm(s.created_at);
    if (!cohortYm || !saleYm || cohortYm < startYm || saleYm < cohortYm || saleYm > maxYm) continue;
    if (!revMatrix.has(cohortYm)) revMatrix.set(cohortYm, new Map());
    const rowMap = revMatrix.get(cohortYm);
    rowMap.set(saleYm, (rowMap.get(saleYm) || 0) + Number(s.total_amount || 0));
  }

  const rows = months.map((cohortYm, cohortIdx) => {
    const rowMap = revMatrix.get(cohortYm) || new Map();
    const base_revenue = rowMap.get(cohortYm) || 0;
    const custCount = cohortCustomers.get(cohortYm)?.size || 0;
    const remaining = months.length - cohortIdx;
    const cells = [];
    for (let offset = 0; offset < remaining; offset++) {
      const targetYm = months[cohortIdx + offset];
      const revenue = rowMap.get(targetYm) || 0;
      const retention_pct = base_revenue > 0
        ? Math.round((revenue / base_revenue) * 1000) / 10
        : 0;
      cells.push({
        offset,
        month: targetYm,
        revenue,
        retention_pct,
        bucket: cohortIntensityBucket(retention_pct)
      });
    }
    const [y, m] = cohortYm.split('-');
    return {
      cohort_month: cohortYm,
      cohort_label: `${m}/${y.slice(2)}`,
      customers_count: custCount,
      base_revenue,
      cells
    };
  });

  return {
    max_offset: months.length,
    months,
    rows
  };
}

/**
 * Pure Executive Dashboard calculation over already-fetched ERP datasets.
 * Preserves negative gross_profit, computes contiguous prior-period deltas,
 * and scopes cashflow by linked warehouse when whId is active.
 */
export function computeOverviewMetrics({
  sales = [],
  saleItems = [],
  purchases = [],
  payments = [],
  customers = [],
  suppliers = [],
  warehouses = [],
  stocks = [],
  products = [],
  transfers = [],
  inTransitItems = [],
  range,
  whId = null
}) {
  const { fSales, fSaleItems } = filterSalesInWindow(sales, saleItems, range, whId);
  const fPurchases = purchases.filter((row) => (!whId || Number(row.warehouse_id) === Number(whId)) && isDateInRange(row.created_at, range));
  const fStocks = whId ? stocks.filter((s) => Number(s.warehouse_id) === Number(whId)) : stocks;

  const total_revenue = fSales.reduce((s, x) => s + Number(x.total_amount || 0), 0);
  const total_paid_sales = fSales.reduce((s, x) => s + Number(x.paid_amount || 0), 0);
  const total_cogs = fSaleItems.reduce((s, x) => s + Number(x.qty || 0) * Number(x.unit_cost_snapshot || 0), 0);
  const gross_profit = total_revenue - total_cogs;
  const gross_margin_pct = total_revenue > 0 ? Math.round((gross_profit / total_revenue) * 1000) / 10 : 0;
  const collection_rate_pct = total_revenue > 0 ? Math.round((total_paid_sales / total_revenue) * 1000) / 10 : 0;
  const total_orders = fSales.length;
  const avg_order_value = total_orders > 0 ? Math.round(total_revenue / total_orders) : 0;
  const total_purchases = fPurchases.reduce((s, x) => s + Number(x.total_amount || 0), 0);
  const total_receivable_debt = customers.reduce((s, c) => s + Number(c.receivable_debt || 0), 0);
  const total_payable_debt = suppliers.reduce((s, c) => s + Number(c.payable_debt || 0), 0);

  const cashSummary = summarizeCashflow(payments, range, whId);
  const net_profit_estimate = gross_profit - cashSummary.operating_expense_period;

  // Previous contiguous period deltas
  const prevRange = computePreviousDateRange(range);
  let revenue_delta_pct = null;
  let orders_delta_pct = null;
  let gross_profit_delta_pct = null;
  let net_cashflow_delta_pct = null;

  if (prevRange) {
    const prevWin = filterSalesInWindow(sales, saleItems, prevRange, whId);
    const prevRev = prevWin.fSales.reduce((s, x) => s + Number(x.total_amount || 0), 0);
    const prevCogs = prevWin.fSaleItems.reduce((s, x) => s + Number(x.qty || 0) * Number(x.unit_cost_snapshot || 0), 0);
    const prevGross = prevRev - prevCogs;
    const prevCash = summarizeCashflow(payments, prevRange, whId);

    revenue_delta_pct = computeDeltaPct(total_revenue, prevRev);
    orders_delta_pct = computeDeltaPct(total_orders, prevWin.fSales.length);
    gross_profit_delta_pct = computeDeltaPct(gross_profit, prevGross);
    net_cashflow_delta_pct = computeDeltaPct(cashSummary.net_cashflow_period, prevCash.net_cashflow_period);
  }

  const inventory_valuation = fStocks.reduce((s, x) => s + Number(x.qty_on_hand || 0) * Number(x.cost_price || 0), 0);
  const total_units_in_stock = fStocks.reduce((s, x) => s + Number(x.qty_on_hand || 0), 0);

  const in_transit_transfer_count = transfers.filter((t) => {
    if (t.status !== 'IN_TRANSIT') return false;
    if (!whId) return true;
    return Number(t.from_warehouse_id) === Number(whId) || Number(t.to_warehouse_id) === Number(whId);
  }).length;

  const fulfillment_breakdown = { COMPLETED: 0, DELIVERED: 0, PROCESSING: 0 };
  const payment_breakdown = { PAID: 0, PARTIAL: 0, UNPAID: 0 };
  const channel_breakdown = {
    POS: { count: 0, revenue: 0 },
    B2B: { count: 0, revenue: 0 },
    WEB3D: { count: 0, revenue: 0 }
  };
  for (const s of fSales) {
    fulfillment_breakdown[s.fulfillment_status] = (fulfillment_breakdown[s.fulfillment_status] || 0) + 1;
    payment_breakdown[s.payment_status] = (payment_breakdown[s.payment_status] || 0) + 1;
    if (channel_breakdown[s.sales_channel]) {
      channel_breakdown[s.sales_channel].count += 1;
      channel_breakdown[s.sales_channel].revenue += Number(s.total_amount || 0);
    }
  }

  // Top 6 products by revenue
  const prodSalesMap = new Map();
  for (const it of fSaleItems) {
    const cur = prodSalesMap.get(it.product_id) || {
      product_id: it.product_id,
      sku: it.sku,
      name: it.product_name,
      qty: 0,
      revenue: 0,
      cogs: 0,
      gross_profit: 0
    };
    const q = Number(it.qty || 0);
    const lineRev = Number(it.line_total || 0);
    const lineCogs = q * Number(it.unit_cost_snapshot || 0);
    cur.qty += q;
    cur.revenue += lineRev;
    cur.cogs += lineCogs;
    cur.gross_profit += lineRev - lineCogs;
    prodSalesMap.set(it.product_id, cur);
  }
  const top_products = Array.from(prodSalesMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 6);

  // Per-warehouse performance comparison
  const whPerf = warehouses.map((w) => {
    const whSales = fSales.filter((s) => Number(s.warehouse_id) === w.id);
    const whSt = stocks.filter((s) => Number(s.warehouse_id) === w.id);
    const units = whSt.reduce((a, b) => a + Number(b.qty_on_hand || 0), 0);
    const val = whSt.reduce((a, b) => a + Number(b.qty_on_hand || 0) * Number(b.cost_price || 0), 0);
    return {
      warehouse_id: w.id,
      code: w.code,
      name: w.name,
      region: w.region,
      orders: whSales.length,
      revenue: whSales.reduce((a, b) => a + Number(b.total_amount || 0), 0),
      units,
      capacity: Number(w.capacity_units || 5000),
      utilization_pct: w.capacity_units > 0 ? Math.round((units / Number(w.capacity_units)) * 1000) / 10 : 0,
      valuation: val
    };
  });

  // Revenue + gross profit trend by date
  const cogsByInvoice = new Map();
  for (const it of fSaleItems) {
    cogsByInvoice.set(it.invoice_id, (cogsByInvoice.get(it.invoice_id) || 0) + Number(it.qty || 0) * Number(it.unit_cost_snapshot || 0));
  }
  const dayMap = new Map();
  for (const s of fSales) {
    const day = String(s.created_at || '').slice(0, 10) || 'N/A';
    const cur = dayMap.get(day) || { date: day, revenue: 0, cogs: 0, gross_profit: 0, orders: 0 };
    const rev = Number(s.total_amount || 0);
    const invCogs = cogsByInvoice.get(s.id) || 0;
    cur.revenue += rev;
    cur.cogs += invCogs;
    cur.gross_profit += rev - invCogs;
    cur.orders += 1;
    dayMap.set(day, cur);
  }
  const revenue_trend = Array.from(dayMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-12);

  // Low stock alerts using centralized ROP threshold
  const availByProd = new Map();
  for (const st of fStocks) {
    const av = Number(st.qty_on_hand || 0) - Number(st.qty_reserved || 0);
    availByProd.set(st.product_id, (availByProd.get(st.product_id) || 0) + av);
  }
  const low_stock_alerts = [];
  for (const p of products) {
    const avail = availByProd.get(p.id) || 0;
    const threshold = computeReorderThreshold(p.min_reorder_level, whId);
    if (avail <= threshold) {
      low_stock_alerts.push({
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        qty_available: avail,
        min_reorder_level: threshold
      });
    }
  }
  low_stock_alerts.sort((a, b) => a.qty_available - b.qty_available);

  const loss_price_alerts = [];
  for (const p of products) {
    if (p.retail_price === undefined || p.retail_price === null) continue;
    const cost = Number(p.cost_price || 0);
    const retail = Number(p.retail_price || 0);
    const wholesale = p.wholesale_price !== undefined && p.wholesale_price !== null ? Number(p.wholesale_price || 0) : 0;
    const retailLoss = retail < cost;
    const wholesaleLoss = wholesale > 0 && wholesale < cost;
    if (retailLoss || wholesaleLoss) {
      loss_price_alerts.push({
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        cost_price: cost,
        retail_price: retail,
        wholesale_price: wholesale,
        loss_per_unit: Math.max(retailLoss ? cost - retail : 0, wholesaleLoss ? cost - wholesale : 0),
        reason: retailLoss && wholesaleLoss
          ? 'Giá bán lẻ và giá bán sỉ thấp hơn giá vốn'
          : retailLoss
            ? 'Giá bán lẻ thấp hơn giá vốn'
            : 'Giá bán sỉ thấp hơn giá vốn'
      });
    }
  }
  loss_price_alerts.sort((a, b) => b.loss_per_unit - a.loss_per_unit);

  const period_comparisons = computePeriodComparisonSeries({ sales, saleItems, customers, range, whId });
  const balance_overview = computeBalance7dOverview({ payments, sales, transfers, inTransitItems, range, whId });
  const activityFeeds = computeRecentActivityFeeds({ payments, sales, range, whId });
  const retention_cohort = computeRevenueRetentionCohort({ sales, whId, maxMonths: 12 });

  const new_customers_count = period_comparisons.new_customers.is_fallback_window
    ? (whId ? new Set(fSales.map((s) => s.customer_id).filter(Boolean)).size : customers.length)
    : period_comparisons.new_customers.current_total;
  const new_customers_delta_pct = period_comparisons.new_customers.is_fallback_window
    ? null
    : period_comparisons.new_customers.delta_pct;

  return {
    kpi: {
      total_revenue,
      total_cogs,
      gross_profit,
      gross_margin_pct,
      collection_rate_pct,
      net_profit_estimate,
      total_orders,
      avg_order_value,
      total_purchases,
      total_receivable_debt,
      total_payable_debt,
      cash_in_period: cashSummary.cash_in_period,
      cash_out_period: cashSummary.cash_out_period,
      net_cashflow_period: cashSummary.net_cashflow_period,
      operating_expense_period: cashSummary.operating_expense_period,
      warehouse_scoped_cashflow: Boolean(whId),
      revenue_delta_pct,
      orders_delta_pct,
      gross_profit_delta_pct,
      net_cashflow_delta_pct,
      new_customers_count,
      new_customers_delta_pct,
      unpaid_invoice_count: activityFeeds.unpaid_alerts_total,
      action_required_count: low_stock_alerts.length + activityFeeds.unpaid_alerts_total,
      in_transit_valuation: balance_overview.in_transit_transfer_valuation,
      inventory_valuation,
      total_units_in_stock,
      in_transit_transfer_count,
      low_stock_sku_count: low_stock_alerts.length,
      loss_price_sku_count: loss_price_alerts.length,
      total_products: products.length,
      total_customers: customers.length,
      total_suppliers: suppliers.length
    },
    fulfillment_breakdown,
    payment_breakdown,
    channel_breakdown,
    top_products,
    warehouse_performance: whPerf,
    revenue_trend,
    low_stock_alerts: low_stock_alerts.slice(0, 10),
    loss_price_alerts: loss_price_alerts.slice(0, 10),
    period_comparisons,
    recent_payments: activityFeeds.recent_payments,
    unpaid_alerts: activityFeeds.unpaid_alerts,
    unpaid_alerts_total: activityFeeds.unpaid_alerts_total,
    unpaid_alerts_amount: activityFeeds.unpaid_alerts_amount,
    balance_overview,
    top_customers: activityFeeds.top_customers,
    retention_cohort
  };
}

/**
 * Pure Revenue & Gross Profit report builder with channel share and collection metrics.
 */
export function computeRevenueReport({ sales = [], items = [], warehouses = [], range, whId = null, q = '' }) {
  const qNorm = normVi(q || '');
  const costByInvoice = new Map();
  for (const it of items) {
    const cur = costByInvoice.get(it.invoice_id) || { cogs: 0, total_qty: 0, line_count: 0 };
    cur.cogs += Number(it.qty || 0) * Number(it.unit_cost_snapshot || 0);
    cur.total_qty += Number(it.qty || 0);
    cur.line_count += 1;
    costByInvoice.set(it.invoice_id, cur);
  }

  const filteredInvoices = [];
  for (const s of sales) {
    if (whId && Number(s.warehouse_id) !== Number(whId)) continue;
    if (!isDateInRange(s.created_at, range)) continue;
    const cInfo = costByInvoice.get(s.id) || { cogs: 0, total_qty: 0, line_count: 0 };
    const total_amount = Number(s.total_amount || 0);
    const gross_profit = total_amount - cInfo.cogs;
    const margin_pct = total_amount > 0 ? Math.round((gross_profit / total_amount) * 1000) / 10 : 0;
    const row = {
      ...s,
      subtotal: Number(s.subtotal || 0),
      discount_amount: Number(s.discount_amount || 0),
      shipping_fee: Number(s.shipping_fee || 0),
      vat_amount: Number(s.vat_amount || 0),
      total_amount,
      paid_amount: Number(s.paid_amount || 0),
      debt_amount: Number(s.debt_amount || 0),
      cogs: cInfo.cogs,
      gross_profit,
      margin_pct,
      total_qty: cInfo.total_qty,
      line_count: cInfo.line_count
    };
    if (qNorm) {
      const hay = normVi(`${row.invoice_code} ${row.customer_name} ${row.customer_code} ${row.warehouse_name} ${row.warehouse_code} ${row.sales_channel}`);
      if (!hay.includes(qNorm)) continue;
    }
    filteredInvoices.push(row);
  }

  const chMap = new Map([
    ['POS', { channel: 'POS', label: 'Showroom / Quầy (POS)', orders: 0, qty: 0, revenue: 0, cogs: 0, gross_profit: 0, paid_amount: 0, debt_amount: 0 }],
    ['B2B', { channel: 'B2B', label: 'Doanh nghiệp / Dự án (B2B)', orders: 0, qty: 0, revenue: 0, cogs: 0, gross_profit: 0, paid_amount: 0, debt_amount: 0 }],
    ['WEB3D', { channel: 'WEB3D', label: 'Storefront Online (WEB3D)', orders: 0, qty: 0, revenue: 0, cogs: 0, gross_profit: 0, paid_amount: 0, debt_amount: 0 }]
  ]);
  const whMap = new Map();
  for (const w of warehouses) {
    whMap.set(w.id, { warehouse_id: w.id, code: w.code, name: w.name, orders: 0, qty: 0, revenue: 0, cogs: 0, gross_profit: 0 });
  }
  const dayMap = new Map();

  let total_revenue = 0;
  let total_cogs = 0;
  let total_paid = 0;
  let total_debt = 0;
  let total_qty = 0;

  for (const inv of filteredInvoices) {
    total_revenue += inv.total_amount;
    total_cogs += inv.cogs;
    total_paid += inv.paid_amount;
    total_debt += inv.debt_amount;
    total_qty += inv.total_qty;

    const ch = chMap.get(inv.sales_channel);
    if (ch) {
      ch.orders += 1;
      ch.qty += inv.total_qty;
      ch.revenue += inv.total_amount;
      ch.cogs += inv.cogs;
      ch.gross_profit += inv.gross_profit;
      ch.paid_amount += inv.paid_amount;
      ch.debt_amount += inv.debt_amount;
    }

    const wh = whMap.get(Number(inv.warehouse_id));
    if (wh) {
      wh.orders += 1;
      wh.qty += inv.total_qty;
      wh.revenue += inv.total_amount;
      wh.cogs += inv.cogs;
      wh.gross_profit += inv.gross_profit;
    }

    const day = String(inv.created_at || '').slice(0, 10) || 'N/A';
    const dRec = dayMap.get(day) || { date: day, orders: 0, qty: 0, revenue: 0, cogs: 0, gross_profit: 0 };
    dRec.orders += 1;
    dRec.qty += inv.total_qty;
    dRec.revenue += inv.total_amount;
    dRec.cogs += inv.cogs;
    dRec.gross_profit += inv.gross_profit;
    dayMap.set(day, dRec);
  }

  const gross_profit = total_revenue - total_cogs;
  const gross_margin_pct = total_revenue > 0 ? Math.round((gross_profit / total_revenue) * 1000) / 10 : 0;
  const collection_rate_pct = total_revenue > 0 ? Math.round((total_paid / total_revenue) * 1000) / 10 : 0;

  const by_channel = Array.from(chMap.values()).map((c) => ({
    ...c,
    revenue_share_pct: total_revenue > 0 ? Math.round((c.revenue / total_revenue) * 1000) / 10 : 0,
    margin_pct: c.revenue > 0 ? Math.round((c.gross_profit / c.revenue) * 1000) / 10 : 0
  }));

  return {
    summary: {
      total_orders: filteredInvoices.length,
      total_qty,
      total_revenue,
      total_cogs,
      gross_profit,
      gross_margin_pct,
      total_paid,
      total_debt,
      collection_rate_pct
    },
    by_channel,
    by_warehouse: Array.from(whMap.values()),
    by_day: Array.from(dayMap.values()).sort((a, b) => b.date.localeCompare(a.date)),
    invoices: filteredInvoices
  };
}

/**
 * Pure Inventory XNT (Xuất – Nhập – Tồn) conservation report builder.
 * Guarantee: opening_qty + in_qty - out_qty + adj_qty === closing_qty.
 */
export function computeInventoryXntReport({
  products = [],
  stocks = [],
  ledger = [],
  inTransitByProduct = new Map(),
  range,
  whId = null,
  q = ''
}) {
  const qNorm = normVi(q || '');
  const stockByProd = new Map();
  for (const s of stocks) {
    if (whId && Number(s.warehouse_id) !== Number(whId)) continue;
    const cur = stockByProd.get(s.product_id) || { on_hand: 0, reserved: 0 };
    cur.on_hand += Number(s.qty_on_hand || 0);
    cur.reserved += Number(s.qty_reserved || 0);
    stockByProd.set(s.product_id, cur);
  }

  const afterEndNet = new Map();
  const inPeriodMov = new Map();

  for (const l of ledger) {
    if (whId && Number(l.warehouse_id) !== Number(whId)) continue;
    const pid = l.product_id;
    const d = parseDbDate(l.created_at);
    const qtyChange = Number(l.qty_change || 0);

    if (range?.endDate && d && d > range.endDate) {
      afterEndNet.set(pid, (afterEndNet.get(pid) || 0) + qtyChange);
      continue;
    }

    if (isDateInRange(l.created_at, range)) {
      if (!range?.startDate && l.ref_code === 'INIT-OPENING-2026') {
        continue;
      }
      const cur = inPeriodMov.get(pid) || { in_qty: 0, out_qty: 0, adj_qty: 0, in_val: 0, out_val: 0 };
      const unitP = Number(l.unit_price || 0);
      if (l.tx_type === 'PURCHASE_IN' || l.tx_type === 'TRANSFER_IN') {
        cur.in_qty += Math.abs(qtyChange);
        cur.in_val += Math.abs(qtyChange) * unitP;
      } else if (l.tx_type === 'SALE_OUT' || l.tx_type === 'TRANSFER_OUT') {
        cur.out_qty += Math.abs(qtyChange);
        cur.out_val += Math.abs(qtyChange) * unitP;
      } else {
        cur.adj_qty += qtyChange;
      }
      inPeriodMov.set(pid, cur);
    }
  }

  const rows = [];
  for (const p of products) {
    if (qNorm) {
      const hay = normVi(`${p.sku} ${p.name} ${p.category_name}`);
      if (!hay.includes(qNorm)) continue;
    }
    const st = stockByProd.get(p.id) || { on_hand: 0, reserved: 0 };
    const netAfter = afterEndNet.get(p.id) || 0;
    const closing_qty = Math.max(0, st.on_hand - netAfter);
    const mov = inPeriodMov.get(p.id) || { in_qty: 0, out_qty: 0, adj_qty: 0, in_val: 0, out_val: 0 };
    const opening_qty = closing_qty - (mov.in_qty - mov.out_qty + mov.adj_qty);
    const unit_cost = Number(p.cost_price || 0);
    const closing_value = closing_qty * unit_cost;
    const qty_reserved = st.reserved;
    const qty_available = Math.max(0, closing_qty - qty_reserved);
    const threshold = computeReorderThreshold(p.min_reorder_level, whId);
    const is_low_stock = qty_available <= threshold;
    const in_transit_qty = Number(inTransitByProduct?.get?.(p.id) || 0);

    rows.push({
      product_id: p.id,
      sku: p.sku,
      name: p.name,
      category_name: p.category_name,
      unit: p.unit,
      opening_qty,
      in_qty: mov.in_qty,
      out_qty: mov.out_qty,
      adj_qty: mov.adj_qty,
      closing_qty,
      qty_reserved,
      qty_available,
      in_transit_qty,
      min_reorder_level: threshold,
      unit_cost,
      closing_value,
      in_value: mov.in_val,
      out_value: mov.out_val,
      is_low_stock
    });
  }

  rows.sort((a, b) => b.closing_value - a.closing_value);

  const summary = rows.reduce((acc, r) => {
    acc.sku_count += 1;
    acc.total_opening_qty += r.opening_qty;
    acc.total_in_qty += r.in_qty;
    acc.total_out_qty += r.out_qty;
    acc.total_adj_qty += r.adj_qty;
    acc.total_closing_qty += r.closing_qty;
    acc.total_closing_value += r.closing_value;
    acc.total_in_transit_qty += r.in_transit_qty;
    if (r.is_low_stock) acc.low_stock_count += 1;
    return acc;
  }, {
    sku_count: 0,
    total_opening_qty: 0,
    total_in_qty: 0,
    total_out_qty: 0,
    total_adj_qty: 0,
    total_closing_qty: 0,
    total_closing_value: 0,
    total_in_transit_qty: 0,
    low_stock_count: 0
  });

  return { summary, rows };
}

/**
 * Pure AR/AP Debt & Cashflow report builder.
 */
export function computeDebtCashflowReport({ customers = [], suppliers = [], payments = [], range, whId = null, q = '' }) {
  const qNorm = normVi(q || '');

  const receivables = customers
    .map((c) => {
      const credit_limit = Number(c.credit_limit || 0);
      const receivable_debt = Number(c.receivable_debt || 0);
      const credit_utilization_pct = credit_limit > 0
        ? Math.round((receivable_debt / credit_limit) * 1000) / 10
        : (receivable_debt > 0 ? 100 : 0);
      return {
        ...c,
        credit_limit,
        receivable_debt,
        total_spent: Number(c.total_spent || 0),
        credit_utilization_pct
      };
    })
    .filter((c) => c.receivable_debt > 0 && (!qNorm || normVi(`${c.code} ${c.name} ${c.phone}`).includes(qNorm)));

  const payables = suppliers
    .map((s) => ({ ...s, payable_debt: Number(s.payable_debt || 0) }))
    .filter((s) => s.payable_debt > 0 && (!qNorm || normVi(`${s.code} ${s.name} ${s.phone}`).includes(qNorm)));

  const transactions = payments
    .map((r) => {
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
    })
    .filter((r) => {
      if (!isDateInRange(r.created_at, range)) return false;
      if (whId) {
        const refWh = getPaymentWarehouseId(r);
        if (refWh === null || refWh !== Number(whId)) return false;
      }
      if (qNorm && !normVi(`${r.payment_code} ${r.display_counterparty} ${r.display_category} ${r.note || ''}`).includes(qNorm)) {
        return false;
      }
      return true;
    });

  let total_in = 0;
  let total_out = 0;
  const catMap = new Map();
  for (const r of transactions) {
    if (r.flow_type === 'IN') total_in += r.amount;
    else total_out += r.amount;
    const key = `${r.tx_direction}::${r.display_category}`;
    const cur = catMap.get(key) || {
      tx_direction: r.tx_direction,
      flow_type: r.flow_type,
      category: r.display_category,
      count: 0,
      amount: 0
    };
    cur.count += 1;
    cur.amount += r.amount;
    catMap.set(key, cur);
  }

  return {
    summary: {
      total_receivable_debt: customers.reduce((a, c) => a + Number(c.receivable_debt || 0), 0),
      receivable_count: receivables.length,
      total_payable_debt: suppliers.reduce((a, s) => a + Number(s.payable_debt || 0), 0),
      payable_count: payables.length,
      total_in,
      total_out,
      net_cashflow: total_in - total_out,
      tx_count: transactions.length
    },
    receivables,
    payables,
    cashflow_by_category: Array.from(catMap.values()).sort((a, b) => b.amount - a.amount),
    transactions
  };
}
