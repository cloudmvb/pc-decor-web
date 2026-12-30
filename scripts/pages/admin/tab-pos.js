import {
  ERP,
  apiFetch,
  refreshProductsCache,
  refreshCustomersCache,
  esc,
  vnd,
  num,
  showToast,
  setBanner,
  openDetailModal,
  paymentBadge,
  paymentMethodLabel,
  attachMoneyInput,
  getMoneyInputValue,
  setMoneyInputValue,
  validateVndAmount,
  computePosChange,
  clampNumericValue,
  disableNumberWheelScroll,
  confirmAction,
  withButtonLoading,
  bindEnterSearch
} from './api.js';
import { viewSaleDetail } from './tab-sales.js';

let posInit = false;
let posCart = []; // [{ product_id, qty, discount_pct, serial_numbers }]
let selectedCategoryId = '';
let customerMode = 'guest'; // 'guest' | 'walkin_new' | 'existing'
let recentPosOrders = [];
let autoFillCash = true;

function getWhAvail(product, warehouseId) {
  if (!product) return 0;
  const st = (product.warehouse_stocks || []).find((w) => Number(w.warehouse_id) === Number(warehouseId));
  return st ? Number(st.qty_available || 0) : 0;
}

function getProdById(id) {
  return (ERP.productsCache || []).find((p) => Number(p.id) === Number(id)) || null;
}

function getCartTotals() {
  const vatSel = document.getElementById('posVatSel');
  const discEl = document.getElementById('posExtraDiscount');
  const vatRate = Number(vatSel ? vatSel.value : 0) || 0;
  const extraDiscount = Math.max(0, getMoneyInputValue(discEl, 0));

  let subtotal = 0;
  let lineDiscount = 0;
  let totalCogs = 0;
  const lines = posCart.map((line) => {
    const p = getProdById(line.product_id);
    const unitPrice = Number(p?.retail_price || 0);
    const unitCost = Number(p?.cost_price || 0);
    const qty = Math.max(1, Math.round(Number(line.qty || 1)));
    const discPct = Math.min(100, Math.max(0, Number(line.discount_pct || 0)));
    const gross = qty * unitPrice;
    const discAmt = Math.round((gross * discPct) / 100);
    const lineTotal = gross - discAmt;
    const lineCost = qty * unitCost;
    subtotal += gross;
    lineDiscount += discAmt;
    totalCogs += lineCost;
    return { ...line, product: p, unit_price: unitPrice, unit_cost: unitCost, gross, disc_amt: discAmt, line_total: lineTotal, line_cost: lineCost, is_loss: lineTotal < lineCost };
  });

  const maxExtra = Math.max(0, subtotal - lineDiscount);
  const clampedExtra = Math.min(extraDiscount, maxExtra);
  const netBeforeVat = Math.max(0, subtotal - lineDiscount - clampedExtra);
  const estProfit = netBeforeVat - totalCogs;
  const maxExtraWithoutLoss = Math.max(0, (subtotal - lineDiscount) - totalCogs);
  const vatAmount = Math.round((netBeforeVat * vatRate) / 100);
  const totalAmount = netBeforeVat + vatAmount;
  return { lines, subtotal, lineDiscount, extraDiscount: clampedExtra, totalCogs, netBeforeVat, estProfit, maxExtraWithoutLoss, vatRate, vatAmount, totalAmount };
}

