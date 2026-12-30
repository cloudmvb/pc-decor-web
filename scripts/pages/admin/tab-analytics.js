import {
  ERP,
  apiFetch,
  esc,
  vnd,
  num,
  hasPerm,
  showToast,
  setBanner,
  openDetailModal,
  openPaymentModal,
  paymentBadge,
  fulfillmentBadge,
  paymentMethodLabel,
  downloadCsvUtf8,
  downloadXlsxWorkbook,
  cashDirectionMeta,
  refreshCustomersCache,
  refreshSuppliersCache
} from './api.js';
import {
  createReportStore,
  validateDateRange,
  describeFilterScope,
  sortRowsByColumn,
  formatDeltaText,
  loadSavedFilters,
  saveDashboardFilters,
  buildOverviewCsvData,
  buildRevenueCsvData,
  buildInventoryCsvData,
  buildDebtCashflowCsvData
} from './analytics/view-models.js';
import { buildPrintableReportHtml } from './analytics/print-templates.js';
import {
  buildOverviewExcelSpec,
  buildRevenueExcelSpec,
  buildInventoryExcelSpec,
  buildDebtCashflowExcelSpec
} from './analytics/excel-reports.js';
import {
  renderChannelDonutSvg,
  renderStackedStatusBar,
  renderMiniGaugeSvg,
  renderComboTrendChartSvg,
  renderFinancialFlowChartSvg,
  renderTopProductsBarsHtml,
  renderDualComparisonChartSvg,
  renderBalance7dBarsHtml,
  renderTopCustomersListHtml,
  renderRetentionCohortHtml
} from './analytics/charts.js';

const REPORT_MODES = ['overview', 'revenue', 'inventory', 'debt_cashflow'];
const REPORT_STORE = createReportStore();
const WIDGET_CFG_KEY = 'skycrumb_dashboard_widgets_v1';
const WIDGET_GROUPS = [
  { id: 'comparisons', label: 'So sánh 2 kỳ, Thu chi & Quỹ 7 ngày' },
  { id: 'feeds', label: 'Lãi gộp, Hóa đơn nợ & Khách mới' },
  { id: 'retention', label: 'Top Khách hàng & Giữ chân Cohort' },
  { id: 'channels', label: 'Cơ cấu kênh, Kho & Top Sản phẩm' },
  { id: 'trends', label: 'Xu hướng ngày & Dòng tiền kỳ' },
  { id: 'alerts', label: 'Cảnh báo Tồn kho sắp hết' }
];

function loadWidgetPrefs() {
  const defaults = Object.fromEntries(WIDGET_GROUPS.map((g) => [g.id, true]));
  try {
    const raw = localStorage.getItem(WIDGET_CFG_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? { ...defaults, ...parsed } : defaults;
  } catch {
    return defaults;
  }
}

function saveWidgetPrefs(prefs) {
  try {
    localStorage.setItem(WIDGET_CFG_KEY, JSON.stringify(prefs));
  } catch {}
}

let initialized = false;
let currentPeriod = 'all';
let currentFrom = '';
let currentTo = '';
let currentWhId = '';
let currentMode = 'overview';
let currentQuery = '';
let quickSearchTerm = '';
let widgetPrefs = loadWidgetPrefs();
let revSort = { key: 'created_at', dir: 'desc' };
let xntSort = { key: 'closing_value', dir: 'desc' };
let activeAbort = null;
let requestSeq = 0;

function syncFilterInputs() {
  const periodEl = document.getElementById('anPeriodSel');
  const fromEl = document.getElementById('anDateFrom');
  const toEl = document.getElementById('anDateTo');
  const whEl = document.getElementById('anWhSel');
  if (periodEl) periodEl.value = currentPeriod;
  if (fromEl) fromEl.value = currentFrom;
  if (toEl) toEl.value = currentTo;
  if (whEl) whEl.value = currentWhId;
  document.querySelectorAll('#anReportPills .erp-sub-pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.repMode === currentMode);
  });
}

function persistFilters() {
  saveDashboardFilters({
    period: currentPeriod,
    from: currentFrom,
    to: currentTo,
    warehouseId: currentWhId,
    mode: currentMode
  });
}

function deltaHtml(deltaPct) {
  const text = formatDeltaText(deltaPct);
  if (!text) return '';
  const color = deltaPct > 0 ? '#047857' : deltaPct < 0 ? '#be123c' : 'var(--erp-muted)';
  return ` • <span style="color:${color};font-weight:700;">${esc(text)}</span>`;
}

export async function renderAnalyticsTab() {
  const host = document.getElementById('tab-analytics');
  if (!initialized) {
    initialized = true;
    const saved = loadSavedFilters();
    if (saved) {
      if (saved.period) currentPeriod = saved.period;
      if (saved.from) currentFrom = saved.from;
      if (saved.to) currentTo = saved.to;
      if (saved.mode && REPORT_MODES.includes(saved.mode)) currentMode = saved.mode;
      if (saved.warehouseId && (ERP.meta.warehouses || []).some((w) => String(w.id) === String(saved.warehouseId))) {
        currentWhId = String(saved.warehouseId);
      }
    }

    const whOpts = (ERP.meta.warehouses || [])
      .map((w) => `<option value="${w.id}">${esc(w.code)} — ${esc(w.name)}</option>`)
      .join('');

    const quickCreateItems = [
      { tab: 'pos', label: 'Bán nhanh tại Quầy (POS)', perm: ['SALES'] },
      { tab: 'sales', label: 'Lập Hóa đơn B2B / Online', perm: ['SALES'] },
      { tab: 'purchases', label: 'Tạo Phiếu Nhập kho NCC', perm: ['PURCHASES'] },
      { tab: 'cashbook', label: 'Lập Phiếu Thu / Chi Quỹ', perm: ['SALES', 'PURCHASES', 'CUSTOMERS', 'SUPPLIERS'] },
      { tab: 'inventory', label: 'Điều chuyển Liên kho', perm: ['INVENTORY', 'TRANSFERS'] }
    ]
      .filter((item) => hasPerm(item.perm))
      .map((item) => `<button type="button" class="erp-quick-item" data-quick-tab="${item.tab}"><span>${esc(item.label)}</span><span aria-hidden="true">→</span></button>`)
      .join('');

    const widgetToggleRows = WIDGET_GROUPS.map((g) => `
      <label class="erp-widget-toggle-row">
        <input type="checkbox" data-widget-toggle="${g.id}" ${widgetPrefs[g.id] !== false ? 'checked' : ''} />
        <span>${esc(g.label)}</span>
      </label>`).join('');

    host.innerHTML = `
      <div class="sales-toolbar">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h2 style="margin:0;font-size:1.05rem;font-weight:800;letter-spacing:0.02em;">TỔNG QUAN KINH DOANH &amp; BÁO CÁO</h2>
            <div class="admin-card-sub">Theo dõi doanh thu, lợi nhuận, xuất nhập tồn kho, công nợ và dòng tiền thu chi</div>
          </div>
          <button type="button" class="erp-pill-alert is-clear" id="anActionRequiredPill" title="Bấm để nhảy nhanh tới danh sách cần xử lý">
            <span>Cần xử lý: 0</span>
          </button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input type="search" id="anQuickSearchInput" class="admin-input" style="width:205px;height:36px;" value="${esc(quickSearchTerm)}" placeholder="Tìm nhanh HĐ, khách, SKU..." aria-label="Tìm nhanh trên bảng tổng quan" />
          <select id="anPeriodSel" class="admin-select" style="width:168px;">
            <option value="all">Toàn thời gian</option>
            <option value="today">Hôm nay</option>
            <option value="7days">7 ngày gần nhất</option>
            <option value="30days">30 ngày gần nhất</option>
            <option value="this_month">Tháng này</option>
            <option value="this_year">Năm nay</option>
            <option value="custom">Tùy chọn ngày...</option>
          </select>
          <div class="erp-date-range">
            <label for="anDateFrom">Từ</label>
            <input type="date" id="anDateFrom" />
            <label for="anDateTo">Đến</label>
            <input type="date" id="anDateTo" />
          </div>
          <select id="anWhSel" class="admin-select" style="width:215px;">
            <option value="">Tất cả chi nhánh kho</option>
            ${whOpts}
          </select>
          <button type="button" class="erp-btn erp-btn-primary" id="anRefreshBtn">Lọc / Làm mới</button>
          ${quickCreateItems ? `
            <div class="erp-quick-wrap" id="anQuickCreateWrap">
              <button type="button" class="erp-btn erp-btn-outline" id="anQuickCreateBtn" aria-expanded="false">+ Tạo nhanh ▾</button>
              <div class="erp-quick-menu" id="anQuickCreateMenu" role="menu">${quickCreateItems}</div>
            </div>` : ''}
          <div class="erp-quick-wrap" id="anWidgetCfgWrap">
            <button type="button" class="erp-btn erp-btn-outline" id="anWidgetCfgBtn" aria-expanded="false" title="Tùy chỉnh hiển thị khối thống kê">+ Widget</button>
            <div class="erp-quick-menu" id="anWidgetCfgMenu" role="dialog" aria-label="Tùy chỉnh Widget">${widgetToggleRows}</div>
          </div>
          <button type="button" class="erp-btn erp-btn-outline" id="anExportCsvBtn">Xuất Excel (.xlsx)</button>
          <button type="button" class="erp-btn erp-btn-navy" id="anPrintReportBtn">In Báo cáo (A4)</button>
        </div>
      </div>

      <div id="anFilterBanner" class="erp-alert-banner"></div>

      <div class="erp-sub-pills" id="anReportPills" role="tablist" aria-label="Chế độ Báo cáo">
        <button type="button" class="erp-sub-pill active" data-rep-mode="overview">Tổng quan Điều hành</button>
        <button type="button" class="erp-sub-pill" data-rep-mode="revenue">Báo cáo Doanh thu &amp; Lãi gộp</button>
        <button type="button" class="erp-sub-pill" data-rep-mode="inventory">Báo cáo Xuất – Nhập – Tồn</button>
        <button type="button" class="erp-sub-pill" data-rep-mode="debt_cashflow">Công nợ &amp; Dòng tiền</button>
      </div>

      <div id="anContentBody"></div>
    `;

    bindAnalyticsToolbarEvents();
    syncFilterInputs();
  }

  await loadActiveAnalyticsView();
}

