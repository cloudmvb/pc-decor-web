import fs from 'fs';
import path from 'path';
import { CONFIG, PROJECT_ROOT } from '../env.mjs';
import { dbAll } from '../db.mjs';
import { HttpError, cleanStr, normVi } from '../validators.mjs';
import { readJsonBody, sendJson } from '../http/context.mjs';

const CATALOG_JS_PATH = path.join(PROJECT_ROOT, 'data', 'catalog', 'store-catalog.js');
const PLACEHOLDER_HW = './assets/images/placeholders/hardware-square.png';
const PLACEHOLDER_DECOR = './assets/images/placeholders/decor-square.png';

const CATEGORY_LABELS = {
  pc: 'PC Gaming & Đồ Họa',
  'pc-van-phong': 'PC Văn Phòng',
  'linh-kien-may-tinh': 'Linh Kiện Máy Tính',
  'man-hinh-may-tinh': 'Màn Hình Máy Tính',
  'gaming-gear': 'Gaming Gear & Ghế',
  decor: 'Mô Hình & Decor Setup'
};

const PROMO_LIST = [
  { code: 'SKY10', label: 'Giảm 10% tối đa 2.000.000đ cho đơn từ giỏ hàng' },
  { code: 'SKYVIP', label: 'Giảm 500.000đ cho đơn từ 3.000.000đ' },
  { code: 'FREESHIP', label: 'Miễn phí Bảo hiểm Vận chuyển 100%' },
  { code: 'CASE100', label: 'Giảm 100.000đ đơn từ 2.000.000đ (Thưởng Lắp Case 3D)' },
  { code: 'CASE200', label: 'Giảm 200.000đ đơn từ 3.000.000đ (Thưởng Lắp Case 3D)' },
  { code: 'CASE500', label: 'Giảm 500.000đ đơn từ 10.000.000đ (Thưởng Lắp Case 3D)' },
  { code: 'CASE1TR', label: 'Giảm 1.000.000đ đơn từ 25.000.000đ (Jackpot Lắp Case 3D)' }
];

const PAYMENT_STATUS_LABELS = {
  PAID: 'Đã thanh toán đủ',
  PARTIAL: 'Thanh toán một phần',
  UNPAID: 'Chưa thanh toán / Công nợ'
};

const FULFILLMENT_STATUS_LABELS = {
  PROCESSING: 'Đang xử lý & Stress-Test Lab',
  DELIVERED: 'Đang vận chuyển liên vùng',
  COMPLETED: 'Đã giao hàng & Hoàn tất'
};

const QUERY_STOPWORDS = new Set([
  'tu', 'van', 'tim', 'giup', 'cho', 'minh', 'toi', 'em', 'anh', 'chi', 'ban', 'shop',
  'skycrumb', 'co', 'khong', 'nao', 'tot', 'nhat', 'hay', 'la', 'voi', 'cua', 'mot',
  'vai', 'mau', 'bo', 'may', 'cau', 'hinh', 'build', 'tam', 'khoang', 'gia', 'duoi',
  'tren', 'tu', 'den', 'ngan', 'sach', 'budget', 'trieu', 'tr', 'cu', 'can', 'muon',
  'mua', 'xem', 'goi', 'y', 'cac', 'nhung', 've', 'gi', 'sao', 'the', 'tai', 'o', 'dau',
  'choi', 'lam', 'viec', 'nhe', 'nha', 'a', 'va', 'hoac', 'them', 'nua', 'duoc', 'khac'
]);

let _catalogCache = null;

