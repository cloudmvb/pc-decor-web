/* ============================================================================
   SKYCRUMB ERP — STRUCTURED EXCEL (.xlsx) REPORT WORKBOOK SPEC BUILDERS
   Pure specification builders consumed by xlsx-workbook.js and ERP tabs.
   ============================================================================ */

function scopeSubtitle(ctx = {}) {
  const parts = [];
  if (ctx.whText) parts.push(`Phạm vi kho: ${ctx.whText}`);
  if (ctx.dateText) parts.push(`Kỳ: ${ctx.dateText}`);
  if (ctx.periodLabel) parts.push(`Kỳ lọc: ${ctx.periodLabel}`);
  if (ctx.creator) parts.push(`Người xuất: ${ctx.creator}`);
  parts.push(`Ngày xuất: ${ctx.stamp || new Date().toLocaleString('vi-VN')}`);
  return parts.join('  •  ');
}

function payStatusText(status) {
  if (status === 'PAID') return { value: 'Đã thanh toán', tone: 'ok' };
  if (status === 'PARTIAL') return { value: 'TT một phần', tone: 'warn' };
  return { value: 'Chưa thanh toán', tone: 'danger' };
}

function fulfillStatusText(status) {
  if (status === 'COMPLETED') return { value: 'Hoàn tất', tone: 'ok' };
  if (status === 'DELIVERED') return { value: 'Đang giao', tone: 'neutral' };
  return { value: 'Đang xử lý', tone: 'warn' };
}