export async function renderPosTab() {
  const host = document.getElementById('tab-pos');
  await Promise.all([refreshProductsCache(), refreshCustomersCache()]);

  if (!posInit) {
    posInit = true;
    host.innerHTML = `
      <div class="pos-workspace">
        <!-- LEFT: SHOWROOM CATALOG -->
        <div class="admin-card pos-catalog-pane" style="margin-bottom:0;">
          <div class="admin-card-head" style="margin-bottom:12px;">
            <div>
              <h2 class="admin-card-title">Bán hàng Trực tiếp tại Showroom (POS)</h2>
              <div class="admin-card-sub">Chọn nhanh sản phẩm từ quầy trưng bày • Xuất kho &amp; xuất hóa đơn tức thì</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <label style="font-size:0.75rem;font-weight:700;color:var(--erp-muted);">Kho xuất:</label>
              <select id="posWarehouseSel" class="admin-select" style="min-width:190px;height:36px;"></select>
            </div>
          </div>

          <div class="pos-toolbar">
            <div style="flex:1;min-width:220px;display:flex;gap:8px;">
              <input type="text" id="posSearchInput" class="admin-input" placeholder="Tìm nhanh theo Tên, SKU, Thông số... (Enter)" />
              <button type="button" id="posClearSearchBtn" class="erp-btn erp-btn-outline sm" title="Xóa bộ lọc">Tất cả</button>
            </div>
            <label class="pos-stock-toggle">
              <input type="checkbox" id="posStockOnlyChk" checked />
              <span>Chỉ hiện hàng còn trong kho</span>
            </label>
          </div>

          <div class="pos-cat-pills" id="posCatPills"></div>

          <div class="pos-product-grid" id="posProductGrid"></div>
        </div>

        <!-- RIGHT: CHECKOUT & CASH DRAWER -->
        <div class="admin-card pos-cart-pane" style="margin-bottom:0;">
          <div class="admin-card-head" style="margin-bottom:10px;">
            <div>
              <h2 class="admin-card-title">Phiếu Thu Tiền Quầy</h2>
              <div class="admin-card-sub" id="posCartCountSub">0 sản phẩm trong giỏ</div>
            </div>
            <button type="button" id="posClearCartBtn" class="erp-btn sm erp-btn-outline">Làm trống</button>
          </div>

          <div id="posBanner" class="erp-alert-banner"></div>

          <!-- CUSTOMER MODE -->
          <div class="pos-cust-box">
            <div class="pos-cust-label">Khách mua tại quầy</div>
            <div class="pos-mode-pills" id="posCustModePills" role="group" aria-label="Loại khách tại quầy">
              <button type="button" class="pos-mode-btn is-active" data-pos-cmode="guest">Khách vãng lai</button>
              <button type="button" class="pos-mode-btn" data-pos-cmode="walkin_new">Khách mới (Lưu SĐT)</button>
              <button type="button" class="pos-mode-btn" data-pos-cmode="existing">Khách có sẵn</button>
            </div>

            <div id="posCustGuestHint" class="pos-cust-subhint">
              Ghi nhận nhanh dưới mã <b>KH-WALKIN</b> (không cần nhập thông tin khách).
            </div>

            <div id="posCustWalkinFields" class="pos-cust-fields" style="display:none;">
              <input type="text" id="posWalkinName" class="admin-input" placeholder="Tên khách hàng *" />
              <input type="tel" id="posWalkinPhone" class="admin-input" placeholder="Số điện thoại (>= 9 số) *" />
              <input type="email" id="posWalkinEmail" class="admin-input" placeholder="Email nhận bảo hành (tuỳ chọn)" style="grid-column:1/-1;" />
            </div>

            <div id="posCustExistingFields" class="pos-cust-fields" style="display:none;grid-template-columns:1fr;">
              <select id="posExistingCustSel" class="admin-select"></select>
            </div>
          </div>

          <!-- CART LINES -->
          <div class="pos-cart-lines" id="posCartLines"></div>

          <!-- SUMMARY & PAYMENT -->
          <div class="pos-checkout-box">
            <div class="pos-two-col">
              <div class="admin-field">
                <label>Thuế VAT</label>
                <select id="posVatSel" class="admin-select">
                  <option value="0">0% (Không VAT)</option>
                  <option value="8">8% VAT</option>
                  <option value="10">10% VAT</option>
                </select>
              </div>
              <div class="admin-field">
                <label>Giảm thêm tại quầy (VNĐ)</label>
                <input type="text" id="posExtraDiscount" class="admin-input" value="0" />
              </div>
            </div>

            <div class="pos-totals-list">
              <div class="pos-total-row"><span>Tạm tính</span><b id="posSubTotalTxt">0₫</b></div>
              <div class="pos-total-row"><span>Chiết khấu &amp; Giảm thêm</span><b id="posDiscountTxt" style="color:var(--erp-ok);">0₫</b></div>
              <div class="pos-total-row"><span>Lợi nhuận dự kiến</span><b id="posEstProfitTxt" style="color:var(--erp-ok);">0₫</b></div>
              <div class="pos-total-row" style="font-size:0.72rem;color:var(--erp-muted);"><span>Giảm thêm tối đa (không lỗ)</span><b id="posMaxExtraHint">0₫</b></div>
              <div class="pos-total-row"><span>Thuế VAT</span><b id="posVatTxt">0₫</b></div>
              <div class="pos-total-grand"><span>Khách cần trả</span><strong id="posGrandTotalTxt">0₫</strong></div>
            </div>

            <div class="admin-field" style="margin-top:10px;">
              <label>Phương thức thanh toán</label>
              <div class="pos-pay-methods" id="posPayMethods">
                <button type="button" class="pos-pay-btn is-active" data-pos-pay="CASH">Tiền mặt</button>
                <button type="button" class="pos-pay-btn" data-pos-pay="BANK_TRANSFER">Chuyển khoản / QR</button>
                <button type="button" class="pos-pay-btn" data-pos-pay="CARD">Quẹt thẻ POS</button>
              </div>
              <input type="hidden" id="posPayMethodVal" value="CASH" />
            </div>

            <div id="posCashDrawerBox" style="margin-top:10px;">
              <div class="admin-field">
                <label>Tiền khách đưa (VNĐ)</label>
                <input type="text" id="posCashReceived" class="admin-input" value="0" />
                <div class="pos-denom-bar" id="posDenomBar">
                  <button type="button" class="erp-money-chip" data-pos-denom="exact">Đủ tiền</button>
                  <button type="button" class="erp-money-chip" data-pos-denom="200000">+200k</button>
                  <button type="button" class="erp-money-chip" data-pos-denom="500000">+500k</button>
                  <button type="button" class="erp-money-chip" data-pos-denom="1000000">1tr</button>
                  <button type="button" class="erp-money-chip" data-pos-denom="5000000">5tr</button>
                  <button type="button" class="erp-money-chip" data-pos-denom="10000000">10tr</button>
                </div>
              </div>
              <div id="posChangeCard" class="pos-change-card">
                <span id="posChangeLabel">Tiền thối lại khách</span>
                <strong id="posChangeVal">0₫</strong>
              </div>
            </div>

            <div class="admin-field" style="margin-top:10px;">
              <label>Ghi chú đơn tại quầy</label>
              <input type="text" id="posNoteInput" class="admin-input" placeholder="VD: Khách tự lắp đặt tại showroom..." />
            </div>

            <button type="button" id="posCheckoutBtn" class="erp-btn erp-btn-ok pos-submit-btn">
              Thanh toán &amp; Xuất hóa đơn tại quầy
            </button>
          </div>
        </div>
      </div>

      <!-- RECENT POS ORDERS -->
      <div class="admin-card" style="margin-top:16px;">
        <div class="admin-card-head">
          <h2 class="admin-card-title">Hóa đơn Bán tại quầy gần nhất</h2>
          <button type="button" id="posRefreshOrdersBtn" class="erp-btn sm erp-btn-outline">Làm mới danh sách</button>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead>
              <tr>
                <th>Mã HĐ</th>
                <th>Thời gian</th>
                <th>Khách hàng</th>
                <th>Kho xuất</th>
                <th>PT Thanh toán</th>
                <th class="num">SL</th>
                <th class="num">Tổng tiền</th>
                <th>Trạng thái</th>
                <th style="text-align:right;">Tác vụ</th>
              </tr>
            </thead>
            <tbody id="posRecentTbody"></tbody>
          </table>
        </div>
      </div>
    `;

    disableNumberWheelScroll(host);
    bindPosEvents();
  }

  populatePosSelects();
  renderCategoryPills();
  renderPosCatalog();
  renderPosCart();
  await loadRecentPosOrders();
}

