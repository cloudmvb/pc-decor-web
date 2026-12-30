/* ============================================================================
   SKYCRUMB STUDIO — GLOBAL REALTIME SEARCH OVERLAY (Binh-Store Inspired)
   - Instant accent-insensitive Vietnamese filtering across 2,326+ products
   - Matching Categories & Studio Services
   - Trending keywords + persistent Recent Searches
   - Lazy-loads full catalog on demand if a subpage doesn't include store-catalog.js
   ============================================================================ */
(function () {
  'use strict';

  const RECENT_KEY = 's25_recent_searches_v1';
  const FALLBACK_HW = './assets/images/placeholders/hardware-square.png';
  const FALLBACK_DECOR = './assets/images/placeholders/decor-square.png';

  const CATEGORY_LABELS = {
    'pc': 'PC Gaming & Đồ Họa',
    'pc-van-phong': 'PC Văn Phòng',
    'linh-kien-may-tinh': 'Linh Kiện Máy Tính',
    'man-hinh-may-tinh': 'Màn Hình Máy Tính',
    'gaming-gear': 'Gaming Gear & Ghế',
    'decor': 'Mô Hình & Decor Setup'
  };

  const ICONS = {
    folder: '<svg class="cat-ico-bw" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path class="ico-fill" d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" fill="#ffffff" stroke="#0284c7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    cpu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/></svg>',
    cube: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 16-9 5-9-5V8l9-5 9 5Z"/><path d="m3.27 6.96 8.73 4.88 8.73-4.88"/><path d="M12 22.08V12"/></svg>',
    truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>',
    cart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>',
    gamepad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5Z"/></svg>',
    arrow: '<svg class="so-item-arrow" fill="none" viewBox="0 0 24 24" stroke-width="2.4" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3"/></svg>',
    search: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M784-120 532-372q-30 24-69 38t-83 14q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 44-14 83t-38 69l252 252-56 56ZM380-400q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52.5 127.5T380-400Z"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>'
  };

  const SEARCH_DATA = {
    defaultGroups: [
      {
        title: 'DANH MỤC SẢN PHẨM',
        items: [
          { catKey: 'pc', text: 'PC Gaming & Đồ Họa (RTX 50 Series / Intel / Ryzen)', url: './shop.html?cat=pc' },
          { catKey: 'pc-van-phong', text: 'PC Văn Phòng & Học Tập (Gọn nhẹ, tiết kiệm điện)', url: './shop.html?cat=pc-van-phong' },
          { catKey: 'linh-kien-may-tinh', text: 'Linh Kiện Máy Tính (CPU, VGA, Mainboard, RAM, SSD, Tản)', url: './shop.html?cat=linh-kien-may-tinh' },
          { catKey: 'man-hinh-may-tinh', text: 'Màn Hình Máy Tính (OLED, 240Hz, 2K/4K chuẩn màu)', url: './shop.html?cat=man-hinh-may-tinh' },
          { catKey: 'gaming-gear', text: 'Gaming Gear & Ghế (Chuột, Bàn phím cơ, Tai nghe)', url: './shop.html?cat=gaming-gear' },
          { catKey: 'decor', text: 'Mô Hình & Decor Setup (Figure Anime, Đèn LED, Kệ Mica)', url: './shop.html?cat=decor' }
        ]
      },
      {
        title: 'DỊCH VỤ & TIỆN ÍCH STUDIO',
        items: [
          { text: 'Tự Phối Cấu Hình PC 3D Studio (Kiểm tra công suất & FPS)', url: './index.html?sec=3' },
          { text: 'Bộ PC Dựng Sẵn Signature Builds 2026', url: './index.html?sec=2' },
          { text: 'Về chúng tôi — Hệ thống 5 Kho, Showroom & Liên hệ', url: './about.html' },
          { text: 'Minigame Lắp Case PC 3D Săn Voucher Giảm Tới 1.000.000đ', url: './pc-case-3d-game.html' },
          { text: 'Tra Cứu Đơn Hàng & Lịch Sử Bảo Hành', url: './account.html#track' },
          { text: 'Giỏ Hàng & Thanh Toán VietQR', url: './cart.html' }
        ]
      }
    ],
    trendingKeywords: [
      'RTX 5070',
      'RTX 5080',
      '9800X3D',
      'i5 14400F',
      'Màn hình OLED',
      'Bàn phím cơ',
      'Tản nước AIO',
      'Mô hình Gundam',
      'Đèn LED RGB',
      'PC Trắng'
    ],
    categories: [
      { name: 'PC Gaming & Đồ Họa', slug: 'pc', desc: 'Cấu hình RTX 40/50 Series dựng sẵn, test stress 24h', url: './shop.html?cat=pc' },
      { name: 'PC Văn Phòng', slug: 'pc-van-phong', desc: 'Máy bộ làm việc, kế toán, đồ họa văn phòng ổn định', url: './shop.html?cat=pc-van-phong' },
      { name: 'Linh Kiện Máy Tính', slug: 'linh-kien-may-tinh', desc: 'CPU, Card màn hình VGA, Mainboard, RAM, SSD, Nguồn, Case', url: './shop.html?cat=linh-kien-may-tinh' },
      { name: 'Màn Hình Máy Tính', slug: 'man-hinh-may-tinh', desc: 'Màn hình OLED, IPS 144Hz–360Hz, màn hình đồ họa', url: './shop.html?cat=man-hinh-may-tinh' },
      { name: 'Gaming Gear & Ghế', slug: 'gaming-gear', desc: 'Bàn phím cơ, chuột không dây, tai nghe, ghế công thái học', url: './shop.html?cat=gaming-gear' },
      { name: 'Mô Hình & Decor Setup', slug: 'decor', desc: 'Figure sưu tầm, mô hình lò xo, đèn LED, hộp mica trưng bày', url: './shop.html?cat=decor' }
    ],
    services: [
      { name: 'Tự Phối Cấu Hình PC 3D', desc: 'Chọn từng linh kiện, tính công suất PSU & FPS trực quan', url: './index.html?sec=3', iconKey: 'cpu' },
      { name: 'Về chúng tôi & Hệ thống 5 Kho', desc: 'Địa chỉ Hà Nội, TP.HCM, Đà Nẵng, Hotline 0336 245 664 & Kênh xã hội', url: './about.html', iconKey: 'truck' },
      { name: 'Lookbook Góc Máy Thành Phẩm', desc: 'Tham khảo các bộ PC & góc desk decor hoàn thiện tại Studio', url: './index.html?sec=5', iconKey: 'cube' },
      { name: 'Minigame Lắp Case 3D Săn Voucher', desc: 'Tự lắp đủ 14 linh kiện 3D nhận mã giảm giá đơn hàng', url: './pc-case-3d-game.html', iconKey: 'gamepad' },
      { name: 'Tra Cứu Vận Đơn & Bảo Hành', desc: 'Kiểm tra trạng thái xử lý và thanh toán đơn hàng', url: './account.html#track', iconKey: 'truck' },
      { name: 'Giỏ Hàng & Thanh Toán VietQR', desc: 'Thanh toán khi nhận hàng hoặc chuyển khoản VietQR tự động', url: './cart.html', iconKey: 'cart' }
    ]
  };

  let searchableItems = [];
  let categoryCounts = {};
  let catalogLoadPromise = null;
  let isCatalogLoading = false;
  let lastOverflow = '';

  function normalizeVi(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
  }

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function resolveImgUrl(dir, file, fallback) {
    if (!file) return fallback;
    if (file.startsWith('./') || file.startsWith('http')) return file;
    if (file.startsWith('images/')) return `./data/catalog/${file}`;
    return dir ? `./data/catalog/${dir}/${file}` : `./data/catalog/${file}`;
  }

  function firstProductImage(item) {
    const fb = item && item.c === 'decor' ? FALLBACK_DECOR : FALLBACK_HW;
    const raw = (Array.isArray(item?.g) && item.g[0]) || (Array.isArray(item?.di) && item.di[0]) || '';
    return resolveImgUrl(item?.dir || '', raw, fb);
  }

  function hydrateSearchCatalog() {
    const raw = Array.isArray(window.TTG_CATALOG_DATA) ? window.TTG_CATALOG_DATA : [];
    const counts = {};
    searchableItems = raw.map((item, idx) => {
      const catSlug = String(item.c || '');
      const catLabel = CATEGORY_LABELS[catSlug] || catSlug;
      counts[catSlug] = (counts[catSlug] || 0) + 1;
      const specText = Array.isArray(item.sp) ? item.sp.join(' ') : '';
      return {
        idx,
        id: String(item.id || ''),
        name: String(item.n || ''),
        nameNorm: normalizeVi(item.n || ''),
        idNorm: normalizeVi(item.id || ''),
        catSlug,
        category: catLabel,
        subcat: String(item.sc || ''),
        price: Number(item.p || 0),
        priceText: item.p > 0 ? String(item.ps || (Number(item.p).toLocaleString('vi-VN') + 'đ')) : 'Liên hệ',
        oldPriceText: item.pm > item.p && item.pms ? String(item.pms) : '',
        discText: item.d ? String(item.d) : '',
        inStock: Number(item.st || 0) === 1,
        image: firstProductImage(item),
        fallback: catSlug === 'decor' ? FALLBACK_DECOR : FALLBACK_HW,
        url: `./product.html?id=${encodeURIComponent(item.id)}&cat=${encodeURIComponent(catSlug)}`,
        q: normalizeVi(`${item.id} ${item.n} ${catLabel} ${item.sc} ${specText}`)
      };
    });

    if (window.TTG_CATEGORY_COUNTS && typeof window.TTG_CATEGORY_COUNTS === 'object') {
      Object.entries(window.TTG_CATEGORY_COUNTS).forEach(([k, v]) => {
        if (typeof v === 'number' && v > (counts[k] || 0)) counts[k] = v;
      });
    }
    categoryCounts = counts;
  }

  function isOverlayOpen() {
    return Boolean(document.getElementById('skySearchOverlay')?.classList.contains('is-open'));
  }

  function rerenderActiveOverlay() {
    if (!isOverlayOpen()) return;
    const inputEl = document.getElementById('skySearchInput');
    renderSearchResults(inputEl ? inputEl.value : '');
  }

  function ensureCatalog() {
    const cur = Array.isArray(window.TTG_CATALOG_DATA) ? window.TTG_CATALOG_DATA : [];
    if (cur.length > 200) {
      if (searchableItems.length < cur.length) hydrateSearchCatalog();
      return Promise.resolve();
    }
    if (catalogLoadPromise) return catalogLoadPromise;

    isCatalogLoading = true;
    catalogLoadPromise = new Promise((resolve) => {
      const done = () => {
        isCatalogLoading = false;
        hydrateSearchCatalog();
        rerenderActiveOverlay();
        resolve();
      };

      const existing = document.querySelector('script[src*="store-catalog.js"]');
      if (existing) {
        if (Array.isArray(window.TTG_CATALOG_DATA) && window.TTG_CATALOG_DATA.length > 200) {
          done();
          return;
        }
        existing.addEventListener('load', done, { once: true });
        existing.addEventListener('error', () => { isCatalogLoading = false; resolve(); }, { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = './data/catalog/store-catalog.js';
      script.async = true;
      script.onload = done;
      script.onerror = () => {
        isCatalogLoading = false;
        rerenderActiveOverlay();
        resolve();
      };
      document.body.appendChild(script);
    });

    return catalogLoadPromise;
  }

  function getRecentSearches() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()) : [];
    } catch {
      return [];
    }
  }

  function saveRecentSearch(term) {
    const clean = String(term || '').trim();
    if (clean.length < 2) return;
    const norm = normalizeVi(clean);
    const prev = getRecentSearches().filter((x) => normalizeVi(x) !== norm);
    const next = [clean, ...prev].slice(0, 6);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch {}
  }

  function clearRecentSearches() {
    try { localStorage.removeItem(RECENT_KEY); } catch {}
    renderDefaultSuggestions();
  }

  function highlightVi(text, query) {
    const rawNfc = String(text || '').normalize('NFC');
    const normQuery = normalizeVi(query).trim();
    if (!normQuery) return escHtml(rawNfc);

    const chars = [...rawNfc];
    const ranges = [];
    let normFull = '';
    for (let i = 0; i < chars.length; i++) {
      const start = normFull.length;
      const chunk = chars[i]
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .toLowerCase();
      normFull += chunk;
      ranges.push([start, normFull.length]);
    }

    const terms = normQuery.split(/\s+/).filter(Boolean);
    const intervals = [];
    for (const t of terms) {
      let from = 0;
      while (from <= normFull.length - t.length) {
        const hit = normFull.indexOf(t, from);
        if (hit < 0) break;
        intervals.push([hit, hit + t.length]);
        from = hit + t.length;
      }
    }
    if (!intervals.length) return escHtml(rawNfc);

    let html = '';
    let inMark = false;
    for (let i = 0; i < chars.length; i++) {
      const [s, e] = ranges[i];
      const hit = intervals.some(([a, b]) => s < b && e > a);
      if (hit && !inMark) {
        html += '<mark>';
        inMark = true;
      } else if (!hit && inMark) {
        html += '</mark>';
        inMark = false;
      }
      html += escHtml(chars[i]);
    }
    if (inMark) html += '</mark>';
    return html;
  }

  function injectSearchOverlay() {
    if (document.getElementById('skySearchOverlay')) return;
    const html = `
      <div id="skySearchBackdrop" aria-hidden="true"></div>
      <div id="skySearchOverlay" role="dialog" aria-modal="true" aria-label="Tìm kiếm sản phẩm và dịch vụ SKYCRUMB Studio" inert>
        <div class="so-bar">
          <div class="so-icon-search">${ICONS.search}</div>
          <input
            type="text"
            id="skySearchInput"
            class="so-input"
            placeholder="Tìm PC Gaming, VGA RTX 50, CPU, Màn hình OLED, Mô hình Decor..."
            autocomplete="off"
            aria-label="Nhập từ khóa tìm kiếm"
          />
          <button type="button" id="skySearchClear" class="so-btn-clear" aria-label="Xóa từ khóa">Xóa</button>
          <span class="so-kbd-hint" aria-hidden="true">ESC</span>
          <button type="button" id="skySearchClose" class="so-btn-close" aria-label="Đóng tìm kiếm">${ICONS.close}</button>
        </div>
        <div class="so-suggestions">
          <div class="so-suggestions-inner" id="skySearchContent"></div>
        </div>
      </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
  }

  function renderDefaultSuggestions() {
    const contentEl = document.getElementById('skySearchContent');
    if (!contentEl) return;

    let html = '';
    if (isCatalogLoading) {
      html += '<div class="so-loading-hint">Đang đồng bộ toàn bộ 2.326+ sản phẩm chính hãng để tìm kiếm...</div>';
    }

    SEARCH_DATA.defaultGroups.forEach((group) => {
      html += `
        <div class="so-group">
          <div class="so-group-title">${escHtml(group.title)}</div>
          <ul class="so-group-list">`;
      group.items.forEach((item) => {
        const cnt = item.catKey ? Number(categoryCounts[item.catKey] || 0) : 0;
        const badge = cnt > 0 ? `<span class="so-item-count">${cnt.toLocaleString('vi-VN')}</span>` : '';
        html += `
          <li>
            <a href="${item.url}" class="so-item">
              <span class="so-item-main">${ICONS.arrow}<span>${escHtml(item.text)}</span></span>
              ${badge}
            </a>
          </li>`;
      });
      html += '</ul></div>';
    });

    const recent = getRecentSearches();
    if (recent.length) {
      html += `
        <div class="so-trending">
          <div class="so-trending-head">
            <div class="so-trending-title">TÌM KIẾM GẦN ĐÂY</div>
            <button type="button" class="so-clear-history" id="skyClearRecentBtn">Xóa lịch sử</button>
          </div>
          <div class="so-trending-chips">
            ${recent.map((kw) => `<button type="button" class="so-chip" data-keyword="${escHtml(kw)}">${escHtml(kw)}</button>`).join('')}
          </div>
        </div>`;
    }

    html += `
      <div class="so-trending">
        <div class="so-trending-title">TỪ KHÓA TÌM KIẾM PHỔ BIẾN</div>
        <div class="so-trending-chips">
          ${SEARCH_DATA.trendingKeywords.map((kw) => `<button type="button" class="so-chip" data-keyword="${escHtml(kw)}">${escHtml(kw)}</button>`).join('')}
        </div>
      </div>`;

    contentEl.innerHTML = html;
    bindDynamicEvents();
  }

  function renderSearchResults(query) {
    const contentEl = document.getElementById('skySearchContent');
    const clearBtn = document.getElementById('skySearchClear');
    if (!contentEl) return;

    const raw = String(query || '').trim();
    if (clearBtn) clearBtn.classList.toggle('is-visible', Boolean(raw));

    const normClean = normalizeVi(raw);
    if (!normClean) {
      renderDefaultSuggestions();
      return;
    }

    const terms = normClean.split(/\s+/).filter(Boolean);
    const matchAll = (hay) => terms.every((t) => hay.includes(t));

    const matchedCategories = SEARCH_DATA.categories.filter((c) =>
      matchAll(normalizeVi(`${c.name} ${c.desc} ${c.slug}`))
    );
    const matchedServices = SEARCH_DATA.services.filter((s) =>
      matchAll(normalizeVi(`${s.name} ${s.desc}`))
    );

    const matchedProducts = searchableItems
      .filter((it) => matchAll(it.q))
      .sort((a, b) => {
        const aId = a.idNorm === normClean ? 3 : (a.nameNorm.startsWith(normClean) ? 2 : (a.nameNorm.includes(normClean) ? 1 : 0));
        const bId = b.idNorm === normClean ? 3 : (b.nameNorm.startsWith(normClean) ? 2 : (b.nameNorm.includes(normClean) ? 1 : 0));
        if (bId !== aId) return bId - aId;
        if (b.inStock !== a.inStock) return Number(b.inStock) - Number(a.inStock);
        if ((b.price > 0) !== (a.price > 0)) return Number(b.price > 0) - Number(a.price > 0);
        return a.idx - b.idx;
      });

    let html = '';
    if (isCatalogLoading) {
      html += '<div class="so-loading-hint">Đang tải đầy đủ kho 2.326+ sản phẩm — kết quả sẽ tự cập nhật ngay...</div>';
    }

    const hasAny = matchedProducts.length > 0 || matchedCategories.length > 0 || matchedServices.length > 0;
    if (!hasAny) {
      html += `
        <div class="so-no-results">
          ${ICONS.search}
          <p>Không tìm thấy kết quả phù hợp cho "<strong>${escHtml(raw)}</strong>"</p>
          <p style="font-size:13px;margin-top:8px;">Thử tìm với các từ khóa gợi ý: <em>"RTX 5070"</em>, <em>"9800X3D"</em>, <em>"Màn hình OLED"</em>, <em>"Gundam"</em>...</p>
          <div style="margin-top:18px;display:flex;justify-content:center;flex-wrap:wrap;gap:8px;">
            ${SEARCH_DATA.trendingKeywords.slice(0, 5).map((kw) => `<button type="button" class="so-chip" data-keyword="${escHtml(kw)}">${escHtml(kw)}</button>`).join('')}
          </div>
          <div class="so-all-cta-wrap">
            <a href="./shop.html?cat=ALL&amp;q=${encodeURIComponent(raw)}" class="so-all-cta">
              Tìm kiếm toàn bộ cửa hàng cho "${escHtml(raw)}" &rarr;
            </a>
          </div>
        </div>`;
      contentEl.innerHTML = html;
      bindDynamicEvents();
      return;
    }

    if (matchedCategories.length > 0) {
      html += `
        <div class="so-group">
          <div class="so-group-title">DANH MỤC PHÙ HỢP (${matchedCategories.length})</div>
          <div class="so-meta-grid">
            ${matchedCategories.map((cat) => `
              <a href="${cat.url}" class="so-meta-item">
                <div class="so-meta-left">
                  <span class="so-meta-ico">${ICONS.folder}</span>
                  <div>
                    <div class="so-meta-title">${highlightVi(cat.name, raw)}</div>
                    <div class="so-meta-desc">${escHtml(cat.desc)}</div>
                  </div>
                </div>
                <span class="so-meta-go">&rarr;</span>
              </a>`).join('')}
          </div>
        </div>`;
    }

    if (matchedServices.length > 0) {
      html += `
        <div class="so-group">
          <div class="so-group-title">DỊCH VỤ &amp; TIỆN ÍCH STUDIO (${matchedServices.length})</div>
          <div class="so-meta-grid">
            ${matchedServices.map((srv) => `
              <a href="${srv.url}" class="so-meta-item">
                <div class="so-meta-left">
                  <span class="so-meta-ico">${ICONS[srv.iconKey] || ICONS.cube}</span>
                  <div>
                    <div class="so-meta-title">${highlightVi(srv.name, raw)}</div>
                    <div class="so-meta-desc">${escHtml(srv.desc)}</div>
                  </div>
                </div>
                <span class="so-meta-go">&rarr;</span>
              </a>`).join('')}
          </div>
        </div>`;
    }

    if (matchedProducts.length > 0) {
      html += `
        <div class="so-group">
          <div class="so-group-title">SẢN PHẨM KHỚP TỪ KHÓA (${matchedProducts.length.toLocaleString('vi-VN')})</div>
          <div class="so-product-list">
            ${matchedProducts.slice(0, 8).map((item) => `
              <a href="${item.url}" class="so-product-item" data-save-query="${escHtml(raw)}">
                <img src="${escHtml(item.image)}" alt="${escHtml(item.name)}" class="so-product-thumb" loading="lazy" onerror="this.src='${item.fallback}'" />
                <div class="so-product-info">
                  <div class="so-product-name">${highlightVi(item.name, raw)}</div>
                  <div class="so-product-meta">
                    <span class="so-product-cat">${escHtml(item.subcat || item.category)}</span>
                    <span class="so-product-price">${escHtml(item.priceText)}</span>
                    ${item.oldPriceText ? `<span class="so-product-old">${escHtml(item.oldPriceText)}</span>` : ''}
                    ${item.discText ? `<span class="so-product-disc">${escHtml(item.discText)}</span>` : ''}
                  </div>
                </div>
                ${ICONS.arrow}
              </a>`).join('')}
          </div>
          <div class="so-all-cta-wrap">
            <a href="./shop.html?cat=ALL&amp;q=${encodeURIComponent(raw)}" class="so-all-cta" data-save-query="${escHtml(raw)}">
              Xem tất cả ${matchedProducts.length.toLocaleString('vi-VN')} kết quả trên trang Cửa hàng &rarr;
            </a>
          </div>
        </div>`;
    }

    contentEl.innerHTML = html;
    bindDynamicEvents();
  }

  function bindDynamicEvents() {
    const contentEl = document.getElementById('skySearchContent');
    if (!contentEl) return;

    contentEl.querySelectorAll('.so-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const kw = chip.getAttribute('data-keyword') || '';
        const inputEl = document.getElementById('skySearchInput');
        if (inputEl && kw) {
          inputEl.value = kw;
          renderSearchResults(kw);
          inputEl.focus();
        }
      });
    });

    const clearRecent = document.getElementById('skyClearRecentBtn');
    if (clearRecent) {
      clearRecent.addEventListener('click', clearRecentSearches);
    }

    contentEl.querySelectorAll('[data-save-query]').forEach((el) => {
      el.addEventListener('click', () => {
        saveRecentSearch(el.getAttribute('data-save-query') || '');
      });
    });
  }

  function openOverlay(initialQuery = '') {
    const overlay = document.getElementById('skySearchOverlay');
    const backdrop = document.getElementById('skySearchBackdrop');
    const inputEl = document.getElementById('skySearchInput');
    if (!overlay) return;

    if (window.SkycrumbSupport?.close) {
      window.SkycrumbSupport.close();
    }

    lastOverflow = document.body.style.overflow || '';
    backdrop?.classList.add('is-open');
    overlay.removeAttribute('inert');
    overlay.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    ensureCatalog();

    if (inputEl) {
      inputEl.value = initialQuery || '';
      renderSearchResults(inputEl.value);
      setTimeout(() => inputEl.focus(), 60);
    }
  }

  function closeOverlay() {
    const overlay = document.getElementById('skySearchOverlay');
    const backdrop = document.getElementById('skySearchBackdrop');
    backdrop?.classList.remove('is-open');
    if (!overlay || !overlay.classList.contains('is-open')) return;

    const active = document.activeElement;
    if (active && overlay.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    overlay.classList.remove('is-open');
    overlay.setAttribute('inert', '');
    document.body.style.overflow = lastOverflow;
  }

  function init() {
    hydrateSearchCatalog();
    injectSearchOverlay();

    const closeBtn = document.getElementById('skySearchClose');
    const clearBtn = document.getElementById('skySearchClear');
    const backdrop = document.getElementById('skySearchBackdrop');
    const inputEl = document.getElementById('skySearchInput');

    backdrop?.addEventListener('click', closeOverlay);
    closeBtn?.addEventListener('click', closeOverlay);
    clearBtn?.addEventListener('click', () => {
      if (!inputEl) return;
      inputEl.value = '';
      renderSearchResults('');
      inputEl.focus();
    });

    if (inputEl) {
      inputEl.addEventListener('input', () => renderSearchResults(inputEl.value));
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const val = inputEl.value.trim();
          if (val) {
            saveRecentSearch(val);
            window.location.href = `./shop.html?cat=ALL&q=${encodeURIComponent(val)}`;
          }
        }
      });
    }

    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('#tbSearchBtn, .tb-search-trigger, [data-action="open-search"]');
      if (trigger) {
        e.preventDefault();
        openOverlay();
      }
    });

    document.addEventListener('mouseenter', (e) => {
      if (e.target && e.target.closest && e.target.closest('#tbSearchBtn, [data-action="open-search"]')) {
        ensureCatalog();
      }
    }, true);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOverlayOpen()) {
        closeOverlay();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
        e.preventDefault();
        if (isOverlayOpen()) closeOverlay();
        else openOverlay();
        return;
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = String(document.activeElement?.tagName || '').toUpperCase();
        const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable;
        if (!isEditable && !isOverlayOpen()) {
          e.preventDefault();
          openOverlay();
        }
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.SkycrumbSearch = {
    open: openOverlay,
    close: closeOverlay,
    ensureCatalog
  };
})();
