import { dbGet, verifySessionToken } from '../db.mjs';
import { HttpError, cleanStr, normVi } from '../validators.mjs';

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
  });
  res.end(body);
}

export async function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, 'Dữ liệu gửi lên vượt quá giới hạn cho phép (10MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, 'Nội dung JSON không hợp lệ.'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'Lỗi đọc dữ liệu request.')));
  });
}

export function maskEmail(email) {
  const raw = String(email || '').trim();
  const at = raw.indexOf('@');
  if (at <= 0) return '';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}${'*'.repeat(Math.min(5, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

export function maskPhone(phone) {
  const d = String(phone || '').replace(/[\s.-]/g, '');
  if (d.length < 7) return d;
  return `${d.slice(0, 3)}***${d.slice(-4)}`;
}

export function maskContact(email, phone) {
  const e = maskEmail(email);
  const p = maskPhone(phone);
  if (e && p) return `${e} / ${p}`;
  return e || p || 'tài khoản đã đăng ký';
}

export function stripCustomerSecret(c) {
  if (!c) return c;
  const { password_hash: _ph, ...safe } = c;
  return safe;
}

export function parsePerms(raw) {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function loadStaffUserById(userId) {
  const row = await dbGet(
    `SELECT u.id, u.username, u.full_name, u.email, u.phone, u.role_id, u.warehouse_id,
            u.is_active, u.last_login_at, u.created_at,
            r.code AS role_code, r.name AS role_name, r.permissions_json,
            w.code AS warehouse_code, w.name AS warehouse_name, w.region AS warehouse_region
     FROM users u
     JOIN roles r ON r.id = u.role_id
     LEFT JOIN warehouses w ON w.id = u.warehouse_id
     WHERE u.id = ?`,
    [userId]
  );
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone,
    role_id: row.role_id,
    role_code: row.role_code,
    role_name: row.role_name,
    permissions: parsePerms(row.permissions_json),
    warehouse_id: row.warehouse_id,
    warehouse_code: row.warehouse_code || null,
    warehouse_name: row.warehouse_name || 'Toàn hệ thống',
    warehouse_region: row.warehouse_region || 'Toàn Quốc',
    is_active: Number(row.is_active),
    last_login_at: row.last_login_at,
    is_staff: true
  };
}

export async function loadCustomerAccountById(customerId) {
  const c = await dbGet(`SELECT * FROM customers WHERE id = ?`, [customerId]);
  if (!c) return null;
  const roleName = c.customer_type === 'VIP'
    ? 'Khách Hàng VIP'
    : c.customer_type === 'B2B'
      ? 'Khách Hàng Doanh Nghiệp (B2B)'
      : 'Khách Hàng Thành Viên';
  return {
    id: c.id,
    customer_id: c.id,
    username: c.code,
    code: c.code,
    full_name: c.name,
    email: c.email,
    phone: c.phone,
    address: c.address,
    region: c.region,
    customer_type: c.customer_type,
    credit_limit: Number(c.credit_limit || 0),
    receivable_debt: Number(c.receivable_debt || 0),
    total_spent: Number(c.total_spent || 0),
    role_id: null,
    role_code: 'CUSTOMER',
    role_name: roleName,
    permissions: [],
    warehouse_id: null,
    warehouse_name: c.region,
    is_active: Number(c.is_active),
    is_staff: false
  };
}

export async function getAuthContext(req) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) return null;
  if (payload.kind === 'customer') {
    const cust = await loadCustomerAccountById(payload.sub);
    if (!cust || !cust.is_active) return null;
    return cust;
  }
  const user = await loadStaffUserById(payload.sub);
  if (!user || !user.is_active) return null;
  return user;
}

export async function requireAuth(req, { staffOnly = false } = {}) {
  const ctx = await getAuthContext(req);
  if (!ctx) throw new HttpError(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.');
  if (staffOnly && !ctx.is_staff) {
    throw new HttpError(403, 'Tài khoản khách hàng không có quyền truy cập hệ thống quản trị nội bộ.');
  }
  return ctx;
}

export function hasAnyPermission(user, perms) {
  if (!user || !user.is_staff) return false;
  if (user.role_code === 'ADMIN' || user.permissions.includes('ALL')) return true;
  return perms.some((p) => user.permissions.includes(p));
}

export function requirePermission(user, perms, label = 'chức năng này') {
  if (!hasAnyPermission(user, perms)) {
    throw new HttpError(403, `Vai trò "${user?.role_name || 'N/A'}" không có quyền thực hiện ${label}.`);
  }
}

export function parseIdParam(raw, label = 'ID') {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${label} không hợp lệ.`);
  return id;
}

export function regionToDefaultWarehouseCode(region) {
  const r = normVi(region);
  if (r.includes('nam') || r.includes('hcm') || r.includes('sai gon') || r.includes('can tho') || r.includes('binh duong') || r.includes('dong nai')) {
    return 'WH-HCM-HUB';
  }
  if (r.includes('trung') || r.includes('da nang') || r.includes('hue') || r.includes('nha trang') || r.includes('nghe an')) {
    return 'WH-DN-HUB';
  }
  return 'WH-HN-HUB';
}

export function parsePeriodStart(period) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'today') return d;
  if (period === '7days') { d.setDate(d.getDate() - 6); return d; }
  if (period === '30days') { d.setDate(d.getDate() - 29); return d; }
  if (period === 'this_month') return new Date(now.getFullYear(), now.getMonth(), 1);
  if (period === 'this_year') return new Date(now.getFullYear(), 0, 1);
  return null;
}

export function parseYmdDate(raw, endOfDay = false) {
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new HttpError(400, 'Định dạng ngày không hợp lệ (đúng chuẩn YYYY-MM-DD).');
  }
  const [y, m, d] = raw.split('-').map(Number);
  const dt = endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    throw new HttpError(400, `Ngày "${raw}" không tồn tại trên lịch.`);
  }
  return dt;
}

export function parseDateRange(url) {
  const period = cleanStr(url.searchParams.get('period') || 'all', 30);
  const fromRaw = cleanStr(url.searchParams.get('from'), 20);
  const toRaw = cleanStr(url.searchParams.get('to'), 20);

  if (fromRaw || toRaw) {
    const startDate = parseYmdDate(fromRaw, false);
    const endDate = parseYmdDate(toRaw, true);
    if (startDate && endDate && startDate > endDate) {
      throw new HttpError(400, 'Khoảng thời gian không hợp lệ: "Từ ngày" phải nhỏ hơn hoặc bằng "Đến ngày".');
    }
    return { period: 'custom', from: fromRaw, to: toRaw, startDate, endDate };
  }

  return { period, from: '', to: '', startDate: parsePeriodStart(period), endDate: null };
}

export function parseDbDate(str) {
  if (!str) return null;
  const iso = String(str).includes('T') ? String(str) : String(str).replace(' ', 'T');
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isDateInRange(dateStr, range) {
  if (!range || (!range.startDate && !range.endDate)) return true;
  const d = parseDbDate(dateStr);
  if (!d) return false;
  if (range.startDate && d < range.startDate) return false;
  if (range.endDate && d > range.endDate) return false;
  return true;
}

export function defaultPaymentCategory(dir) {
  switch (dir) {
    case 'RECEIPT_FROM_CUSTOMER': return 'Thu công nợ / Bán hàng';
    case 'OTHER_RECEIPT': return 'Thu nhập khác';
    case 'PAYMENT_TO_SUPPLIER': return 'Thanh toán công nợ NCC';
    case 'OPERATING_EXPENSE': return 'Chi phí vận hành';
    default: return 'Giao dịch quỹ';
  }
}
