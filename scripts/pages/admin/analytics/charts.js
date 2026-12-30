/* ============================================================================
   SKYCRUMB ERP — PURE ZERO-DEPENDENCY SVG CHARTS FOR EXECUTIVE DASHBOARD
   ============================================================================ */

import { esc, vnd, num } from '../shared/formatters.js';

function shortVnd(val) {
  const n = Number(val || 0);
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)}tỷ`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}tr`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return `${Math.round(n)}`;
}

/**
 * SVG Donut Ring Chart for Sales Channels (B2B, POS, WEB3D).
 */
export function renderChannelDonutSvg(channelBreakdown = {}, totalOrders = 0) {
  const items = [
    { key: 'B2B', label: 'Doanh nghiệp (B2B)', color: '#1e3a8a', ...(channelBreakdown.B2B || { count: 0, revenue: 0 }) },
    { key: 'POS', label: 'Tại Showroom (POS)', color: '#0284c7', ...(channelBreakdown.POS || { count: 0, revenue: 0 }) },
    { key: 'WEB3D', label: 'Trực tuyến (WEB3D)', color: '#10b981', ...(channelBreakdown.WEB3D || { count: 0, revenue: 0 }) }
  ];

  const totalRev = items.reduce((s, it) => s + Math.max(0, Number(it.revenue || 0)), 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;

  const segmentsSvg = totalRev > 0
    ? items.map((it) => {
      const val = Math.max(0, Number(it.revenue || 0));
      if (val <= 0) return '';
      const arc = (val / totalRev) * c;
      const seg = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${it.color}" stroke-width="16" stroke-dasharray="${arc.toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 60 60)"><title>${esc(it.label)}: ${vnd(val)} (${it.count} đơn)</title></circle>`;
      offset += arc;
      return seg;
    }).join('')
    : `<circle cx="60" cy="60" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="16" />`;

  const legendHtml = items.map((it) => {
    const share = totalRev > 0 ? Math.round((Math.max(0, Number(it.revenue || 0)) / totalRev) * 1000) / 10 : 0;
    return `
      <div class="erp-donut-legend-row">
        <span class="erp-legend-dot" style="background:${it.color};"></span>
        <div class="erp-donut-legend-info">
          <div class="erp-donut-legend-top">
            <span>${esc(it.label)}</span>
            <strong>${share}%</strong>
          </div>
          <div class="erp-donut-legend-sub">${num(it.count || 0)} đơn • ${vnd(it.revenue || 0)}</div>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="erp-donut-wrap">
      <svg class="erp-donut-svg" viewBox="0 0 120 120" role="img" aria-label="Biểu đồ tỷ trọng doanh thu theo kênh bán">
        <circle cx="60" cy="60" r="${r}" fill="none" stroke="#eef4fa" stroke-width="16" />
        ${segmentsSvg}
        <text x="60" y="56" text-anchor="middle" font-size="16" font-weight="800" fill="#071a33">${num(totalOrders)}</text>
        <text x="60" y="71" text-anchor="middle" font-size="8.5" font-weight="700" fill="#64748b">HÓA ĐƠN</text>
      </svg>
      <div class="erp-donut-legend">${legendHtml}</div>
    </div>
  `;
}

/**
 * Proportional Horizontal Segmented Bar for Fulfillment / Payment breakdowns.
 */
export function renderStackedStatusBar(segments = [], ariaLabel = 'Trạng thái đơn hàng') {
  const total = segments.reduce((s, x) => s + Math.max(0, Number(x.count || 0)), 0);
  const bars = total > 0
    ? segments.map((s) => {
      const cnt = Math.max(0, Number(s.count || 0));
      if (!cnt) return '';
      const pct = (cnt / total) * 100;
      return `<div class="erp-stacked-seg" style="width:${pct.toFixed(1)}%;background:${s.color};" title="${esc(s.label)}: ${cnt} (${Math.round(pct)}%)"></div>`;
    }).join('')
    : '<div class="erp-stacked-seg" style="width:100%;background:#e2e8f0;"></div>';

  const badges = segments.map((s) => (
    `<span class="erp-badge ${esc(s.badge || 'info')}">${esc(s.label)}: ${num(s.count || 0)}</span>`
  )).join('');

  return `
    <div class="erp-stacked-wrap">
      <div class="erp-stacked-track" role="img" aria-label="${esc(ariaLabel)}">${bars}</div>
      <div class="erp-stacked-badges">${badges}</div>
    </div>
  `;
}

/**
 * Compact Radial Gauge SVG for Warehouse Utilization %.
 */
export function renderMiniGaugeSvg(pct = 0, label = '') {
  const clamped = Math.min(100, Math.max(0, Number(pct || 0)));
  const r = 17;
  const c = 2 * Math.PI * r;
  const dash = (clamped / 100) * c;
  const stroke = clamped >= 90 ? '#be123c' : clamped >= 75 ? '#d97706' : '#0284c7';
  return `
    <svg class="erp-mini-gauge" viewBox="0 0 44 44" role="img" aria-label="${esc(label || `${clamped}%`)}">
      <circle cx="22" cy="22" r="${r}" fill="none" stroke="#e2edf7" stroke-width="5" />
      <circle cx="22" cy="22" r="${r}" fill="none" stroke="${stroke}" stroke-width="5" stroke-linecap="round"
        stroke-dasharray="${dash.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 22 22)" />
      <text x="22" y="25" text-anchor="middle" font-size="9.5" font-weight="800" fill="#0f172a">${Math.round(clamped)}%</text>
    </svg>
  `;
}

/**
 * Responsive SVG Combo Chart: Revenue Columns + Gross Profit Line (supports negative profits).
 */
export function renderComboTrendChartSvg(trendPoints = []) {
  if (!trendPoints.length) {
    return '<div class="erp-chart-empty">Chưa có dữ liệu doanh thu trong kỳ đã chọn.</div>';
  }

  const W = 640;
  const H = 224;
  const padL = 54;
  const padR = 16;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const revenues = trendPoints.map((d) => Number(d.revenue || 0));
  const profits = trendPoints.map((d) => Number(d.gross_profit || 0));
  const maxVal = Math.max(1, ...revenues, ...profits);
  const minVal = Math.min(0, ...profits);
  const span = Math.max(1, maxVal - minVal);
  const yFor = (val) => padT + ((maxVal - val) / span) * plotH;
  const yZero = yFor(0);

  // Horizontal grid lines (4 intervals)
  const ticks = [maxVal, maxVal * 0.5, 0, ...(minVal < 0 ? [minVal] : [])];
  const gridSvg = ticks.map((t) => {
    const y = yFor(t);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${t === 0 ? '#94a3b8' : '#e6eff8'}" stroke-width="${t === 0 ? 1.2 : 1}" stroke-dasharray="${t === 0 ? '' : '3 3'}" />
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="700" fill="#64748b">${esc(shortVnd(t))}</text>
    `;
  }).join('');

  const slotW = plotW / trendPoints.length;
  const barW = Math.min(34, Math.max(12, slotW * 0.52));

  const profitPoints = [];
  const barsSvg = trendPoints.map((d, idx) => {
    const rev = Number(d.revenue || 0);
    const gp = Number(d.gross_profit || 0);
    const cx = padL + slotW * idx + slotW / 2;
    const xBar = cx - barW / 2;
    const yRev = yFor(Math.max(0, rev));
    const hRev = Math.max(rev > 0 ? 4 : 1, yZero - yRev);
    const yGp = yFor(gp);
    profitPoints.push({ cx, yGp, gp, rev, d });

    return `
      <g class="erp-svg-bar-group" data-trend-date="${esc(d.date)}" style="cursor:pointer;">
        <title>${esc(d.date)}: Doanh thu ${vnd(rev)} (${num(d.orders || 0)} đơn • Lãi gộp ${vnd(gp)}) — Bấm để xem chi tiết ngày</title>
        <rect x="${(xBar - 4).toFixed(1)}" y="${padT}" width="${(barW + 8).toFixed(1)}" height="${plotH}" fill="transparent" />
        <rect class="erp-svg-col-bar" x="${xBar.toFixed(1)}" y="${yRev.toFixed(1)}" width="${barW.toFixed(1)}" height="${hRev.toFixed(1)}" rx="5" fill="url(#skyComboBarGrad)" />
        <text x="${cx.toFixed(1)}" y="${(H - 12).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#475569">${esc(String(d.date || '').slice(5))}</text>
      </g>
    `;
  }).join('');

  const polylinePts = profitPoints.map((p) => `${p.cx.toFixed(1)},${p.yGp.toFixed(1)}`).join(' ');
  const dotsSvg = profitPoints.map((p) => {
    const fill = p.gp < 0 ? '#be123c' : '#059669';
    return `<circle cx="${p.cx.toFixed(1)}" cy="${p.yGp.toFixed(1)}" r="4" fill="${fill}" stroke="#ffffff" stroke-width="1.5" pointer-events="none" />`;
  }).join('');

  return `
    <div class="erp-svg-legend-bar">
      <span><i class="erp-legend-dot" style="background:#0284c7;"></i> Doanh thu (Cột)</span>
      <span><i class="erp-legend-dot" style="background:#059669;"></i> Lãi gộp (Đường)</span>
      <span class="erp-chart-hint">Bấm cột ngày để xem chi tiết hóa đơn</span>
    </div>
    <svg class="erp-combo-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ kết hợp doanh thu và lãi gộp theo ngày">
      <defs>
        <linearGradient id="skyComboBarGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#0369a1" />
        </linearGradient>
      </defs>
      ${gridSvg}
      ${barsSvg}
      ${profitPoints.length > 1 ? `<polyline fill="none" stroke="#059669" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${polylinePts}" pointer-events="none" />` : ''}
      ${dotsSvg}
    </svg>
  `;
}

/**
 * SVG Comparative Financial Flow Chart (Revenue, COGS, Gross Profit, Cash In, Cash Out, Net Cashflow).
 */
export function renderFinancialFlowChartSvg(kpi = {}) {
  const series = [
    { label: 'Doanh thu', val: Number(kpi.total_revenue || 0), color: '#0284c7' },
    { label: 'Giá vốn', val: Number(kpi.total_cogs || 0), color: '#334155' },
    { label: 'Lãi gộp', val: Number(kpi.gross_profit || 0), color: Number(kpi.gross_profit || 0) >= 0 ? '#059669' : '#be123c' },
    { label: 'Thực thu', val: Number(kpi.cash_in_period || 0), color: '#0d9488' },
    { label: 'Thực chi', val: Number(kpi.cash_out_period || 0), color: '#d97706' },
    { label: 'Quỹ ròng', val: Number(kpi.net_cashflow_period || 0), color: Number(kpi.net_cashflow_period || 0) >= 0 ? '#1d4ed8' : '#be123c' }
  ];

  const W = 480;
  const H = 224;
  const padL = 50;
  const padR = 14;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = series.map((s) => s.val);
  const maxVal = Math.max(1, ...vals);
  const minVal = Math.min(0, ...vals);
  const span = Math.max(1, maxVal - minVal);
  const yFor = (v) => padT + ((maxVal - v) / span) * plotH;
  const yZero = yFor(0);

  const ticks = [maxVal, maxVal * 0.5, 0, ...(minVal < 0 ? [minVal] : [])];
  const gridSvg = ticks.map((t) => {
    const y = yFor(t);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${t === 0 ? '#94a3b8' : '#e6eff8'}" stroke-width="${t === 0 ? 1.2 : 1}" stroke-dasharray="${t === 0 ? '' : '3 3'}" />
      <text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" font-weight="700" fill="#64748b">${esc(shortVnd(t))}</text>
    `;
  }).join('');

  const slotW = plotW / series.length;
  const barW = Math.min(40, slotW * 0.58);

  const barsSvg = series.map((s, idx) => {
    const cx = padL + slotW * idx + slotW / 2;
    const x = cx - barW / 2;
    const yVal = yFor(s.val);
    const top = Math.min(yVal, yZero);
    const h = Math.max(s.val !== 0 ? 4 : 2, Math.abs(yZero - yVal));
    const lblY = s.val >= 0 ? top - 5 : top + h + 11;
    return `
      <g>
        <title>${esc(s.label)}: ${vnd(s.val)}</title>
        <rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${s.color}" />
        <text x="${cx.toFixed(1)}" y="${lblY.toFixed(1)}" text-anchor="middle" font-size="8.8" font-weight="800" fill="#0f172a">${esc(shortVnd(s.val))}</text>
        <text x="${cx.toFixed(1)}" y="${(H - 12).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#475569">${esc(s.label)}</text>
      </g>
    `;
  }).join('');

  return `
    <div class="erp-svg-legend-bar">
      <span><i class="erp-legend-dot" style="background:#0284c7;"></i> Kinh doanh</span>
      <span><i class="erp-legend-dot" style="background:#0d9488;"></i> Dòng tiền Sổ quỹ</span>
      <span class="erp-chart-hint">Lãi ròng ước tính: <b>${vnd(kpi.net_profit_estimate || 0)}</b></span>
    </div>
    <svg class="erp-combo-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ so sánh doanh thu, lãi gộp và dòng tiền thu chi">
      ${gridSvg}
      ${barsSvg}
    </svg>
  `;
}

/**
 * Horizontal Ranked Bar List for Top Revenue Products with Margin Badges.
 */
export function renderTopProductsBarsHtml(topProducts = []) {
  if (!topProducts.length) {
    return '<div style="font-size:0.8rem;color:var(--erp-muted);">Chưa phát sinh đơn bán trong kỳ.</div>';
  }
  const maxRev = Math.max(1, ...topProducts.map((p) => Number(p.revenue || 0)));
  return topProducts.map((p, idx) => {
    const rev = Number(p.revenue || 0);
    const gp = Number(p.gross_profit || 0);
    const margin = rev > 0 ? Math.round((gp / rev) * 1000) / 10 : 0;
    const pct = Math.max(4, Math.round((rev / maxRev) * 100));
    return `
      <div class="erp-top-prod-row" data-top-sku-id="${p.product_id}" title="Bấm để xem Thẻ kho & tồn đa kho của ${esc(p.sku)}">
        <div class="erp-top-prod-head">
          <div class="erp-top-prod-name">#${idx + 1} ${esc(p.name)}</div>
          <strong class="erp-top-prod-rev">${vnd(rev)}</strong>
        </div>
        <div class="erp-top-prod-bar-track">
          <div class="erp-top-prod-bar-fill" style="width:${pct}%;"></div>
        </div>
        <div class="erp-top-prod-meta">
          <span>SKU: ${esc(p.sku)} • Đã bán: <b>${num(p.qty)}</b></span>
          <span style="color:${margin >= 0 ? '#047857' : '#be123c'};font-weight:700;">Lãi: ${margin}%</span>
        </div>
      </div>`;
  }).join('');
}

function formatDualVal(val, unitType) {
  return unitType === 'count' ? `${num(Math.round(val))}` : vnd(val);
}

/**
 * Larkspur Dual-Series Period Comparison Chart (Current bold sky line vs Previous baseline).
 * Emits interactive [data-cmp-idx] hit columns + crosshair + tooltip markup.
 */
export function renderDualComparisonChartSvg(series, { unitType = 'vnd', ariaLabel = 'So sánh hai kỳ' } = {}) {
  const pts = Array.isArray(series?.points) ? series.points : [];
  if (!pts.length) {
    return '<div class="erp-empty-panel">Chưa có dữ liệu so sánh cho khoảng thời gian đã chọn.</div>';
  }

  const W = 400;
  const H = 160;
  const padY = 14;
  const plotH = H - padY * 2;
  const maxVal = Math.max(1, Number(series.max_value || 0));
  const minVal = Math.min(0, Number(series.min_value || 0));
  const span = Math.max(1, maxVal - minVal);
  const yFor = (v) => padY + ((maxVal - Number(v || 0)) / span) * plotH;
  const n = pts.length;
  const xFor = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W);

  const prevCoords = pts.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.previous).toFixed(1)}`).join(' ');
  const currCoords = pts.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.current).toFixed(1)}`).join(' ');
  const yZero = yFor(0);

  const slotW = W / Math.max(1, n);
  const hitRects = pts.map((p, i) => {
    const cx = xFor(i);
    const xStart = i === 0 ? 0 : cx - slotW / 2;
    const width = i === 0 || i === n - 1 ? slotW / 2 + (n === 1 ? W : 0) : slotW;
    return `<rect x="${xStart.toFixed(1)}" y="0" width="${Math.max(8, width).toFixed(1)}" height="${H}" fill="transparent"
      data-cmp-idx="${i}"
      data-cx="${cx.toFixed(1)}"
      data-cy-curr="${yFor(p.current).toFixed(1)}"
      data-cy-prev="${yFor(p.previous).toFixed(1)}"
      data-lbl="${esc(p.label)}"
      data-prev-lbl="${esc(p.prev_label || p.label)}"
      data-curr-txt="${esc(formatDualVal(p.current, unitType))}"
      data-prev-txt="${esc(formatDualVal(p.previous, unitType))}"><title>${esc(p.label)}: ${esc(formatDualVal(p.current, unitType))} | Kỳ trước (${esc(p.prev_label || '')}): ${esc(formatDualVal(p.previous, unitType))}</title></rect>`;
  }).join('');

  const capLabel = unitType === 'count' ? `${num(series.max_value || 0)} KH` : shortVnd(series.max_value || 0);

  return `
    <div class="erp-dual-legend">
      <div>
        <div class="erp-dual-leg-k"><i></i>${esc(series.current_label || 'Kỳ hiện tại')}</div>
        <div class="erp-dual-leg-v">${esc(formatDualVal(series.current_total || 0, unitType))}</div>
      </div>
      <div>
        <div class="erp-dual-leg-k prev"><i></i>${esc(series.previous_label || 'Kỳ liền trước')}</div>
        <div class="erp-dual-leg-v prev">${esc(formatDualVal(series.previous_total || 0, unitType))}</div>
      </div>
    </div>
    <div class="erp-dual-chart-wrap" data-dual-chart>
      <div class="erp-dual-cap">Đỉnh biểu đồ: ${esc(capLabel)}</div>
      <div class="erp-dual-tooltip" data-dual-tip></div>
      <svg class="erp-dual-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(ariaLabel)}">
        ${minVal < 0 ? `<line x1="0" y1="${yZero.toFixed(1)}" x2="${W}" y2="${yZero.toFixed(1)}" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />` : ''}
        <polyline points="${prevCoords}" fill="none" stroke="#cbd5e1" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round" />
        <polyline class="erp-line-draw" points="${currCoords}" fill="none" stroke="#0284c7" stroke-width="2.4" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round" />
        <line class="erp-dual-crosshair" data-dual-line x1="0" y1="0" x2="0" y2="${H}" stroke="#0284c7" stroke-opacity="0.38" stroke-width="1.2" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" style="display:none;" />
        <circle data-dual-dot-prev cx="0" cy="0" r="3.6" fill="#94a3b8" stroke="#ffffff" stroke-width="1.2" style="display:none;pointer-events:none;" />
        <circle data-dual-dot-curr cx="0" cy="0" r="4.2" fill="#0284c7" stroke="#ffffff" stroke-width="1.5" style="display:none;pointer-events:none;" />
        ${hitRects}
      </svg>
      <div class="erp-dual-x">
        <span>${esc(series.start_label || pts[0].label)}</span>
        <span>${esc(series.end_label || pts[pts.length - 1].label)}</span>
      </div>
    </div>
  `;
}