export function buildOverviewExcelSpec(overviewData = {}, ctx = {}) {
  const k = overviewData.kpi || {};
  const sub = scopeSubtitle(ctx);

  const kpiRows = [
    { group: 'Kinh doanh', code: 'KPI-REV', name: 'Tổng doanh thu bán hàng', count: Number(k.total_orders || 0), note: `Thu tiền ${k.collection_rate_pct ?? 0}%`, val: Number(k.total_revenue || 0) },
    { group: 'Kinh doanh', code: 'KPI-COGS', name: 'Tổng giá vốn hàng bán', count: Number(k.total_orders || 0), note: 'Theo đơn giá xuất kho', val: Number(k.total_cogs || 0) },
    { group: 'Lợi nhuận', code: 'KPI-GP', name: 'Lãi gộp ước tính', count: Number(k.total_orders || 0), note: `Biên lãi ${k.gross_margin_pct ?? 0}%`, val: Number(k.gross_profit || 0) },
    { group: 'Sổ quỹ', code: 'KPI-CF', name: 'Lưu chuyển quỹ ròng kỳ', count: 0, note: k.warehouse_scoped_cashflow ? 'Theo kho chọn' : 'Toàn hệ thống', val: Number(k.net_cashflow_period || 0) },
    { group: 'Kho hàng', code: 'KPI-INV', name: 'Định giá tồn kho hiện tại', count: Number(k.total_units_in_stock || 0), note: `${k.total_products || 0} mặt hàng`, val: Number(k.inventory_valuation || 0) },
    { group: 'Công nợ', code: 'KPI-AR', name: 'Công nợ phải thu khách hàng', count: Number(k.total_customers || 0), note: 'Khách hàng', val: Number(k.total_receivable_debt || 0) },
    { group: 'Công nợ', code: 'KPI-AP', name: 'Công nợ phải trả nhà cung cấp', count: Number(k.total_suppliers || 0), note: `Sắp hết: ${k.low_stock_sku_count || 0} SP`, val: Number(k.total_payable_debt || 0) }
  ];

  const whRows = (overviewData.warehouse_performance || []).map((w) => ({
    code: w.code,
    name: w.name,
    region: w.region,
    orders: Number(w.orders || 0),
    revenue: Number(w.revenue || 0),
    units: Number(w.units || 0),
    util: Number(w.utilization_pct || 0),
    valuation: Number(w.valuation || 0)
  }));

  const topRows = (overviewData.top_products || []).map((p, idx) => {
    const rev = Number(p.revenue || 0);
    const gp = Number(p.gross_profit || 0);
    const margin = rev > 0 ? Math.round((gp / rev) * 1000) / 10 : 0;
    return {
      rank: idx + 1,
      sku: p.sku,
      name: p.name,
      qty: Number(p.qty || 0),
      revenue: rev,
      gross_profit: gp,
      margin
    };
  });

  const ropRows = (overviewData.low_stock_alerts || []).map((a) => ({
    sku: a.sku,
    name: a.name,
    avail: { value: Number(a.qty_available || 0), tone: Number(a.qty_available || 0) === 0 ? 'danger' : 'warn' },
    min: Number(a.min_reorder_level || 0),
    deficit: Math.max(0, Number(a.min_reorder_level || 0) - Number(a.qty_available || 0)),
    status: Number(a.qty_available || 0) === 0 ? { value: 'Hết hàng', tone: 'danger' } : { value: 'Sắp hết hàng', tone: 'warn' }
  }));

  return {
    title: 'SKYCRUMB ERP — BÁO CÁO TỔNG QUAN ĐIỀU HÀNH',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Tổng quan KPI',
        title: 'SKYCRUMB STUDIO — BÁO CÁO CHỈ TIÊU TỔNG QUAN (KPI)',
        subtitle: sub,
        kpis: [
          { label: 'Doanh thu bán hàng', value: Number(k.total_revenue || 0), type: 'vnd' },
          { label: 'Lãi gộp ước tính', value: Number(k.gross_profit || 0), type: 'vnd', tone: Number(k.gross_profit || 0) >= 0 ? 'ok' : 'danger' },
          { label: 'Biên lãi gộp', value: Number(k.gross_margin_pct || 0), type: 'percent', tone: Number(k.gross_margin_pct || 0) >= 0 ? 'ok' : 'danger' },
          { label: 'Định giá tồn kho', value: Number(k.inventory_valuation || 0), type: 'vnd' }
        ],
        columns: [
          { key: 'group', header: 'Nhóm chỉ tiêu', type: 'text', width: 16 },
          { key: 'code', header: 'Mã KPI', type: 'text', width: 13 },
          { key: 'name', header: 'Chỉ tiêu quản trị', type: 'text', width: 34 },
          { key: 'count', header: 'Số lượng / Đơn', type: 'int', width: 16 },
          { key: 'note', header: 'Ghi chú / Tỷ lệ', type: 'text', width: 22 },
          { key: 'val', header: 'Giá trị (VNĐ)', type: 'vnd', toneBySign: true, width: 22 }
        ],
        rows: kpiRows,
        showTotals: false
      },
      {
        name: 'Hiệu suất Kho',
        title: 'HIỆU SUẤT & CÔNG SUẤT CÁC CHI NHÁNH KHO',
        subtitle: sub,
        columns: [
          { key: 'code', header: 'Mã kho', type: 'text', width: 14 },
          { key: 'name', header: 'Tên kho chi nhánh', type: 'text', width: 28 },
          { key: 'region', header: 'Khu vực', type: 'text', width: 15 },
          { key: 'orders', header: 'Số đơn bán', type: 'int', sum: true, width: 14 },
          { key: 'revenue', header: 'Doanh thu (VNĐ)', type: 'vnd', sum: true, width: 20 },
          { key: 'units', header: 'Tồn vật lý (SP)', type: 'int', sum: true, width: 16 },
          { key: 'util', header: 'Tỷ lệ lấp đầy', type: 'percent', width: 15 },
          { key: 'valuation', header: 'Giá trị tồn kho (VNĐ)', type: 'vnd', sum: true, width: 22 }
        ],
        rows: whRows
      },
      {
        name: 'Top Sản phẩm',
        title: 'TOP SẢN PHẨM DOANH THU CAO NHẤT KỲ',
        subtitle: sub,
        columns: [
          { key: 'rank', header: 'Hạng', type: 'int', width: 9 },
          { key: 'sku', header: 'Mã SKU', type: 'text', width: 18 },
          { key: 'name', header: 'Tên sản phẩm', type: 'text', width: 36 },
          { key: 'qty', header: 'SL đã bán', type: 'int', sum: true, width: 13 },
          { key: 'revenue', header: 'Doanh thu (VNĐ)', type: 'vnd', sum: true, width: 20 },
          { key: 'gross_profit', header: 'Lãi gộp (VNĐ)', type: 'vnd', sum: true, toneBySign: true, width: 20 },
          { key: 'margin', header: 'Biên lãi', type: 'percent', toneBySign: true, width: 13 }
        ],
        rows: topRows
      },
      {
        name: 'Cảnh báo Tồn kho',
        title: 'DANH SÁCH CẢNH BÁO SẢN PHẨM SẮP HẾT HÀNG',
        subtitle: sub,
        columns: [
          { key: 'sku', header: 'Mã SKU', type: 'text', width: 18 },
          { key: 'name', header: 'Tên sản phẩm', type: 'text', width: 38 },
          { key: 'avail', header: 'Tồn khả dụng', type: 'int', sum: true, width: 15 },
          { key: 'min', header: 'Định mức tối thiểu', type: 'int', width: 18 },
          { key: 'deficit', header: 'Cần bổ sung tối thiểu', type: 'int', sum: true, width: 20 },
          { key: 'status', header: 'Mức cảnh báo', type: 'text', width: 16 }
        ],
        rows: ropRows
      }
    ]
  };
}

