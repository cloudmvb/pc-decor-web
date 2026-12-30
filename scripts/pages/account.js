const S = window.S25;
const I = S.ICONS;

const CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

const FULFILL_MAP = {
  PROCESSING: { label: 'Đang xử lý & Stress-Test Lab', cls: 'warn' },
  DELIVERED: { label: 'Đang vận chuyển liên vùng', cls: 'info' },
  COMPLETED: { label: 'Đã giao hàng & Hoàn tất', cls: 'ok' }
};

const PAY_MAP = {
  PAID: { label: 'Đã thanh toán đủ', cls: 'ok' },
  PARTIAL: { label: 'Thanh toán một phần', cls: 'warn' },
  UNPAID: { label: 'Chưa thanh toán / Công nợ', cls: 'warn' }
};

const CHANNEL_MAP = {
  WEB3D: 'Trực tuyến',
  POS: 'Showroom',
  B2B: 'Doanh nghiệp'
};

let cachedOrders = [];
let cachedStats = { total: 0, active: 0, spent: 0 };
let ordersExpanded = false;
let ordersPage = 0;
const ORDERS_PAGE_SIZE = 2;

function compactMoney(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(1)}tỷ`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}tr`;
  return S.vnd(num);
}

function renderSidebar(user, stats = cachedStats) {
  const host = document.getElementById('accSidebar');
  if (!host) return;

  if (!user) {
    host.innerHTML = `
      <div class="hw-profile-card">
        <div class="hw-profile-id">
          <span class="hw-verified-chip">${I.shieldAlert}<span>Chế độ khách</span></span>
          <h2 class="hw-user-name">Khách Studio</h2>
          <div class="hw-user-tier">${I.info}<span>Chưa đăng nhập tài khoản</span></div>
          <div class="hw-user-handle">Đăng nhập để đồng bộ lịch sử mua hàng, bảo hành điện tử và giỏ hàng đa thiết bị.</div>
        </div>
      </div>
      <div class="hw-confirmed-card">
        <h2>Quyền lợi thành viên</h2>
        <ul class="hw-confirmed-list">
          <li>${CHECK_ICON}<span>Theo dõi đơn hàng &amp; Stress-Test Lab</span></li>
          <li>${CHECK_ICON}<span>Bảo hành điện tử 36 tháng</span></li>
          <li>${CHECK_ICON}<span>Đồng bộ Yêu thích (${S.getWishlist().length})</span></li>
        </ul>
        <a href="./login.html?next=account.html" class="hw-guest-cta">Đăng nhập ngay</a>
      </div>`;
    return;
  }

  const staff = S.isStaff(user);
  const roleText = user.role_name || (staff ? user.role_code : 'Thành viên Studio');
  const displayName = user.full_name || user.name || user.username || 'Thành viên SKYCRUMB';

  host.innerHTML = `
    <div class="hw-profile-card">
      <div class="hw-profile-id">
        <span class="hw-verified-chip ${staff ? 'is-staff' : ''}">${I.shieldCheck}<span>${staff ? 'Quản trị xác thực' : 'Thành viên xác thực'}</span></span>
        <h2 class="hw-user-name">${S.esc(displayName)}</h2>
        <div class="hw-user-tier">${I.award}<span>${S.esc(roleText)}</span></div>
        <div class="hw-user-handle">${S.esc(user.email || user.username || '')}</div>
      </div>
      <div class="hw-stats" aria-label="Thống kê nhanh">
        <div class="hw-stat">
          <div class="value">${stats.total}</div>
          <div class="label">Đơn hàng</div>
        </div>
        <div class="hw-stat">
          <div class="value">${stats.active}</div>
          <div class="label">Đang xử lý</div>
        </div>
        <div class="hw-stat">
          <div class="value is-money" title="${S.esc(S.vnd(stats.spent))}">${S.esc(compactMoney(stats.spent))}</div>
          <div class="label">Giao dịch</div>
        </div>
      </div>
    </div>

    <div class="hw-confirmed-card">
      <h2>Thông tin đã xác thực</h2>
      <ul class="hw-confirmed-list">
        <li>${CHECK_ICON}<span>Tài khoản định danh SKYCRUMB</span></li>
        ${user.email || user.username ? `<li>${CHECK_ICON}<span>Liên hệ: ${S.esc(user.email || user.username)}</span></li>` : ''}
        ${user.warehouse_name ? `<li>${CHECK_ICON}<span>${staff ? 'Kho phụ trách' : 'Khu vực'}: ${S.esc(user.warehouse_name)}</span></li>` : `<li>${CHECK_ICON}<span>Bảo hành điện tử 36 tháng</span></li>`}
        ${staff ? `<li>${CHECK_ICON}<span>Quyền truy cập Cổng ERP nội bộ</span></li>` : ''}
      </ul>
      <hr class="hw-nav-divider" />
      <nav class="hw-nav-list" aria-label="Điều hướng tài khoản">
        ${staff ? `<a href="./admin.html" class="hw-nav-btn is-admin">${I.settings}<span>TRANG QUẢN TRỊ HỆ THỐNG</span></a>` : ''}
        <a href="#accOrdersCard" class="hw-nav-btn active">${I.clipboard}<span>Lịch sử đơn hàng (${stats.total})</span></a>
        <a href="#track" class="hw-nav-btn">${I.truck}<span>Tra cứu vận đơn</span></a>
        <button type="button" class="hw-nav-btn" onclick="window.S25.openWishDrawer()">${I.heart}<span>Sản phẩm Yêu thích (${S.getWishlist().length})</span></button>
        <a href="./cart.html" class="hw-nav-btn">${I.cart}<span>Giỏ hàng (${S.computeSummary().itemCount})</span></a>
      </nav>
    </div>

    <div class="hw-logout-row">
      ${I.logout}
      <button type="button" class="hw-logout-link" id="accLogoutBtn">Đăng xuất khỏi tài khoản</button>
    </div>
  `;

  const outBtn = document.getElementById('accLogoutBtn');
  if (outBtn) {
    outBtn.onclick = () => {
      S.logoutUser();
      window.location.href = './index.html';
    };
  }
}