function bindAnalyticsToolbarEvents() {
  const periodEl = document.getElementById('anPeriodSel');
  const fromEl = document.getElementById('anDateFrom');
  const toEl = document.getElementById('anDateTo');
  const whEl = document.getElementById('anWhSel');
  const quickSearchEl = document.getElementById('anQuickSearchInput');
  const quickCreateBtn = document.getElementById('anQuickCreateBtn');
  const quickCreateMenu = document.getElementById('anQuickCreateMenu');
  const widgetCfgBtn = document.getElementById('anWidgetCfgBtn');
  const widgetCfgMenu = document.getElementById('anWidgetCfgMenu');
  const actionPill = document.getElementById('anActionRequiredPill');

  if (quickSearchEl) {
    quickSearchEl.oninput = () => {
      quickSearchTerm = quickSearchEl.value.trim();
      if (currentMode === 'overview' && REPORT_STORE.get('overview')) {
        renderOverviewPanel(REPORT_STORE.get('overview'));
      } else if (currentMode !== 'overview') {
        currentQuery = quickSearchTerm;
        loadActiveAnalyticsView();
      }
    };
  }

  const closeMenus = () => {
    quickCreateMenu?.classList.remove('open');
    quickCreateBtn?.setAttribute('aria-expanded', 'false');
    widgetCfgMenu?.classList.remove('open');
    widgetCfgBtn?.setAttribute('aria-expanded', 'false');
  };

  if (quickCreateBtn && quickCreateMenu) {
    quickCreateBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = !quickCreateMenu.classList.contains('open');
      closeMenus();
      if (willOpen) {
        quickCreateMenu.classList.add('open');
        quickCreateBtn.setAttribute('aria-expanded', 'true');
      }
    };
    quickCreateMenu.querySelectorAll('[data-quick-tab]').forEach((btn) => {
      btn.onclick = () => {
        closeMenus();
        if (ERP.switchTab) ERP.switchTab(btn.dataset.quickTab);
      };
    });
  }

  if (widgetCfgBtn && widgetCfgMenu) {
    widgetCfgBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = !widgetCfgMenu.classList.contains('open');
      closeMenus();
      if (willOpen) {
        widgetCfgMenu.classList.add('open');
        widgetCfgBtn.setAttribute('aria-expanded', 'true');
      }
    };
    widgetCfgMenu.querySelectorAll('[data-widget-toggle]').forEach((chk) => {
      chk.onchange = () => {
        widgetPrefs[chk.dataset.widgetToggle] = Boolean(chk.checked);
        saveWidgetPrefs(widgetPrefs);
        if (currentMode === 'overview' && REPORT_STORE.get('overview')) {
          renderOverviewPanel(REPORT_STORE.get('overview'));
        }
      };
    });
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#anQuickCreateWrap') && !e.target.closest('#anWidgetCfgWrap')) {
      closeMenus();
    }
  });

  if (actionPill) {
    actionPill.onclick = async () => {
      if (currentMode !== 'overview') {
        currentMode = 'overview';
        syncFilterInputs();
        persistFilters();
        await loadActiveAnalyticsView();
      }
      const target = document.getElementById('anUnpaidSection') || document.getElementById('anActionAlertsSection');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.remove('erp-section-flash');
        void target.offsetWidth;
        target.classList.add('erp-section-flash');
        setTimeout(() => target.classList.remove('erp-section-flash'), 1600);
      }
    };
  }

  periodEl.onchange = () => {
    currentPeriod = periodEl.value;
    if (currentPeriod !== 'custom') {
      currentFrom = '';
      currentTo = '';
      fromEl.value = '';
      toEl.value = '';
      REPORT_STORE.clear();
      persistFilters();
      loadActiveAnalyticsView();
    } else {
      persistFilters();
    }
  };

  const onDateChange = () => {
    currentFrom = fromEl.value;
    currentTo = toEl.value;
    if (currentFrom || currentTo) {
      currentPeriod = 'custom';
      periodEl.value = 'custom';
    }
    REPORT_STORE.clear();
    persistFilters();
  };
  fromEl.onchange = onDateChange;
  toEl.onchange = onDateChange;

  whEl.onchange = () => {
    currentWhId = whEl.value;
    REPORT_STORE.clear();
    persistFilters();
    loadActiveAnalyticsView();
  };

  document.getElementById('anRefreshBtn').onclick = () => {
    currentFrom = fromEl.value;
    currentTo = toEl.value;
    currentPeriod = (currentFrom || currentTo) ? 'custom' : periodEl.value;
    REPORT_STORE.clear();
    persistFilters();
    loadActiveAnalyticsView();
  };

  document.getElementById('anExportCsvBtn').onclick = exportActiveReportCsv;
  document.getElementById('anPrintReportBtn').onclick = printActiveReportA4;

  document.querySelectorAll('#anReportPills .erp-sub-pill').forEach((btn) => {
    btn.onclick = () => {
      currentMode = btn.dataset.repMode || 'overview';
      currentQuery = '';
      syncFilterInputs();
      persistFilters();
      loadActiveAnalyticsView();
    };
  });
}

function buildFilterQueryParams(extra = {}) {
  const qs = new URLSearchParams();
  if (currentFrom || currentTo) {
    qs.set('period', 'custom');
    if (currentFrom) qs.set('from', currentFrom);
    if (currentTo) qs.set('to', currentTo);
  } else {
    qs.set('period', currentPeriod === 'custom' ? 'all' : currentPeriod);
  }
  if (currentWhId) qs.set('warehouse_id', currentWhId);
  if (currentQuery) qs.set('q', currentQuery);
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, v);
  }
  return qs;
}

async function loadActiveAnalyticsView() {
  setBanner('anFilterBanner', '', '');
  const rangeCheck = validateDateRange(currentFrom, currentTo);
  if (!rangeCheck.ok) {
    setBanner('anFilterBanner', 'err', rangeCheck.message);
    return;
  }

  if (activeAbort) activeAbort.abort();
  const controller = new AbortController();
  activeAbort = controller;
  const seq = ++requestSeq;

  const bodyEl = document.getElementById('anContentBody');
  const refreshBtn = document.getElementById('anRefreshBtn');
  if (bodyEl) bodyEl.style.opacity = '0.62';
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    if (currentMode === 'overview') {
      const qs = buildFilterQueryParams();
      const data = await apiFetch(`/api/analytics/overview?${qs.toString()}`, { signal: controller.signal });
      if (seq !== requestSeq) return;
      REPORT_STORE.set('overview', data);
      renderOverviewPanel(data);
      return;
    }

    const mode = currentMode;
    const qs = buildFilterQueryParams({ type: mode });
    const rep = await apiFetch(`/api/reports/summary?${qs.toString()}`, { signal: controller.signal });
    if (seq !== requestSeq) return;
    REPORT_STORE.set(mode, rep);
    if (mode === 'revenue') renderRevenueReportPanel(rep);
    else if (mode === 'inventory') renderInventoryXntPanel(rep);
    else renderDebtCashflowPanel(rep);
  } catch (err) {
    if (err?.name === 'AbortError' || seq !== requestSeq) return;
    REPORT_STORE.clear(currentMode);
    setBanner('anFilterBanner', 'err', err.message);
  } finally {
    if (seq === requestSeq) {
      if (bodyEl) bodyEl.style.opacity = '1';
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }
}

function deltaPillHtml(deltaPct) {
  if (deltaPct === null || deltaPct === undefined) return '';
  const n = Number(deltaPct);
  if (!Number.isFinite(n)) return '';
  const cls = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
  const sign = n > 0 ? '+' : '';
  return `<span class="erp-delta-pill ${cls}">${sign}${n}%</span>`;
}