function formatVnd(n) {
  return `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
}

function cleanSpecText(spec) {
  return String(spec || '')
    .replace(/Mã\s*SP\s*Lắc\s*Đầu\s*:/gi, 'Mã sản phẩm:')
    .replace(/\s*\(nguồn\s+(?:lacdau\.com|ttgshop\.vn)\)/gi, '')
    .replace(/\s*&\s*Setup\s*Lắc\s*Đầu/gi, ' & Setup')
    .replace(/Mô\s*hình\s*lò\s*xo\s*Lắc\s*Đầu/gi, 'Mô hình lò xo nhún')
    .trim();
}

function resolvePrimaryImage(item) {
  const isDecor = item?.c === 'decor';
  const fallback = isDecor ? PLACEHOLDER_DECOR : PLACEHOLDER_HW;
  const first = Array.isArray(item?.g) && item.g[0] ? String(item.g[0]).trim() : '';
  if (!first) return fallback;
  if (first.startsWith('./') || first.startsWith('http')) return first;
  if (first.startsWith('images/')) return `./data/catalog/${first}`;
  if (item?.dir) return `./data/catalog/${item.dir}/${first}`;
  return fallback;
}

export function loadStorefrontCatalog() {
  if (_catalogCache) return _catalogCache;
  try {
    if (!fs.existsSync(CATALOG_JS_PATH)) {
      _catalogCache = [];
      return _catalogCache;
    }
    const raw = fs.readFileSync(CATALOG_JS_PATH, 'utf8');
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    if (start < 0 || end <= start) {
      _catalogCache = [];
      return _catalogCache;
    }
    const parsed = JSON.parse(raw.slice(start, end + 1));
    const seen = new Set();
    const list = [];
    for (const it of parsed) {
      if (!it || !it.id || !it.n) continue;
      const id = String(it.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const specsClean = Array.isArray(it.sp) ? it.sp.slice(0, 4).map(cleanSpecText).filter(Boolean) : [];
      const price = Number(it.p || 0);
      const oldPrice = Number(it.pm || 0);
      const img = resolvePrimaryImage(it);
      const normName = normVi(it.n);
      const normSub = normVi(it.sc || '');
      const normSpecs = normVi(specsClean.join(' '));
      list.push({
        id,
        name: String(it.n),
        category: String(it.c || 'linh-kien-may-tinh'),
        categoryLabel: CATEGORY_LABELS[it.c] || 'Sản phẩm Studio',
        subcat: String(it.sc || '').replace('Mô Hình Lắc Đầu 12cm', 'Mô Hình Lò Xo 12cm'),
        price,
        priceStr: price > 0 ? formatVnd(price) : 'Liên hệ',
        oldPrice: oldPrice > price ? oldPrice : 0,
        discount: String(it.d || ''),
        inStock: Number(it.st ?? 1) === 1,
        warranty: String(it.w || '36 Tháng'),
        specs: specsClean,
        img,
        url: `./product.html?id=${encodeURIComponent(id)}&cat=${encodeURIComponent(it.c || '')}`,
        normName,
        normSub,
        normSpecs,
        normAll: `${normName} ${normSub} ${normSpecs}`
      });
    }
    _catalogCache = list;
    return _catalogCache;
  } catch (err) {
    console.warn('[CHATBOT] Không thể nạp store-catalog.js:', err?.message || err);
    _catalogCache = [];
    return _catalogCache;
  }
}

function parseMoneyAmount(numStr, unitStr = '') {
  const cleanNum = String(numStr || '').trim();
  if (!cleanNum) return null;
  const u = normVi(unitStr || '').trim();

  if (u === 'trieu' || u === 'tr' || u === 'cu' || u === 'm') {
    const val = Number(cleanNum.replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? Math.round(val * 1_000_000) : null;
  }
  if (u === 'k' || u === 'nghin' || u === 'ngan') {
    const val = Number(cleanNum.replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? Math.round(val * 1_000) : null;
  }
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleanNum)) {
    const digits = Number(cleanNum.replace(/[.,]/g, ''));
    return Number.isFinite(digits) && digits >= 10_000 ? digits : null;
  }
  if ((u === 'd' || u === 'vnd') && /^\d+$/.test(cleanNum)) {
    const digits = Number(cleanNum);
    return digits >= 10_000 ? digits : null;
  }
  return null;
}

export function extractBudget(text) {
  const norm = normVi(text || '').replace(/\s+/g, ' ').trim();
  if (!norm) return null;

  // 1. Explicit range: "25-35tr", "20 ~ 30 trieu", "tu 25 den 35 trieu"
  const rangeMatch = norm.match(
    /(?:tu\s+)?(\d+(?:[.,]\d+)?)\s*(trieu|tr|cu|m|k|nghin|ngan)?\s*(?:-|~|–|den|toi)\s*(\d+(?:[.,]\d+)?)\s*(trieu|tr|cu|m|k|nghin|ngan)\b/
  );
  if (rangeMatch) {
    const unitRight = rangeMatch[4] || '';
    const unitLeft = rangeMatch[2] || unitRight;
    const minVal = parseMoneyAmount(rangeMatch[1], unitLeft);
    const maxVal = parseMoneyAmount(rangeMatch[3], unitRight);
    if (minVal && maxVal && maxVal >= minVal) {
      return { min: minVal, max: maxVal, target: Math.round((minVal + maxVal) / 2), mode: 'range' };
    }
  }

  // 2. Upper bound: "duoi 20tr", "toi da 30 trieu", "khong qua 15tr", "<= 25tr"
  const maxMatch = norm.match(
    /(?:duoi|toi da|khong qua|it hon|re hon|<=|<)\s*(\d+(?:[.,]\d+)?(?:\.\d{3})*)\s*(trieu|tr|cu|m|k|nghin|ngan|d|vnd)?\b/
  );
  if (maxMatch) {
    let unit = maxMatch[2] || '';
    if (!unit && Number(maxMatch[1].replace(',', '.')) > 0 && Number(maxMatch[1].replace(',', '.')) <= 500) {
      unit = 'tr';
    }
    const maxVal = parseMoneyAmount(maxMatch[1], unit);
    if (maxVal) {
      return { min: 0, max: maxVal, target: Math.round(maxVal * 0.9), mode: 'max' };
    }
  }

  // 3. Lower bound: "tren 40tr", "tu 30tr tro len", ">= 25tr"
  const minMatch = norm.match(
    /(?:tren|tu|toi thieu|>=|>)\s*(\d+(?:[.,]\d+)?(?:\.\d{3})*)\s*(trieu|tr|cu|m|k|nghin|ngan|d|vnd)?(?:\s*tro len)?\b/
  );
  if (minMatch) {
    let unit = minMatch[2] || '';
    if (!unit && Number(minMatch[1].replace(',', '.')) > 0 && Number(minMatch[1].replace(',', '.')) <= 500) {
      unit = 'tr';
    }
    const minVal = parseMoneyAmount(minMatch[1], unit);
    if (minVal) {
      return { min: minVal, max: Infinity, target: Math.round(minVal * 1.15), mode: 'min' };
    }
  }

  // 4. Contextual single budget: "tam 35tr", "khoang 35 trieu", "ngan sach 40", "35tr", "500k"
  const unitToken = norm.match(/(\d+(?:[.,]\d+)?)\s*(trieu|tr|cu|m|k|nghin|ngan)\b/);
  if (unitToken) {
    const val = parseMoneyAmount(unitToken[1], unitToken[2]);
    if (val) {
      return { min: Math.round(val * 0.78), max: Math.round(val * 1.18), target: val, mode: 'around' };
    }
  }

  const formattedVndMatch = norm.match(/(\d{1,3}(?:[.,]\d{3})+)\s*(?:d|vnd)?\b/);
  if (formattedVndMatch) {
    const val = parseMoneyAmount(formattedVndMatch[1], 'vnd');
    if (val) {
      return { min: Math.round(val * 0.78), max: Math.round(val * 1.18), target: val, mode: 'around' };
    }
  }

  const aroundBare = norm.match(/(?:tam|khoang|quanh|ngan sach|budget)\s+(\d{1,3})\b/);
  if (aroundBare) {
    const num = Number(aroundBare[1]);
    if (num >= 1 && num <= 500) {
      const val = num * 1_000_000;
      return { min: Math.round(val * 0.78), max: Math.round(val * 1.18), target: val, mode: 'around' };
    }
  }

  return null;
}

function detectCategoryCue(norm) {
  const hasFullPcCue =
    /\b(pc|bo pc|build pc|cau hinh|bo may|thung may|may tinh de ban)\b/.test(norm) &&
    !/\b(vo case|case pc|lap case)\b/.test(norm);

  if (/\b(mo hinh|figure|gundam|one piece|luffy|zoro|dragon ball|naruto|anime|chibi|decor|den ban|den led|coc giu nhiet|lac dau|lo xo)\b/.test(norm)) {
    return { cat: 'decor', subcatCue: null };
  }
  if (!hasFullPcCue && /\b(man hinh|oled|qd-oled|monitor|tan so quet|144hz|165hz|180hz|240hz|360hz)\b/.test(norm)) {
    return { cat: 'man-hinh-may-tinh', subcatCue: null };
  }
  if (!hasFullPcCue && /\b(ban phim|phim co|chuot|mouse|tai nghe|headset|ghe gaming|lot chuot|keycap|switch)\b/.test(norm)) {
    return { cat: 'gaming-gear', subcatCue: null };
  }
  if (/\b(van phong|office|ke toan|thu ngan|hoc tap|sinh vien)\b/.test(norm)) {
    return { cat: 'pc-van-phong', subcatCue: null };
  }
  if (!hasFullPcCue) {
    if (/\b(vga|card man hinh|card do hoa)\b/.test(norm) || (/\b(rtx|radeon|rx)\s*\d{3,4}/.test(norm) && !/\b(pc|bo|cau hinh)\b/.test(norm))) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'card man hinh (vga)' };
    }
    if (/\b(cpu|vi xu ly|chip)\b/.test(norm) && !/\b(pc|bo|cau hinh)\b/.test(norm)) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'vi xu ly (cpu)' };
    }
    if (/\b(mainboard|bo mach chu|main b\d{3}|main z\d{3}|main x\d{3}|main h\d{3})\b/.test(norm)) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'bo mach chu (mainboard)' };
    }
    if (/\b(o cung|ssd|hdd|nvme)\b/.test(norm)) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'o cung ssd / hdd' };
    }
    if (/\b(nguon may tinh|bo nguon|psu)\b/.test(norm)) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'nguon may tinh (psu)' };
    }
    if (/\b(tan nhiet|aio|quat fan|tan khi|tan nuoc)\b/.test(norm)) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'tan nhiet & fan' };
    }
    if (/\b(vo case|vo may tinh|case pc)\b/.test(norm)) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'vo case may tinh' };
    }
    if (/\b(ram|ddr4|ddr5)\b/.test(norm)) {
      return { cat: 'linh-kien-may-tinh', subcatCue: 'bo nho ram' };
    }
  }
  if (hasFullPcCue || /\b(gaming|do hoa|render|3d|ai|stream|streamer)\b/.test(norm)) {
    return { cat: 'pc', subcatCue: null };
  }
  return { cat: null, subcatCue: null };
}

function tokenizeSearchTerms(norm) {
  // Collapse budget phrases before tokenizing so numbers from "35 trieu" don't pollute SKU search
  const stripped = norm
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:trieu|tr|cu|m|k|nghin|ngan)\b/g, ' ')
    .replace(/\b\d{1,3}(?:[.,]\d{3})+\b/g, ' ')
    .replace(/\b(?:tam|khoang|duoi|tren|toi da|tu|den)\s+\d{1,3}\b/g, ' ');

  const rawTokens = stripped.split(/[^a-z0-9]+/).filter(Boolean);
  return rawTokens.filter((t) => {
    if (t.length < 2) return false;
    if (QUERY_STOPWORDS.has(t)) return false;
    return true;
  });
}

function serializeProductCard(item) {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    categoryLabel: item.categoryLabel,
    subcat: item.subcat,
    price: item.price,
    priceStr: item.priceStr,
    oldPrice: item.oldPrice,
    discount: item.discount,
    warranty: item.warranty,
    specs: item.specs.slice(0, 3),
    img: item.img,
    url: item.url
  };
}

export function searchCatalogForChat(query, { budget = null, categoryHint = null, limit = 4 } = {}) {
  const catalog = loadStorefrontCatalog();
  if (!catalog.length) return [];

  const norm = normVi(query || '');
  const cue = detectCategoryCue(norm);
  const targetCat = categoryHint || cue.cat;
  const subcatCue = cue.subcatCue;
  const wantWhite = /\b(trang|white|snow|ice|bach)\b/.test(norm);
  const normColorClean = norm.replace(/\bden\s+(?:led|ban|man hinh|decor|rgb|hoc|ngu|pin)\b/g, ' ');
  const wantBlack = /\b(den|black|stealth)\b/.test(normColorClean);
  const wantRender = /\b(do hoa|render|3d|ai|edit|video|thiet ke|architect)\b/.test(norm);
  const tokens = tokenizeSearchTerms(norm);

  const hwGenericCues = new Set(['pc', 'gaming', 'do', 'hoa', 'linh', 'kien', 'man', 'hinh', 'gear', 'decor', 'mo', 'hinh', 'trang', 'white', 'den', 'black']);
  const specificTokens = tokens.filter((t) => !hwGenericCues.has(t));

  let pool = catalog;
  if (targetCat) {
    const catFiltered = catalog.filter((it) => it.category === targetCat);
    if (catFiltered.length) pool = catFiltered;
  }
  if (subcatCue) {
    const subFiltered = pool.filter((it) => it.normSub === subcatCue || it.normSub.includes(subcatCue));
    if (subFiltered.length) pool = subFiltered;
  }

  const scored = [];
  for (const it of pool) {
    if (budget && it.price <= 0) continue;
    let score = 0;

    if (it.inStock) score += 6;
    if (it.price > 0) score += 4;
    if (it.discount) score += 3;

    if (wantWhite && /\b(white|trang|snow|ice)\b/.test(it.normAll)) score += 32;
    if (wantBlack && /\b(black|den)\b/.test(it.normAll)) score += 22;
    if (wantRender && /\b(render|designer|edit|ai|pro|ultra|workstation|9950|285k|270k|32gb|64gb|5070|5080)\b/.test(it.normAll)) score += 16;

    let specificHits = 0;
    for (const tk of specificTokens) {
      if (it.normName.includes(tk)) {
        score += 24;
        specificHits++;
      } else if (it.normSub.includes(tk)) {
        score += 14;
        specificHits++;
      } else if (it.normSpecs.includes(tk)) {
        score += 12;
        specificHits++;
      }
    }
    if (specificTokens.length > 0 && specificHits === specificTokens.length) {
      score += 22;
    }

    if (budget && it.price > 0) {
      if (it.price >= budget.min && it.price <= budget.max) {
        score += 55;
        if (budget.target > 0) {
          const relDist = Math.abs(it.price - budget.target) / Math.max(budget.target, 1_000_000);
          score += Math.max(0, Math.round(28 - relDist * 40));
        }
      } else if (budget.mode === 'max' && it.price <= budget.max * 1.15) {
        score += 12;
      } else if (budget.mode === 'min' && it.price >= budget.min * 0.85) {
        score += 12;
      } else if (budget.target > 0) {
        const relDist = Math.abs(it.price - budget.target) / Math.max(budget.target, 1_000_000);
        score -= Math.min(48, Math.round(relDist * 30));
      }
    }

    if (specificTokens.length > 0 && specificHits === 0 && !budget && !targetCat) continue;
    scored.push({ it, score, specificHits });
  }

  scored.sort((a, b) => b.score - a.score || b.specificHits - a.specificHits || a.it.price - b.it.price);

  const picked = [];
  const usedNames = new Set();
  for (const row of scored) {
    const key = row.it.normName.slice(0, 64);
    if (usedNames.has(key)) continue;
    usedNames.add(key);
    picked.push(serializeProductCard(row.it));
    if (picked.length >= limit) break;
  }
  return picked;
}

export async function lookupOrderForChat({ code = '', phone = '' } = {}) {
  const cleanCode = cleanStr(code, 60);
  const cleanPhone = cleanStr(phone, 30).replace(/[\s.-]/g, '');
  if (!cleanCode && !cleanPhone) return null;

  try {
    let rows = [];
    if (cleanCode) {
      rows = await dbAll(
        `SELECT si.id, si.invoice_code, si.payment_method, si.payment_status, si.fulfillment_status,
                si.total_amount, si.paid_amount, si.debt_amount, si.created_at,
                c.name AS customer_name, c.phone AS customer_phone,
                w.name AS warehouse_name
         FROM sales_invoices si
         JOIN customers c ON c.id = si.customer_id
         JOIN warehouses w ON w.id = si.warehouse_id
         WHERE LOWER(si.invoice_code) = LOWER(?)
         ORDER BY si.id DESC`,
        [cleanCode]
      );
    } else {
      rows = await dbAll(
        `SELECT si.id, si.invoice_code, si.payment_method, si.payment_status, si.fulfillment_status,
                si.total_amount, si.paid_amount, si.debt_amount, si.created_at,
                c.name AS customer_name, c.phone AS customer_phone,
                w.name AS warehouse_name
         FROM sales_invoices si
         JOIN customers c ON c.id = si.customer_id
         JOIN warehouses w ON w.id = si.warehouse_id
         WHERE c.phone = ?
         ORDER BY si.id DESC`,
        [cleanPhone]
      );
    }

    const r = rows[0];
    if (!r) return null;

    const items = await dbAll(
      `SELECT sii.qty, sii.line_total, p.name AS product_name
       FROM sales_invoice_items sii
       JOIN products p ON p.id = sii.product_id
       WHERE sii.invoice_id = ?`,
      [r.id]
    );

    const paymentLabel = PAYMENT_STATUS_LABELS[r.payment_status] || String(r.payment_status || 'Đang kiểm tra');
    const fulfillmentLabel = FULFILLMENT_STATUS_LABELS[r.fulfillment_status] || String(r.fulfillment_status || 'Đang xử lý');

    return {
      invoice_code: r.invoice_code,
      customer_name: r.customer_name,
      warehouse_name: r.warehouse_name,
      payment_method: r.payment_method,
      payment_status: r.payment_status,
      payment_label: paymentLabel,
      fulfillment_status: r.fulfillment_status,
      fulfillment_label: fulfillmentLabel,
      total_amount: Number(r.total_amount || 0),
      total_str: formatVnd(r.total_amount || 0),
      paid_amount: Number(r.paid_amount || 0),
      paid_str: formatVnd(r.paid_amount || 0),
      debt_amount: Number(r.debt_amount || 0),
      debt_str: formatVnd(r.debt_amount || 0),
      created_at: r.created_at,
      item_count: items.reduce((sum, it) => sum + Math.max(1, Number(it.qty) || 1), 0),
      items: items.slice(0, 4).map((it) => ({
        name: it.product_name,
        qty: Number(it.qty || 1),
        line_total: Number(it.line_total || 0),
        line_total_str: formatVnd(it.line_total || 0)
      }))
    };
  } catch (err) {
    console.warn('[CHATBOT] Lỗi tra cứu đơn hàng CSDL:', err?.message || err);
    return null;
  }
}

function buildCartReply(cartSummary) {
  const count = Number(cartSummary?.itemCount || 0);
  const items = Array.isArray(cartSummary?.items) ? cartSummary.items : [];
  if (count <= 0 || !items.length) {
    return {
      reply:
        'Giỏ hàng của bạn hiện đang trống.\n\n' +
        'Bạn có thể nhờ mình gợi ý cấu hình PC theo ngân sách, tìm linh kiện/Decor rồi bấm **+ Giỏ** ngay trong khung chat này nhé!',
      intent: 'cart',
      engine: 'skycrumb-smart',
      products: [],
      order: null,
      actions: [
        { label: 'Mở Cửa hàng', url: './shop.html?cat=ALL', primary: true },
        { label: 'Phối PC 3D', url: './index.html?sec=3' }
      ],
      suggestions: ['PC Gaming 30-40 triệu', 'Tìm VGA RTX 5070', 'Mô hình Gundam decor']
    };
  }

  const subtotal = Number(cartSummary?.subtotal || 0);
  const total = Number(cartSummary?.total || subtotal);
  const promoCode = String(cartSummary?.promoCode || '').trim().toUpperCase();
  const previewLines = items
    .slice(0, 4)
    .map((it) => `• ${cleanStr(it.name, 70)} × ${Number(it.qty || 1)} (${formatVnd((Number(it.priceNum) || 0) * (Number(it.qty) || 1))})`)
    .join('\n');
  const moreText = items.length > 4 ? `\n• ...và ${items.length - 4} sản phẩm khác.` : '';

  const bestPromo =
    subtotal >= 25_000_000
      ? '**CASE1TR** (giảm 1.000.000đ) hoặc **SKY10** (giảm 10%, tối đa 2 triệu)'
      : subtotal >= 10_000_000
        ? '**CASE500** (giảm 500.000đ) hoặc **SKY10** (giảm 10%)'
        : subtotal >= 3_000_000
          ? '**SKYVIP** (giảm 500.000đ) hoặc **SKY10** (giảm 10%)'
          : '**SKY10** (giảm 10%) hoặc **FREESHIP**';

  return {
    reply:
      `Giỏ hàng hiện có **${count} sản phẩm** (tổng tạm tính **${formatVnd(total)}**${promoCode ? `, đã gắn mã ${promoCode}` : ''}):\n\n` +
      `${previewLines}${moreText}\n\n` +
      `Gợi ý ưu đãi phù hợp nhất cho đơn này: ${bestPromo}.`,
    intent: 'cart',
    engine: 'skycrumb-smart',
    products: [],
    order: null,
    actions: [
      { label: 'Xem Giỏ hàng', url: './cart.html' },
      { label: 'Thanh toán ngay', url: './checkout.html', primary: true }
    ],
    suggestions: ['Mã giảm giá đang có', 'Thanh toán VietQR mất bao lâu?', 'Bảo hành 36 tháng']
  };
}

function matchPolicyOrFaq(norm) {
  if (/\b(vietqr|sepay|chuyen khoan|nham noi dung|thanh toan|quet ma|qr)\b/.test(norm)) {
    if (/\b(nham|sai|chua nhan|doi soat|khong len)\b/.test(norm)) {
      return {
        reply:
          'Nếu chuyển nhầm nội dung mã đơn khi quét VietQR:\n\n' +
          '• Khoản tiền vẫn an toàn tại tài khoản đối soát SKYCRUMB.\n' +
          '• Bạn vui lòng chụp biên lai có mã tham chiếu ngân hàng (FT...) và liên hệ **Hotline 0336 245 664**, kỹ thuật viên sẽ đối soát thủ công và kích hoạt đơn trong khoảng **10 phút**.',
        actions: [
          { label: 'Gọi 0336 245 664', url: 'tel:0336245664', primary: true },
          { label: 'Tra cứu đơn hàng', url: './account.html#track' }
        ],
        suggestions: ['Thanh toán VietQR mất bao lâu?', 'Tra cứu đơn hàng', 'Xuất hóa đơn VAT']
      };
    }
    return {
      reply:
        'Thanh toán **VietQR (SePay)** xác nhận hoàn toàn tự động theo thời gian thực:\n\n' +
        '• Sau khi chuyển đúng số tiền và nội dung trên mã QR, đơn tự động chuyển sang **Đã thanh toán** sau **3 – 15 giây**.\n' +
        '• Ngoài VietQR, Studio còn hỗ trợ **COD**, **MoMo**, **ZaloPay**, **VNPay**, trả góp thẻ tín dụng (đơn PC từ 10 triệu) và xuất **hóa đơn VAT điện tử**.',
      actions: [
        { label: 'Mở trang Thanh toán', url: './checkout.html', primary: true },
        { label: 'Tra cứu đơn hàng', url: './account.html#track' }
      ],
      suggestions: ['Có xuất hóa đơn VAT không?', 'Chuyển nhầm nội dung thì sao?', 'PC Gaming 30-40 triệu']
    };
  }

  if (/\b(vat|hoa don do|tra gop)\b/.test(norm)) {
    return {
      reply:
        'SKYCRUMB Studio hỗ trợ đầy đủ cho cả khách cá nhân và doanh nghiệp:\n\n' +
        '• **Xuất hóa đơn VAT điện tử** hợp lệ cho linh kiện, PC lắp ráp và màn hình.\n' +
        '• Tư vấn phương án **trả góp thẻ tín dụng** hoặc chia đợt thanh toán với bộ PC từ **10 triệu đồng**.',
      actions: [{ label: 'Gọi tư vấn VAT/Trả góp', url: 'tel:0336245664', primary: true }],
      suggestions: ['Thanh toán VietQR', 'PC Văn phòng dưới 15tr', 'Bảo hành 36 tháng']
    };
  }

  if (/\b(bao hanh|1 doi 1|loi|rma|van chuyen|ship|dong goi|giao hang|hoa toc)\b/.test(norm)) {
    return {
      reply:
        'Chính sách **Bảo hành & Giao vận an toàn** tại SKYCRUMB Studio:\n\n' +
        '• **Bảo hành 24 – 36 tháng** chính hãng, lưu Serial điện tử.\n' +
        '• **1 đổi 1 trong 30 ngày đầu** nếu lỗi phần cứng nhà sản xuất; hỗ trợ mượn linh kiện tạm khi bảo hành bộ PC trọn gói.\n' +
        '• **Giao hỏa tốc 2h** linh kiện tại Hà Nội & TP.HCM; PC lắp ráp hoàn thiện Stress-Test trong **2–3 ngày**.\n' +
        '• Ship tỉnh luôn chèn **túi khí bọt nở** hoặc tháo đóng hộp riêng VGA để bảo vệ khe PCIe; riêng Mô hình/Đèn Decor vỡ do vận chuyển sẽ được **đổi mới 100%** khi có video mở hộp.',
      actions: [
        { label: 'Tra cứu đơn & Bảo hành', url: './account.html#track', primary: true },
        { label: 'Gọi 0336 245 664', url: 'tel:0336245664' }
      ],
      suggestions: ['Stress-Test 24h gồm gì?', 'Tra cứu đơn hàng', 'PC Gaming 30-40 triệu']
    };
  }

  if (/\b(stress|tuong thich|phoi cau hinh|custom|tan nuoc|mod day)\b/.test(norm)) {
    return {
      reply:
        'Tại **Studio Phối PC 3D** và **SKYCRUMB Lab**:\n\n' +
        '• Tự động rà soát tương thích **Socket CPU ↔ Mainboard**, chuẩn **RAM DDR4/DDR5**, chiều dài **VGA ↔ Vỏ Case** và tổng công suất **TDP → Nguồn PSU**.\n' +
        '• Mọi bộ PC xuất xưởng đều chạy **Stress-Test 24 giờ** (Cinebench / FurMark / OCCT), đi dây gọn mặt sau và bàn giao đủ hộp linh kiện gốc.\n' +
        '• Có nhận thiết kế **All-White / Stealth Dark / Sky**, custom tản nước và dây bọc dù theo bàn setup.',
      actions: [
        { label: 'Mở Phối PC 3D', url: './index.html?sec=3', primary: true },
        { label: 'Kho PC dựng sẵn', url: './shop.html?cat=pc' }
      ],
      suggestions: ['Tư vấn PC Gaming 35 triệu màu trắng', 'PC đồ họa 3D Render', 'Mã giảm giá']
    };
  }

  if (/\b(hotline|so dien thoai|sdt|lien he|dia chi|kho|showroom|email|mail|facebook|tiktok|youtube|instagram|mang xa hoi|ve chung toi|gio mo cua|zalo|tu van truc tiep)\b/.test(norm)) {
    return {
      reply:
        'Thông tin **Liên hệ, Hệ thống 5 Kho & Kênh Chính thức** của **SKYCRUMB Studio**:\n\n' +
        '• **Hotline / Zalo:** **0336 245 664** (08:30 – 22:00 hàng ngày)\n' +
        '• **Email:** `maibinh14042006@gmail.com`\n' +
        '• **Địa chỉ kho & Showroom:** Số 128 Cầu Giấy (Hà Nội) • Số 45 Nguyễn Thị Thập, Q.7 (TP.HCM) • Số 86 Nguyễn Văn Linh (Đà Nẵng) cùng Phòng Lab & Trung tâm RMA.\n' +
        '• **Mạng xã hội:** Facebook (Mai Bình), TikTok (`@cloud66564`), YouTube (`@06-maibinh95`), Instagram (`@manonuadd`).',
      actions: [
        { label: 'Xem trang Về chúng tôi', url: './about.html', primary: true },
        { label: 'Gọi 0336 245 664', url: 'tel:0336245664' }
      ],
      suggestions: ['PC Gaming 30-40 triệu', 'Bảo hành 36 tháng', 'Tra cứu đơn hàng']
    };
  }

  return null;
}

export async function generateLocalChatReply({ message, history = [], cartSummary = null } = {}) {
  const rawMsg = cleanStr(message, 600);
  const norm = normVi(rawMsg);

  // 1. Order tracking (order code or VN phone or tracking keyword)
  const codeMatch = rawMsg.match(/\b((?:SKY|HD|POS|ORD|DH)[-_A-Z0-9]{3,})\b/i);
  const rawPhoneMatch = rawMsg.match(/(?:^|[^0-9])(0[35789](?:[\s.-]?\d){8})(?=$|[^0-9])/);
  const extractedPhone = rawPhoneMatch ? rawPhoneMatch[1].replace(/[\s.-]/g, '') : '';
  const wantsTrack = /\b(tra cuu|don hang|van don|kiem tra don|tinh trang don|ship den dau)\b/.test(norm);

  if (codeMatch || extractedPhone || wantsTrack) {
    if (codeMatch || extractedPhone) {
      const order = await lookupOrderForChat({
        code: codeMatch ? codeMatch[1] : '',
        phone: extractedPhone
      });
      if (order) {
        return {
          reply:
            `Mình đã tìm thấy đơn hàng **${order.invoice_code}** trên hệ thống SKYCRUMB:\n` +
            `• Trạng thái xử lý: **${order.fulfillment_label}**\n` +
            `• Thanh toán: **${order.payment_label}** (${order.payment_method}) • Tổng đơn **${order.total_str}**`,
          intent: 'order_tracking',
          engine: 'skycrumb-smart',
          products: [],
          order,
          actions: [{ label: 'Xem chi tiết vận đơn', url: `./account.html#track`, primary: true }],
          suggestions: ['Thanh toán VietQR mất bao lâu?', 'Chính sách bảo hành', 'Xem giỏ hàng']
        };
      }
      return {
        reply:
          `Chưa tìm thấy đơn hàng khớp với **${codeMatch ? codeMatch[1] : extractedPhone}** trong hệ thống.\n\n` +
          `Bạn vui lòng kiểm tra lại đúng mã đơn (ví dụ \`SKY-2026...\`), số điện thoại đặt hàng hoặc đăng nhập mục **Tài khoản** để xem lịch sử đơn.`,
        intent: 'order_tracking_empty',
        engine: 'skycrumb-smart',
        products: [],
        order: null,
        actions: [
          { label: 'Mở trang Tra cứu đơn', url: './account.html#track', primary: true },
          { label: 'Gọi 0336 245 664', url: 'tel:0336245664' }
        ],
        suggestions: ['Giỏ hàng của tôi', 'PC Gaming 30-40 triệu', 'Hotline hỗ trợ']
      };
    }

    return {
      reply:
        'Để mình tra cứu tiến độ đơn hàng ngay trên hệ thống cho bạn, hãy nhắn **mã đơn** (ví dụ `SKY-...` hoặc `HD-...`) hoặc **số điện thoại** bạn đã dùng khi đặt hàng nhé!',
      intent: 'order_tracking_prompt',
      engine: 'skycrumb-smart',
      products: [],
      order: null,
      actions: [{ label: 'Mở trang Tra cứu đơn', url: './account.html#track' }],
      suggestions: ['Giỏ hàng của tôi', 'Thanh toán VietQR mất bao lâu?', 'Hotline hỗ trợ']
    };
  }

  // 2. Live cart inspection
  if (/\b(gio hang|trong gio|xem gio|san pham da them|thanh toan gio)\b/.test(norm)) {
    return buildCartReply(cartSummary);
  }

  // 3. Promos, Vouchers & 3D Case Minigame
  if (/\b(voucher|ma giam gia|khuyen mai|uu dai|giam gia|freeship|minigame|lap case|san qua|jackpot)\b/.test(norm)) {
    const promoLines = PROMO_LIST.map((p) => `• **${p.code}**: ${p.label}`).join('\n');
    return {
      reply:
        `Các mã ưu đãi đang áp dụng trực tiếp tại **Giỏ hàng & Thanh toán**:\n\n${promoLines}\n\n` +
        `Mẹo hay: Chơi **Minigame Lắp Case PC 3D** (lắp đủ 14 linh kiện trước khi hết giờ) để mở khóa voucher tới **1.000.000đ**!`,
      intent: 'promo',
      engine: 'skycrumb-smart',
      products: [],
      order: null,
      actions: [
        { label: 'Chơi Lắp Case 3D', url: './pc-case-3d-game.html', primary: true },
        { label: 'Mở Giỏ hàng nhập mã', url: './cart.html' }
      ],
      suggestions: ['Giỏ hàng của tôi', 'PC Gaming 30-40 triệu', 'Thanh toán VietQR']
    };
  }

  // 4. Policies, Payments, Warranty, Studio Services (skip if explicit product SKU/budget query)
  const hasSpecificModelCue = /\b(rtx|gtx|rx|ryzen|core ultra|9800x3d|7800x3d|14400f|14600kf|gundam|one piece|luffy|zoro)\b/.test(norm);
  const policyMatch = hasSpecificModelCue ? null : matchPolicyOrFaq(norm);
  if (policyMatch && !extractBudget(rawMsg)) {
    return {
      ...policyMatch,
      intent: 'policy',
      engine: 'skycrumb-smart',
      products: [],
      order: null
    };
  }

  // 5. Product search / PC recommendation (including multi-turn budget/color refinement)
  const budget = extractBudget(rawMsg);
  const cue = detectCategoryCue(norm);
  const tokens = tokenizeSearchTerms(norm);
  const hasProductSignal =
    Boolean(budget) ||
    Boolean(cue.cat) ||
    Boolean(cue.subcatCue) ||
    /\b(san pham|sp|cau hinh|goi y|tim|mua|gia|rtx|rx|ryzen|intel|core|oled|gundam|figure|decor|rgb|ddr5|ssd|psu|nguon)\b/.test(norm);

  if (hasProductSignal) {
    let combinedQuery = rawMsg;
    let effectiveCat = cue.cat;
    // Inherit prior user topic if current message is a pure follow-up like "tầm 40 triệu" or "màu trắng"
    if ((!effectiveCat || tokens.length === 0) && Array.isArray(history) && history.length) {
      const prevUserMsgs = history.filter((h) => h && h.role === 'user' && h.text).slice(-2);
      const prevText = prevUserMsgs.map((h) => h.text).join(' ');
      if (prevText) {
        const prevCue = detectCategoryCue(normVi(prevText));
        if (!effectiveCat && prevCue.cat) effectiveCat = prevCue.cat;
        if (tokens.length <= 1) combinedQuery = `${prevText} ${rawMsg}`;
      }
    }

    const products = searchCatalogForChat(combinedQuery, {
      budget,
      categoryHint: effectiveCat,
      limit: 4
    });

    if (products.length) {
      const catText = effectiveCat ? CATEGORY_LABELS[effectiveCat] : 'kho SKYCRUMB';
      const budgetText = budget
        ? budget.mode === 'max'
          ? ` dưới ${formatVnd(budget.max)}`
          : budget.mode === 'min'
            ? ` từ ${formatVnd(budget.min)}`
            : budget.mode === 'range'
              ? ` khoảng ${formatVnd(budget.min)} – ${formatVnd(budget.max)}`
              : ` tầm ${formatVnd(budget.target)}`
        : '';

      const shopUrl = effectiveCat ? `./shop.html?cat=${encodeURIComponent(effectiveCat)}` : './shop.html?cat=ALL';
      const actions = [{ label: 'Xem thêm tại Cửa hàng', url: shopUrl, primary: true }];
      if (effectiveCat === 'pc' || effectiveCat === 'linh-kien-may-tinh') {
        actions.push({ label: 'Tự phối PC 3D', url: './index.html?sec=3' });
      }

      return {
        reply:
          `Mình đã lọc **${products.length} lựa chọn nổi bật** từ ${catText}${budgetText} (đều có bảo hành chính hãng, Stress-Test kỹ tại Studio).\n\n` +
          `Bạn có thể bấm **Xem** để mở trang chi tiết hoặc bấm **+ Giỏ** để thêm thẳng vào giỏ hàng:`,
        intent: 'product_search',
        engine: 'skycrumb-smart',
        products,
        order: null,
        actions,
        suggestions:
          effectiveCat === 'decor'
            ? ['Đèn LED bàn setup', 'PC Gaming tầm 35 triệu', 'Chính sách đổi mới vận chuyển']
            : ['Tìm màn hình OLED 240Hz', 'Mã giảm giá đang có', 'Tư vấn màu trắng dưới 40tr']
      };
    }

    return {
      reply:
        'Hiện chưa khớp ngay mẫu y hệt tiêu chí vừa nhập trong dữ liệu rút gọn.\n\n' +
        'Bạn thử nới khoảng giá hoặc mở **Cửa hàng SKYCRUMB (2.326+ sản phẩm)** để lọc theo từng hãng/thông số, hoặc gọi **0336 245 664** để kỹ thuật viên lên cấu hình riêng nhé!',
      intent: 'product_not_found',
      engine: 'skycrumb-smart',
      products: [],
      order: null,
      actions: [
        { label: 'Mở Cửa hàng (2.326+ SP)', url: './shop.html?cat=ALL', primary: true },
        { label: 'Phối PC 3D', url: './index.html?sec=3' }
      ],
      suggestions: ['PC Gaming 30-40 triệu', 'Tìm VGA RTX 5070', 'Mô hình One Piece / Gundam']
    };
  }

  // 6. Greeting or General Fallback
  const isGreeting = /\b(xin chao|chao|hello|hi|hey|alo|bat dau)\b/.test(norm);
  return {
    reply: isGreeting
      ? 'Xin chào! Mình là **Trợ lý AI SKYCRUMB** ☁️\n\n' +
        'Mình có thể giúp bạn ngay:\n' +
        '• **Gợi ý PC & tìm sản phẩm** từ kho **2.326+ mặt hàng** theo đúng ngân sách\n' +
        '• **Tra cứu đơn hàng trực tiếp** qua mã đơn hoặc số điện thoại\n' +
        '• **Giải đáp VietQR, bảo hành 36 tháng, mã giảm giá** và kiểm tra giỏ hàng hiện tại'
      : 'Mình chưa rõ nhu cầu cụ thể của bạn, nhưng bạn có thể hỏi mình theo các hướng sau:\n' +
        '• *"Tư vấn PC gaming 35 triệu màu trắng"* hoặc *"Tìm màn hình OLED 240Hz"*\n' +
        '• *"Tra cứu đơn SKY-..."* hoặc nhập số điện thoại đặt hàng\n' +
        '• *"Mã giảm giá"*, *"Giỏ hàng của tôi"*, hoặc *"Bảo hành 1 đổi 1"*',
    intent: isGreeting ? 'greeting' : 'fallback',
    engine: 'skycrumb-smart',
    products: [],
    order: null,
    actions: [
      { label: 'Về chúng tôi & Liên hệ', url: './about.html' },
      { label: 'Hotline 0336 245 664', url: 'tel:0336245664' }
    ],
    suggestions: [
      'Tư vấn PC gaming tầm 35 triệu màu trắng',
      'Tìm VGA RTX 5070',
      'Mã giảm giá đang có',
      'Tra cứu đơn hàng'
    ]
  };
}