function renderAboutSection(user) {
  const host = document.getElementById('accAboutHost');
  if (!host) return;
  const wishCount = S.getWishlist().length;
  const cartCount = S.computeSummary().itemCount;

  if (!user) {
    host.innerHTML = `
      <div class="hw-about-head">
        <div>
          <div class="hw-kicker">SKYCRUMB STUDIO // HỒ SƠ THÀNH VIÊN</div>
          <h1>Hồ sơ Tài khoản &amp; Đơn hàng</h1>
        </div>
        <a href="./shop.html?cat=ALL" class="hw-shop-btn">Tiếp tục mua sắm &rarr;</a>
      </div>
      <div class="hw-facts">
        <div class="hw-fact">${I.shieldCheck}<span>Đăng nhập để xem lịch sử cấu hình và vận đơn điện tử</span></div>
        <div class="hw-fact">${I.heart}<span>Đang lưu <b>${wishCount}</b> sản phẩm yêu thích trên trình duyệt</span></div>
        <div class="hw-fact">${I.cart}<span>Hiện có <b>${cartCount}</b> sản phẩm trong giỏ hàng tạm</span></div>
        <div class="hw-fact">${I.truck}<span>Tra cứu vận đơn trực tiếp bằng Mã đơn hoặc Số điện thoại bên dưới</span></div>
      </div>`;
    return;
  }

  const staff = S.isStaff(user);
  const shortTitle = user.shortName || user.full_name || user.name || 'Bạn';
  const roleLabel = user.role_name || (staff ? user.role_code : 'Khách Hàng Thành Viên');

  host.innerHTML = `
    <div class="hw-about-head">
      <div>
        <div class="hw-kicker">SKYCRUMB STUDIO // HỒ SƠ &amp; LỊCH SỬ GIAO DỊCH</div>
        <h1>Hồ sơ của ${S.esc(shortTitle)}</h1>
      </div>
      <a href="./shop.html?cat=ALL" class="hw-shop-btn">Tiếp tục mua sắm &rarr;</a>
    </div>
    <div class="hw-facts">
      <div class="hw-fact">${I.award}<span>Vai trò: <strong>${S.esc(roleLabel)}</strong></span></div>
      <div class="hw-fact">${I.info}<span>Định danh: <strong>${S.esc(user.email || user.username || '')}</strong></span></div>
      <div class="hw-fact">${I.truck}<span>${staff ? 'Kho phụ trách' : 'Khu vực giao vận'}: <strong>${S.esc(user.warehouse_name || 'Toàn quốc')}</strong></span></div>
      <div class="hw-fact">${I.cart}<span>Đang giữ: <strong>${cartCount}</strong> món trong giỏ &bull; <strong>${wishCount}</strong> món yêu thích</span></div>
    </div>`;
}

