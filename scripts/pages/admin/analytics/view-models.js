/* ============================================================================
   SKYCRUMB ERP — PURE DASHBOARD VIEW-MODELS, CACHE & CSV BUILDERS
   ============================================================================ */

const FILTER_STORAGE_KEY = 'skycrumb_dashboard_filters_v1';

const PERIOD_LABELS = {
  all: 'Toàn thời gian',
  today: 'Hôm nay',
  '7days': '7 ngày gần nhất',
  '30days': '30 ngày gần nhất',
  this_month: 'Tháng này',
  this_year: 'Năm nay'
};

/**
 * Mode-isolated cache store preventing stale cross-mode payloads
 * when switching tabs or when a fetch fails partway.
 */
export function createReportStore() {
  const buckets = {
    overview: null,
    revenue: null,
    inventory: null,
    debt_cashflow: null
  };

  return {
    get(mode) {
      return Object.prototype.hasOwnProperty.call(buckets, mode) ? buckets[mode] : null;
    },
    set(mode, data) {
      if (Object.prototype.hasOwnProperty.call(buckets, mode)) {
        buckets[mode] = data ?? null;
      }
      return data;
    },
    clear(mode = null) {
      if (mode) {
        if (Object.prototype.hasOwnProperty.call(buckets, mode)) buckets[mode] = null;
        return;
      }
      for (const key of Object.keys(buckets)) {
        buckets[key] = null;
      }
    }
  };
}

export function validateDateRange(from, to) {
  if (from && to && String(from) > String(to)) {
    return {
      ok: false,
      message: 'Khoảng thời gian không hợp lệ: "Từ ngày" phải nhỏ hơn hoặc bằng "Đến ngày".'
    };
  }
  return { ok: true, message: '' };
}

export function describeFilterScope({ period = 'all', from = '', to = '', warehouseId = '', warehouses = [] } = {}) {
  const wh = warehouseId
    ? warehouses.find((w) => Number(w.id) === Number(warehouseId))
    : null;
  const whText = wh ? `${wh.code} — ${wh.name}` : 'Tất cả chi nhánh kho';
  const dateText = (from || to)
    ? `Từ ${from || '...'} đến ${to || '...'}`
    : (PERIOD_LABELS[period] || 'Toàn thời gian');
  return { whText, dateText };
}

export function sortRowsByColumn(rows = [], sortState = null, numericKeys = new Set()) {
  const copy = [...(rows || [])];
  if (!copy.length || !sortState?.key) return copy;

  const { key, dir = 'desc' } = sortState;
  const factor = dir === 'asc' ? 1 : -1;
  const isNumeric = typeof numericKeys?.has === 'function'
    ? numericKeys.has(key)
    : Array.isArray(numericKeys) && numericKeys.includes(key);

  copy.sort((a, b) => {
    const va = a?.[key];
    const vb = b?.[key];
    if (isNumeric) {
      return ((Number(va) || 0) - (Number(vb) || 0)) * factor;
    }
    return String(va ?? '').localeCompare(String(vb ?? ''), 'vi', { numeric: true }) * factor;
  });
  return copy;
}

export function formatDeltaText(deltaPct, label = 'so với kỳ trước') {
  if (deltaPct === null || deltaPct === undefined) return '';
  const n = Number(deltaPct);
  if (!Number.isFinite(n)) return '';
  if (n > 0) return `↑ +${n}% ${label}`;
  if (n < 0) return `↓ ${n}% ${label}`;
  return `→ 0% ${label}`;
}