export function buildRevenueExcelSpec(revenueReport = {}, ctx = {}) {
  const s = revenueReport.summary || {};
  const sub = scopeSubtitle(ctx);
  const invoices = (revenueReport.invoices || []).map((r) => ({
    invoice_code: r.invoice_code,
    created_at: r.created_at,
    sales_channel: r.sales_channel,
    warehouse: `${r.warehouse_code} - ${r.warehouse_name}`,
    customer_name: r.customer_name,
    total_qty: Number(r.total_qty || 0),
    total_amount: Number(r.total_amount || 0),
    cogs: Number(r.cogs || 0),
    gross_profit: Number(r.gross_profit || 0),
    margin_pct: Number(r.margin_pct || 0),
    paid_amount: Number(r.paid_amount || 0),
    debt_amount: Number(r.debt_amount || 0)
  }));

  const channels = (revenueReport.by_channel || []).map((c) => ({
    label: c.label,
    orders: Number(c.orders || 0),
    qty: Number(c.qty || 0),
    revenue: Number(c.revenue || 0),
    share: Number(c.revenue_share_pct || 0),
    cogs: Number(c.cogs || 0),
    gross_profit: Number(c.gross_profit || 0),
    margin: Number(c.margin_pct || 0)
  }));

  return {
    title: 'SKYCRUMB ERP — BÁO CÁO DOANH THU & LÃI GỘP',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Chi tiết Hóa đơn',
        title: 'BÁO CÁO DOANH THU & LÃI GỘP CHI TIẾT THEO HÓA ĐƠN',
        subtitle: sub,
        kpis: [
          { label: 'Tổng số hóa đơn', value: Number(s.total_orders || invoices.length), type: 'int' },
          { label: 'Tổng doanh thu', value: Number(s.total_revenue || 0), type: 'vnd' },
          { label: 'Tổng giá vốn', value: Number(s.total_cogs || 0), type: 'vnd', tone: 'warn' },
          { label: 'Lãi gộp kỳ', value: Number(s.gross_profit || 0), type: 'vnd', tone: Number(s.gross_profit || 0) >= 0 ? 'ok' : 'danger' },
          { label: 'Biên lãi gộp', value: Number(s.gross_margin_pct || 0), type: 'percent', tone: Number(s.gross_margin_pct || 0) >= 0 ? 'ok' : 'danger' }
        ],
        columns: [
          { key: 'invoice_code', header: 'Mã hóa đơn', type: 'text', width: 16 },
          { key: 'created_at', header: 'Ngày lập', type: 'date', width: 19 },
          { key: 'sales_channel', header: 'Kênh bán', type: 'text', width: 12 },
          { key: 'warehouse', header: 'Kho xuất', type: 'text', width: 24 },
          { key: 'customer_name', header: 'Khách hàng', type: 'text', width: 24 },
          { key: 'total_qty', header: 'SL', type: 'int', sum: true, width: 9 },
          { key: 'total_amount', header: 'Doanh thu (VNĐ)', type: 'vnd', sum: true, width: 18 },
          { key: 'cogs', header: 'Giá vốn (VNĐ)', type: 'vnd', sum: true, width: 18 },
          { key: 'gross_profit', header: 'Lãi gộp (VNĐ)', type: 'vnd', sum: true, toneBySign: true, width: 18 },
          { key: 'margin_pct', header: 'Biên lãi', type: 'percent', toneBySign: true, width: 12 },
          { key: 'paid_amount', header: 'Đã thu (VNĐ)', type: 'vnd', sum: true, width: 18 },
          { key: 'debt_amount', header: 'Còn nợ (VNĐ)', type: 'vnd', sum: true, width: 18 }
        ],
        rows: invoices
      },
      {
        name: 'Theo Kênh bán',
        title: 'PHÂN TÍCH DOANH THU & LÃI GỘP THEO KÊNH BÁN',
        subtitle: sub,
        columns: [
          { key: 'label', header: 'Kênh bán hàng', type: 'text', width: 26 },
          { key: 'orders', header: 'Số đơn', type: 'int', sum: true, width: 12 },
          { key: 'qty', header: 'SL sản phẩm', type: 'int', sum: true, width: 14 },
          { key: 'revenue', header: 'Doanh thu (VNĐ)', type: 'vnd', sum: true, width: 20 },
          { key: 'share', header: 'Tỷ trọng DT', type: 'percent', width: 13 },
          { key: 'cogs', header: 'Giá vốn (VNĐ)', type: 'vnd', sum: true, width: 20 },
          { key: 'gross_profit', header: 'Lãi gộp (VNĐ)', type: 'vnd', sum: true, toneBySign: true, width: 20 },
          { key: 'margin', header: 'Biên lãi', type: 'percent', toneBySign: true, width: 13 }
        ],
        rows: channels
      }
    ]
  };
}

