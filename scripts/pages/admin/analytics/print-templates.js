/* ============================================================================
   SKYCRUMB ERP — A4 PRINTABLE DASHBOARD REPORT TEMPLATES
   ============================================================================ */

import { esc, vnd, num, cashDirectionMeta } from '../shared/formatters.js';

function buildRevenuePrintSection(rep) {
  const s = rep.summary;
  const rows = (rep.invoices || []).map((inv, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td><b>${esc(inv.invoice_code)}</b></td>
      <td>${esc(inv.created_at)}</td>
      <td>${esc(inv.sales_channel)}</td>
      <td>${esc(inv.warehouse_code)}</td>
      <td>${esc(inv.customer_name)}</td>
      <td class="num">${num(inv.total_qty)}</td>
      <td class="num">${vnd(inv.total_amount)}</td>
      <td class="num">${vnd(inv.cogs)}</td>
      <td class="num" style="color:${inv.gross_profit >= 0 ? '#047857' : '#be123c'};">${vnd(inv.gross_profit)}</td>
    </tr>`).join('');

  return {
    title: 'BÁO CÁO DOANH THU & LÃI GỘP CHI TIẾT',
    bodyHtml: `
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;background:#f8fbfe;padding:10px 14px;border:1px solid #d7e4f2;border-radius:8px;">
        <div><small>Tổng Doanh thu (${num(s.total_orders)} đơn)</small><div style="font-weight:800;">${vnd(s.total_revenue)}</div></div>
        <div><small>Tổng Giá vốn</small><div style="font-weight:800;">${vnd(s.total_cogs)}</div></div>
        <div><small>Lãi gộp (${s.gross_margin_pct}%)</small><div style="font-weight:800;color:${s.gross_profit >= 0 ? '#047857' : '#be123c'};">${vnd(s.gross_profit)}</div></div>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead><tr><th>#</th><th>Mã HĐ</th><th>Ngày</th><th>Kênh</th><th>Kho</th><th>Khách hàng</th><th class="num">SL</th><th class="num">Doanh thu</th><th class="num">Giá vốn</th><th class="num">Lãi gộp</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="10" style="text-align:center;padding:18px;">Không có phát sinh trong kỳ</td></tr>'}</tbody>
          <tfoot><tr><td colspan="6">TỔNG CỘNG</td><td class="num">${num(s.total_qty)}</td><td class="num">${vnd(s.total_revenue)}</td><td class="num">${vnd(s.total_cogs)}</td><td class="num">${vnd(s.gross_profit)}</td></tr></tfoot>
        </table>
      </div>`
  };
}

function buildInventoryPrintSection(rep) {
  const s = rep.summary;
  const rows = (rep.rows || []).map((r, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td><b>${esc(r.sku)}</b></td>
      <td>${esc(r.name)}</td>
      <td>${esc(r.unit)}</td>
      <td class="num">${num(r.opening_qty)}</td>
      <td class="num">${num(r.in_qty)}</td>
      <td class="num">${num(r.out_qty)}</td>
      <td class="num">${num(r.adj_qty)}</td>
      <td class="num"><b>${num(r.closing_qty)}</b></td>
      <td class="num">${vnd(r.closing_value)}</td>
    </tr>`).join('');

  return {
    title: 'BÁO CÁO TỔNG HỢP XUẤT – NHẬP – TỒN KHO',
    bodyHtml: `
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;background:#f8fbfe;padding:10px 14px;border:1px solid #d7e4f2;border-radius:8px;">
        <div><small>Tổng sản phẩm đang kiểm kê</small><div style="font-weight:800;">${num(s.sku_count)} mặt hàng</div></div>
        <div><small>Tổng tồn cuối kỳ</small><div style="font-weight:800;">${num(s.total_closing_qty)} sản phẩm</div></div>
        <div><small>Tổng Giá trị tồn kho</small><div style="font-weight:800;color:#0369a1;">${vnd(s.total_closing_value)}</div></div>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead><tr><th>#</th><th>SKU</th><th>Tên sản phẩm</th><th>ĐVT</th><th class="num">Đầu kỳ</th><th class="num">Nhập</th><th class="num">Xuất</th><th class="num">Điều chỉnh</th><th class="num">Cuối kỳ</th><th class="num">Giá trị tồn</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="10" style="text-align:center;padding:18px;">Không có dữ liệu tồn kho phù hợp</td></tr>'}</tbody>
          <tfoot><tr><td colspan="4">TỔNG CỘNG</td><td class="num">${num(s.total_opening_qty)}</td><td class="num">${num(s.total_in_qty)}</td><td class="num">${num(s.total_out_qty)}</td><td class="num">${num(s.total_adj_qty)}</td><td class="num">${num(s.total_closing_qty)}</td><td class="num">${vnd(s.total_closing_value)}</td></tr></tfoot>
        </table>
      </div>`
  };
}

function buildDebtCashflowPrintSection(rep) {
  const s = rep.summary;
  const catRows = (rep.cashflow_by_category || []).map((c, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td>${esc(cashDirectionMeta(c.tx_direction).label)}</td>
      <td><b>${esc(c.category)}</b></td>
      <td class="num">${num(c.count)}</td>
      <td class="num">${c.flow_type === 'IN' ? '+' : '-'}${vnd(c.amount)}</td>
    </tr>`).join('');

  return {
    title: 'BÁO CÁO CÔNG NỢ & LƯU CHUYỂN TIỀN TỆ',
    bodyHtml: `
      <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-bottom:12px;background:#f8fbfe;padding:10px 14px;border:1px solid #d7e4f2;border-radius:8px;">
        <div><small>Phải thu Khách hàng</small><div style="font-weight:800;">${vnd(s.total_receivable_debt)} (${num(s.receivable_count)} khách)</div></div>
        <div><small>Phải trả Nhà cung cấp</small><div style="font-weight:800;">${vnd(s.total_payable_debt)} (${num(s.payable_count)} đơn vị)</div></div>
        <div><small>Tổng Thực thu / Thực chi kỳ</small><div style="font-weight:800;">+${vnd(s.total_in)} / -${vnd(s.total_out)}</div></div>
        <div><small>Dòng tiền ròng kỳ</small><div style="font-weight:800;">${s.net_cashflow >= 0 ? '' : '-'}${vnd(Math.abs(s.net_cashflow))}</div></div>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead><tr><th>#</th><th>Loại giao dịch</th><th>Hạng mục</th><th class="num">Số CT</th><th class="num">Số tiền</th></tr></thead>
          <tbody>${catRows || '<tr><td colspan="5" style="text-align:center;padding:18px;">Chưa phát sinh chứng từ thu chi trong kỳ</td></tr>'}</tbody>
        </table>
      </div>`
  };
}

function buildOverviewPrintSection(overview) {
  const k = overview.kpi;
  const whRows = (overview.warehouse_performance || []).map((w, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td><b>${esc(w.code)}</b> — ${esc(w.name)}</td>
      <td>${esc(w.region)}</td>
      <td class="num">${num(w.orders)}</td>
      <td class="num">${vnd(w.revenue)}</td>
      <td class="num">${num(w.units)} / ${num(w.capacity)}</td>
      <td class="num">${vnd(w.valuation)}</td>
    </tr>`).join('');

  return {
    title: 'BÁO CÁO QUẢN TRỊ TỔNG QUAN ĐA KHO',
    bodyHtml: `
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;background:#f8fbfe;padding:10px 14px;border:1px solid #d7e4f2;border-radius:8px;">
        <div><small>Doanh thu kỳ</small><div style="font-weight:800;">${vnd(k.total_revenue)}</div></div>
        <div><small>Lãi gộp ước tính</small><div style="font-weight:800;color:${k.gross_profit >= 0 ? '#047857' : '#be123c'};">${vnd(k.gross_profit)} (${k.gross_margin_pct}%)</div></div>
        <div><small>Giá trị tồn kho</small><div style="font-weight:800;">${vnd(k.inventory_valuation)}</div></div>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead><tr><th>#</th><th>Kho hàng</th><th>Khu vực</th><th class="num">Đơn bán</th><th class="num">Doanh thu</th><th class="num">Tồn / Sức chứa</th><th class="num">Giá trị tồn</th></tr></thead>
          <tbody>${whRows || '<tr><td colspan="7" style="text-align:center;padding:18px;">Chưa có dữ liệu kho hàng</td></tr>'}</tbody>
        </table>
      </div>`
  };
}

export function buildPrintableReportHtml({ mode, overviewData, reportData, whText, dateText, creator, stamp }) {
  let section = null;
  if (mode === 'revenue' && reportData) section = buildRevenuePrintSection(reportData);
  else if (mode === 'inventory' && reportData) section = buildInventoryPrintSection(reportData);
  else if (mode === 'debt_cashflow' && reportData) section = buildDebtCashflowPrintSection(reportData);
  else if (overviewData) section = buildOverviewPrintSection(overviewData);

  if (!section) return null;

  return {
    title: section.title,
    html: `
      <div class="erp-voucher-a4">
        <div class="erp-voucher-a4-head">
          <div>
            <div style="font-size:1.05rem;font-weight:800;color:#071a33;">CÔNG TY TNHH CÔNG NGHỆ SKYCRUMB STUDIO</div>
            <div style="font-size:0.78rem;color:#476282;">Phạm vi kho: <b>${esc(whText)}</b> • Kỳ báo cáo: <b>${esc(dateText)}</b></div>
          </div>
          <div style="text-align:right;font-size:0.78rem;">
            <div><b>Ngày lập:</b> ${esc(stamp)}</div>
            <div><b>Người lập:</b> ${esc(creator)}</div>
          </div>
        </div>
        <div class="erp-voucher-a4-title"><h2>${esc(section.title)}</h2></div>
        ${section.bodyHtml}
        <div class="erp-sign-grid cols-3">
          <div class="erp-sign-box"><strong>Người lập báo cáo</strong><em>(Ký, họ tên)</em><div>${esc(creator)}</div></div>
          <div class="erp-sign-box"><strong>Kế toán trưởng</strong><em>(Ký, họ tên)</em><div>&nbsp;</div></div>
          <div class="erp-sign-box"><strong>Giám đốc</strong><em>(Ký, đóng dấu)</em><div>&nbsp;</div></div>
        </div>
      </div>`
  };
}