export function loadSavedFilters() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveDashboardFilters({ period, from, to, warehouseId, mode }) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify({
      period: period || 'all',
      from: from || '',
      to: to || '',
      warehouseId: warehouseId ? String(warehouseId) : '',
      mode: mode || 'overview'
    }));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function buildOverviewCsvData(overviewData) {
  const headers = ['Nhóm dữ liệu', 'Mã / SKU', 'Tên / Hạng mục', 'Số đơn / SL', 'Tỷ lệ / Định mức', 'Giá trị (VNĐ)'];
  if (!overviewData) return { headers, rows: [] };

  const k = overviewData.kpi || {};
  const rows = [
    ['Chỉ tiêu tổng quan', 'KPI-REV', 'Doanh thu bán hàng', k.total_orders || 0, `Thu ${k.collection_rate_pct ?? 0}%`, k.total_revenue || 0],
    ['Chỉ tiêu tổng quan', 'KPI-GP', 'Lãi gộp ước tính', '-', `Biên ${k.gross_margin_pct ?? 0}%`, k.gross_profit || 0],
    ['Chỉ tiêu tổng quan', 'KPI-CF', 'Lưu chuyển quỹ ròng kỳ', '-', k.warehouse_scoped_cashflow ? 'Theo kho chọn' : 'Toàn hệ thống', k.net_cashflow_period || 0],
    ['Chỉ tiêu tổng quan', 'KPI-INV', 'Định giá tồn kho', k.total_units_in_stock || 0, `${k.total_products || 0} mặt hàng`, k.inventory_valuation || 0],
    ['Chỉ tiêu tổng quan', 'KPI-AR', 'Công nợ phải thu khách hàng', k.total_customers || 0, 'Khách hàng', k.total_receivable_debt || 0],
    ['Chỉ tiêu tổng quan', 'KPI-AP', 'Công nợ phải trả NCC', '-', `Sắp hết: ${k.low_stock_sku_count || 0}`, k.total_payable_debt || 0]
  ];

  for (const w of overviewData.warehouse_performance || []) {
    rows.push([
      'Kho hàng',
      w.code,
      `${w.name} (${w.region})`,
      `${w.orders || 0} đơn / ${w.units || 0} SP`,
      `Lấp đầy ${w.utilization_pct || 0}%`,
      w.revenue || 0
    ]);
  }

  for (const p of overviewData.top_products || []) {
    rows.push([
      'Sản phẩm bán chạy',
      p.sku,
      p.name,
      p.qty || 0,
      '-',
      p.revenue || 0
    ]);
  }

  for (const a of overviewData.low_stock_alerts || []) {
    rows.push([
      'Cảnh báo tồn kho',
      a.sku,
      a.name,
      a.qty_available || 0,
      `Tối thiểu ${a.min_reorder_level || 0}`,
      0
    ]);
  }

  return { headers, rows };
}

export function buildRevenueCsvData(revenueReport) {
  const headers = ['Mã HĐ', 'Ngày lập', 'Kênh', 'Kho xuất', 'Khách hàng', 'SL', 'Doanh thu (VNĐ)', 'Giá vốn (VNĐ)', 'Lãi gộp (VNĐ)', 'Biên lãi (%)', 'Đã TT (VNĐ)', 'Còn nợ (VNĐ)'];
  const invoices = revenueReport?.invoices || [];
  if (!invoices.length) return { headers, rows: [] };
  const rows = invoices.map((r) => [
    r.invoice_code,
    r.created_at,
    r.sales_channel,
    `${r.warehouse_code} - ${r.warehouse_name}`,
    r.customer_name,
    r.total_qty,
    r.total_amount,
    r.cogs,
    r.gross_profit,
    r.margin_pct,
    r.paid_amount,
    r.debt_amount
  ]);
  return { headers, rows };
}

export function buildInventoryCsvData(inventoryReport) {
  const headers = ['Mã sản phẩm', 'Tên hàng hóa', 'Danh mục', 'ĐVT', 'Tồn đầu kỳ', 'Nhập trong kỳ', 'Xuất trong kỳ', 'Điều chỉnh', 'Tồn cuối kỳ', 'Khả dụng', 'Đang điều chuyển', 'Giá vốn (VNĐ)', 'Giá trị tồn cuối kỳ (VNĐ)'];
  const items = inventoryReport?.rows || [];
  if (!items.length) return { headers, rows: [] };
  const rows = items.map((r) => [
    r.sku,
    r.name,
    r.category_name,
    r.unit,
    r.opening_qty,
    r.in_qty,
    r.out_qty,
    r.adj_qty,
    r.closing_qty,
    r.qty_available,
    r.in_transit_qty || 0,
    r.unit_cost,
    r.closing_value
  ]);
  return { headers, rows };
}

export function buildDebtCashflowCsvData(debtReport, cashDirectionMetaFn) {
  const headers = ['Nhóm dữ liệu', 'Mã / Loại', 'Đối tượng / Hạng mục', 'Liên hệ / Số lượng', 'Chi tiết', 'Số tiền (VNĐ)'];
  if (!debtReport) return { headers, rows: [] };
  const ar = (debtReport.receivables || []).map((c) => ['Công nợ Phải thu', c.code, c.name, c.phone, c.customer_type, c.receivable_debt]);
  const ap = (debtReport.payables || []).map((s) => ['Công nợ Phải trả', s.code, s.name, s.phone, `Hạn ${s.payment_terms_days} ngày`, s.payable_debt]);
  const cf = (debtReport.cashflow_by_category || []).map((x) => {
    const label = cashDirectionMetaFn ? cashDirectionMetaFn(x.tx_direction).label : x.tx_direction;
    return ['Dòng tiền Sổ quỹ', label, x.category, `${x.count} phiếu`, x.flow_type, x.flow_type === 'IN' ? x.amount : -x.amount];
  });
  return { headers, rows: [...ar, ...ap, ...cf] };
}
