const I = window.S25.ICONS;
document.getElementById('ltIco1').innerHTML = I.cpuUp;
document.getElementById('ltIco2').innerHTML = I.truck;
document.getElementById('ltIco3').innerHTML = I.shieldCheck;

const CASE_VOUCHER_KEY = 's25_case_game_voucher_v1';

function baseProductId(rawId) {
  return String(rawId || '').split(/__|:/)[0];
}

function readWonGameVoucher() {
  try {
    const raw = localStorage.getItem(CASE_VOUCHER_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (v && v.code && window.S25.PROMOS[String(v.code).toUpperCase()]) {
      return { code: String(v.code).toUpperCase(), title: v.title || 'Thưởng Game 3D' };
    }
  } catch (_) {}
  return null;
}

function renderAccountStatus() {
  const box = document.getElementById('cartAccountStatus');
  if (!box) return;
  const user = window.S25.getUser();
  if (user) {
    const name = window.S25.esc(user.full_name || user.name || 'Thành viên');
    const email = window.S25.esc(user.email || user.username || '');
    box.className = 'cart-account-status is-user';
    box.innerHTML = `${I.user}<span>Giỏ hàng của tài khoản: <b>${name}</b>${email ? ` (${email})` : ''} &bull; <em class="is-synced">Được lưu riêng theo tài khoản</em></span>`;
  } else {
    box.className = 'cart-account-status is-guest';
    box.innerHTML = `${I.info}<span>Bạn đang xem giỏ hàng tạm của khách. <a href="./login.html?next=cart.html">Đăng nhập</a> để lưu và đồng bộ giỏ hàng theo tài khoản.</span>`;
  }
}

function renderCartPage() {
  renderAccountStatus();
  const host = document.getElementById('cartPageHost');
  const items = window.S25.getCart();
  const meta = window.S25.getCartMeta();
  const sum = window.S25.computeSummary(items, meta);

  if (!items.length) {
    host.innerHTML = `
      <section class="cart-empty-hero">
        <div class="cart-empty-ico">${I.cart}</div>
        <h2 style="font-size:1.45rem;font-weight:800;">Giỏ hàng của bạn đang trống</h2>
        <p style="font-size:0.86rem;color:var(--text-muted);max-width:520px;line-height:1.55;">
          Hãy khám phá hàng nghìn linh kiện PC, cấu hình Gaming dựng sẵn hoặc tự phối cho mình một bộ PC phù hợp.
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
          <a href="./shop.html?cat=ALL" class="sec3-btn-primary">Tiếp tục mua sắm ${I.arrowRight}</a>
          <a href="./index.html?sec=3" class="sec3-btn-secondary">Tự phối cấu hình PC</a>
        </div>
      </section>`;
    return;
  }

  const wonGameVoucher = readWonGameVoucher();
  const quickChipsHtml = [
    `<button type="button" class="promo-quick-chip" onclick="applyPagePromo('SKY10')">SKY10 (-10%)</button>`,
    `<button type="button" class="promo-quick-chip" onclick="applyPagePromo('SKYVIP')">SKYVIP (-500K)</button>`,
    `<button type="button" class="promo-quick-chip" onclick="applyPagePromo('FREESHIP')">FREESHIP</button>`,
    wonGameVoucher
      ? `<button type="button" class="promo-quick-chip is-game" onclick="applyPagePromo('${window.S25.esc(wonGameVoucher.code)}')">${window.S25.esc(wonGameVoucher.code)} (Game 3D)</button>`
      : ''
  ].join('');

  const itemsHtml = items.map((it, idx) => {
    const unitPrice = Number(it.priceNum || 0);
    const qty = Math.max(1, Number(it.qty || 1));
    const lineTotal = unitPrice * qty;
    const pid = baseProductId(it.id);
    const href = window.S25.productUrl(pid);
    return `
      <div class="cart-row">
        <div class="cart-col-product">
          <a href="${window.S25.esc(href)}" class="cart-item-link" aria-label="${window.S25.esc(it.name)}">
            <img class="cart-row-thumb" style="width:68px;height:68px;" src="${window.S25.esc(window.S25.resolveThumb(it))}" alt="${window.S25.esc(it.name)}" />
          </a>
          <div class="cart-row-info">
            <div class="cart-row-title">
              <a href="${window.S25.esc(href)}" class="cart-item-link">${window.S25.esc(it.name)}</a>
              ${it.variant ? ` <span class="product-badge">${window.S25.esc(it.variant)}</span>` : ''}
            </div>
            <div class="cart-row-sub">${window.S25.esc(it.sub || 'SKYCRUMB Studio')}</div>
          </div>
        </div>
        <div class="cart-unit-price" data-label="Đơn giá">${window.S25.vnd(unitPrice)}</div>
        <div class="cart-qty-ctrl">
          <button type="button" aria-label="Giảm số lượng" onclick="stepCartPage(${idx}, -1)">-</button>
          <input type="number" class="cart-qty-input" min="1" max="99" value="${qty}" aria-label="Số lượng" onchange="setCartQtyPage(${idx}, this.value)" />
          <button type="button" aria-label="Tăng số lượng" onclick="stepCartPage(${idx}, 1)">+</button>
        </div>
        <div class="cart-line-total" data-label="Tạm tính">${window.S25.vnd(lineTotal)}</div>
        <button type="button" class="cart-remove-btn" aria-label="Xóa ${window.S25.esc(it.name)}" onclick="removeCartPage(${idx})" title="Xóa khỏi giỏ">${I.trash}</button>
      </div>`;
  }).join('');

  host.innerHTML = `
    <div class="s25-cart-layout">
      <div class="s25-cart-items-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:10px;flex-wrap:wrap;">
          <h2 style="font-size:1.1rem;font-weight:800;">Sản phẩm đã chọn (${sum.itemCount} món)</h2>
          <button type="button" class="sec3-btn-secondary" style="padding:7px 12px;font-size:0.74rem;" onclick="clearAllCartPage()">Xóa toàn bộ</button>
        </div>
        <div class="cart-table-head" aria-hidden="true">
          <span>Sản phẩm</span>
          <span>Đơn giá</span>
          <span>Số lượng</span>
          <span>Tạm tính</span>
          <span>Thao tác</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${itemsHtml}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:16px;padding-top:14px;border-top:1px solid rgba(2,132,199,0.14);flex-wrap:wrap;gap:10px;">
          <a href="./index.html?sec=3" class="sec3-btn-secondary" style="padding:9px 14px;font-size:0.78rem;">+ Phối thêm linh kiện Studio</a>
          <a href="./shop.html?cat=ALL" class="sec3-btn-secondary" style="padding:9px 14px;font-size:0.78rem;">Tiếp tục mua sắm</a>
        </div>
      </div>

      <aside class="cart-summary-card" aria-label="Tóm tắt đơn hàng">
        <div class="drawer-category-tag">TÓM TẮT ĐƠN HÀNG</div>
        <div class="cart-sum-line">
          <span>Tạm tính (${sum.itemCount} sản phẩm)</span>
          <b class="s25-mono">${window.S25.vnd(sum.subtotal)}</b>
        </div>

        <div class="cart-protection-box">
          <div class="cart-prot-left">
            <input type="checkbox" id="pageProtChk" ${sum.protectionSelected ? 'checked' : ''} onchange="window.S25.setCartMeta({shippingProtection:this.checked});renderCartPage();" />
            <div>
              <label for="pageProtChk" class="cart-prot-title">
                ${I.shieldAlert}
                <span>Bảo hiểm Vận chuyển Bổ sung</span>
                <span class="cart-info-tip" title="Gói bảo vệ vận chuyển (~1.5%): chèn túi khí đa tầng cố định VGA, đền bù/đổi mới 100% tức thì nếu va đập vận chuyển.">i</span>
              </label>
              <div class="cart-prot-sub">Chèn chống sốc buồng máy &amp; bảo vệ rơi vỡ 100%.</div>
            </div>
          </div>
          <span class="cart-prot-fee">${sum.promoInfo && sum.promoInfo.freeProt ? 'Miễn phí' : '+' + window.S25.vnd(sum.baseProtFee)}</span>
        </div>

        <div>
          <div style="font-size:0.74rem;font-weight:800;margin-bottom:6px;color:var(--text-muted);">Mã giảm giá / Ưu đãi</div>
          <form class="cart-promo-row" onsubmit="event.preventDefault();applyPagePromo(this.querySelector('input').value);">
            <input type="text" id="pagePromoInp" class="cart-promo-input" value="${window.S25.esc(sum.promoCode)}" placeholder="VD: SKY10, SKYVIP, FREESHIP" />
            <button type="submit" class="cart-promo-btn">Áp dụng</button>
          </form>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
            ${quickChipsHtml}
          </div>
          ${sum.promoCode ? `<div style="font-size:0.74rem;margin-top:6px;font-weight:700;color:${sum.promoInfo ? '#047857' : '#be123c'};">${sum.promoInfo ? '✓ Đã áp dụng: ' + sum.promoInfo.label : '✕ Mã không hợp lệ hoặc chưa đạt điều kiện.'}</div>` : ''}
        </div>

        <div class="cart-sum-line"><span>Vận chuyển toàn quốc</span><b style="color:#0284c7;">Miễn phí</b></div>
        ${sum.protectionSelected ? `<div class="cart-sum-line"><span>Bảo hiểm vận chuyển</span><b class="s25-mono">${window.S25.vnd(sum.protectionFee)}</b></div>` : ''}
        ${sum.discountAmount > 0 ? `<div class="cart-sum-line" style="color:#047857;"><span>Giảm giá (${window.S25.esc(sum.promoCode)})</span><b class="s25-mono">-${window.S25.vnd(sum.discountAmount)}</b></div>` : ''}

        <div class="cart-sum-line total">
          <span>Tổng thanh toán</span>
          <b>${window.S25.vnd(sum.total)}</b>
        </div>

        <a href="./checkout.html" id="proceedCheckoutBtn" class="sec3-btn-primary" style="width:100%;height:50px;text-decoration:none;">
          ${I.lock}<span>Tiến hành thanh toán</span>${I.arrowRight}
        </a>
        <div style="font-size:0.72rem;color:var(--text-muted);text-align:center;">Hỗ trợ COD, Chuyển khoản VietQR MB Bank 24/7 &amp; Ví MoMo / ZaloPay / VNPay</div>
      </aside>
    </div>
  `;
}

window.stepCartPage = (idx, delta) => {
  const list = window.S25.getCart();
  if (!list[idx]) return;
  const nextQty = (list[idx].qty || 1) + delta;
  if (nextQty <= 0) {
    if (!confirm('Bạn có chắc chắn muốn bỏ sản phẩm này khỏi giỏ hàng?')) return;
    list.splice(idx, 1);
  } else {
    list[idx].qty = nextQty;
  }
  window.S25.saveCart(list);
  renderCartPage();
};

window.setCartQtyPage = (idx, val) => {
  const list = window.S25.getCart();
  if (!list[idx]) return;
  list[idx].qty = Math.max(1, Math.min(99, parseInt(val, 10) || 1));
  window.S25.saveCart(list);
  renderCartPage();
};

window.removeCartPage = (idx) => {
  if (!confirm('Bạn có chắc chắn muốn bỏ sản phẩm này khỏi giỏ hàng?')) return;
  const list = window.S25.getCart();
  list.splice(idx, 1);
  window.S25.saveCart(list);
  renderCartPage();
};

window.clearAllCartPage = () => {
  if (!confirm('Bạn có chắc chắn muốn xóa toàn bộ sản phẩm trong giỏ hàng?')) return;
  window.S25.clearCart({ keepMeta: true });
  renderCartPage();
};

window.applyPagePromo = (code) => {
  window.S25.setCartMeta({ promoCode: String(code || '').trim().toUpperCase() });
  renderCartPage();
};

window.seedDemoBuild = () => {
  const list = window.S25.getCart();
  list.push({
    id: '1072100888',
    name: 'Luxury Snow White Ryzen 7 9800X3D • RTX 5070 Ti',
    sub: 'Signature Build • BH 36 Tháng',
    priceNum: 83980000,
    img: './assets/images/placeholders/hardware-wide.png',
    qty: 1
  });
  window.S25.saveCart(list);
  window.S25.setCartMeta({ shippingProtection: true });
  renderCartPage();
};

window.addEventListener('s25:sync', renderCartPage);
window.S25.renderFooter(document.getElementById('s25FooterHost'));
window.S25.syncHeaderAuthAndWish();
renderCartPage();

window.renderCartPage = renderCartPage;