export function buildInventoryExcelSpec(inventoryReport = {}, ctx = {}) {
  const s = inventoryReport.summary || {};
  const sub = scopeSubtitle(ctx);
  const rows = (inventoryReport.rows || []).map((r) => ({
    sku: r.sku,
    name: r.name,
    category_name: r.category_name,
    unit: r.unit,
    opening_qty: Number(r.opening_qty || 0),
    in_qty: Number(r.in_qty || 0),
    out_qty: Number(r.out_qty || 0),
    adj_qty: Number(r.adj_qty || 0),
    closing_qty: Number(r.closing_qty || 0),
    qty_available: Number(r.qty_available || 0),
    in_transit_qty: Number(r.in_transit_qty || 0),
    unit_cost: Number(r.unit_cost || 0),
    closing_value: Number(r.closing_value || 0)
  }));

  return {
    title: 'SKYCRUMB ERP — BÁO CÁO XUẤT NHẬP TỒN',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Xuất Nhập Tồn',
        title: 'BÁO CÁO TỔNG HỢP XUẤT – NHẬP – TỒN KHO CHI TIẾT',
        subtitle: sub,
        kpis: [
          { label: 'Tổng mặt hàng (SKU)', value: Number(s.sku_count || rows.length), type: 'int' },
          { label: 'Tổng nhập kỳ', value: Number(s.total_in_qty || 0), type: 'int', tone: 'ok' },
          { label: 'Tổng xuất kỳ', value: Number(s.total_out_qty || 0), type: 'int', tone: 'warn' },
          { label: 'Tồn cuối kỳ (SL)', value: Number(s.total_closing_qty || 0), type: 'int' },
          { label: 'Giá trị tồn cuối kỳ', value: Number(s.total_closing_value || 0), type: 'vnd', tone: 'ok' }
        ],
        columns: [
          { key: 'sku', header: 'Mã SKU', type: 'text', width: 17 },
          { key: 'name', header: 'Tên sản phẩm', type: 'text', width: 32 },
          { key: 'category_name', header: 'Danh mục', type: 'text', width: 18 },
          { key: 'unit', header: 'ĐVT', type: 'text', width: 9 },
          { key: 'opening_qty', header: 'Đầu kỳ', type: 'int', sum: true, width: 11 },
          { key: 'in_qty', header: 'Nhập kỳ', type: 'int', sum: true, width: 11 },
          { key: 'out_qty', header: 'Xuất kỳ', type: 'int', sum: true, width: 11 },
          { key: 'adj_qty', header: 'Điều chỉnh', type: 'int', sum: true, toneBySign: true, width: 12 },
          { key: 'closing_qty', header: 'Cuối kỳ', type: 'int', sum: true, width: 11 },
          { key: 'qty_available', header: 'Khả dụng', type: 'int', sum: true, width: 11 },
          { key: 'in_transit_qty', header: 'Đang chuyển', type: 'int', sum: true, width: 13 },
          { key: 'unit_cost', header: 'Giá vốn BQ (VNĐ)', type: 'vnd', width: 18 },
          { key: 'closing_value', header: 'Giá trị tồn (VNĐ)', type: 'vnd', sum: true, width: 20 }
        ],
        rows
      }
    ]
  };
}