function renderOrderCard(ord) {
  const f = FULFILL_MAP[ord.fulfillment_status] || { label: ord.fulfillment_status || 'Đang xử lý', cls: 'info' };
  const isTransferPending = ord.payment_status === 'UNPAID' && ord.payment_method && ord.payment_method !== 'COD';
  const p = isTransferPending
    ? { label: 'Chờ đối soát chuyển khoản', cls: 'warn' }
    : (PAY_MAP[ord.payment_status] || { label: ord.payment_status || 'Đã ghi nhận', cls: 'info' });
  const channelLabel = CHANNEL_MAP[ord.sales_channel] || ord.sales_channel || 'Trực tuyến';

  const itemsHtml = Array.isArray(ord.items) && ord.items.length
    ? ord.items.map((it) => `
      <div class="hw-order-line">
        <span><b>${S.esc(it.product_name || it.name)}</b> <span style="color:var(--hw-muted);">(x${Number(it.qty || 1)})</span></span>
        <b style="white-space:nowrap;">${S.vnd(it.line_total || (it.unit_price * it.qty))}</b>
      </div>`).join('')
    : '<div style="font-size:0.8rem;color:var(--hw-muted);">Đơn hàng tổng hợp cấu hình Studio.</div>';

  return `
    <article class="hw-order-card">
      <div class="hw-order-top">
        <div>
          <strong class="hw-order-code">${S.esc(ord.invoice_code || ord.code)}</strong>
          <span class="hw-order-date">${S.esc(ord.created_at || ord.createdAt || '')}</span>
        </div>
        <div class="hw-pill-group">
          <span class="hw-pill info">${S.esc(channelLabel)}</span>
          <span class="hw-pill ${f.cls}">${S.esc(f.label)}</span>
          <span class="hw-pill ${p.cls}">${S.esc(p.label)}</span>
        </div>
      </div>
      ${ord.warehouse_name ? `<div class="hw-order-wh">Kho xuất điều phối: ${S.esc(ord.warehouse_name)}</div>` : ''}
      <div class="hw-order-items">${itemsHtml}</div>
      <div class="hw-order-foot">
        <span style="color:var(--hw-muted);">Khách hàng: <b style="color:var(--hw-ink);">${S.esc(ord.customer_name || ord.customerName || '')}</b></span>
        <span class="hw-order-total">${S.vnd(ord.total_amount ?? ord.total ?? 0)}</span>
      </div>
    </article>`;
}

function paintOrdersSection(user) {
  const titleEl = document.getElementById('accOrdersTitle');
  const navWrap = document.getElementById('accOrdersNav');
  const prevBtn = document.getElementById('accOrdPrevBtn');
  const nextBtn = document.getElementById('accOrdNextBtn');
  const bodyHost = document.getElementById('accOrdersBody');
  const toggleBtn = document.getElementById('accOrdersToggleBtn');
  if (!bodyHost) return;

  if (titleEl) {
    titleEl.textContent = user ? `Lịch sử đơn hàng (${cachedOrders.length})` : 'Lịch sử Đơn hàng';
  }

  if (!user) {
    if (navWrap) navWrap.hidden = true;
    if (toggleBtn) toggleBtn.hidden = true;
    bodyHost.innerHTML = `
      <div class="hw-empty-orders">
        <p style="margin-bottom:14px;">Vui lòng đăng nhập để xem lịch sử đơn hàng cá nhân, hoặc sử dụng khung Tra cứu vận đơn bên dưới.</p>
        <a href="./login.html?next=account.html" class="hw-shop-btn" style="background:#222325;color:#ffffff;border-color:#222325;">Đi tới trang Đăng nhập</a>
      </div>`;
    return;
  }

  if (!cachedOrders.length) {
    if (navWrap) navWrap.hidden = true;
    if (toggleBtn) toggleBtn.hidden = true;
    bodyHost.innerHTML = `
      <div class="hw-empty-orders">
        <p>Chưa có đơn hàng nào gắn với tài khoản này.</p>
      </div>`;
    return;
  }

  const totalPages = Math.max(1, Math.ceil(cachedOrders.length / ORDERS_PAGE_SIZE));
  ordersPage = Math.max(0, Math.min(totalPages - 1, ordersPage));
  const slice = ordersExpanded
    ? cachedOrders
    : cachedOrders.slice(ordersPage * ORDERS_PAGE_SIZE, (ordersPage + 1) * ORDERS_PAGE_SIZE);

  bodyHost.innerHTML = `<div class="hw-order-grid">${slice.map(renderOrderCard).join('')}</div>`;

  const hasMoreThanPage = cachedOrders.length > ORDERS_PAGE_SIZE;
  if (navWrap) navWrap.hidden = !hasMoreThanPage || ordersExpanded;
  if (prevBtn) prevBtn.disabled = ordersPage <= 0;
  if (nextBtn) nextBtn.disabled = ordersPage >= totalPages - 1;

  if (toggleBtn) {
    toggleBtn.hidden = !hasMoreThanPage;
    toggleBtn.textContent = ordersExpanded
      ? 'Thu gọn danh sách'
      : `Xem tất cả ${cachedOrders.length} đơn hàng`;
  }
}