/**
 * Larkspur Balance Split + 7-Day Proportional Activity Column Bars.
 */
export function renderBalance7dBarsHtml(balance = {}) {
  const days = Array.isArray(balance.daily_bars_7d) ? balance.daily_bars_7d : [];
  const avail = Number(balance.available_balance || 0);
  const inTransit = Number(balance.in_transit_amount || 0);
  const transferVal = Number(balance.in_transit_transfer_valuation || 0);
  const pendingAr = Number(balance.pending_receivables_period || 0);

  const barsHtml = days.length
    ? days.map((d) => `
      <span class="erp-bal-bar ${d.is_highlight ? 'is-hi' : ''}"
        style="height:${Math.min(100, Math.max(8, Number(d.height_pct || 8)))}%;"
        title="${esc(d.short_date || d.date)}: Thu +${vnd(d.cash_in)} • Chi -${vnd(d.cash_out)} (Ròng ${vnd(d.net)})"></span>`).join('')
    : '<span class="erp-bal-bar" style="height:10%;"></span>'.repeat(7);

  const labelsHtml = days.length
    ? days.map((d) => `<span>${esc(d.day_label)}</span>`).join('')
    : '<span>-</span>'.repeat(7);

  return `
    <div class="erp-bal-split">
      <div>
        <div class="erp-bal-k">Khả dụng sổ quỹ</div>
        <div class="erp-bal-v" style="color:${avail >= 0 ? '#047857' : '#be123c'};">${vnd(avail)}</div>
      </div>
      <div title="Hàng đang chuyển kho (${vnd(transferVal)}) + Công nợ hóa đơn chưa thu (${vnd(pendingAr)})">
        <div class="erp-bal-k">Đang luân chuyển / Chờ thu</div>
        <div class="erp-bal-v" style="color:#0369a1;">${vnd(inTransit)}</div>
      </div>
    </div>
    <div class="erp-bal-bars" role="img" aria-label="Lưu chuyển tiền mặt 7 ngày">${barsHtml}</div>
    <div class="erp-bal-x">${labelsHtml}</div>
  `;
}