function normSearch(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

/* ============================================================================
 *  MODE 1: OVERVIEW DASHBOARD
 * ============================================================================ */
function renderOverviewPanel(data) {
  const body = document.getElementById('anContentBody');
  const k = data.kpi || {};
  const totalOrd = Number(k.total_orders || 0);
  const qNorm = normSearch(quickSearchTerm);
  const matchQ = (text) => !qNorm || normSearch(text).includes(qNorm);
  const updatedAt = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const clockSvg = '<svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.6" stroke="currentColor" stroke-width="1.3"/><path d="M7 4v3.2l2.1 1.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

  const actionCount = Number(k.action_required_count ?? ((k.low_stock_sku_count || 0) + (data.unpaid_alerts_total || 0)));
  const actionPill = document.getElementById('anActionRequiredPill');
  if (actionPill) {
    actionPill.classList.toggle('is-clear', actionCount === 0);
    actionPill.innerHTML = actionCount > 0
      ? `<span>Cần xử lý (${num(actionCount)})</span>`
      : '<span>Hệ thống ổn định</span>';
  }

  const whPerfHtml = (data.warehouse_performance || []).length
    ? (data.warehouse_performance || []).map((w) => {
      const isSelected = String(currentWhId) === String(w.warehouse_id);
      return `
        <div class="erp-progress-row erp-wh-gauge-row" data-wh-filter-id="${w.warehouse_id}" style="cursor:pointer;${isSelected ? 'background:#f0f9ff;border-radius:10px;padding:6px 8px;border:1px solid #bae6fd;' : ''}" title="${isSelected ? 'Bấm để bỏ lọc kho' : `Bấm để lọc báo cáo theo ${esc(w.code)}`}">
          ${renderMiniGaugeSvg(w.utilization_pct, w.code)}
          <div style="min-width:0;flex:1;">
            <div class="erp-progress-top">
              <span>${esc(w.code)} • ${esc(w.region)}</span>
              <span>${num(w.units)} / ${num(w.capacity)} SP</span>
            </div>
            <div class="erp-progress-track">
              <div class="erp-progress-fill ${w.utilization_pct > 80 ? 'warn' : ''}" style="width:${Math.min(100, Math.max(2, w.utilization_pct))}%;"></div>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:0.7rem;color:var(--erp-muted);margin-top:3px;">
              <span>Doanh thu: <b>${vnd(w.revenue)}</b> (${w.orders} đơn)</span>
              <span>Giá trị kho: <b>${vnd(w.valuation)}</b></span>
            </div>
          </div>
        </div>`;
    }).join('')
    : '<div style="font-size:0.8rem;color:var(--erp-muted);">Chưa có dữ liệu chi nhánh kho.</div>';

  const lowStockFiltered = (data.low_stock_alerts || []).filter((a) => matchQ(`${a.sku} ${a.name}`));
  const ropRows = lowStockFiltered.map((a) => `
    <tr>
      <td><b>${esc(a.sku)}</b></td>
      <td>${esc(a.name)}</td>
      <td class="num"><span class="erp-badge ${a.qty_available === 0 ? 'danger' : 'warn'}">${num(a.qty_available)}</span></td>
      <td class="num">${num(a.min_reorder_level)}</td>
      <td style="text-align:right;">
        ${hasPerm(['PURCHASES']) ? `<button type="button" class="erp-btn sm erp-btn-primary" data-jump-purchase="${a.product_id}">Nhập hàng ngay</button>` : '<span class="erp-badge warn">Cần bổ sung</span>'}
      </td>
    </tr>`).join('');

  const recentFiltered = (data.recent_payments || []).filter((p) => matchQ(`${p.payment_code} ${p.counterparty} ${p.ref_code} ${p.category}`));
  const recentRowsHtml = recentFiltered.length
    ? recentFiltered.map((p) => `
      <div class="erp-feed-row is-clickable" data-jump-cashbook="${esc(p.payment_code)}" title="Bấm để mở Sổ quỹ Thu Chi">
        <div class="erp-feed-main">
          <div class="erp-feed-amt">${p.flow_type === 'IN' ? '+' : '-'}${vnd(p.amount)}</div>
          <div class="erp-feed-meta">${esc(String(p.created_at || '').slice(0, 16))} &bull; ${esc(p.counterparty)} (${esc(p.ref_code)})</div>
        </div>
        <span class="erp-badge ${p.status_cls}">${esc(p.status_label)}</span>
      </div>`).join('')
    : '<div class="erp-empty-panel">Chưa có giao dịch thu chi phù hợp bộ lọc.</div>';

  const unpaidFiltered = (data.unpaid_alerts || []).filter((u) => matchQ(`${u.invoice_code} ${u.customer_name} ${u.customer_phone}`));
  const unpaidRowsHtml = unpaidFiltered.length
    ? unpaidFiltered.map((u) => `
      <div class="erp-feed-row is-clickable" data-unpaid-inv-id="${u.id}" title="Bấm để xem chi tiết hóa đơn ${esc(u.invoice_code)}">
        <div class="erp-feed-main">
          <div class="erp-feed-amt" style="color:#be123c;">${vnd(u.debt_amount)}</div>
          <div class="erp-feed-meta">${esc(u.invoice_code)} &bull; ${esc(u.customer_name)} (${esc(String(u.created_at || '').slice(0, 10))})</div>
        </div>
        ${u.customer_id && hasPerm(['SALES', 'CUSTOMERS'])
          ? `<button type="button" class="erp-btn sm erp-btn-ok erp-collect-mini" data-collect-cust-id="${u.customer_id}" data-collect-cust-name="${esc(u.customer_name)}" data-collect-debt="${u.debt_amount}">Thu nợ</button>`
          : `<span class="erp-badge danger">${esc(u.payment_status === 'PARTIAL' ? 'Thu 1 phần' : 'Chưa thu')}</span>`}
      </div>`).join('')
    : '<div class="erp-empty-panel" style="color:#047857;">Tất cả hóa đơn trong kỳ đều đã thu đủ công nợ.</div>';

  const topProdFiltered = (data.top_products || []).filter((p) => matchQ(`${p.sku} ${p.name}`));
  const topCustFiltered = (data.top_customers || []).filter((c) => matchQ(`${c.code} ${c.name} ${c.customer_type}`));

  const cmp = data.period_comparisons || {};
  const cmpGross = cmp.gross_volume || {};
  const cmpProfit = cmp.net_profit || {};
  const cmpCust = cmp.new_customers || {};

  const fulfillment = data.fulfillment_breakdown || {};
  const payBreakdown = data.payment_breakdown || {};
  const cashLabel = k.warehouse_scoped_cashflow ? 'Quỹ kho kỳ' : 'Quỹ ròng kỳ';

  const channelDonutHtml = renderChannelDonutSvg(data.channel_breakdown || {}, totalOrd);
  const fulfillStackedHtml = renderStackedStatusBar([
    { label: 'Hoàn tất', count: fulfillment.COMPLETED || 0, color: '#059669', badge: 'ok' },
    { label: 'Đang giao', count: fulfillment.DELIVERED || 0, color: '#0284c7', badge: 'info' },
    { label: 'Đang xử lý', count: fulfillment.PROCESSING || 0, color: '#d97706', badge: 'warn' }
  ], 'Tỷ lệ giao vận đơn hàng');
  const payStackedHtml = renderStackedStatusBar([
    { label: 'Đã thu đủ', count: payBreakdown.PAID || 0, color: '#059669', badge: 'ok' },
    { label: 'Thu một phần', count: payBreakdown.PARTIAL || 0, color: '#f59e0b', badge: 'warn' },
    { label: 'Chưa thu', count: payBreakdown.UNPAID || 0, color: '#be123c', badge: 'danger' }
  ], 'Trạng thái thanh toán đơn hàng');

  body.innerHTML = `
    <div class="sales-stats-grid">
      <div class="sales-stat-card">
        <div class="erp-card-head-row" style="margin:0;">
          <div class="sales-stat-label">Doanh thu bán hàng</div>
          <span class="erp-info-tip" title="Tổng giá trị tất cả hóa đơn bán hàng (gồm POS Showroom, B2B và WEB3D) trong kỳ đang lọc.">i</span>
        </div>
        <div class="sales-stat-value">${vnd(k.total_revenue)}</div>
        <div class="sales-stat-sub">Lãi gộp: <b style="color:${k.gross_profit >= 0 ? 'var(--erp-ok)' : '#be123c'};">${vnd(k.gross_profit)} (${k.gross_margin_pct}%)</b>${deltaHtml(k.revenue_delta_pct)}</div>
      </div>
      <div class="sales-stat-card navy">
        <div class="erp-card-head-row" style="margin:0;">
          <div class="sales-stat-label">Đơn hàng &amp; Sổ quỹ ròng</div>
          <span class="erp-info-tip" title="Số lượng hóa đơn và chênh lệch Thực thu trừ Thực chi trên Sổ quỹ.">i</span>
        </div>
        <div class="sales-stat-value">${num(k.total_orders)} hóa đơn</div>
        <div class="sales-stat-sub">TB/đơn: <b>${vnd(k.avg_order_value)}</b> • ${cashLabel}: <b>${vnd(k.net_cashflow_period || 0)}</b>${deltaHtml(k.orders_delta_pct)}</div>
      </div>
      <div class="sales-stat-card ok">
        <div class="erp-card-head-row" style="margin:0;">
          <div class="sales-stat-label">Định giá tồn kho</div>
          <span class="erp-info-tip" title="Tổng tồn kho vật lý nhân với giá vốn nhập kho bình quân hiện hành của từng sản phẩm.">i</span>
        </div>
        <div class="sales-stat-value">${vnd(k.inventory_valuation)}</div>
        <div class="sales-stat-sub">${num(k.total_units_in_stock)} đơn vị • ${num(k.total_products)} mặt hàng${k.in_transit_transfer_count ? ` • <b>${k.in_transit_transfer_count} phiếu đang chuyển</b>` : ''}</div>
      </div>
      <div class="sales-stat-card warn">
        <div class="erp-card-head-row" style="margin:0;">
          <div class="sales-stat-label">Công nợ phải thu</div>
          <span class="erp-info-tip" title="Tổng số tiền khách hàng còn nợ và tỷ lệ tiền thực thu trên doanh thu phát sinh.">i</span>
        </div>
        <div class="sales-stat-value">${vnd(k.total_receivable_debt)}</div>
        <div class="sales-stat-sub">Tỷ lệ thu: <b>${k.collection_rate_pct ?? 0}%</b> • ${num(k.total_customers)} khách hàng</div>
      </div>
      <div class="sales-stat-card danger">
        <div class="erp-card-head-row" style="margin:0;">
          <div class="sales-stat-label">Công nợ phải trả</div>
          <span class="erp-info-tip" title="Công nợ còn phải thanh toán cho Nhà cung cấp và số mặt hàng chạm ngưỡng đặt hàng tối thiểu (ROP).">i</span>
        </div>
        <div class="sales-stat-value">${vnd(k.total_payable_debt)}</div>
        <div class="sales-stat-sub">Nhập kỳ: <b>${vnd(k.total_purchases)}</b> • Sắp hết hàng: <b>${k.low_stock_sku_count}</b></div>
      </div>
    </div>

    ${widgetPrefs.comparisons !== false ? `
    <div class="sales-charts-row" data-widget-group="comparisons">
      <div class="sales-chart-card">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>So sánh Doanh thu 2 kỳ</h3>
            <span class="erp-info-tip" title="Đường xanh biểu thị doanh thu kỳ hiện tại, đường xám biểu thị kỳ liền trước cùng độ dài ngày.">i</span>
            ${deltaPillHtml(cmpGross.delta_pct)}
          </div>
        </div>
        <div class="erp-card-subnote">${esc(cmpGross.current_label || 'Kỳ hiện tại')} vs ${esc(cmpGross.previous_label || 'Kỳ trước')}</div>
        ${renderDualComparisonChartSvg(cmpGross, { unitType: 'vnd', ariaLabel: 'Biểu đồ so sánh doanh thu hai kỳ' })}
        <div class="erp-widget-foot">
          <button type="button" class="erp-foot-link" data-switch-rep-mode="revenue">Xem báo cáo doanh thu →</button>
          <span class="erp-updated-clock">${clockSvg} Cập nhật lúc ${esc(updatedAt)}</span>
        </div>
      </div>

      <div class="sales-chart-card">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>Giao dịch Thu – Chi gần đây</h3>
            <span class="erp-info-tip" title="6 chứng từ Thu / Chi mới nhất phát sinh trên Sổ quỹ theo phạm vi kho đang chọn.">i</span>
          </div>
          <span class="erp-badge info">${num(recentFiltered.length)} phiếu</span>
        </div>
        <div class="erp-card-subnote">Hoạt động thanh toán mới nhất</div>
        <div class="erp-feed-list">${recentRowsHtml}</div>
        <div class="erp-widget-foot">
          <button type="button" class="erp-foot-link" data-switch-rep-mode="debt_cashflow">Xem Sổ quỹ &amp; Dòng tiền →</button>
          <span class="erp-updated-clock">${clockSvg} Cập nhật lúc ${esc(updatedAt)}</span>
        </div>
      </div>

      <div class="sales-chart-card">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>Số dư Quỹ &amp; Luân chuyển 7 ngày</h3>
            <span class="erp-info-tip" title="Số dư Sổ quỹ ròng tích lũy và giá trị hàng đang điều chuyển / công nợ hóa đơn chờ thu.">i</span>
          </div>
        </div>
        <div class="erp-card-subnote">Biến động dòng tiền 7 ngày liên tiếp</div>
        ${renderBalance7dBarsHtml(data.balance_overview || {})}
        <div class="erp-widget-foot">
          <button type="button" class="erp-foot-link" data-switch-rep-mode="debt_cashflow">Xem lịch sử công nợ →</button>
          <span class="erp-updated-clock">${clockSvg} Cập nhật lúc ${esc(updatedAt)}</span>
        </div>
      </div>
    </div>` : ''}

    ${widgetPrefs.feeds !== false ? `
    <div class="sales-charts-row" data-widget-group="feeds">
      <div class="sales-chart-card">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>Lãi gộp thuần vs Kỳ trước</h3>
            <span class="erp-info-tip" title="Doanh thu trừ giá vốn hàng bán tại thời điểm xuất kho theo từng khoảng thời gian.">i</span>
            ${deltaPillHtml(cmpProfit.delta_pct)}
          </div>
        </div>
        <div class="erp-card-subnote">Biên lãi gộp kỳ lọc: <b>${k.gross_margin_pct ?? 0}%</b></div>
        ${renderDualComparisonChartSvg(cmpProfit, { unitType: 'vnd', ariaLabel: 'Biểu đồ so sánh lãi gộp thuần hai kỳ' })}
        <div class="erp-widget-foot">
          <button type="button" class="erp-foot-link" data-switch-rep-mode="revenue">Chi tiết biên lãi gộp →</button>
          <span class="erp-updated-clock">${clockSvg} Cập nhật lúc ${esc(updatedAt)}</span>
        </div>
      </div>

      <div class="sales-chart-card" id="anUnpaidSection">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>Hóa đơn Chưa thu / Cần đối soát</h3>
            <span class="erp-info-tip" title="Danh sách hóa đơn còn dư nợ ưu tiên từ giá trị cao đến thấp. Bấm vào dòng để xem chi tiết hoặc Thu nợ.">i</span>
          </div>
          <span class="erp-badge ${Number(data.unpaid_alerts_total || 0) > 0 ? 'danger' : 'ok'}">${num(data.unpaid_alerts_total || 0)} đơn</span>
        </div>
        <div class="erp-card-subnote">Tổng chờ thu: <b style="color:#be123c;">${vnd(data.unpaid_alerts_amount || 0)}</b></div>
        <div class="erp-feed-list">${unpaidRowsHtml}</div>
        <div class="erp-widget-foot">
          <span>Hiển thị ${num(unpaidFiltered.length)} / <button type="button" class="erp-foot-link" data-switch-rep-mode="debt_cashflow">${num(data.unpaid_alerts_total || 0)} kết quả</button></span>
          <span class="erp-updated-clock">${clockSvg} Cập nhật lúc ${esc(updatedAt)}</span>
        </div>
      </div>

      <div class="sales-chart-card">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>Khách hàng Mới vs Kỳ trước</h3>
            <span class="erp-info-tip" title="Số khách hàng phát sinh giao dịch hoặc tạo tài khoản mới trong kỳ so với kỳ liền trước.">i</span>
            ${deltaPillHtml(cmpCust.delta_pct)}
          </div>
        </div>
        <div class="erp-card-subnote">Tổng khách hệ thống: <b>${num(k.total_customers)}</b> khách hàng</div>
        ${renderDualComparisonChartSvg(cmpCust, { unitType: 'count', ariaLabel: 'Biểu đồ tăng trưởng khách hàng mới' })}
        <div class="erp-widget-foot">
          <button type="button" class="erp-foot-link" data-jump-partners="1">Xem danh sách khách hàng →</button>
          <span class="erp-updated-clock">${clockSvg} Cập nhật lúc ${esc(updatedAt)}</span>
        </div>
      </div>
    </div>` : ''}

    ${widgetPrefs.retention !== false ? `
    <div class="sales-charts-row cols-2" data-widget-group="retention">
      <div class="sales-chart-card">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>Khách hàng Chi tiêu Cao nhất</h3>
            <span class="erp-info-tip" title="Xếp hạng theo tổng doanh thu hóa đơn đã phát sinh trong khoảng thời gian đang lọc.">i</span>
          </div>
          <span class="erp-badge navy">${num(topCustFiltered.length)} khách</span>
        </div>
        <div class="erp-card-subnote">Bấm vào khách hàng để lọc danh sách hóa đơn liên quan</div>
        ${renderTopCustomersListHtml(topCustFiltered)}
      </div>

      <div class="sales-chart-card">
        <div class="erp-card-head-row">
          <div class="erp-card-head-left">
            <h3>Giữ chân Doanh thu theo Cohort (12 tháng)</h3>
            <span class="erp-info-tip" title="Tỷ lệ doanh thu quay lại qua từng tháng (M0 = tháng mua đầu tiên 100%, M1..M11 = các tháng tiếp theo).">i</span>
          </div>
        </div>
        <div class="erp-card-subnote">Phân tích vòng đời khách hàng theo tháng gia nhập đầu tiên</div>
        ${renderRetentionCohortHtml(data.retention_cohort || {})}
      </div>
    </div>` : ''}

    ${widgetPrefs.channels !== false ? `
    <div class="sales-charts-row" data-widget-group="channels">
      <div class="sales-chart-card">
        <h3>Cơ cấu Kênh bán &amp; Trạng thái đơn</h3>
        ${channelDonutHtml}
        <div class="erp-chart-subblock">
          <div class="erp-chart-subtitle">Tiến độ Giao vận</div>
          ${fulfillStackedHtml}
        </div>
        <div class="erp-chart-subblock">
          <div class="erp-chart-subtitle">Tình trạng Thanh toán</div>
          ${payStackedHtml}
        </div>
      </div>

      <div class="sales-chart-card">
        <h3>Công suất &amp; Hiệu suất Chi nhánh Kho</h3>
        ${whPerfHtml}
      </div>

      <div class="sales-chart-card">
        <h3>Top Sản phẩm Doanh thu Cao nhất</h3>
        ${renderTopProductsBarsHtml(topProdFiltered)}
      </div>
    </div>` : ''}

    ${widgetPrefs.trends !== false ? `
    <div class="sales-charts-row cols-2" data-widget-group="trends">
      <div class="sales-chart-card">
        <h3>Xu hướng Doanh thu &amp; Lãi gộp theo ngày</h3>
        ${renderComboTrendChartSvg(data.revenue_trend || [])}
      </div>

      <div class="sales-chart-card">
        <h3>So sánh Dòng tiền &amp; Hiệu quả Tài chính kỳ</h3>
        ${renderFinancialFlowChartSvg(k)}
      </div>
    </div>` : ''}

    ${widgetPrefs.alerts !== false ? `
    <div class="sales-chart-card" id="anActionAlertsSection" data-widget-group="alerts" style="margin-top:14px;">
      ${Array.isArray(data.loss_price_alerts) && data.loss_price_alerts.length ? `
        <div class="erp-margin-strip is-loss" id="anLossPriceAlertBox" style="margin-top:0;margin-bottom:12px;">
          <div>
            <strong>Cảnh báo Giá bán dưới Giá vốn (${num(data.loss_price_alerts.length)} sản phẩm):</strong>
            ${data.loss_price_alerts.slice(0, 4).map((p) => `[${esc(p.sku)}] ${esc(p.name)} (Lỗ ${vnd(p.loss_per_unit)}/đv)`).join(' • ')}
          </div>
          <button type="button" class="erp-btn sm erp-btn-danger-solid" data-jump-products="1">Điều chỉnh giá ngay</button>
        </div>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h3 style="margin:0;">Cảnh báo Sắp hết hàng</h3>
        <span class="erp-badge ${k.low_stock_sku_count > 0 ? 'danger' : 'ok'}">${k.low_stock_sku_count} sản phẩm cần nhập</span>
      </div>
      ${ropRows ? `
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead><tr><th>Mã hàng</th><th>Sản phẩm</th><th class="num">Khả dụng</th><th class="num">Tối thiểu</th><th></th></tr></thead>
            <tbody>${ropRows}</tbody>
          </table>
        </div>` : '<div style="font-size:0.82rem;color:var(--erp-ok);font-weight:700;">Tất cả sản phẩm phù hợp đều đạt mức tồn kho an toàn.</div>'}
    </div>` : ''}
  `;

  // Bind dual comparison interactive hover crosshairs
  body.querySelectorAll('[data-dual-chart]').forEach((wrap) => {
    const svg = wrap.querySelector('svg');
    const tip = wrap.querySelector('[data-dual-tip]');
    const line = wrap.querySelector('[data-dual-line]');
    const dotCurr = wrap.querySelector('[data-dual-dot-curr]');
    const dotPrev = wrap.querySelector('[data-dual-dot-prev]');
    if (!svg || !tip || !line || !dotCurr || !dotPrev) return;

    const hide = () => {
      tip.classList.remove('show');
      line.style.display = 'none';
      dotCurr.style.display = 'none';
      dotPrev.style.display = 'none';
    };

    wrap.querySelectorAll('[data-cmp-idx]').forEach((rect) => {
      rect.addEventListener('mouseenter', () => {
        const cx = rect.dataset.cx;
        line.setAttribute('x1', cx);
        line.setAttribute('x2', cx);
        line.style.display = 'block';

        dotCurr.setAttribute('cx', cx);
        dotCurr.setAttribute('cy', rect.dataset.cyCurr);
        dotCurr.style.display = 'block';

        dotPrev.setAttribute('cx', cx);
        dotPrev.setAttribute('cy', rect.dataset.cyPrev);
        dotPrev.style.display = 'block';

        tip.innerHTML = `<div><b>${esc(rect.dataset.lbl)}</b>: ${esc(rect.dataset.currTxt)}</div><div style="color:#cbd5e1;">Kỳ trước (${esc(rect.dataset.prevLbl)}): ${esc(rect.dataset.prevTxt)}</div>`;
        tip.classList.add('show');
      });
    });

    svg.addEventListener('mouseleave', hide);
  });

  // Bind cohort heatmap cell hover/focus readout
  body.querySelectorAll('[data-cohort-cell]').forEach((cell) => {
    const updateReadout = () => {
      const card = cell.closest('.sales-chart-card');
      const readout = card?.querySelector('[data-cohort-readout]');
      if (readout && cell.dataset.cohortTip) {
        readout.textContent = cell.dataset.cohortTip;
      }
    };
    cell.addEventListener('mouseenter', updateReadout);
    cell.addEventListener('focus', updateReadout);
  });

  // Bind footer report mode switches
  body.querySelectorAll('[data-switch-rep-mode]').forEach((btn) => {
    btn.onclick = () => {
      currentMode = btn.dataset.switchRepMode || 'overview';
      syncFilterInputs();
      persistFilters();
      loadActiveAnalyticsView();
    };
  });

  body.querySelectorAll('[data-jump-cashbook]').forEach((row) => {
    row.onclick = () => {
      if (ERP.switchTab && hasPerm(['SALES', 'PURCHASES', 'CUSTOMERS', 'SUPPLIERS'])) {
        ERP.switchTab('cashbook');
      }
    };
  });

  body.querySelectorAll('[data-jump-partners]').forEach((btn) => {
    btn.onclick = () => {
      if (ERP.switchTab) ERP.switchTab('partners');
    };
  });

  body.querySelectorAll('[data-unpaid-inv-id]').forEach((row) => {
    row.onclick = () => openInvoiceDetailModal(Number(row.dataset.unpaidInvId));
  });

  body.querySelectorAll('[data-collect-cust-id]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      openPaymentModal({
        direction: 'RECEIPT_FROM_CUSTOMER',
        entityId: Number(btn.dataset.collectCustId),
        entityName: btn.dataset.collectCustName || 'Khách hàng',
        currentDebt: Number(btn.dataset.collectDebt || 0),
        onDone: async () => {
          await refreshCustomersCache();
          REPORT_STORE.clear();
          await loadActiveAnalyticsView();
        }
      });
    };
  });

  body.querySelectorAll('[data-cust-filter-name]').forEach((row) => {
    row.onclick = () => {
      currentQuery = row.dataset.custFilterName || '';
      currentMode = 'revenue';
      syncFilterInputs();
      persistFilters();
      loadActiveAnalyticsView();
    };
  });

  body.querySelectorAll('[data-jump-purchase]').forEach((btn) => {
    btn.onclick = () => {
      if (ERP.switchTab) {
        ERP.switchTab('purchases', {
          preloadProductId: Number(btn.dataset.jumpPurchase),
          preloadWarehouseId: currentWhId ? Number(currentWhId) : null
        });
      }
    };
  });

  body.querySelectorAll('[data-jump-products]').forEach((btn) => {
    btn.onclick = () => {
      if (ERP.switchTab) ERP.switchTab('products');
    };
  });

  body.querySelectorAll('[data-trend-date]').forEach((col) => {
    col.onclick = () => {
      const dateStr = col.dataset.trendDate;
      if (!dateStr || dateStr === 'N/A') return;
      currentPeriod = 'custom';
      currentFrom = dateStr;
      currentTo = dateStr;
      currentMode = 'revenue';
      currentQuery = '';
      REPORT_STORE.clear();
      syncFilterInputs();
      persistFilters();
      loadActiveAnalyticsView();
    };
  });

  body.querySelectorAll('[data-wh-filter-id]').forEach((row) => {
    row.onclick = () => {
      const whId = String(row.dataset.whFilterId || '');
      currentWhId = currentWhId === whId ? '' : whId;
      REPORT_STORE.clear();
      syncFilterInputs();
      persistFilters();
      loadActiveAnalyticsView();
    };
  });

  body.querySelectorAll('[data-top-sku-id]').forEach((row) => {
    row.onclick = () => openSkuLedgerModal(Number(row.dataset.topSkuId));
  });
}

/* ============================================================================
 *  MODE 2: REVENUE & GROSS PROFIT REPORT
 * ============================================================================ */
function renderRevenueReportPanel(rep) {
  const body = document.getElementById('anContentBody');
  const s = rep.summary;

  const chRows = (rep.by_channel || []).map((c) => {
    const margin = c.margin_pct ?? (c.revenue > 0 ? (Math.round((c.gross_profit / c.revenue) * 1000) / 10) : 0);
    return `
      <tr>
        <td><b>${esc(c.label)}</b></td>
        <td class="num">${num(c.orders)}</td>
        <td class="num">${num(c.qty)}</td>
        <td class="num"><b>${vnd(c.revenue)}</b> <small style="color:var(--erp-muted);">(${c.revenue_share_pct ?? 0}%)</small></td>
        <td class="num">${vnd(c.cogs)}</td>
        <td class="num" style="color:${c.gross_profit >= 0 ? '#047857' : '#be123c'};font-weight:800;">${vnd(c.gross_profit)}</td>
        <td class="num"><span class="erp-badge ${margin >= 15 ? 'ok' : margin < 0 ? 'danger' : 'info'}">${margin}%</span></td>
      </tr>`;
  }).join('');

  const sortedInvoices = sortRowsByColumn(
    rep.invoices || [],
    revSort,
    new Set(['total_qty', 'total_amount', 'cogs', 'gross_profit', 'margin_pct', 'debt_amount'])
  );

  const invRows = sortedInvoices.map((inv) => `
    <tr data-rev-inv-id="${inv.id}" style="cursor:pointer;" title="Bấm để xem chi tiết hóa đơn ${esc(inv.invoice_code)}">
      <td><b>${esc(inv.invoice_code)}</b></td>
      <td style="white-space:nowrap;">${esc(inv.created_at)}</td>
      <td><span class="erp-badge navy">${esc(inv.sales_channel)}</span></td>
      <td><span class="erp-badge info">${esc(inv.warehouse_code)}</span></td>
      <td>${esc(inv.customer_name)}</td>
      <td class="num">${num(inv.total_qty)}</td>
      <td class="num"><b>${vnd(inv.total_amount)}</b></td>
      <td class="num">${vnd(inv.cogs)}</td>
      <td class="num" style="color:${inv.gross_profit >= 0 ? '#047857' : '#be123c'};font-weight:800;">${vnd(inv.gross_profit)}</td>
      <td class="num">${inv.margin_pct}%</td>
      <td class="num" style="color:${inv.debt_amount > 0 ? '#be123c' : '#047857'};">${vnd(inv.debt_amount)}</td>
    </tr>`).join('');

  const sortArrow = (k) => (revSort.key === k ? (revSort.dir === 'asc' ? ' ↑' : ' ↓') : '');

  body.innerHTML = `
    <div class="admin-summary-cards">
      <div class="sales-stat-card">
        <div class="sales-stat-label">Doanh thu thuần trong kỳ</div>
        <div class="sales-stat-value">${vnd(s.total_revenue)}</div>
        <div class="sales-stat-sub">${num(s.total_orders)} hóa đơn • ${num(s.total_qty)} sản phẩm</div>
      </div>
      <div class="sales-stat-card navy">
        <div class="sales-stat-label">Giá vốn hàng bán</div>
        <div class="sales-stat-value">${vnd(s.total_cogs)}</div>
        <div class="sales-stat-sub">Tính theo giá vốn tại thời điểm xuất kho</div>
      </div>
      <div class="sales-stat-card ok">
        <div class="sales-stat-label">Lãi gộp trong kỳ</div>
        <div class="sales-stat-value" style="${s.gross_profit < 0 ? 'color:#be123c;' : ''}">${vnd(s.gross_profit)}</div>
        <div class="sales-stat-sub">Biên lợi nhuận gộp: <b>${s.gross_margin_pct}%</b></div>
      </div>
      <div class="sales-stat-card warn">
        <div class="sales-stat-label">Thực thu / Dư nợ hóa đơn</div>
        <div class="sales-stat-value">${vnd(s.total_paid)}</div>
        <div class="sales-stat-sub">Tỷ lệ thu: <b>${s.collection_rate_pct ?? 0}%</b> • Còn nợ: <b style="color:#be123c;">${vnd(s.total_debt)}</b></div>
      </div>
    </div>

    <section class="admin-card">
      <div class="admin-card-head">
        <h3 class="admin-card-title">Tổng hợp Doanh thu &amp; Biên lãi theo Kênh bán</h3>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead><tr><th>Kênh bán hàng</th><th class="num">Số đơn</th><th class="num">SL bán</th><th class="num">Doanh thu</th><th class="num">Giá vốn</th><th class="num">Lãi gộp</th><th class="num">Biên lãi</th></tr></thead>
          <tbody>${chRows}</tbody>
        </table>
      </div>
    </section>

    <section class="admin-card">
      <div class="admin-card-head">
        <h3 class="admin-card-title">Bảng kê Chi tiết Hóa đơn Doanh thu &amp; Lãi gộp</h3>
        <form id="repRevSearchForm" style="display:flex;gap:8px;align-items:center;">
          <input type="text" id="repRevSearchInput" class="admin-input" style="width:240px;height:34px;" value="${esc(currentQuery)}" placeholder="Tìm mã HĐ, khách hàng, kênh..." />
          <button type="submit" class="erp-btn sm erp-btn-primary">Tìm</button>
        </form>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-data-table" id="repRevenueTable">
          <thead>
            <tr>
              <th data-rev-sort="invoice_code" style="cursor:pointer;">Mã HĐ${sortArrow('invoice_code')}</th>
              <th data-rev-sort="created_at" style="cursor:pointer;">Ngày lập${sortArrow('created_at')}</th>
              <th>Kênh</th><th>Kho xuất</th><th>Khách hàng</th>
              <th class="num" data-rev-sort="total_qty" style="cursor:pointer;">SL${sortArrow('total_qty')}</th>
              <th class="num" data-rev-sort="total_amount" style="cursor:pointer;">Doanh thu${sortArrow('total_amount')}</th>
              <th class="num" data-rev-sort="cogs" style="cursor:pointer;">Giá vốn${sortArrow('cogs')}</th>
              <th class="num" data-rev-sort="gross_profit" style="cursor:pointer;">Lãi gộp${sortArrow('gross_profit')}</th>
              <th class="num" data-rev-sort="margin_pct" style="cursor:pointer;">% Lãi${sortArrow('margin_pct')}</th>
              <th class="num" data-rev-sort="debt_amount" style="cursor:pointer;">Còn nợ${sortArrow('debt_amount')}</th>
            </tr>
          </thead>
          <tbody>${invRows || '<tr><td colspan="11" style="text-align:center;padding:22px;color:var(--erp-muted);">Không có hóa đơn nào trong khoảng thời gian đã chọn.</td></tr>'}</tbody>
          ${sortedInvoices.length ? `
          <tfoot>
            <tr>
              <td colspan="5">TỔNG CỘNG BÁO CÁO DOANH THU (${num(s.total_orders)} hóa đơn)</td>
              <td class="num">${num(s.total_qty)}</td>
              <td class="num">${vnd(s.total_revenue)}</td>
              <td class="num">${vnd(s.total_cogs)}</td>
              <td class="num">${vnd(s.gross_profit)}</td>
              <td class="num">${s.gross_margin_pct}%</td>
              <td class="num">${vnd(s.total_debt)}</td>
            </tr>
          </tfoot>` : ''}
        </table>
      </div>
    </section>
  `;

  document.getElementById('repRevSearchForm').onsubmit = (e) => {
    e.preventDefault();
    currentQuery = document.getElementById('repRevSearchInput').value.trim();
    loadActiveAnalyticsView();
  };

  body.querySelectorAll('[data-rev-sort]').forEach((th) => {
    th.onclick = () => {
      const k = th.dataset.revSort;
      revSort = { key: k, dir: revSort.key === k && revSort.dir === 'desc' ? 'asc' : 'desc' };
      renderRevenueReportPanel(rep);
    };
  });

  body.querySelectorAll('[data-rev-inv-id]').forEach((tr) => {
    tr.onclick = () => openInvoiceDetailModal(Number(tr.dataset.revInvId));
  });
}

/* ============================================================================
 *  MODE 3: INVENTORY XNT (XUẤT - NHẬP - TỒN) REPORT
 * ============================================================================ */
function renderInventoryXntPanel(rep) {
  const body = document.getElementById('anContentBody');
  const s = rep.summary;

  const sortedRows = sortRowsByColumn(
    rep.rows || [],
    xntSort,
    new Set(['opening_qty', 'in_qty', 'out_qty', 'adj_qty', 'closing_qty', 'qty_available', 'unit_cost', 'closing_value'])
  );

  const xntRows = sortedRows.map((r) => `
    <tr data-xnt-prod-id="${r.product_id}" style="cursor:pointer;" title="Bấm để xem Thẻ kho chi tiết (Sổ cái xuất nhập) của ${esc(r.sku)}">
      <td><b>${esc(r.sku)}</b></td>
      <td style="font-weight:700;max-width:250px;">${esc(r.name)}</td>
      <td>${esc(r.category_name)}</td>
      <td>${esc(r.unit)}</td>
      <td class="num" data-xnt-open>${num(r.opening_qty)}</td>
      <td class="num" data-xnt-in style="color:#047857;font-weight:700;">+${num(r.in_qty)}</td>
      <td class="num" data-xnt-out style="color:#0369a1;font-weight:700;">-${num(r.out_qty)}</td>
      <td class="num" data-xnt-adj>${r.adj_qty >= 0 ? `+${num(r.adj_qty)}` : num(r.adj_qty)}</td>
      <td class="num" data-xnt-close><b>${num(r.closing_qty)}</b></td>
      <td class="num">${num(r.qty_available)}${r.in_transit_qty ? ` <small style="color:#0369a1;">(+${num(r.in_transit_qty)})</small>` : ''}</td>
      <td class="num">${vnd(r.unit_cost)}</td>
      <td class="num"><b>${vnd(r.closing_value)}</b></td>
      <td>${r.is_low_stock ? `<span class="erp-badge danger">Sắp hết (tối thiểu ${r.min_reorder_level})</span>` : '<span class="erp-badge ok">An toàn</span>'}</td>
    </tr>`).join('');

  const sortArrow = (k) => (xntSort.key === k ? (xntSort.dir === 'asc' ? ' ↑' : ' ↓') : '');

  body.innerHTML = `
    <div class="admin-summary-cards">
      <div class="sales-stat-card">
        <div class="sales-stat-label">Tổng mặt hàng theo dõi</div>
        <div class="sales-stat-value">${num(s.sku_count)} mặt hàng</div>
        <div class="sales-stat-sub">Đầu kỳ: <b>${num(s.total_opening_qty)}</b> • Cuối kỳ: <b>${num(s.total_closing_qty)}</b></div>
      </div>
      <div class="sales-stat-card ok">
        <div class="sales-stat-label">Tổng Nhập trong kỳ</div>
        <div class="sales-stat-value">+${num(s.total_in_qty)} sản phẩm</div>
        <div class="sales-stat-sub">Nhập mua NCC &amp; Nhận điều chuyển kho${s.total_in_transit_qty ? ` (Đi đường: +${num(s.total_in_transit_qty)})` : ''}</div>
      </div>
      <div class="sales-stat-card navy">
        <div class="sales-stat-label">Tổng Xuất &amp; Điều chỉnh</div>
        <div class="sales-stat-value">-${num(s.total_out_qty)} sản phẩm</div>
        <div class="sales-stat-sub">Điều chỉnh kiểm kê kỳ: <b>${s.total_adj_qty >= 0 ? '+' : ''}${num(s.total_adj_qty)}</b></div>
      </div>
      <div class="sales-stat-card warn">
        <div class="sales-stat-label">Giá trị Tồn kho cuối kỳ</div>
        <div class="sales-stat-value">${vnd(s.total_closing_value)}</div>
        <div class="sales-stat-sub">Sản phẩm dưới định mức: <b style="color:#be123c;">${num(s.low_stock_count)}</b></div>
      </div>
    </div>

    <section class="admin-card">
      <div class="admin-card-head">
        <div>
          <h3 class="admin-card-title">Báo cáo Xuất – Nhập – Tồn Kho Chi Tiết</h3>
          <div class="admin-card-sub">Công thức: <b>Tồn cuối kỳ = Tồn đầu kỳ + Nhập − Xuất + Điều chỉnh</b> (Bấm vào từng dòng để xem Thẻ kho)</div>
        </div>
        <form id="repInvSearchForm" style="display:flex;gap:8px;align-items:center;">
          <input type="text" id="repInvSearchInput" class="admin-input" style="width:240px;height:34px;" value="${esc(currentQuery)}" placeholder="Lọc theo mã hàng, tên hàng, danh mục..." />
          <button type="submit" class="erp-btn sm erp-btn-primary">Lọc</button>
        </form>
      </div>

      <div class="admin-table-wrap">
        <table class="admin-data-table" id="repInventoryTable">
          <thead>
            <tr>
              <th data-xnt-sort="sku" style="cursor:pointer;">Mã hàng${sortArrow('sku')}</th>
              <th data-xnt-sort="name" style="cursor:pointer;">Tên hàng hóa${sortArrow('name')}</th>
              <th>Danh mục</th><th>ĐVT</th>
              <th class="num" data-xnt-sort="opening_qty" style="cursor:pointer;">Đầu kỳ${sortArrow('opening_qty')}</th>
              <th class="num" data-xnt-sort="in_qty" style="cursor:pointer;">Nhập kỳ${sortArrow('in_qty')}</th>
              <th class="num" data-xnt-sort="out_qty" style="cursor:pointer;">Xuất kỳ${sortArrow('out_qty')}</th>
              <th class="num" data-xnt-sort="adj_qty" style="cursor:pointer;">Điều chỉnh${sortArrow('adj_qty')}</th>
              <th class="num" data-xnt-sort="closing_qty" style="cursor:pointer;">Cuối kỳ${sortArrow('closing_qty')}</th>
              <th class="num" data-xnt-sort="qty_available" style="cursor:pointer;">Khả dụng${sortArrow('qty_available')}</th>
              <th class="num" data-xnt-sort="unit_cost" style="cursor:pointer;">Giá vốn${sortArrow('unit_cost')}</th>
              <th class="num" data-xnt-sort="closing_value" style="cursor:pointer;">Giá trị tồn${sortArrow('closing_value')}</th>
              <th>Trạng thái</th>
            </tr>
          </thead>
          <tbody>${xntRows || '<tr><td colspan="13" style="text-align:center;padding:22px;color:var(--erp-muted);">Không tìm thấy dữ liệu tồn kho phù hợp.</td></tr>'}</tbody>
          ${sortedRows.length ? `
          <tfoot>
            <tr>
              <td colspan="4">TỔNG CỘNG XUẤT – NHẬP – TỒN (${num(s.sku_count)} mặt hàng)</td>
              <td class="num">${num(s.total_opening_qty)}</td>
              <td class="num">+${num(s.total_in_qty)}</td>
              <td class="num">-${num(s.total_out_qty)}</td>
              <td class="num">${s.total_adj_qty >= 0 ? '+' : ''}${num(s.total_adj_qty)}</td>
              <td class="num">${num(s.total_closing_qty)}</td>
              <td class="num">-</td>
              <td class="num">-</td>
              <td class="num">${vnd(s.total_closing_value)}</td>
              <td></td>
            </tr>
          </tfoot>` : ''}
        </table>
      </div>
    </section>
  `;

  document.getElementById('repInvSearchForm').onsubmit = (e) => {
    e.preventDefault();
    currentQuery = document.getElementById('repInvSearchInput').value.trim();
    loadActiveAnalyticsView();
  };

  body.querySelectorAll('[data-xnt-sort]').forEach((th) => {
    th.onclick = () => {
      const k = th.dataset.xntSort;
      xntSort = { key: k, dir: xntSort.key === k && xntSort.dir === 'desc' ? 'asc' : 'desc' };
      renderInventoryXntPanel(rep);
    };
  });

  body.querySelectorAll('[data-xnt-prod-id]').forEach((tr) => {
    tr.onclick = () => openSkuLedgerModal(Number(tr.dataset.xntProdId));
  });
}

/* ============================================================================
 *  MODE 4: AR/AP DEBT & CASHFLOW REPORT
 * ============================================================================ */
function renderDebtCashflowPanel(rep) {
  const body = document.getElementById('anContentBody');
  const s = rep.summary;

  const arRows = (rep.receivables || []).map((c) => `
    <tr>
      <td><b>${esc(c.code)}</b></td>
      <td><b>${esc(c.name)}</b><div style="font-size:0.71rem;color:var(--erp-muted);">${esc(c.phone)}</div></td>
      <td><span class="erp-badge info">${esc(c.customer_type)}</span></td>
      <td class="num">${vnd(c.credit_limit)} <small style="color:var(--erp-muted);">(${c.credit_utilization_pct ?? 0}%)</small></td>
      <td class="num" style="color:#be123c;font-weight:800;">${vnd(c.receivable_debt)}</td>
      <td style="text-align:right;">
        ${hasPerm(['SALES', 'CUSTOMERS']) ? `<button type="button" class="erp-btn sm erp-btn-ok" data-rep-collect="${c.id}">Thu nợ</button>` : ''}
      </td>
    </tr>`).join('');

  const apRows = (rep.payables || []).map((sup) => `
    <tr>
      <td><b>${esc(sup.code)}</b></td>
      <td><b>${esc(sup.name)}</b><div style="font-size:0.71rem;color:var(--erp-muted);">${esc(sup.phone)}</div></td>
      <td>${num(sup.payment_terms_days)} ngày</td>
      <td class="num" style="color:#be123c;font-weight:800;">${vnd(sup.payable_debt)}</td>
      <td style="text-align:right;">
        ${hasPerm(['PURCHASES', 'SUPPLIERS']) ? `<button type="button" class="erp-btn sm erp-btn-primary" data-rep-pay="${sup.id}">Trả nợ</button>` : ''}
      </td>
    </tr>`).join('');

  const catRows = (rep.cashflow_by_category || []).map((c) => {
    const meta = cashDirectionMeta(c.tx_direction);
    return `
      <tr>
        <td><span class="erp-badge ${meta.badgeClass}">${esc(meta.label)}</span></td>
        <td><b>${esc(c.category)}</b></td>
        <td class="num">${num(c.count)}</td>
        <td class="num" style="color:${c.flow_type === 'IN' ? '#047857' : '#be123c'};font-weight:800;">
          ${c.flow_type === 'IN' ? '+' : '-'}${vnd(c.amount)}
        </td>
      </tr>`;
  }).join('');

  body.innerHTML = `
    <div class="admin-summary-cards">
      <div class="sales-stat-card warn">
        <div class="sales-stat-label">Tổng Công nợ Phải thu</div>
        <div class="sales-stat-value">${vnd(s.total_receivable_debt)}</div>
        <div class="sales-stat-sub">${num(s.receivable_count)} khách hàng đang dư nợ</div>
      </div>
      <div class="sales-stat-card danger">
        <div class="sales-stat-label">Tổng Công nợ Phải trả</div>
        <div class="sales-stat-value">${vnd(s.total_payable_debt)}</div>
        <div class="sales-stat-sub">${num(s.payable_count)} nhà cung cấp cần thanh toán</div>
      </div>
      <div class="sales-stat-card ok">
        <div class="sales-stat-label">Thực Thu / Thực Chi trong kỳ</div>
        <div class="sales-stat-value">${vnd(s.total_in)}</div>
        <div class="sales-stat-sub">Tổng chi trong kỳ: <b style="color:#be123c;">${vnd(s.total_out)}</b> (${num(s.tx_count)} phiếu)</div>
      </div>
      <div class="sales-stat-card navy">
        <div class="sales-stat-label">Lưu chuyển tiền ròng kỳ</div>
        <div class="sales-stat-value">${s.net_cashflow >= 0 ? '' : '-'}${vnd(Math.abs(s.net_cashflow))}</div>
        <div class="sales-stat-sub">Chênh lệch Thu − Chi tại Sổ quỹ</div>
      </div>
    </div>

    <div class="admin-form-grid cols-2" style="margin-bottom:18px;">
      <section class="admin-card" style="margin:0;">
        <div class="admin-card-head">
          <h3 class="admin-card-title">Công nợ Phải thu Khách hàng</h3>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead><tr><th>Mã</th><th>Khách hàng</th><th>Hạng</th><th class="num">Hạn mức</th><th class="num">Dư nợ</th><th></th></tr></thead>
            <tbody>${arRows || '<tr><td colspan="6" style="text-align:center;padding:18px;color:var(--erp-ok);">Không có khách hàng nào đang nợ.</td></tr>'}</tbody>
          </table>
        </div>
      </section>

      <section class="admin-card" style="margin:0;">
        <div class="admin-card-head">
          <h3 class="admin-card-title">Công nợ Phải trả Nhà cung cấp</h3>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead><tr><th>Mã</th><th>Nhà cung cấp</th><th>Hạn TT</th><th class="num">Còn phải trả</th><th></th></tr></thead>
            <tbody>${apRows || '<tr><td colspan="5" style="text-align:center;padding:18px;color:var(--erp-ok);">Đã tất toán hết công nợ NCC.</td></tr>'}</tbody>
          </table>
        </div>
      </section>
    </div>

    <section class="admin-card">
      <div class="admin-card-head">
        <h3 class="admin-card-title">Tổng hợp Dòng tiền Thu – Chi theo Hạng mục trong kỳ</h3>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead><tr><th>Phân loại phiếu</th><th>Hạng mục Thu / Chi</th><th class="num">Số chứng từ</th><th class="num">Tổng giá trị</th></tr></thead>
          <tbody>${catRows || '<tr><td colspan="4" style="text-align:center;padding:18px;color:var(--erp-muted);">Chưa phát sinh chứng từ thu chi trong kỳ.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  `;

  body.querySelectorAll('[data-rep-collect]').forEach((b) => {
    b.onclick = () => {
      const c = (rep.receivables || []).find((x) => x.id === Number(b.dataset.repCollect));
      if (!c) return;
      openPaymentModal({
        direction: 'RECEIPT_FROM_CUSTOMER',
        entityId: c.id,
        entityName: c.name,
        currentDebt: c.receivable_debt,
        onDone: async () => {
          await refreshCustomersCache();
          await loadActiveAnalyticsView();
        }
      });
    };
  });

  body.querySelectorAll('[data-rep-pay]').forEach((b) => {
    b.onclick = () => {
      const sup = (rep.payables || []).find((x) => x.id === Number(b.dataset.repPay));
      if (!sup) return;
      openPaymentModal({
        direction: 'PAYMENT_TO_SUPPLIER',
        entityId: sup.id,
        entityName: sup.name,
        currentDebt: sup.payable_debt,
        onDone: async () => {
          await refreshSuppliersCache();
          await loadActiveAnalyticsView();
        }
      });
    };
  });
}

/* ============================================================================
 *  INTERACTIVE DRILLDOWN MODALS (INVOICE DETAIL & SKU LEDGER TRACE)
 * ============================================================================ */
async function openInvoiceDetailModal(invoiceId) {
  if (!invoiceId) return;
  try {
    const res = await apiFetch(`/api/sales/${invoiceId}`);
    const inv = res.item;
    if (!inv) return;
    const itemRows = (inv.items || []).map((it, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><b>${esc(it.sku)}</b></td>
        <td>${esc(it.product_name)}</td>
        <td class="num">${num(it.qty)}</td>
        <td class="num">${vnd(it.unit_price)}</td>
        <td class="num"><b>${vnd(it.line_total)}</b></td>
      </tr>`).join('');

    openDetailModal(`Chi tiết Hóa đơn ${inv.invoice_code}`, `
      <div class="erp-voucher-a4">
        <div class="erp-voucher-a4-head">
          <div>
            <div style="font-size:1rem;font-weight:800;color:#071a33;">HÓA ĐƠN BÁN HÀNG #${esc(inv.invoice_code)}</div>
            <div style="font-size:0.78rem;color:#476282;">Khách: <b>${esc(inv.customer_name)}</b> (${esc(inv.customer_phone || '')}) • Kho: <b>${esc(inv.warehouse_code)}</b></div>
          </div>
          <div style="text-align:right;font-size:0.78rem;">
            <div>${paymentBadge(inv.payment_status)} ${fulfillmentBadge(inv.fulfillment_status)}</div>
            <div style="margin-top:4px;">${esc(inv.created_at)} • ${esc(paymentMethodLabel(inv.payment_method))}</div>
          </div>
        </div>
        <div class="admin-table-wrap" style="margin-top:10px;">
          <table class="admin-data-table">
            <thead><tr><th>#</th><th>SKU</th><th>Sản phẩm</th><th class="num">SL</th><th class="num">Đơn giá</th><th class="num">Thành tiền</th></tr></thead>
            <tbody>${itemRows}</tbody>
            <tfoot>
              <tr><td colspan="5">TỔNG THANH TOÁN (Đã thu: ${vnd(inv.paid_amount)} • Còn nợ: ${vnd(inv.debt_amount)})</td><td class="num">${vnd(inv.total_amount)}</td></tr>
            </tfoot>
          </table>
        </div>
      </div>
    `);
  } catch (err) {
    showToast(err.message || 'Không tải được chi tiết hóa đơn.', 'err');
  }
}

async function openSkuLedgerModal(productId) {
  if (!productId) return;
  try {
    const qs = buildFilterQueryParams({ product_id: productId });
    const data = await apiFetch(`/api/analytics/sku-ledger?${qs.toString()}`);
    const p = data.product || {};
    const stRows = (data.stocks || []).map((s) => `
      <tr>
        <td><b>${esc(s.warehouse_code)}</b> — ${esc(s.warehouse_name)}</td>
        <td>${esc(s.bin_location)}</td>
        <td class="num">${num(s.qty_on_hand)}</td>
        <td class="num">${num(s.qty_reserved)}</td>
        <td class="num"><b>${num((s.qty_on_hand || 0) - (s.qty_reserved || 0))}</b></td>
      </tr>`).join('');
    const ledRows = (data.ledger || []).map((l) => `
      <tr>
        <td style="white-space:nowrap;">${esc(l.created_at)}</td>
        <td><span class="erp-badge info">${esc(l.warehouse_code)}</span></td>
        <td><b>${esc(l.ref_code)}</b></td>
        <td><span class="erp-badge navy">${esc(l.tx_type)}</span></td>
        <td class="num" style="color:${l.qty_change >= 0 ? '#047857' : '#be123c'};font-weight:800;">${l.qty_change >= 0 ? `+${num(l.qty_change)}` : num(l.qty_change)}</td>
        <td class="num"><b>${num(l.balance_after)}</b></td>
        <td>${esc(l.note || '')}</td>
      </tr>`).join('');

    openDetailModal(`Thẻ kho SKU: ${p.sku || ''}`, `
      <div class="erp-voucher-a4">
        <div class="erp-voucher-a4-head">
          <div>
            <div style="font-size:1rem;font-weight:800;color:#071a33;">[${esc(p.sku)}] ${esc(p.name)}</div>
            <div style="font-size:0.78rem;color:#476282;">Danh mục: <b>${esc(p.category_name)}</b> • Giá vốn hiện hành: <b>${vnd(p.cost_price)}</b></div>
          </div>
        </div>
        <h4 style="margin:10px 0 6px;">Tồn kho theo Kệ tại các Chi nhánh</h4>
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead><tr><th>Kho hàng</th><th>Vị trí kệ</th><th class="num">Vật lý</th><th class="num">Giữ chỗ</th><th class="num">Khả dụng</th></tr></thead>
            <tbody>${stRows || '<tr><td colspan="5" style="text-align:center;">Chưa có dữ liệu tồn kho</td></tr>'}</tbody>
          </table>
        </div>
        <h4 style="margin:14px 0 6px;">Sổ cái Thẻ kho trong kỳ (${num(data.total_ledger || 0)} bút toán)</h4>
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead><tr><th>Thời gian</th><th>Kho</th><th>Chứng từ</th><th>Nghiệp vụ</th><th class="num">Biến động</th><th class="num">Số dư sau</th><th>Diễn giải</th></tr></thead>
            <tbody>${ledRows || '<tr><td colspan="7" style="text-align:center;padding:16px;">Chưa phát sinh biến động thẻ kho trong kỳ</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    `);
  } catch (err) {
    showToast(err.message || 'Không tải được thẻ kho sản phẩm.', 'err');
  }
}

/* ============================================================================
 *  EXCEL (.xlsx) WORKBOOK EXPORT & A4 REPORT PRINT
 * ============================================================================ */
function exportActiveReportCsv() {
  const stamp = new Date().toISOString().slice(0, 10);
  const { whText, dateText } = describeFilterScope({
    period: currentPeriod,
    from: currentFrom,
    to: currentTo,
    warehouseId: currentWhId,
    warehouses: ERP.meta.warehouses || []
  });
  const ctx = {
    whText,
    dateText,
    creator: ERP.user?.full_name || 'Quản trị hệ thống'
  };

  if (currentMode === 'revenue') {
    const rep = REPORT_STORE.get('revenue');
    const { rows } = buildRevenueCsvData(rep);
    if (!rows.length) { showToast('Không có dữ liệu doanh thu để xuất Excel.', 'err'); return; }
    downloadXlsxWorkbook(`skycrumb_bao_cao_doanh_thu_${stamp}.xlsx`, buildRevenueExcelSpec(rep, ctx));
    showToast(`Đã xuất Báo cáo Doanh thu (${rows.length} hóa đơn) ra Excel (.xlsx).`, 'ok');
    return;
  }

  if (currentMode === 'inventory') {
    const rep = REPORT_STORE.get('inventory');
    const { rows } = buildInventoryCsvData(rep);
    if (!rows.length) { showToast('Không có dữ liệu Xuất-Nhập-Tồn để xuất Excel.', 'err'); return; }
    downloadXlsxWorkbook(`skycrumb_xuat_nhap_ton_${stamp}.xlsx`, buildInventoryExcelSpec(rep, ctx));
    showToast(`Đã xuất Báo cáo Xuất-Nhập-Tồn (${rows.length} mặt hàng) ra Excel (.xlsx).`, 'ok');
    return;
  }

  if (currentMode === 'debt_cashflow') {
    const rep = REPORT_STORE.get('debt_cashflow');
    const { rows } = buildDebtCashflowCsvData(rep, cashDirectionMeta);
    if (!rows.length) { showToast('Không có dữ liệu Công nợ & Dòng tiền để xuất Excel.', 'err'); return; }
    downloadXlsxWorkbook(`skycrumb_cong_no_dong_tien_${stamp}.xlsx`, buildDebtCashflowExcelSpec(rep, cashDirectionMeta, ctx));
    showToast('Đã xuất Báo cáo Công nợ & Dòng tiền (3 sheet) ra Excel (.xlsx).', 'ok');
    return;
  }

  const ov = REPORT_STORE.get('overview');
  const { rows } = buildOverviewCsvData(ov);
  if (!rows.length) { showToast('Không có dữ liệu Tổng quan để xuất Excel.', 'err'); return; }
  downloadXlsxWorkbook(`skycrumb_tong_quan_da_kho_${stamp}.xlsx`, buildOverviewExcelSpec(ov, ctx));
  showToast('Đã xuất Báo cáo Tổng quan Đa kho (4 sheet) ra Excel (.xlsx).', 'ok');
}

function printActiveReportA4() {
  const { whText, dateText } = describeFilterScope({
    period: currentPeriod,
    from: currentFrom,
    to: currentTo,
    warehouseId: currentWhId,
    warehouses: ERP.meta.warehouses || []
  });

  const built = buildPrintableReportHtml({
    mode: currentMode,
    overviewData: REPORT_STORE.get('overview'),
    reportData: currentMode === 'overview' ? null : REPORT_STORE.get(currentMode),
    whText,
    dateText,
    creator: ERP.user?.full_name || 'Quản trị hệ thống',
    stamp: new Date().toLocaleString('vi-VN')
  });

  if (!built) {
    showToast('Chưa có dữ liệu báo cáo hợp lệ để in A4.', 'err');
    return;
  }

  openDetailModal(built.title, built.html);
}