async function loadOrders(user) {
  const token = S.getToken();
  let orders = [];

  if (user && token) {
    try {
      const resp = await fetch('/api/storefront/orders/my', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (resp.ok) {
        const data = await resp.json();
        orders = data.items || [];
      }
    } catch (_) {}
  }

  if (!orders.length && user) {
    orders = S.getOrders().map((o) => ({
      invoice_code: o.code,
      created_at: o.createdAt,
      sales_channel: 'WEB3D',
      fulfillment_status: 'PROCESSING',
      payment_method: o.paymentMethod || 'COD',
      payment_status: o.paymentStatus || 'UNPAID',
      warehouse_name: o.warehouseName || '',
      customer_name: o.customerName,
      total_amount: o.total,
      items: Array.isArray(o.items) ? o.items : []
    }));
  }

  cachedOrders = orders;
  cachedStats = {
    total: orders.length,
    active: orders.filter((o) => o.fulfillment_status !== 'COMPLETED').length,
    spent: orders.reduce((s, o) => s + Number(o.total_amount || 0), 0)
  };

  renderSidebar(user, cachedStats);
  renderAboutSection(user);
  paintOrdersSection(user);
}

async function handleTrack(e) {
  e.preventDefault();
  const code = document.getElementById('accTrackCode').value.trim();
  const phone = document.getElementById('accTrackPhone').value.trim();
  const out = document.getElementById('accTrackResult');
  out.innerHTML = '<div style="font-size:0.84rem;color:var(--hw-muted);">Đang tra cứu thông tin đơn hàng...</div>';

  try {
    const qs = new URLSearchParams();
    if (code) qs.set('code', code);
    if (phone) qs.set('phone', phone);
    const resp = await fetch(`/api/storefront/orders/track?${qs.toString()}`);
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Không tìm thấy đơn hàng.');
    const list = data.items || [data.order];
    out.innerHTML = `<div class="hw-order-grid" style="margin-top:12px;">${list.map(renderOrderCard).join('')}</div>`;
  } catch (err) {
    out.innerHTML = `<div style="padding:12px 14px;border-radius:12px;background:#fff1f2;border:1px solid #fecdd3;color:#be123c;font-size:0.84rem;font-weight:700;">${S.esc(err.message)}</div>`;
  }
}

document.getElementById('accTrackForm')?.addEventListener('submit', handleTrack);
document.getElementById('accOrdPrevBtn')?.addEventListener('click', () => {
  ordersPage = Math.max(0, ordersPage - 1);
  paintOrdersSection(S.getUser());
});
document.getElementById('accOrdNextBtn')?.addEventListener('click', () => {
  ordersPage += 1;
  paintOrdersSection(S.getUser());
});
document.getElementById('accOrdersToggleBtn')?.addEventListener('click', () => {
  ordersExpanded = !ordersExpanded;
  paintOrdersSection(S.getUser());
});

S.renderFooter(document.getElementById('s25FooterHost'));
S.syncHeaderAuthAndWish();

const currentUser = S.getUser();
renderSidebar(currentUser, cachedStats);
renderAboutSection(currentUser);
loadOrders(currentUser);

window.addEventListener('s25:sync', () => {
  const u = S.getUser();
  renderSidebar(u, cachedStats);
  renderAboutSection(u);
});