/**
 * Larkspur Top Customers Ranked Spend List with empty-state panel.
 */
export function renderTopCustomersListHtml(topCustomers = []) {
  if (!Array.isArray(topCustomers) || !topCustomers.length) {
    return '<div class="erp-empty-panel"><p style="margin:0;">Chưa có khách hàng phát sinh đơn thanh toán trong kỳ đã chọn.</p></div>';
  }
  const maxSpent = Math.max(1, ...topCustomers.map((c) => Number(c.total_spent || 0)));
  return topCustomers.map((c, idx) => {
    const spent = Number(c.total_spent || 0);
    const pct = Math.max(5, Math.round((spent / maxSpent) * 100));
    const badgeCls = c.customer_type === 'B2B' ? 'navy' : c.customer_type === 'VIP' ? 'ok' : 'info';
    return `
      <div class="erp-top-prod-row" data-cust-filter-name="${esc(c.name)}" title="Bấm để xem hóa đơn chi tiết của ${esc(c.name)}">
        <div class="erp-top-prod-head">
          <div class="erp-top-prod-name">#${idx + 1} ${esc(c.name)} <span class="erp-badge ${badgeCls}" style="margin-left:4px;">${esc(c.customer_type || 'RETAIL')}</span></div>
          <strong class="erp-top-prod-rev">${vnd(spent)}</strong>
        </div>
        <div class="erp-top-prod-bar-track">
          <div class="erp-top-prod-bar-fill" style="width:${pct}%;"></div>
        </div>
        <div class="erp-top-prod-meta">
          <span>${num(c.orders || 0)} đơn hàng • Đã thu: <b>${vnd(c.paid_amount || 0)}</b></span>
          <span style="color:${Number(c.debt_amount || 0) > 0 ? '#be123c' : '#047857'};font-weight:700;">
            ${Number(c.debt_amount || 0) > 0 ? `Còn nợ: ${vnd(c.debt_amount)}` : 'Đã tất toán'}
          </span>
        </div>
      </div>`;
  }).join('');
}