export function buildDebtCashflowExcelSpec(debtReport = {}, cashDirectionMetaFn, ctx = {}) {
  const s = debtReport.summary || {};
  const sub = scopeSubtitle(ctx);

  const cashRows = (debtReport.cashflow_by_category || []).map((x) => {
    const label = cashDirectionMetaFn ? cashDirectionMetaFn(x.tx_direction).label : x.tx_direction;
    const signedAmt = x.flow_type === 'IN' ? Number(x.amount || 0) : -Number(x.amount || 0);
    return {
      direction: label,
      category: x.category,
      count: Number(x.count || 0),
      flow_type: x.flow_type === 'IN' ? { value: 'Thu vào', tone: 'ok' } : { value: 'Chi ra', tone: 'danger' },
      amount: signedAmt
    };
  });

  const arRows = (debtReport.receivables || []).map((c) => ({
    code: c.code,
    name: c.name,
    phone: c.phone,
    type: c.customer_type,
    credit_limit: Number(c.credit_limit || 0),
    receivable_debt: Number(c.receivable_debt || 0)
  }));

  const apRows = (debtReport.payables || []).map((p) => ({
    code: p.code,
    name: p.name,
    phone: p.phone,
    terms: `${p.payment_terms_days || 0} ngày`,
    payable_debt: Number(p.payable_debt || 0)
  }));

  return {
    title: 'SKYCRUMB ERP — CÔNG NỢ & DÒNG TIỀN',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Dòng tiền Sổ quỹ',
        title: 'BÁO CÁO LƯU CHUYỂN TIỀN TỆ THEO HẠNG MỤC SỔ QUỸ',
        subtitle: sub,
        kpis: [
          { label: 'Tổng thực thu', value: Number(s.total_in || 0), type: 'vnd', tone: 'ok' },
          { label: 'Tổng thực chi', value: Number(s.total_out || 0), type: 'vnd', tone: 'warn' },
          { label: 'Dòng tiền ròng', value: Number(s.net_cashflow || 0), type: 'vnd', tone: Number(s.net_cashflow || 0) >= 0 ? 'ok' : 'danger' },
          { label: 'Phải thu KH', value: Number(s.total_receivable_debt || 0), type: 'vnd' },
          { label: 'Phải trả NCC', value: Number(s.total_payable_debt || 0), type: 'vnd', tone: 'danger' }
        ],
        columns: [
          { key: 'direction', header: 'Loại giao dịch', type: 'text', width: 26 },
          { key: 'category', header: 'Hạng mục thu / chi', type: 'text', width: 34 },
          { key: 'count', header: 'Số chứng từ', type: 'int', sum: true, width: 14 },
          { key: 'flow_type', header: 'Chiều dòng tiền', type: 'text', width: 15 },
          { key: 'amount', header: 'Số tiền ròng (VNĐ)', type: 'vnd', sum: true, toneBySign: true, width: 22 }
        ],
        rows: cashRows
      },
      {
        name: 'Công nợ Phải thu',
        title: 'CHI TIẾT CÔNG NỢ PHẢI THU KHÁCH HÀNG',
        subtitle: sub,
        columns: [
          { key: 'code', header: 'Mã KH', type: 'text', width: 14 },
          { key: 'name', header: 'Tên khách hàng', type: 'text', width: 32 },
          { key: 'phone', header: 'Số điện thoại', type: 'text', width: 16 },
          { key: 'type', header: 'Phân hạng', type: 'text', width: 13 },
          { key: 'credit_limit', header: 'Hạn mức TD (VNĐ)', type: 'vnd', width: 20 },
          { key: 'receivable_debt', header: 'Còn phải thu (VNĐ)', type: 'vnd', sum: true, width: 22 }
        ],
        rows: arRows
      },
      {
        name: 'Công nợ Phải trả',
        title: 'CHI TIẾT CÔNG NỢ PHẢI TRẢ NHÀ CUNG CẤP',
        subtitle: sub,
        columns: [
          { key: 'code', header: 'Mã NCC', type: 'text', width: 16 },
          { key: 'name', header: 'Tên nhà cung cấp', type: 'text', width: 34 },
          { key: 'phone', header: 'Số điện thoại', type: 'text', width: 16 },
          { key: 'terms', header: 'Hạn thanh toán', type: 'text', width: 16 },
          { key: 'payable_debt', header: 'Còn phải trả (VNĐ)', type: 'vnd', sum: true, width: 22 }
        ],
        rows: apRows
      }
    ]
  };
}

