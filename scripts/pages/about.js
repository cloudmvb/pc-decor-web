/* ============================================================================
   SKYCRUMB STUDIO — ABOUT US, WAREHOUSES & CONTACT CONTROLLER
   Syncs the 5 real ERP warehouses from SkyCrumbERP with region filter,
   clipboard copy feedback, map deep links, and shared storefront shell.
   ============================================================================ */

const WAREHOUSES = [
  {
    code: 'WH-HN-HUB',
    name: 'Kho Trung Tâm Miền Bắc (Cầu Giấy Hub)',
    role: 'Trụ sở chính • Showroom & Tổng kho Hà Nội',
    region: 'Miền Bắc',
    filterGroup: 'Miền Bắc',
    address: 'Số 128 Cầu Giấy, Q. Cầu Giấy, Hà Nội',
    manager: 'Trần Quốc Bảo',
    phone: '0901 122 334',
    capacity: '12.000 SP',
    hours: '08:30 – 21:30 (T2 – CN)',
    mapUrl: 'https://maps.google.com/?q=128+Cau+Giay,+Ha+Noi'
  },
  {
    code: 'WH-HCM-HUB',
    name: 'Kho Trung Tâm Miền Nam (Quận 7 Mega Hub)',
    role: 'Chi nhánh & Tổng kho Điều phối Miền Nam',
    region: 'Miền Nam',
    filterGroup: 'Miền Nam',
    address: 'Số 45 Nguyễn Thị Thập, Quận 7, TP.HCM',
    manager: 'Lê Hoàng Nam',
    phone: '0902 233 445',
    capacity: '15.000 SP',
    hours: '08:30 – 21:30 (T2 – CN)',
    mapUrl: 'https://maps.google.com/?q=45+Nguyen+Thi+Thap,+Quan+7,+Ho+Chi+Minh'
  },
  {
    code: 'WH-DN-HUB',
    name: 'Kho Điều Phối Miền Trung (Đà Nẵng Hub)',
    role: 'Trung tâm Giao nhận & Trải nghiệm Miền Trung',
    region: 'Miền Trung',
    filterGroup: 'Miền Trung',
    address: 'Số 86 Nguyễn Văn Linh, Q. Hải Châu, Đà Nẵng',
    manager: 'Phạm Minh Tuấn',
    phone: '0903 344 556',
    capacity: '6.000 SP',
    hours: '08:30 – 20:30 (T2 – CN)',
    mapUrl: 'https://maps.google.com/?q=86+Nguyen+Van+Linh,+Hai+Chau,+Da+Nang'
  },
  {
    code: 'WH-LAB-BUILD',
    name: 'Phòng Lab Lắp Ráp & Stress-Test 24h',
    role: 'Xưởng Lắp đặt Custom Water-Cooling & Kiểm định tải',
    region: 'Toàn Quốc',
    filterGroup: 'Lab & Bảo hành',
    address: 'Tầng 2 Studio Kỹ Thuật — Số 128 Cầu Giấy (HN) & 45 Nguyễn Thị Thập (TP.HCM)',
    manager: 'Đặng Gia Huy',
    phone: '0904 455 667',
    capacity: '3.000 bộ/tháng',
    hours: '08:30 – 22:00 (T2 – CN)',
    mapUrl: 'https://maps.google.com/?q=128+Cau+Giay,+Ha+Noi'
  },
  {
    code: 'WH-RMA-CARE',
    name: 'Kho Bảo Hành & Đổi Trả 30 Ngày (RMA)',
    role: 'Trung tâm Bảo hành Điện tử & Linh kiện thay thế tạm',
    region: 'Toàn Quốc',
    filterGroup: 'Lab & Bảo hành',
    address: 'Khu B — Trung Tâm Bảo Hành Điện Tử, Số 128 Cầu Giấy, Q. Cầu Giấy, Hà Nội',
    manager: 'Vũ Thanh Tùng',
    phone: '0905 566 778',
    capacity: '2.500 linh kiện',
    hours: '08:30 – 19:00 (T2 – T7)',
    mapUrl: 'https://maps.google.com/?q=128+Cau+Giay,+Ha+Noi'
  }
];

const S25 = window.S25;
let activeRegion = 'ALL';

function esc(str) {
  return S25 ? S25.esc(str) : String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function renderWarehouses() {
  const grid = document.getElementById('aboutWarehouseGrid');
  if (!grid) return;

  const list = activeRegion === 'ALL'
    ? WAREHOUSES
    : WAREHOUSES.filter((w) => w.filterGroup === activeRegion);

  grid.innerHTML = list.map((w) => `
    <article class="ab-wh-card" data-wh-code="${esc(w.code)}">
      <div>
        <div class="ab-wh-top">
          <span class="ab-wh-code">${esc(w.code)}</span>
          <span class="ab-wh-region">${esc(w.region)}</span>
        </div>
        <h3 class="ab-wh-name">${esc(w.name)}</h3>
        <div class="ab-wh-role">${esc(w.role)}</div>
      </div>

      <div class="ab-wh-meta">
        <div><span>Địa chỉ:</span><b>${esc(w.address)}</b></div>
        <div><span>Phụ trách:</span><b>${esc(w.manager)} (${esc(w.phone)})</b></div>
        <div><span>Quy mô:</span><b>${esc(w.capacity)}</b></div>
        <div><span>Mở cửa:</span><b>${esc(w.hours)}</b></div>
      </div>

      <div class="ab-wh-actions">
        <button type="button" class="ab-copy-btn" data-copy-text="${esc(w.address)}">Sao chép địa chỉ</button>
        <a class="ab-map-chip" href="${esc(w.mapUrl)}" target="_blank" rel="noopener noreferrer">Mở bản đồ &rarr;</a>
      </div>
    </article>
  `).join('');
}

async function copyText(text, btn) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
  } catch (_) {}

  if (btn) {
    const prev = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = prev;
    btn.classList.add('is-copied');
    btn.textContent = '✓ Đã sao chép';
    setTimeout(() => {
      if (btn.isConnected) {
        btn.classList.remove('is-copied');
        btn.textContent = prev;
      }
    }, 1600);
  }
}

function bindEvents() {
  const filterWrap = document.getElementById('aboutRegionFilters');
  filterWrap?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-region]');
    if (!btn) return;
    activeRegion = btn.getAttribute('data-region') || 'ALL';
    filterWrap.querySelectorAll('[data-region]').forEach((el) => {
      el.classList.toggle('is-active', el === btn);
    });
    renderWarehouses();
  });

  document.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy-text]');
    if (copyBtn) {
      copyText(copyBtn.getAttribute('data-copy-text') || '', copyBtn);
      return;
    }
    if (e.target.closest('#aboutOpenChatBtn')) {
      window.SkycrumbSupport?.open?.();
    }
  });
}

function init() {
  if (S25) {
    S25.renderUspStrip(document.getElementById('aboutUspHost'));
    S25.renderFooter(document.getElementById('aboutFooterHost'));
  }
  renderWarehouses();
  bindEvents();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