export async function maybeEnhanceWithGemini({ message, history = [], localResult }) {
  const apiKey = CONFIG.GEMINI?.apiKey;
  if (!apiKey || !localResult) return localResult;

  const model = CONFIG.GEMINI?.model || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const groundedFacts = {
    intent: localResult.intent,
    matchedProducts: (localResult.products || []).map((p) => ({
      name: p.name,
      price: p.priceStr,
      subcat: p.subcat,
      warranty: p.warranty,
      specs: p.specs
    })),
    matchedOrder: localResult.order
      ? {
          invoice_code: localResult.order.invoice_code,
          payment_label: localResult.order.payment_label,
          fulfillment_label: localResult.order.fulfillment_label,
          total_str: localResult.order.total_str,
          warehouse_name: localResult.order.warehouse_name
        }
      : null,
    baselineAnswer: localResult.reply
  };

  const systemInstruction =
    'Bạn là Trợ lý Tư vấn AI chính thức của SKYCRUMB Studio (cửa hàng PC Gaming, Linh kiện, Màn hình và Mô hình/Đèn Decor cao cấp). ' +
    'Trả lời bằng tiếng Việt tự nhiên, ngắn gọn (tối đa 4-6 dòng), thân thiện và chuyên nghiệp. ' +
    'CHỈ dùng các sản phẩm, giá tiền, mã đơn hàng, hotline (0336 245 664), email (maibinh14042006@gmail.com), mã giảm giá (SKY10, SKYVIP, FREESHIP, CASE100-CASE1TR) và dữ kiện có trong GROUNDED_DATA bên dưới; KHÔNG tự bịa sản phẩm hay giá ngoài dữ liệu đó. ' +
    'Khi có matchedProducts, hãy tóm tắt nhanh điểm mạnh của 1-3 sản phẩm phù hợp nhất và nhắc khách bấm nút "+ Giỏ" hoặc "Xem" ở thẻ bên dưới.';

  const turns = [
    ...(Array.isArray(history) ? history : []).slice(-4).map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: cleanStr(h.text, 350) }]
    })),
    {
      role: 'user',
      parts: [
        {
          text: `CÂU HỎI KHÁCH: ${cleanStr(message, 500)}\n\nGROUNDED_DATA:\n${JSON.stringify(groundedFacts)}`
        }
      ]
    }
  ];

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: turns,
        generationConfig: {
          temperature: 0.45,
          maxOutputTokens: 320
        }
      }),
      signal: AbortSignal.timeout(6000)
    });
    if (!resp.ok) return localResult;
    const data = await resp.json();
    const aiText = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p?.text || '')
      .join('')
      .trim();
    if (!aiText) return localResult;

    return {
      ...localResult,
      reply: aiText,
      engine: 'gemini-hybrid'
    };
  } catch {
    return localResult;
  }
}

export async function handleStorefrontChat(req, res) {
  const body = await readJsonBody(req, 64 * 1024);
  const message = cleanStr(body?.message || '', 600);
  if (!message) {
    throw new HttpError(400, 'Vui lòng nhập nội dung cần Trợ lý SKYCRUMB tư vấn.');
  }

  const rawHistory = Array.isArray(body?.history) ? body.history : [];
  const history = rawHistory
    .slice(-8)
    .filter((h) => h && typeof h === 'object' && (h.role === 'user' || h.role === 'assistant'))
    .map((h) => ({
      role: h.role,
      text: cleanStr(h.text || '', 400)
    }))
    .filter((h) => h.text.length > 0);

  const cartSummary = body?.cartSummary && typeof body.cartSummary === 'object' ? body.cartSummary : null;
  const currentPath = cleanStr(body?.currentPath || '', 120);

  const localResult = await generateLocalChatReply({ message, history, cartSummary, currentPath });
  const finalResult = await maybeEnhanceWithGemini({ message, history, localResult });

  return sendJson(res, 200, finalResult);
}