export function buildCashbookExcelSpec(rows = [], summary = {}, ctx = {}) {
  const directionMetaFn = ctx.directionMetaFn || ((d) => ({ label: d }));
  const methodLabelFn = ctx.methodLabelFn || ((m) => m);
  const sub = scopeSubtitle(ctx);

  const mapped = rows.map((r) => {
    const isIn = r.flow_type === 'IN';
    return {
      code: r.payment_code,
      created_at: r.created_at,
      tx_label: directionMetaFn(r.tx_direction).label,
      flow: isIn ? { value: 'Thu vào', tone: 'ok' } : { value: 'Chi ra', tone: 'danger' },
      category: r.display_category,
      counterparty: r.display_counterparty,
      ref: r.display_ref,
      method: methodLabelFn(r.payment_method),
      signed_amount: isIn ? Number(r.amount || 0) : -Number(r.amount || 0),
      creator: r.created_by_name || '---',
      note: r.note || ''
    };
  });

  return {
    title: 'SKYCRUMB ERP — SỔ QUỸ TIỀN MẶT & NGÂN HÀNG',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Sổ quỹ Thu Chi',
        title: 'SỔ QUỸ CHI TIẾT PHIẾU THU & PHIẾU CHI',
        subtitle: sub,
        kpis: [
          { label: 'Tổng chứng từ', value: rows.length, type: 'int' },
          { label: 'Tổng thực thu (+)', value: Number(summary.total_in || 0), type: 'vnd', tone: 'ok' },
          { label: 'Tổng thực chi (-)', value: Number(summary.total_out || 0), type: 'vnd', tone: 'warn' },
          { label: 'Tồn quỹ ròng kỳ', value: Number(summary.net_cashflow || 0), type: 'vnd', tone: Number(summary.net_cashflow || 0) >= 0 ? 'ok' : 'danger' }
        ],
        columns: [
          { key: 'code', header: 'Mã chứng từ', type: 'text', width: 16 },
          { key: 'created_at', header: 'Thời gian', type: 'date', width: 19 },
          { key: 'tx_label', header: 'Loại giao dịch', type: 'text', width: 24 },
          { key: 'flow', header: 'Dòng tiền', type: 'text', width: 12 },
          { key: 'category', header: 'Hạng mục', type: 'text', width: 26 },
          { key: 'counterparty', header: 'Đối tượng nộp / nhận', type: 'text', width: 24 },
          { key: 'ref', header: 'Chứng từ gốc', type: 'text', width: 16 },
          { key: 'method', header: 'Phương thức', type: 'text', width: 16 },
          { key: 'signed_amount', header: 'Số tiền (+/- VNĐ)', type: 'vnd', sum: true, toneBySign: true, width: 20 },
          { key: 'creator', header: 'Người lập', type: 'text', width: 18 },
          { key: 'note', header: 'Diễn giải / Ghi chú', type: 'text', width: 28 }
        ],
        rows: mapped
      }
    ]
  };
}