/**
 * Larkspur Triangular 12-Month Customer Revenue Retention Cohort Heatmap.
 */
export function renderRetentionCohortHtml(cohort = {}) {
  const rows = Array.isArray(cohort?.rows) ? cohort.rows : [];
  if (!rows.length) {
    return '<div class="erp-empty-panel"><p style="margin:0;">Chưa đủ dữ liệu nhiều tháng để tính giữ chân Cohort.</p></div>';
  }

  const cols = Math.max(1, Math.min(12, Number(cohort.max_offset || rows[0]?.cells?.length || 1)));
  const gridTemplate = `46px repeat(${cols}, minmax(0, 1fr))`;

  const rowsHtml = rows.map((row) => {
    const cellsHtml = (row.cells || []).slice(0, cols).map((cell) => {
      const bCls = `h${Number(cell.bucket ?? 0)}`;
      const tip = `Nhóm ${row.cohort_label} (${num(row.customers_count)} KH) • Tháng +${cell.offset} (${cell.month}): Giữ chân ${cell.retention_pct}% (${vnd(cell.revenue)})`;
      return `<span class="erp-cohort-cell ${bCls}" tabindex="0" data-cohort-cell data-cohort-tip="${esc(tip)}" title="${esc(tip)}"></span>`;
    }).join('');
    return `
      <div class="erp-cohort-row" style="grid-template-columns:${gridTemplate};">
        <span class="erp-cohort-lbl">${esc(row.cohort_label)}</span>
        ${cellsHtml}
      </div>`;
  }).join('');

  const xLabels = ['<span></span>', ...Array.from({ length: cols }, (_, i) => `<span>M${i}</span>`)].join('');

  return `
    <div class="erp-cohort-wrap" role="img" aria-label="Bản đồ nhiệt giữ chân doanh thu theo Cohort 12 tháng">
      ${rowsHtml}
    </div>
    <div class="erp-cohort-x" style="grid-template-columns:${gridTemplate};">${xLabels}</div>
    <div class="erp-cohort-readout" data-cohort-readout>Di chuột hoặc chạm vào từng ô để xem tỷ lệ giữ chân doanh thu chi tiết.</div>
  `;
}