function populatePosSelects() {
  const whSel = document.getElementById('posWarehouseSel');
  const prevWh = whSel.value;
  const whs = ERP.meta.warehouses || [];
  whSel.innerHTML = whs.map((w) => `<option value="${w.id}">${esc(w.code)} — ${esc(w.name)}</option>`).join('');
  if (prevWh && whs.some((w) => String(w.id) === String(prevWh))) {
    whSel.value = prevWh;
  }

  const custSel = document.getElementById('posExistingCustSel');
  const prevCust = custSel.value;
  custSel.innerHTML = (ERP.customersCache || [])
    .filter((c) => c.code !== 'KH-WALKIN')
    .map((c) => `<option value="${c.id}">${esc(c.name)} (${esc(c.phone)} — ${esc(c.customer_type)})</option>`)
    .join('') || '<option value="">Chưa có khách hàng trong hệ thống</option>';
  if (prevCust) custSel.value = prevCust;
}

function renderCategoryPills() {
  const container = document.getElementById('posCatPills');
  const cats = ERP.meta.categories || [];
  container.innerHTML = [
    `<button type="button" class="pos-cat-pill ${selectedCategoryId === '' ? 'is-active' : ''}" data-pos-cat="">Tất cả (${(ERP.productsCache || []).filter((p) => p.is_active).length})</button>`,
    ...cats.map((c) => (
      `<button type="button" class="pos-cat-pill ${String(selectedCategoryId) === String(c.id) ? 'is-active' : ''}" data-pos-cat="${c.id}">${esc(c.name)}</button>`
    ))
  ].join('');

  container.querySelectorAll('[data-pos-cat]').forEach((btn) => {
    btn.onclick = () => {
      selectedCategoryId = btn.dataset.posCat || '';
      renderCategoryPills();
      renderPosCatalog();
    };
  });
}