export function buildProductsExcelSpec(products = [], ctx = {}) {
  const totalUnits = products.reduce((s, p) => s + Number(p.wh_qty_available || 0), 0);
  const totalVal = products.reduce((s, p) => s + Number(p.wh_qty_available || 0) * Number(p.cost_price || 0), 0);
  const sub = scopeSubtitle(ctx);

  const mapped = products.map((p) => {
    const avail = Number(p.wh_qty_available || 0);
    const rop = Number(p.min_reorder_level || 0);
    return {
      sku: p.sku,
      name: p.name,
      category: p.category_name || '',
      supplier: p.supplier_name || 'Chưa gắn NCC',
      unit: p.unit || 'Chiếc',
      cost_price: Number(p.cost_price || 0),
      retail_price: Number(p.retail_price || 0),
      wholesale_price: Number(p.wholesale_price || 0),
      avail: { value: avail, tone: avail === 0 ? 'danger' : avail <= rop ? 'warn' : 'ok' },
      rop,
      stock_val: avail * Number(p.cost_price || 0),
      active: p.is_active ? { value: 'Đang bán', tone: 'ok' } : { value: 'Ngừng bán', tone: 'warn' }
    };
  });

  return {
    title: 'SKYCRUMB ERP — DANH MỤC SẢN PHẨM & GIÁ BÁN',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Danh mục Sản phẩm',
        title: 'BẢNG DANH MỤC SẢN PHẨM, GIÁ BÁN & TỒN KHO HIỆN TẠI',
        subtitle: sub,
        kpis: [
          { label: 'Tổng mặt hàng', value: products.length, type: 'int' },
          { label: 'Tổng tồn khả dụng', value: totalUnits, type: 'int', tone: 'ok' },
          { label: 'Tổng vốn tồn kho', value: totalVal, type: 'vnd' }
        ],
        columns: [
          { key: 'sku', header: 'Mã SKU', type: 'text', width: 17 },
          { key: 'name', header: 'Tên sản phẩm', type: 'text', width: 34 },
          { key: 'category', header: 'Loại hàng', type: 'text', width: 18 },
          { key: 'supplier', header: 'Nhà cung cấp', type: 'text', width: 22 },
          { key: 'unit', header: 'ĐVT', type: 'text', width: 9 },
          { key: 'cost_price', header: 'Giá vốn (VNĐ)', type: 'vnd', width: 17 },
          { key: 'retail_price', header: 'Giá bán lẻ (VNĐ)', type: 'vnd', width: 18 },
          { key: 'wholesale_price', header: 'Giá bán sỉ (VNĐ)', type: 'vnd', width: 18 },
          { key: 'avail', header: 'Tồn khả dụng', type: 'int', sum: true, width: 14 },
          { key: 'rop', header: 'Tồn tối thiểu', type: 'int', width: 14 },
          { key: 'stock_val', header: 'Giá trị vốn tồn (VNĐ)', type: 'vnd', sum: true, width: 21 },
          { key: 'active', header: 'Trạng thái', type: 'text', width: 14 }
        ],
        rows: mapped
      }
    ]
  };
}

