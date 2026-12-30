/* ============================================================================
   SKYCRUMB STUDIO — HYBRID AI CHATBOT WITH BLINKING CLOUD MASCOT
   - Preserves #skyHcFab blinking cloud mascot & 3D-Case-stage hiding
   - Connected to POST /api/storefront/chat (2,326+ products, live SQL order lookup,
     promo codes, cart summary, plus optional Gemini API enhancement via .env)
   - Mutually exclusive with #skySearchOverlay
   - Exposes window.SkycrumbSupport = { open, close, send, reset }
   ============================================================================ */
(function () {
  'use strict';

  const STORAGE_KEY = 'skycrumb_chatbot_v1';
  const MAX_MESSAGES = 24;
  const PLACEHOLDER_HW = './assets/images/placeholders/hardware-square.png';
  const PLACEHOLDER_DECOR = './assets/images/placeholders/decor-square.png';

  const DEFAULT_CHIPS = [
    'Tư vấn PC gaming tầm 35 triệu màu trắng',
    'Tìm VGA RTX 5070',
    'Mã giảm giá đang có',
    'Tra cứu đơn hàng',
    'Giỏ hàng của tôi'
  ];

  const WELCOME_MESSAGE = {
    role: 'assistant',
    intent: 'greeting',
    engine: 'skycrumb-smart',
    text:
      'Xin chào! Mình là **Trợ lý SKYCRUMB** ☁️\n\n' +
      'Bạn có thể hỏi mình bất kỳ lúc nào để:\n' +
      '• **Tư vấn cấu hình PC & tìm 2.326+ sản phẩm** theo ngân sách\n' +
      '• **Thêm sản phẩm vào giỏ** ngay trong khung chat\n' +
      '• **Tra cứu đơn hàng** theo mã đơn (`SKY-...`) hoặc số điện thoại\n' +
      '• **Xem mã giảm giá, bảo hành 36 tháng & VietQR**',
    products: [],
    order: null,
    actions: [
      { label: 'Phối PC 3D', url: './index.html?sec=3' },
      { label: 'Mở Cửa hàng', url: './shop.html?cat=ALL' }
    ],
    ts: Date.now()
  };

  const state = {
    isOpen: false,
    isExpanded: false,
    isBusy: false,
    engine: 'skycrumb-smart',
    messages: [],
    chips: [...DEFAULT_CHIPS]
  };

  let outsideTimer = null;

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRichText(text) {
    let html = escHtml(text || '');
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`\n]+)`/g, '<code class="hc-inline-code">$1</code>');
    html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    html = html.replace(/\r?\n/g, '<br>');
    return html;
  }

  function formatVnd(n) {
    return `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
  }

  function normalizeVi(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
  }

  function cloudMascotSvg(uid = 'fab') {
    const safeUid = String(uid || 'fab').replace(/[^a-zA-Z0-9_-]/g, '');
    const fillId = `skyCloudFill_${safeUid}`;
    const cheekId = `skyCloudCheek_${safeUid}`;
    return (
      '<svg class="hc-cloud-svg" viewBox="0 0 64 56" fill="none" aria-hidden="true">' +
      '<defs>' +
      `<linearGradient id="${fillId}" x1="32" y1="8" x2="32" y2="46" gradientUnits="userSpaceOnUse">` +
      '<stop offset="0%" stop-color="#ffffff"/>' +
      '<stop offset="68%" stop-color="#f0f9ff"/>' +
      '<stop offset="100%" stop-color="#cfeaff"/>' +
      '</linearGradient>' +
      `<radialGradient id="${cheekId}" cx="50%" cy="50%" r="50%">` +
      '<stop offset="0%" stop-color="#f472b6" stop-opacity="0.72"/>' +
      '<stop offset="100%" stop-color="#f472b6" stop-opacity="0"/>' +
      '</radialGradient>' +
      '</defs>' +
      '<ellipse cx="32" cy="49" rx="16.5" ry="2.6" fill="#071a33" opacity="0.22"/>' +
      `<path d="M17 44.5H47.2C53.8 44.5 58.2 39.8 58.2 33.5C58.2 28.0 54.3 23.6 49.0 22.8C47.7 14.3 40.5 8.5 32.0 8.5C24.3 8.5 17.7 13.4 15.5 20.4C10.3 21.1 6.2 25.6 6.2 31.3C6.2 38.6 10.7 44.5 17 44.5Z" fill="url(#${fillId})" stroke="#ffffff" stroke-opacity="0.95" stroke-width="1.35" stroke-linejoin="round"/>` +
      '<path d="M23.5 15.2C26.3 12.1 30.8 11.1 35.2 12.2" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" opacity="0.92"/>' +
      '<path d="M16.5 40.8C25.2 42.6 39.2 42.6 47.6 40.6" stroke="#bae6fd" stroke-width="2.2" stroke-linecap="round" opacity="0.88"/>' +
      `<circle cx="19.5" cy="35" r="4.2" fill="url(#${cheekId})"/>` +
      `<circle cx="44.5" cy="35" r="4.2" fill="url(#${cheekId})"/>` +
      '<g class="hc-eye hc-eye-left">' +
      '<rect x="21.4" y="25.2" width="4.8" height="7.4" rx="2.4" fill="#071a33"/>' +
      '<circle cx="24.5" cy="27.3" r="1.25" fill="#ffffff"/>' +
      '<circle cx="22.8" cy="30.6" r="0.6" fill="#ffffff" opacity="0.85"/>' +
      '</g>' +
      '<g class="hc-eye hc-eye-right">' +
      '<rect x="37.8" y="25.2" width="4.8" height="7.4" rx="2.4" fill="#071a33"/>' +
      '<circle cx="40.9" cy="27.3" r="1.25" fill="#ffffff"/>' +
      '<circle cx="39.2" cy="30.6" r="0.6" fill="#ffffff" opacity="0.85"/>' +
      '</g>' +
      '<path d="M28.4 35.6Q32 39 35.6 35.6" stroke="#071a33" stroke-width="2.1" stroke-linecap="round" fill="none"/>' +
      '<path class="hc-cloud-sparkle" d="M52.5 8.5L53.4 11.1L56 12L53.4 12.9L52.5 15.5L51.6 12.9L49 12L51.6 11.1Z" fill="#e0f2fe"/>' +
      '</svg>'
    );
  }

  function svgReset() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';
  }

  function svgExpand() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  }

  function svgClose() {
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  }

  function svgSend() {
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';
  }

  function svgCartPlus() {
    return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>';
  }

  function loadPersistedChat() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.messages) && parsed.messages.length) {
          state.messages = parsed.messages.slice(-MAX_MESSAGES);
          if (Array.isArray(parsed.chips) && parsed.chips.length) {
            state.chips = parsed.chips.slice(0, 6);
          }
          if (parsed.engine) state.engine = parsed.engine;
          return;
        }
      }
    } catch (_) {}
    state.messages = [{ ...WELCOME_MESSAGE, ts: Date.now() }];
    state.chips = [...DEFAULT_CHIPS];
    state.engine = 'skycrumb-smart';
  }

  function savePersistedChat() {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          engine: state.engine,
          messages: state.messages.slice(-MAX_MESSAGES),
          chips: state.chips.slice(0, 6)
        })
      );
    } catch (_) {}
  }

  function getLiveCartSummary() {
    const S25 = window.S25;
    if (!S25 || typeof S25.getCart !== 'function') {
      return { itemCount: 0, subtotal: 0, total: 0, promoCode: '', items: [] };
    }
    const items = S25.getCart();
    const sum = typeof S25.computeSummary === 'function' ? S25.computeSummary(items) : null;
    return {
      itemCount: sum ? sum.itemCount : items.reduce((s, x) => s + Math.max(1, Number(x.qty) || 1), 0),
      subtotal: sum ? sum.subtotal : 0,
      total: sum ? sum.total : 0,
      promoCode: sum ? sum.promoCode : '',
      items: items.slice(0, 6).map((it) => ({
        id: it.id,
        name: it.name,
        qty: Math.max(1, Number(it.qty) || 1),
        priceNum: Number(it.priceNum) || 0
      }))
    };
  }

  function addChatProductToCart(product) {
    if (!product || !product.id || !product.name) return false;
    const S25 = window.S25;
    if (!S25 || typeof S25.getCart !== 'function' || typeof S25.saveCart !== 'function') {
      window.location.href = product.url || './shop.html';
      return false;
    }

    const cart = S25.getCart();
    const key = String(product.id);
    const existing = cart.find((x) => String(x.id || x.name) === key);
    if (existing) {
      existing.qty = Math.max(1, Number(existing.qty) || 1) + 1;
      if (product.img && !existing.img) existing.img = product.img;
    } else {
      cart.push({
        id: key,
        name: product.name,
        sub: `${product.subcat || product.categoryLabel || ''}${product.warranty ? ' • BH ' + product.warranty : ''}`,
        priceNum: Number(product.price) || 0,
        img: product.img || PLACEHOLDER_HW,
        variant: '',
        qty: 1
      });
    }

    S25.saveCart(cart);
    if (typeof S25.triggerCartBadgeBounce === 'function') {
      S25.triggerCartBadgeBounce();
    }
    return true;
  }

  function injectWidget() {
    if (document.getElementById('skyHcFab')) return;

    const fabCloudSvg = cloudMascotSvg('fab');
    const hdrCloudSvg = cloudMascotSvg('hdr');
    const html = `
      <button type="button" id="skyHcFab" aria-label="Chatbot Tư vấn SKYCRUMB" aria-expanded="false" aria-controls="skyHcPanel" title="Chat với Trợ lý SKYCRUMB">
        <span class="hc-fab-tooltip" aria-hidden="true">Chat tư vấn</span>
        <span class="hc-fab-ico hc-fab-ico-cloud">${fabCloudSvg}</span>
        <span class="hc-fab-ico hc-fab-ico-close" aria-hidden="true">${svgClose()}</span>
        <span id="skyHcBadge" aria-hidden="true"></span>
      </button>

      <section id="skyHcPanel" role="dialog" aria-modal="false" aria-label="Chatbot Tư vấn SKYCRUMB Studio" hidden>
        <header class="hc-chat-head">
          <div class="hc-brand">
            <div class="hc-brand-avatar">${hdrCloudSvg}</div>
            <div class="hc-brand-meta">
              <div class="hc-brand-name">Trợ lý SKYCRUMB</div>
              <div class="hc-brand-sub" id="skyChatEngineSub">Trực tuyến • Tư vấn PC &amp; Tra đơn</div>
            </div>
          </div>
          <div class="hc-hero-actions">
            <button type="button" class="hc-icon-btn" id="skyChatReset" aria-label="Cuộc trò chuyện mới" title="Cuộc trò chuyện mới">${svgReset()}</button>
            <button type="button" class="hc-icon-btn" data-hc-expand aria-label="Mở rộng khung chat" title="Mở rộng / Thu gọn">${svgExpand()}</button>
            <button type="button" class="hc-icon-btn" data-hc-close aria-label="Đóng chatbot">${svgClose()}</button>
          </div>
        </header>

        <div class="hc-chat-messages" id="skyChatMessages" role="log" aria-live="polite"></div>

        <div class="hc-chat-chips" id="skyChatChips" aria-label="Gợi ý nhanh"></div>

        <form class="hc-chat-composer" id="skyChatForm" autocomplete="off">
          <input
            type="text"
            id="skyChatInput"
            placeholder="Hỏi cấu hình PC, sản phẩm, mã đơn..."
            maxlength="600"
            aria-label="Nhập tin nhắn cho Trợ lý SKYCRUMB"
          />
          <button type="submit" id="skyChatSend" aria-label="Gửi tin nhắn" title="Gửi">${svgSend()}</button>
        </form>
      </section>
    `;

    document.body.insertAdjacentHTML('beforeend', html);
    loadPersistedChat();
    renderChatView();
  }

  function renderProductCardsHtml(msgIdx, products) {
    if (!Array.isArray(products) || !products.length) return '';
    return `
      <div class="hc-prod-list">
        ${products
          .map((p, pIdx) => {
            const fallback = p.category === 'decor' ? PLACEHOLDER_DECOR : PLACEHOLDER_HW;
            const img = escHtml(p.img || fallback);
            const specSnippet = Array.isArray(p.specs) && p.specs[0] ? escHtml(p.specs[0]) : escHtml(p.subcat || p.categoryLabel || '');
            return `
              <article class="hc-prod-card">
                <a class="hc-prod-thumb-wrap" href="${escHtml(p.url || './shop.html')}">
                  <img class="hc-prod-thumb" src="${img}" alt="${escHtml(p.name)}" loading="lazy" onerror="this.onerror=null;this.src='${fallback}';" />
                </a>
                <div class="hc-prod-info">
                  <a class="hc-prod-title" href="${escHtml(p.url || './shop.html')}">${escHtml(p.name)}</a>
                  <div class="hc-prod-spec">${specSnippet}</div>
                  <div class="hc-prod-bottom">
                    <div class="hc-prod-price-row">
                      <span class="hc-prod-price">${escHtml(p.priceStr || formatVnd(p.price))}</span>
                      ${p.discount ? `<span class="hc-prod-disc">${escHtml(p.discount)}</span>` : ''}
                    </div>
                    <div class="hc-prod-btns">
                      <a class="hc-prod-view" href="${escHtml(p.url || './shop.html')}">Xem</a>
                      <button type="button" class="hc-prod-add" data-chat-add="${msgIdx}:${pIdx}">${svgCartPlus()}<span>Giỏ</span></button>
                    </div>
                  </div>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderOrderCardHtml(order) {
    if (!order || !order.invoice_code) return '';
    const itemsHtml = Array.isArray(order.items) && order.items.length
      ? `<div class="hc-order-items">${order.items
          .map((it) => `<div class="hc-order-item"><span>${escHtml(it.name)} × ${Number(it.qty || 1)}</span><b>${escHtml(it.line_total_str || formatVnd(it.line_total))}</b></div>`)
          .join('')}</div>`
      : '';

    return `
      <div class="hc-order-card">
        <div class="hc-order-head">
          <span class="hc-order-code">${escHtml(order.invoice_code)}</span>
          <span class="hc-order-status">${escHtml(order.fulfillment_label || order.fulfillment_status)}</span>
        </div>
        <div class="hc-order-meta">
          <div><span>Thanh toán:</span> <b>${escHtml(order.payment_label || order.payment_status)} (${escHtml(order.payment_method || 'COD')})</b></div>
          <div><span>Kho điều phối:</span> <b>${escHtml(order.warehouse_name || 'SKYCRUMB Hub')}</b></div>
          <div><span>Tổng tiền:</span> <b>${escHtml(order.total_str || formatVnd(order.total_amount))}</b>${order.debt_amount > 0 ? ` <small>(Còn ${escHtml(order.debt_str)})</small>` : ''}</div>
        </div>
        ${itemsHtml}
      </div>
    `;
  }

  function renderActionsHtml(actions) {
    if (!Array.isArray(actions) || !actions.length) return '';
    return `
      <div class="hc-action-row">
        ${actions
          .map(
            (a) =>
              `<a class="hc-action-link${a.primary ? ' is-primary' : ''}" href="${escHtml(a.url || './shop.html')}">${escHtml(a.label)}</a>`
          )
          .join('')}
      </div>
    `;
  }

  function renderChatView() {
    const listEl = document.getElementById('skyChatMessages');
    const chipsEl = document.getElementById('skyChatChips');
    const subEl = document.getElementById('skyChatEngineSub');
    if (!listEl) return;

    if (subEl) {
      subEl.textContent =
        state.engine === 'gemini-hybrid'
          ? 'Trực tuyến • AI Gemini + Dữ liệu kho thật'
          : 'Trực tuyến • Tư vấn 2.326+ SP & Tra đơn';
    }

    const msgHtml = state.messages
      .map((m, idx) => {
        const isUser = m.role === 'user';
        if (isUser) {
          return `
            <div class="hc-msg is-user">
              <div class="hc-bubble">${formatRichText(m.text)}</div>
            </div>
          `;
        }
        return `
          <div class="hc-msg is-bot">
            <div class="hc-bot-mini">${cloudMascotSvg(`msg${idx}`)}</div>
            <div class="hc-bot-col">
              <div class="hc-bubble">${formatRichText(m.text)}</div>
              ${renderOrderCardHtml(m.order)}
              ${renderProductCardsHtml(idx, m.products)}
              ${renderActionsHtml(m.actions)}
            </div>
          </div>
        `;
      })
      .join('');

    const typingHtml = state.isBusy
      ? `
        <div class="hc-msg is-bot is-typing">
          <div class="hc-bot-mini">${cloudMascotSvg('typing')}</div>
          <div class="hc-bot-col">
            <div class="hc-bubble hc-typing-bubble" aria-label="Trợ lý đang trả lời">
              <span></span><span></span><span></span>
            </div>
          </div>
        </div>
      `
      : '';

    listEl.innerHTML = msgHtml + typingHtml;
    requestAnimationFrame(() => {
      listEl.scrollTop = listEl.scrollHeight;
    });

    if (chipsEl) {
      const activeChips = Array.isArray(state.chips) && state.chips.length ? state.chips : DEFAULT_CHIPS;
      chipsEl.innerHTML = activeChips
        .slice(0, 5)
        .map((c) => `<button type="button" class="hc-chip" data-chat-chip="${escHtml(c)}">${escHtml(c)}</button>`)
        .join('');
    }
  }

  function clientFallbackReply(message) {
    const norm = normalizeVi(message);
    const catalog = Array.isArray(window.TTG_CATALOG_DATA) ? window.TTG_CATALOG_DATA : [];
    const tokens = norm.split(/\s+/).filter((t) => t.length >= 2);
    const hits = [];

    if (catalog.length && tokens.length) {
      for (const item of catalog) {
        if (!item || !item.n) continue;
        const hay = normalizeVi(`${item.n} ${item.sc || ''}`);
        if (tokens.some((tk) => hay.includes(tk))) {
          const isDecor = item.c === 'decor';
          const first = Array.isArray(item.g) && item.g[0] ? item.g[0] : '';
          const img = first
            ? (first.startsWith('./') || first.startsWith('http') ? first : `./data/catalog/${item.dir}/${first}`)
            : (isDecor ? PLACEHOLDER_DECOR : PLACEHOLDER_HW);
          hits.push({
            id: String(item.id),
            name: item.n,
            category: item.c,
            subcat: item.sc || '',
            price: Number(item.p) || 0,
            priceStr: item.p > 0 ? formatVnd(item.p) : 'Liên hệ',
            discount: item.d || '',
            warranty: item.w || '36 Tháng',
            specs: Array.isArray(item.sp) ? item.sp.slice(0, 2) : [],
            img,
            url: `./product.html?id=${encodeURIComponent(item.id)}&cat=${encodeURIComponent(item.c || '')}`
          });
        }
        if (hits.length >= 3) break;
      }
    }

    if (hits.length) {
      return {
        reply: 'Hiện kết nối máy chủ chat đang gián đoạn nhẹ, mình tạm lọc nhanh các sản phẩm phù hợp có sẵn:',
        intent: 'offline_catalog',
        engine: 'skycrumb-smart',
        products: hits,
        order: null,
        actions: [{ label: 'Mở Cửa hàng', url: './shop.html?cat=ALL', primary: true }],
        suggestions: DEFAULT_CHIPS.slice(0, 4)
      };
    }

    return {
      reply:
        'Hiện chưa kết nối được tới máy chủ tư vấn. Bạn có thể mở **Cửa hàng SKYCRUMB**, dùng **Tìm kiếm nhanh (`Ctrl+K`)** hoặc gọi Hotline **0336 245 664** (08:30 – 22:00) nhé!',
      intent: 'offline_fallback',
      engine: 'skycrumb-smart',
      products: [],
      order: null,
      actions: [
        { label: 'Mở Cửa hàng', url: './shop.html?cat=ALL', primary: true },
        { label: 'Gọi 0336 245 664', url: 'tel:0336245664' }
      ],
      suggestions: DEFAULT_CHIPS.slice(0, 4)
    };
  }

  async function sendChatMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text || state.isBusy) return;

    if (!state.isOpen) {
      openSupport();
    }

    const userMsg = { role: 'user', text: text.slice(0, 600), ts: Date.now() };
    state.messages.push(userMsg);
    if (state.messages.length > MAX_MESSAGES) state.messages = state.messages.slice(-MAX_MESSAGES);
    state.isBusy = true;
    renderChatView();
    savePersistedChat();

    const sendBtn = document.getElementById('skyChatSend');
    if (sendBtn) sendBtn.disabled = true;

    let payload = null;
    try {
      const historyPayload = state.messages
        .slice(-7, -1)
        .map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 350) }));

      const resp = await fetch('/api/storefront/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMsg.text,
          history: historyPayload,
          cartSummary: getLiveCartSummary(),
          currentPath: window.location.pathname || '/'
        })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      payload = await resp.json();
    } catch (_) {
      payload = clientFallbackReply(userMsg.text);
    } finally {
      state.isBusy = false;
      if (sendBtn) sendBtn.disabled = false;
    }

    if (payload?.engine) state.engine = payload.engine;
    const botMsg = {
      role: 'assistant',
      intent: payload?.intent || 'reply',
      engine: payload?.engine || 'skycrumb-smart',
      text: String(payload?.reply || 'Mình đã ghi nhận yêu cầu của bạn.'),
      products: Array.isArray(payload?.products) ? payload.products : [],
      order: payload?.order || null,
      actions: Array.isArray(payload?.actions) ? payload.actions : [],
      ts: Date.now()
    };

    state.messages.push(botMsg);
    if (state.messages.length > MAX_MESSAGES) state.messages = state.messages.slice(-MAX_MESSAGES);
    if (Array.isArray(payload?.suggestions) && payload.suggestions.length) {
      state.chips = payload.suggestions.slice(0, 5);
    }

    savePersistedChat();
    renderChatView();
  }

  function resetChat() {
    if (state.isBusy) return;
    state.messages = [{ ...WELCOME_MESSAGE, ts: Date.now() }];
    state.chips = [...DEFAULT_CHIPS];
    state.engine = 'skycrumb-smart';
    savePersistedChat();
    renderChatView();
    const input = document.getElementById('skyChatInput');
    if (input) input.focus();
  }

  function openSupport() {
    const fab = document.getElementById('skyHcFab');
    const panel = document.getElementById('skyHcPanel');
    const input = document.getElementById('skyChatInput');
    if (!fab || !panel) return;

    if (window.SkycrumbSearch?.close) {
      window.SkycrumbSearch.close();
    }

    state.isOpen = true;
    panel.removeAttribute('hidden');
    requestAnimationFrame(() => {
      panel.classList.add('is-open');
    });
    fab.classList.add('is-open');
    fab.setAttribute('aria-expanded', 'true');

    setTimeout(() => {
      if (state.isOpen && input) input.focus();
    }, 90);

    clearTimeout(outsideTimer);
    outsideTimer = setTimeout(() => {
      document.addEventListener('click', handleOutsideClick);
    }, 30);
  }

  function closeSupport() {
    const fab = document.getElementById('skyHcFab');
    const panel = document.getElementById('skyHcPanel');
    if (!fab || !panel) return;

    state.isOpen = false;
    panel.classList.remove('is-open');
    fab.classList.remove('is-open');
    fab.setAttribute('aria-expanded', 'false');
    clearTimeout(outsideTimer);
    document.removeEventListener('click', handleOutsideClick);

    setTimeout(() => {
      if (!state.isOpen && panel) panel.setAttribute('hidden', '');
    }, 240);
  }

  function toggleExpand() {
    const panel = document.getElementById('skyHcPanel');
    if (!panel) return;
    state.isExpanded = !state.isExpanded;
    panel.classList.toggle('is-expanded', state.isExpanded);
  }

  function handleOutsideClick(e) {
    const panel = document.getElementById('skyHcPanel');
    const fab = document.getElementById('skyHcFab');
    if (!panel || !fab) return;
    if (panel.contains(e.target) || fab.contains(e.target)) return;
    closeSupport();
  }

  function bindEvents() {
    const fab = document.getElementById('skyHcFab');
    const panel = document.getElementById('skyHcPanel');
    const form = document.getElementById('skyChatForm');
    const input = document.getElementById('skyChatInput');

    fab?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.isOpen) closeSupport();
      else openSupport();
    });

    panel?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('[data-hc-close]')) {
        closeSupport();
        return;
      }
      if (e.target.closest('[data-hc-expand]')) {
        toggleExpand();
        return;
      }
      if (e.target.closest('#skyChatReset')) {
        resetChat();
        return;
      }
      const chipBtn = e.target.closest('[data-chat-chip]');
      if (chipBtn) {
        const q = chipBtn.getAttribute('data-chat-chip') || '';
        sendChatMessage(q);
        return;
      }
      const addBtn = e.target.closest('[data-chat-add]');
      if (addBtn) {
        const ref = String(addBtn.getAttribute('data-chat-add') || '');
        const [mStr, pStr] = ref.split(':');
        const msg = state.messages[Number(mStr)];
        const prod = msg?.products?.[Number(pStr)];
        if (prod && addChatProductToCart(prod)) {
          addBtn.classList.add('is-added');
          addBtn.innerHTML = '<span>&#10003; Đã thêm</span>';
          setTimeout(() => {
            if (addBtn.isConnected) {
              addBtn.classList.remove('is-added');
              addBtn.innerHTML = `${svgCartPlus()}<span>Giỏ</span>`;
            }
          }, 1600);
        }
        return;
      }
    });

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!input) return;
      const val = input.value.trim();
      if (!val || state.isBusy) return;
      input.value = '';
      sendChatMessage(val);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.isOpen) {
        closeSupport();
      }
    });

    if (document.body.classList.contains('s25-weather-home') && typeof MutationObserver !== 'undefined') {
      const syncHomeStageVisibility = () => {
        const onCaseStage = !document.body.classList.contains('topbar-on') || document.body.classList.contains('case-flying');
        if (onCaseStage && state.isOpen) {
          closeSupport();
        }
      };
      const stageObs = new MutationObserver(syncHomeStageVisibility);
      stageObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      syncHomeStageVisibility();
    }
  }

  function init() {
    if ((window.location.pathname || '').toLowerCase().includes('pc-case-3d-game')) return;
    injectWidget();
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.SkycrumbSupport = {
    open: openSupport,
    close: closeSupport,
    send: sendChatMessage,
    reset: resetChat
  };
})();