function renderPosCatalog() {
  const grid = document.getElementById('posProductGrid');
  const whId = Number(document.getElementById('posWarehouseSel').value || 0);
  const query = (document.getElementById('posSearchInput').value || '').trim().toLowerCase();
  const stockOnly = document.getElementById('posStockOnlyChk').checked;

  const list = (ERP.productsCache || []).filter((p) => {
    if (!p.is_active) return false;
    if (selectedCategoryId && String(p.category_id) !== String(selectedCategoryId)) return false;
    const avail = getWhAvail(p, whId);
    if (stockOnly && avail <= 0) return false;
    if (query) {
      const hay = `${p.sku || ''} ${p.name || ''} ${p.specs_summary || ''} ${p.category_name || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!list.length) {
    grid.innerHTML = `<div class="pos-empty-state">Không có sản phẩm phù hợp với bộ lọc hoặc kho đã chọn.</div>`;
    return;
  }

  grid.innerHTML = list.map((p) => {
    const avail = getWhAvail(p, whId);
    const inCart = posCart.find((c) => Number(c.product_id) === Number(p.id));
    const inCartQty = inCart ? Number(inCart.qty || 0) : 0;
    const imgSrc = p.image_url || './assets/images/placeholders/hardware-wide.png';
    return `
      <div class="pos-prod-card ${avail <= 0 ? 'is-out' : ''} ${inCartQty > 0 ? 'in-cart' : ''}" data-pos-add="${p.id}">
        <div class="pos-prod-media">
          <img src="${esc(imgSrc)}" alt="${esc(p.name)}" loading="lazy" />
          <span class="pos-prod-stock ${avail <= 0 ? 'danger' : avail <= 3 ? 'warn' : 'ok'}">${avail <= 0 ? 'Hết kho' : `Tồn: ${num(avail)}`}</span>
          ${inCartQty > 0 ? `<span class="pos-prod-qty-pill">Đã chọn ×${inCartQty}</span>` : ''}
        </div>
        <div class="pos-prod-body">
          <div class="pos-prod-sku">${esc(p.sku)} • ${esc(p.category_name || '')}</div>
          <div class="pos-prod-name" title="${esc(p.name)}">${esc(p.name)}</div>
          <div class="pos-prod-foot">
            <strong class="pos-prod-price">${vnd(p.retail_price)}</strong>
            <button type="button" class="erp-btn sm ${avail > 0 ? 'erp-btn-primary' : 'erp-btn-outline'}" data-pos-add-btn="${p.id}" ${avail <= 0 ? 'disabled' : ''}>
              ${avail > 0 ? '+ Thêm' : 'Hết'}
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('[data-pos-add]').forEach((card) => {
    card.onclick = (e) => {
      if (e.target.closest('button')?.disabled) return;
      addProductToPosCart(Number(card.dataset.posAdd));
    };
  });
}

function addProductToPosCart(productId) {
  const whId = Number(document.getElementById('posWarehouseSel').value || 0);
  const p = getProdById(productId);
  if (!p) return;
  const avail = getWhAvail(p, whId);
  if (avail <= 0) {
    showToast(`Sản phẩm ${p.sku} đã hết tồn khả dụng tại kho này.`, 'err');
    return;
  }
  const existing = posCart.find((l) => Number(l.product_id) === productId);
  if (existing) {
    if (existing.qty + 1 > avail) {
      showToast(`Kho chỉ còn tối đa ${avail} sản phẩm ${p.sku}.`, 'err');
      return;
    }
    existing.qty += 1;
  } else {
    posCart.push({ product_id: productId, qty: 1, discount_pct: 0, serial_numbers: '' });
  }
  autoFillCash = true;
  renderPosCatalog();
  renderPosCart();
}

function renderPosCart() {
  const host = document.getElementById('posCartLines');
  const whId = Number(document.getElementById('posWarehouseSel').value || 0);
  const totalQty = posCart.reduce((s, l) => s + Number(l.qty || 0), 0);
  document.getElementById('posCartCountSub').textContent = `${totalQty} sản phẩm (${posCart.length} dòng)`;

  if (!posCart.length) {
    host.innerHTML = '<div class="pos-cart-empty">Chưa có sản phẩm nào. Bấm vào thẻ sản phẩm bên trái để thêm vào hóa đơn quầy.</div>';
    updatePosTotalsUi();
    return;
  }

  host.innerHTML = posCart.map((line, idx) => {
    const p = getProdById(line.product_id);
    const avail = getWhAvail(p, whId);
    const unitPrice = Number(p?.retail_price || 0);
    const unitCost = Number(p?.cost_price || 0);
    const discPct = Math.min(100, Math.max(0, Number(line.discount_pct || 0)));
    const lineTotal = Math.round(line.qty * unitPrice * (1 - discPct / 100));
    const lineCost = line.qty * unitCost;
    const isLineLoss = lineTotal < lineCost;
    const overStock = line.qty > avail;

    return `
      <div class="pos-cart-item ${overStock || isLineLoss ? 'is-error' : ''}">
        <div class="pos-cart-item-top">
          <div style="min-width:0;flex:1;">
            <div class="pos-cart-item-name">${esc(p?.name || 'Sản phẩm')}</div>
            <div class="pos-cart-item-meta">
              SKU: <b>${esc(p?.sku || '')}</b> • Giá: ${vnd(unitPrice)} • Vốn: ${vnd(unitCost)} • Tồn kho: <b style="color:${overStock ? '#be123c' : '#047857'};">${num(avail)}</b>
            </div>
            ${isLineLoss ? `<div class="erp-line-price-hint is-loss">⚠ Chiết khấu làm giá bán dưới giá vốn (-${vnd(lineCost - lineTotal)})</div>` : ''}
          </div>
          <button type="button" class="erp-btn sm erp-btn-danger" data-pos-del="${idx}" title="Xóa khỏi giỏ">×</button>
        </div>

        <div class="pos-cart-item-controls">
          <div class="pos-qty-stepper">
            <button type="button" class="pos-qty-btn" data-pos-dec="${idx}">−</button>
            <input type="number" class="pos-qty-input" data-pos-qty="${idx}" min="1" max="${Math.max(1, avail)}" value="${line.qty}" />
            <button type="button" class="pos-qty-btn" data-pos-inc="${idx}">+</button>
          </div>
          <label class="pos-disc-mini">
            <span>CK %</span>
            <input type="number" class="admin-input" data-pos-disc="${idx}" min="0" max="100" value="${line.discount_pct}" />
          </label>
          <div class="pos-cart-line-total">${vnd(lineTotal)}</div>
        </div>
        ${p?.track_serial ? `
          <div style="margin-top:6px;">
            <input type="text" class="admin-input" style="height:30px;font-size:0.74rem;" data-pos-sn="${idx}" value="${esc(line.serial_numbers || '')}" placeholder="Serial / IMEI (phân cách dấu phẩy, tuỳ chọn)" />
          </div>` : ''}
      </div>
    `;
  }).join('');

  disableNumberWheelScroll(host);

  host.querySelectorAll('[data-pos-del]').forEach((btn) => {
    btn.onclick = () => {
      posCart.splice(Number(btn.dataset.posDel), 1);
      autoFillCash = true;
      renderPosCatalog();
      renderPosCart();
    };
  });
  host.querySelectorAll('[data-pos-dec]').forEach((btn) => {
    btn.onclick = () => {
      const line = posCart[Number(btn.dataset.posDec)];
      if (!line) return;
      if (line.qty <= 1) {
        posCart.splice(Number(btn.dataset.posDec), 1);
      } else {
        line.qty -= 1;
      }
      autoFillCash = true;
      renderPosCatalog();
      renderPosCart();
    };
  });
  host.querySelectorAll('[data-pos-inc]').forEach((btn) => {
    btn.onclick = () => {
      const line = posCart[Number(btn.dataset.posInc)];
      if (!line) return;
      const p = getProdById(line.product_id);
      const avail = getWhAvail(p, whId);
      if (line.qty + 1 > avail) {
        showToast(`Kho chỉ còn tối đa ${avail} sản phẩm.`, 'err');
        return;
      }
      line.qty += 1;
      autoFillCash = true;
      renderPosCatalog();
      renderPosCart();
    };
  });
  host.querySelectorAll('[data-pos-qty]').forEach((inp) => {
    inp.onchange = () => {
      const line = posCart[Number(inp.dataset.posQty)];
      if (!line) return;
      const p = getProdById(line.product_id);
      const avail = Math.max(1, getWhAvail(p, whId));
      line.qty = clampNumericValue(inp.value, { min: 1, max: avail, integer: true, fallback: 1 });
      autoFillCash = true;
      renderPosCatalog();
      renderPosCart();
    };
  });
  host.querySelectorAll('[data-pos-disc]').forEach((inp) => {
    inp.onchange = () => {
      const line = posCart[Number(inp.dataset.posDisc)];
      if (!line) return;
      line.discount_pct = clampNumericValue(inp.value, { min: 0, max: 100, integer: false, fallback: 0 });
      autoFillCash = true;
      renderPosCart();
    };
  });
  host.querySelectorAll('[data-pos-sn]').forEach((inp) => {
    inp.oninput = () => {
      const line = posCart[Number(inp.dataset.posSn)];
      if (line) line.serial_numbers = inp.value;
    };
  });

  updatePosTotalsUi();
}

function updatePosTotalsUi() {
  const { subtotal, lineDiscount, extraDiscount, totalCogs, estProfit, maxExtraWithoutLoss, vatAmount, totalAmount } = getCartTotals();
  document.getElementById('posSubTotalTxt').textContent = vnd(subtotal);
  document.getElementById('posDiscountTxt').textContent = vnd(lineDiscount + extraDiscount);
  const profitEl = document.getElementById('posEstProfitTxt');
  if (profitEl) {
    profitEl.style.color = estProfit < 0 ? '#be123c' : '#047857';
    profitEl.textContent = estProfit < 0
      ? `BÁN LỖ -${vnd(Math.abs(estProfit))} (Vốn: ${vnd(totalCogs)})`
      : `+${vnd(estProfit)}`;
  }
  const maxExtraEl = document.getElementById('posMaxExtraHint');
  if (maxExtraEl) maxExtraEl.textContent = vnd(maxExtraWithoutLoss);
  document.getElementById('posVatTxt').textContent = vnd(vatAmount);
  document.getElementById('posGrandTotalTxt').textContent = vnd(totalAmount);

  const cashEl = document.getElementById('posCashReceived');
  if (autoFillCash) {
    setMoneyInputValue(cashEl, totalAmount);
  }
  updateChangeDisplay();
}

function updateChangeDisplay() {
  const { totalAmount } = getCartTotals();
  const method = document.getElementById('posPayMethodVal').value;
  const cashDrawer = document.getElementById('posCashDrawerBox');
  cashDrawer.style.display = method === 'CASH' ? 'block' : 'none';
  if (method !== 'CASH') return;

  const cashReceived = getMoneyInputValue(document.getElementById('posCashReceived'), 0);
  const { sufficient, change, missing } = computePosChange(totalAmount, cashReceived);
  const card = document.getElementById('posChangeCard');
  const lbl = document.getElementById('posChangeLabel');
  const val = document.getElementById('posChangeVal');

  if (totalAmount <= 0) {
    card.className = 'pos-change-card';
    lbl.textContent = 'Tiền thối lại khách';
    val.textContent = '0₫';
    return;
  }

  if (sufficient) {
    card.className = 'pos-change-card is-ok';
    lbl.textContent = 'Tiền thối lại khách';
    val.textContent = vnd(change);
  } else {
    card.className = 'pos-change-card is-short';
    lbl.textContent = 'Khách còn đưa thiếu';
    val.textContent = vnd(missing);
  }
}

function setCustomerMode(mode) {
  customerMode = mode;
  document.querySelectorAll('[data-pos-cmode]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.posCmode === mode);
  });
  document.getElementById('posCustGuestHint').style.display = mode === 'guest' ? 'block' : 'none';
  document.getElementById('posCustWalkinFields').style.display = mode === 'walkin_new' ? 'grid' : 'none';
  document.getElementById('posCustExistingFields').style.display = mode === 'existing' ? 'grid' : 'none';
}

function bindPosEvents() {
  document.getElementById('posWarehouseSel').onchange = () => {
    renderPosCatalog();
    renderPosCart();
  };
  document.getElementById('posStockOnlyChk').onchange = () => renderPosCatalog();
  const searchInput = document.getElementById('posSearchInput');
  searchInput.oninput = () => renderPosCatalog();
  bindEnterSearch(searchInput, () => renderPosCatalog());
  document.getElementById('posClearSearchBtn').onclick = () => {
    searchInput.value = '';
    selectedCategoryId = '';
    renderCategoryPills();
    renderPosCatalog();
  };

  document.querySelectorAll('[data-pos-cmode]').forEach((btn) => {
    btn.onclick = () => setCustomerMode(btn.dataset.posCmode);
  });

  document.querySelectorAll('[data-pos-pay]').forEach((btn) => {
    btn.onclick = () => {
      document.getElementById('posPayMethodVal').value = btn.dataset.posPay;
      document.querySelectorAll('[data-pos-pay]').forEach((b) => b.classList.toggle('is-active', b === btn));
      updateChangeDisplay();
    };
  });

  const extraDiscEl = document.getElementById('posExtraDiscount');
  attachMoneyInput(extraDiscEl, {
    min: 0,
    showWords: true,
    quickChips: [
      { label: '0đ', value: 0 },
      { label: '50k', value: 50000 },
      { label: '100k', value: 100000 },
      { label: '500k', value: 500000 }
    ],
    onValueChange: () => updatePosTotalsUi()
  });

  const cashEl = document.getElementById('posCashReceived');
  attachMoneyInput(cashEl, {
    min: 0,
    showWords: true,
    onValueChange: () => {
      autoFillCash = false;
      updateChangeDisplay();
    }
  });

  document.querySelectorAll('[data-pos-denom]').forEach((btn) => {
    btn.onclick = () => {
      const { totalAmount } = getCartTotals();
      const act = btn.dataset.posDenom;
      if (act === 'exact') {
        autoFillCash = true;
        setMoneyInputValue(cashEl, totalAmount);
      } else {
        const val = Number(act);
        autoFillCash = false;
        if (act === '200000' || act === '500000') {
          const cur = getMoneyInputValue(cashEl, 0);
          setMoneyInputValue(cashEl, cur + val);
        } else {
          setMoneyInputValue(cashEl, val);
        }
      }
      updateChangeDisplay();
    };
  });

  document.getElementById('posVatSel').onchange = () => updatePosTotalsUi();

  document.getElementById('posClearCartBtn').onclick = async () => {
    if (!posCart.length) return;
    const ok = await confirmAction({
      title: 'Làm trống giỏ hàng tại quầy',
      message: `Xóa toàn bộ ${posCart.length} dòng sản phẩm đang chọn?`,
      confirmText: 'Làm trống giỏ',
      variant: 'danger'
    });
    if (!ok) return;
    posCart = [];
    autoFillCash = true;
    setMoneyInputValue(extraDiscEl, 0);
    renderPosCatalog();
    renderPosCart();
  };

  document.getElementById('posRefreshOrdersBtn').onclick = () => loadRecentPosOrders();

  const checkoutBtn = document.getElementById('posCheckoutBtn');
  checkoutBtn.onclick = () => withButtonLoading(checkoutBtn, 'Đang xuất hóa đơn...', handlePosCheckout);
}

async function handlePosCheckout() {
  setBanner('posBanner', '', '');
  if (!posCart.length) {
    setBanner('posBanner', 'err', 'Giỏ hàng đang trống. Vui lòng chọn ít nhất 1 sản phẩm để thanh toán.');
    return;
  }

  const warehouse_id = Number(document.getElementById('posWarehouseSel').value);
  const { lines, netBeforeVat, totalCogs, maxExtraWithoutLoss, totalAmount, vatRate } = getCartTotals();
  const discCheck = validateVndAmount(document.getElementById('posExtraDiscount').value, { min: 0, label: 'Giảm thêm tại quầy' });
  if (!discCheck.ok) {
    setBanner('posBanner', 'err', discCheck.error);
    return;
  }
  const lossLine = lines.find((l) => l.is_loss);
  if (lossLine) {
    setBanner('posBanner', 'err', `Không cho phép bán lỗ sản phẩm [${lossLine.product?.sku || ''}] ${lossLine.product?.name || ''}: chiết khấu quá lớn làm đơn giá bán dưới giá vốn (${vnd(lossLine.unit_cost)}).`);
    return;
  }
  if (netBeforeVat < totalCogs) {
    setBanner('posBanner', 'err', `Không cho phép thanh toán lỗ: tổng tiền hàng sau giảm thêm (${vnd(netBeforeVat)}) thấp hơn giá vốn (${vnd(totalCogs)}). Giảm thêm tối đa cho phép: ${vnd(maxExtraWithoutLoss)}.`);
    return;
  }

  const payment_method = document.getElementById('posPayMethodVal').value;
  let cash_received = totalAmount;
  if (payment_method === 'CASH') {
    const cashCheck = validateVndAmount(document.getElementById('posCashReceived').value, { min: 0, label: 'Tiền khách đưa' });
    if (!cashCheck.ok) {
      setBanner('posBanner', 'err', cashCheck.error);
      return;
    }
    cash_received = cashCheck.value;
    const { sufficient, missing } = computePosChange(totalAmount, cash_received);
    if (!sufficient) {
      setBanner('posBanner', 'err', `Tiền mặt khách đưa chưa đủ. Còn thiếu ${vnd(missing)}.`);
      return;
    }
  }

  const payload = {
    warehouse_id,
    payment_method,
    vat_rate: vatRate,
    extra_discount: discCheck.value,
    cash_received,
    note: document.getElementById('posNoteInput').value.trim(),
    items: posCart.map((line) => ({
      product_id: line.product_id,
      qty: line.qty,
      unit_price: Number(getProdById(line.product_id)?.retail_price || 0),
      discount_pct: line.discount_pct || 0,
      serial_numbers: line.serial_numbers || ''
    }))
  };

  if (customerMode === 'existing') {
    const cid = Number(document.getElementById('posExistingCustSel').value || 0);
    if (!cid) {
      setBanner('posBanner', 'err', 'Vui lòng chọn khách hàng trong danh sách.');
      return;
    }
    payload.customer_id = cid;
  } else if (customerMode === 'walkin_new') {
    const name = document.getElementById('posWalkinName').value.trim();
    const phone = document.getElementById('posWalkinPhone').value.trim();
    const email = document.getElementById('posWalkinEmail').value.trim();
    if (!name || phone.length < 9) {
      setBanner('posBanner', 'err', 'Vui lòng nhập đầy đủ Tên và SĐT hợp lệ (>= 9 số) cho khách mới.');
      return;
    }
    payload.walk_in = { name, phone, email };
  }

  try {
    const res = await apiFetch('/api/sales/pos-checkout', {
      method: 'POST',
      body: payload
    });

    showToast(res.message || 'Thanh toán quầy thành công!', 'ok');
    posCart = [];
    autoFillCash = true;
    setMoneyInputValue(document.getElementById('posExtraDiscount'), 0);
    document.getElementById('posNoteInput').value = '';
    if (customerMode === 'walkin_new') {
      document.getElementById('posWalkinName').value = '';
      document.getElementById('posWalkinPhone').value = '';
      document.getElementById('posWalkinEmail').value = '';
    }

    await Promise.all([refreshProductsCache(), refreshCustomersCache()]);
    populatePosSelects();
    renderCategoryPills();
    renderPosCatalog();
    renderPosCart();
    await loadRecentPosOrders();

    if (res.item) {
      openPosReceiptModal(res.item, res.cash_received, res.change_amount);
    }
  } catch (err) {
    setBanner('posBanner', 'err', err.message || 'Không thể hoàn tất thanh toán tại quầy.');
  }
}

function openPosReceiptModal(inv, cashReceived = 0, changeAmount = 0) {
  const rows = (inv.items || []).map((it, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td><b>${esc(it.sku)}</b> — ${esc(it.product_name)}${it.serial_numbers ? `<div style="font-size:0.71rem;color:#0369a1;">SN: ${esc(it.serial_numbers)}</div>` : ''}</td>
      <td class="num">${it.warranty_months || 0}T</td>
      <td class="num">${num(it.qty)}</td>
      <td class="num">${vnd(it.unit_price)}</td>
      <td class="num"><b>${vnd(it.line_total)}</b></td>
    </tr>
  `).join('');

  openDetailModal(`Biên lai Quầy POS — ${inv.invoice_code}`, `
    <div style="display:flex;justify-content:space-between;border-bottom:2px solid #071a33;padding-bottom:10px;margin-bottom:12px;">
      <div>
        <div style="font-size:1.05rem;font-weight:800;color:#071a33;">SKYCRUMB STUDIO — HÓA ĐƠN BÁN LẺ TẠI QUẦY</div>
        <div style="font-size:0.77rem;color:#476282;">Thanh toán tức thì • Xuất kho ${esc(inv.warehouse_code)}</div>
      </div>
      <div style="text-align:right;font-size:0.79rem;">
        <div><b>Số HĐ:</b> ${esc(inv.invoice_code)}</div>
        <div><b>Ngày giờ:</b> ${esc(inv.created_at)}</div>
        <div><b>Thu ngân:</b> ${esc(inv.created_by_name)}</div>
      </div>
    </div>
    <div style="background:#f8fbfe;border:1px solid #d7e4f2;border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:0.81rem;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;">
      <div><b>Khách hàng:</b> ${esc(inv.customer_name)} (${esc(inv.customer_phone)})</div>
      <div><b>Thanh toán:</b> ${esc(paymentMethodLabel(inv.payment_method))}</div>
    </div>
    <table class="admin-data-table" style="margin-bottom:12px;">
      <thead><tr><th>#</th><th>Sản phẩm</th><th class="num">BH</th><th class="num">SL</th><th class="num">Đơn giá</th><th class="num">Thành tiền</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="display:flex;justify-content:flex-end;">
      <div style="width:300px;font-size:0.83rem;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px;">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span>Tổng thanh toán:</span><strong style="color:#071a33;font-size:0.98rem;">${vnd(inv.total_amount)}</strong></div>
        <div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span>Tiền khách đưa:</span><b>${vnd(cashReceived || inv.paid_amount)}</b></div>
        <div style="display:flex;justify-content:space-between;padding-top:6px;border-top:1px dashed #86efac;"><span>Tiền thối lại:</span><strong style="color:#047857;">${vnd(changeAmount || 0)}</strong></div>
      </div>
    </div>
  `);
}

async function loadRecentPosOrders() {
  try {
    const res = await apiFetch('/api/sales?channel=POS&limit=10');
    recentPosOrders = res.items || [];
    const tbody = document.getElementById('posRecentTbody');
    if (!recentPosOrders.length) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:18px;color:var(--erp-muted);">Chưa có hóa đơn bán tại quầy nào.</td></tr>';
      return;
    }
    tbody.innerHTML = recentPosOrders.map((s) => `
      <tr>
        <td><b>${esc(s.invoice_code)}</b></td>
        <td>${esc(s.created_at)}</td>
        <td>
          <div style="font-weight:800;">${esc(s.customer_name)}</div>
          <div style="font-size:0.71rem;color:var(--erp-muted);">${esc(s.customer_phone)}</div>
        </td>
        <td><span class="erp-badge navy">${esc(s.warehouse_code)}</span></td>
        <td>${esc(paymentMethodLabel(s.payment_method))}</td>
        <td class="num"><b>${num(s.total_qty)}</b></td>
        <td class="num"><b>${vnd(s.total_amount)}</b></td>
        <td>${paymentBadge(s.payment_status)}</td>
        <td style="text-align:right;">
          <button type="button" class="erp-btn sm erp-btn-outline" data-pos-view="${s.id}">Xem / In A4</button>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-pos-view]').forEach((btn) => {
      btn.onclick = () => viewSaleDetail(Number(btn.dataset.posView));
    });
  } catch (err) {
    showToast(`Không tải được hóa đơn POS: ${err.message}`, 'err');
  }
}