export function buildSalesExcelSpec(sales = [], ctx = {}) {
  const totalRev = sales.reduce((s, x) => s + Number(x.total_amount || 0), 0);
  const totalDebt = sales.reduce((s, x) => s + Number(x.debt_amount || 0), 0);
  const totalProfit = sales.reduce((s, x) => s + Number(x.est_profit || 0), 0);
  const sub = scopeSubtitle(ctx);

  const mapped = sales.map((s) => ({
    invoice_code: s.invoice_code,
    created_at: s.created_at,
    customer_name: s.customer_name,
    customer_phone: s.customer_phone,
    channel: s.sales_channel,
    warehouse: s.warehouse_code,
    qty: Number(s.total_qty || 0),
    total_amount: Number(s.total_amount || 0),
    est_profit: Number(s.est_profit || 0),
    debt_amount: Number(s.debt_amount || 0),
    pay_status: payStatusText(s.payment_status),
    fulfill_status: fulfillStatusText(s.fulfillment_status)
  }));

  return {
    title: 'SKYCRUMB ERP — DANH SÁCH HÓA ĐƠN BÁN HÀNG',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Hóa đơn Bán hàng',
        title: 'BẢNG THEO DÕI HÓA ĐƠN BÁN HÀNG & CÔNG NỢ PHẢI THU',
        subtitle: sub,
        kpis: [
          { label: 'Số hóa đơn', value: sales.length, type: 'int' },
          { label: 'Tổng doanh thu', value: totalRev, type: 'vnd' },
          { label: 'Lãi ước tính', value: totalProfit, type: 'vnd', tone: totalProfit >= 0 ? 'ok' : 'danger' },
          { label: 'Tổng còn nợ', value: totalDebt, type: 'vnd', tone: totalDebt > 0 ? 'danger' : 'ok' }
        ],
        columns: [
          { key: 'invoice_code', header: 'Mã hóa đơn', type: 'text', width: 16 },
          { key: 'created_at', header: 'Ngày lập', type: 'date', width: 19 },
          { key: 'customer_name', header: 'Khách hàng', type: 'text', width: 24 },
          { key: 'customer_phone', header: 'Số điện thoại', type: 'text', width: 15 },
          { key: 'channel', header: 'Kênh bán', type: 'text', width: 11 },
          { key: 'warehouse', header: 'Kho xuất', type: 'text', width: 13 },
          { key: 'qty', header: 'SL', type: 'int', sum: true, width: 9 },
          { key: 'total_amount', header: 'Tổng tiền (VNĐ)', type: 'vnd', sum: true, width: 18 },
          { key: 'est_profit', header: 'Lãi ước tính (VNĐ)', type: 'vnd', sum: true, toneBySign: true, width: 18 },
          { key: 'debt_amount', header: 'Còn nợ (VNĐ)', type: 'vnd', sum: true, width: 18 },
          { key: 'pay_status', header: 'Thanh toán', type: 'text', width: 16 },
          { key: 'fulfill_status', header: 'Giao vận', type: 'text', width: 15 }
        ],
        rows: mapped
      }
    ]
  };
}

export function buildPurchasesExcelSpec(purchases = [], ctx = {}) {
  const totalAmt = purchases.reduce((s, p) => s + Number(p.total_amount || 0), 0);
  const totalDebt = purchases.reduce((s, p) => s + Number(p.debt_amount || 0), 0);
  const sub = scopeSubtitle(ctx);

  const mapped = purchases.map((p) => ({
    receipt_code: p.receipt_code,
    supplier_invoice_no: p.supplier_invoice_no || '---',
    created_at: p.created_at,
    supplier_name: p.supplier_name,
    warehouse: `${p.warehouse_code} - ${p.warehouse_name}`,
    qty: Number(p.total_qty || 0),
    total_amount: Number(p.total_amount || 0),
    debt_amount: Number(p.debt_amount || 0),
    pay_status: payStatusText(p.payment_status)
  }));

  return {
    title: 'SKYCRUMB ERP — LỊCH SỬ PHIẾU NHẬP HÀNG',
    creator: ctx.creator,
    sheets: [
      {
        name: 'Phiếu Nhập hàng',
        title: 'BẢNG LỊCH SỬ PHIẾU NHẬP HÀNG & CÔNG NỢ NHÀ CUNG CẤP',
        subtitle: sub,
        kpis: [
          { label: 'Số phiếu nhập', value: purchases.length, type: 'int' },
          { label: 'Tổng giá trị nhập', value: totalAmt, type: 'vnd' },
          { label: 'Còn nợ NCC', value: totalDebt, type: 'vnd', tone: totalDebt > 0 ? 'danger' : 'ok' }
        ],
        columns: [
          { key: 'receipt_code', header: 'Mã phiếu nhập', type: 'text', width: 16 },
          { key: 'supplier_invoice_no', header: 'Số HĐ / PO NCC', type: 'text', width: 18 },
          { key: 'created_at', header: 'Ngày lập', type: 'date', width: 19 },
          { key: 'supplier_name', header: 'Nhà cung cấp', type: 'text', width: 28 },
          { key: 'warehouse', header: 'Kho nhận', type: 'text', width: 24 },
          { key: 'qty', header: 'SL nhập', type: 'int', sum: true, width: 11 },
          { key: 'total_amount', header: 'Tổng tiền (VNĐ)', type: 'vnd', sum: true, width: 19 },
          { key: 'debt_amount', header: 'Còn nợ NCC (VNĐ)', type: 'vnd', sum: true, width: 19 },
          { key: 'pay_status', header: 'Thanh toán', type: 'text', width: 16 }
        ],
        rows: mapped
      }
    ]
  };
}
