import fs from 'fs';
import path from 'path';
import { CONFIG } from '../env.mjs';
import { dbAll, dbGet, dbRun, dbTransaction, getActiveDbClient, hashPassword } from '../db.mjs';
import {
  HttpError,
  cleanStr,
  normVi,
  isValidEmail,
  isValidPhone,
  requireNonEmpty,
  requireNumber,
  requireEnum,
  formatCode,
  localIsoNow
} from '../validators.mjs';
import {
  sendJson,
  readJsonBody,
  requireAuth,
  requirePermission,
  parseIdParam,
  parsePerms,
  loadStaffUserById,
  stripCustomerSecret
} from '../http/context.mjs';
import {
  buildDuplicateConflictError,
  computeSafeDefaultWholesale,
  validateProductPricing
} from '../pricing-rules.mjs';

/**
 * Checks uniqueness across one or more columns using ANSI SQL compatible with SQLite & SQL Server.
 */
async function collectDuplicateConflicts(table, specs, excludeId = null) {
  const conflicts = [];
  for (const s of specs) {
    if (!s || !s.value) continue;
    const expr = s.caseInsensitive ? `LOWER(${s.col}) = LOWER(?)` : `${s.col} = ?`;
    const where = excludeId ? `${expr} AND id <> ?` : expr;
    const params = excludeId ? [s.value, excludeId] : [s.value];
    const ownerSelect = s.ownerCol ? `, ${s.ownerCol} AS owner_val` : '';
    const row = await dbGet(
      `SELECT id, ${s.col} AS match_val${ownerSelect} FROM ${table} WHERE ${where}`,
      params
    );
    if (row) {
      conflicts.push({
        field: s.field,
        label: s.label,
        value: s.value,
        conflict_record: s.ownerPrefix
          ? `${s.ownerPrefix} ${row.owner_val || row.match_val}`
          : `bản ghi #${row.id}`
      });
    }
  }
  return conflicts;
}

export async function handleMeta(req, res) {
  await requireAuth(req, { staffOnly: true });
  const [roles, warehouses, categories, suppliers, productsCountRow, customersCountRow] = await Promise.all([
    dbAll(`SELECT id, code, name, description, permissions_json FROM roles ORDER BY id ASC`),
    dbAll(`SELECT * FROM warehouses ORDER BY id ASC`),
    dbAll(`SELECT * FROM categories ORDER BY id ASC`),
    dbAll(`SELECT id, code, name, phone, email, payment_terms_days, lead_time_days, payable_debt, is_active FROM suppliers ORDER BY id ASC`),
    dbGet(`SELECT COUNT(*) AS cnt FROM products`),
    dbGet(`SELECT COUNT(*) AS cnt FROM customers`)
  ]);
  return sendJson(res, 200, {
    db_client: getActiveDbClient(),
    roles: roles.map((r) => ({ ...r, permissions: parsePerms(r.permissions_json) })),
    warehouses,
    categories,
    suppliers,
    counts: {
      products: Number(productsCountRow?.cnt || 0),
      customers: Number(customersCountRow?.cnt || 0),
      suppliers: suppliers.length,
      warehouses: warehouses.length,
      categories: categories.length
    }
  });
}

export async function handleGetUsers(req, res, url) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['USERS'], 'xem danh sách người dùng');

  const rows = await dbAll(
    `SELECT u.id, u.username, u.full_name, u.email, u.phone, u.role_id, u.warehouse_id,
            u.is_active, u.last_login_at, u.created_at,
            r.code AS role_code, r.name AS role_name,
            w.code AS warehouse_code, w.name AS warehouse_name
     FROM users u
     JOIN roles r ON r.id = u.role_id
     LEFT JOIN warehouses w ON w.id = u.warehouse_id
     ORDER BY u.id ASC`
  );

  const q = normVi(url.searchParams.get('q') || '');
  const roleId = url.searchParams.get('role_id');
  const whId = url.searchParams.get('warehouse_id');
  const active = url.searchParams.get('is_active');

  const filtered = rows.filter((u) => {
    if (roleId && String(u.role_id) !== String(roleId)) return false;
    if (whId && String(u.warehouse_id || '') !== String(whId)) return false;
    if (active !== null && active !== '' && String(u.is_active) !== String(active)) return false;
    if (q) {
      const hay = normVi(`${u.username} ${u.full_name} ${u.email} ${u.phone} ${u.role_name} ${u.warehouse_name || ''}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return sendJson(res, 200, { items: filtered, total: filtered.length });
}

export async function handleCreateUser(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['USERS'], 'tạo tài khoản nhân viên');
  const body = await readJsonBody(req);

  const username = requireNonEmpty(body.username, 'Tên đăng nhập', 3).toLowerCase();
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
    throw new HttpError(400, 'Tên đăng nhập chỉ gồm chữ thường, số và ký tự . _ - (3–50 ký tự).');
  }
  const password = requireNonEmpty(body.password, 'Mật khẩu', 6);
  const full_name = requireNonEmpty(body.full_name, 'Họ và tên', 2);
  const email = requireNonEmpty(body.email, 'Email', 5).toLowerCase();
  if (!isValidEmail(email)) throw new HttpError(400, 'Email không hợp lệ.');
  const phone = requireNonEmpty(body.phone, 'Số điện thoại', 9).replace(/[\s.-]/g, '');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Số điện thoại không hợp lệ (bắt đầu bằng 0, 9–11 số).');
  const role_id = requireNumber(body.role_id, 'Vai trò', { min: 1, integer: true });
  const warehouse_id = body.warehouse_id ? requireNumber(body.warehouse_id, 'Kho trực thuộc', { min: 1, integer: true }) : null;
  const is_active = body.is_active === 0 || body.is_active === false || body.is_active === '0' ? 0 : 1;

  const role = await dbGet(`SELECT id FROM roles WHERE id = ?`, [role_id]);
  if (!role) throw new HttpError(400, 'Vai trò không tồn tại.');
  if (warehouse_id) {
    const wh = await dbGet(`SELECT id FROM warehouses WHERE id = ?`, [warehouse_id]);
    if (!wh) throw new HttpError(400, 'Kho trực thuộc không tồn tại.');
  }

  const userConflicts = await collectDuplicateConflicts('users', [
    { field: 'username', label: 'Tên đăng nhập', col: 'username', value: username, caseInsensitive: true, ownerCol: 'username', ownerPrefix: 'tài khoản' },
    { field: 'email', label: 'Email', col: 'email', value: email, caseInsensitive: true, ownerCol: 'username', ownerPrefix: 'tài khoản' },
    { field: 'phone', label: 'Số điện thoại', col: 'phone', value: phone, caseInsensitive: false, ownerCol: 'username', ownerPrefix: 'tài khoản' }
  ]);
  if (userConflicts.length) throw buildDuplicateConflictError('Tài khoản nhân sự', userConflicts);

  const ins = await dbRun(
    `INSERT INTO users (username, password_hash, full_name, email, phone, role_id, warehouse_id, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [username, hashPassword(password), full_name, email, phone, role_id, warehouse_id, is_active, localIsoNow()]
  );

  const item = await loadStaffUserById(ins.lastInsertRowid);
  return sendJson(res, 201, { item, message: 'Tạo người dùng thành công.' });
}

export async function handleUpdateUser(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['USERS'], 'cập nhật người dùng');
  const id = parseIdParam(idParam, 'Mã người dùng');
  const existing = await dbGet(`SELECT * FROM users WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy người dùng.');

  const body = await readJsonBody(req);
  const full_name = requireNonEmpty(body.full_name ?? existing.full_name, 'Họ và tên', 2);
  const email = requireNonEmpty(body.email ?? existing.email, 'Email', 5).toLowerCase();
  if (!isValidEmail(email)) throw new HttpError(400, 'Email không hợp lệ.');
  const phone = requireNonEmpty(body.phone ?? existing.phone, 'Số điện thoại', 9).replace(/[\s.-]/g, '');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Số điện thoại không hợp lệ.');
  const role_id = requireNumber(body.role_id ?? existing.role_id, 'Vai trò', { min: 1, integer: true });
  const warehouse_id = body.warehouse_id === '' || body.warehouse_id === null
    ? null
    : requireNumber(body.warehouse_id ?? existing.warehouse_id, 'Kho trực thuộc', { min: 1, integer: true });
  const is_active = body.is_active === undefined ? Number(existing.is_active) : (Number(body.is_active) ? 1 : 0);

  if (id === me.id && (is_active === 0 || role_id !== existing.role_id)) {
    throw new HttpError(400, 'Không thể tự khóa hoặc tự hạ quyền tài khoản Quản trị đang đăng nhập.');
  }

  const userUpdateConflicts = await collectDuplicateConflicts('users', [
    { field: 'email', label: 'Email', col: 'email', value: email, caseInsensitive: true, ownerCol: 'username', ownerPrefix: 'tài khoản' },
    { field: 'phone', label: 'Số điện thoại', col: 'phone', value: phone, caseInsensitive: false, ownerCol: 'username', ownerPrefix: 'tài khoản' }
  ], id);
  if (userUpdateConflicts.length) throw buildDuplicateConflictError('Tài khoản nhân sự', userUpdateConflicts);

  let passwordHash = existing.password_hash;
  if (body.password && String(body.password).trim().length > 0) {
    const newPass = requireNonEmpty(body.password, 'Mật khẩu mới', 6);
    passwordHash = hashPassword(newPass);
  }

  await dbRun(
    `UPDATE users SET full_name = ?, email = ?, phone = ?, role_id = ?, warehouse_id = ?, is_active = ?, password_hash = ? WHERE id = ?`,
    [full_name, email, phone, role_id, warehouse_id, is_active, passwordHash, id]
  );

  const item = await loadStaffUserById(id);
  return sendJson(res, 200, { item, message: 'Cập nhật thông tin người dùng thành công.' });
}

export async function handleDeleteUser(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['USERS'], 'xóa người dùng');
  const id = parseIdParam(idParam, 'Mã người dùng');
  if (id === me.id || id === 1) {
    throw new HttpError(400, 'Không thể xóa tài khoản Quản trị gốc hoặc tài khoản đang đăng nhập.');
  }
  const existing = await dbGet(`SELECT id FROM users WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy người dùng.');

  const refCount = await dbGet(
    `SELECT (SELECT COUNT(*) FROM purchase_receipts WHERE created_by = ?)
          + (SELECT COUNT(*) FROM sales_invoices WHERE created_by = ?)
          + (SELECT COUNT(*) FROM stock_transfers WHERE created_by = ?)
          + (SELECT COUNT(*) FROM inventory_ledger WHERE created_by = ?) AS cnt`,
    [id, id, id, id]
  );
  if (Number(refCount?.cnt || 0) > 0) {
    throw new HttpError(409, 'Nhân sự này đã lập chứng từ/phiếu kho. Vui lòng chuyển trạng thái Ngừng hoạt động thay vì xóa.');
  }

  await dbRun(`DELETE FROM users WHERE id = ?`, [id]);
  return sendJson(res, 200, { deleted: true, id, message: 'Đã xóa người dùng.' });
}

export async function handleGetCategories(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const cats = await dbAll(`SELECT * FROM categories ORDER BY id ASC`);
  const prods = await dbAll(`SELECT id, category_id FROM products`);
  const stocks = await dbAll(
    `SELECT p.category_id, COALESCE(SUM(ws.qty_on_hand), 0) AS qty
     FROM products p
     LEFT JOIN warehouse_stocks ws ON ws.product_id = p.id
     GROUP BY p.category_id`
  );
  const prodCountMap = new Map();
  prods.forEach((p) => prodCountMap.set(p.category_id, (prodCountMap.get(p.category_id) || 0) + 1));
  const stockMap = new Map(stocks.map((s) => [s.category_id, Number(s.qty || 0)]));

  const q = normVi(url.searchParams.get('q') || '');
  const group = normVi(url.searchParams.get('parent_group') || '');
  const active = url.searchParams.get('is_active');

  const items = cats.map((c) => ({
    ...c,
    product_count: prodCountMap.get(c.id) || 0,
    total_stock: stockMap.get(c.id) || 0
  })).filter((c) => {
    if (active !== null && active !== '' && String(c.is_active) !== String(active)) return false;
    if (group && !normVi(c.parent_group).includes(group)) return false;
    if (q && !normVi(`${c.code} ${c.name} ${c.parent_group} ${c.description}`).includes(q)) return false;
    return true;
  });

  return sendJson(res, 200, { items, total: items.length });
}

export async function handleCreateCategory(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['CATEGORIES'], 'thêm loại hàng');
  const body = await readJsonBody(req);

  const code = requireNonEmpty(body.code || formatCode('CAT'), 'Mã loại hàng', 2).toUpperCase();
  const name = requireNonEmpty(body.name, 'Tên loại hàng', 2);
  const parent_group = cleanStr(body.parent_group || 'Linh Kiện & Thiết Bị', 150);
  const default_warranty_months = requireNumber(body.default_warranty_months ?? 36, 'Bảo hành mặc định', { min: 0, max: 120, integer: true });
  const min_stock_default = requireNumber(body.min_stock_default ?? 5, 'Mức tồn tối thiểu ROP', { min: 0, max: 10000, integer: true });
  const description = cleanStr(body.description, 1000);
  const is_active = body.is_active === 0 || body.is_active === '0' || body.is_active === false ? 0 : 1;

  const catConflicts = await collectDuplicateConflicts('categories', [
    { field: 'code', label: 'Mã loại hàng', col: 'code', value: code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'loại hàng' },
    { field: 'name', label: 'Tên loại hàng', col: 'name', value: name, caseInsensitive: true, ownerCol: 'code', ownerPrefix: 'mã loại' }
  ]);
  if (catConflicts.length) throw buildDuplicateConflictError('Loại hàng', catConflicts);

  const ins = await dbRun(
    `INSERT INTO categories (code, name, parent_group, default_warranty_months, min_stock_default, description, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [code, name, parent_group, default_warranty_months, min_stock_default, description, is_active]
  );
  const item = await dbGet(`SELECT * FROM categories WHERE id = ?`, [ins.lastInsertRowid]);
  return sendJson(res, 201, { item, message: 'Đã thêm loại hàng mới.' });
}

export async function handleUpdateCategory(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['CATEGORIES'], 'cập nhật loại hàng');
  const id = parseIdParam(idParam, 'Mã loại hàng');
  const existing = await dbGet(`SELECT * FROM categories WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy loại hàng.');

  const body = await readJsonBody(req);
  const code = requireNonEmpty(body.code ?? existing.code, 'Mã loại hàng', 2).toUpperCase();
  const name = requireNonEmpty(body.name ?? existing.name, 'Tên loại hàng', 2);
  const parent_group = cleanStr(body.parent_group ?? existing.parent_group, 150);
  const default_warranty_months = requireNumber(body.default_warranty_months ?? existing.default_warranty_months, 'Bảo hành mặc định', { min: 0, max: 120, integer: true });
  const min_stock_default = requireNumber(body.min_stock_default ?? existing.min_stock_default, 'Mức tồn tối thiểu ROP', { min: 0, max: 10000, integer: true });
  const description = cleanStr(body.description ?? existing.description, 1000);
  const is_active = body.is_active === undefined ? Number(existing.is_active) : (Number(body.is_active) ? 1 : 0);

  const catUpdateConflicts = await collectDuplicateConflicts('categories', [
    { field: 'code', label: 'Mã loại hàng', col: 'code', value: code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'loại hàng' },
    { field: 'name', label: 'Tên loại hàng', col: 'name', value: name, caseInsensitive: true, ownerCol: 'code', ownerPrefix: 'mã loại' }
  ], id);
  if (catUpdateConflicts.length) throw buildDuplicateConflictError('Loại hàng', catUpdateConflicts);

  await dbRun(
    `UPDATE categories SET code = ?, name = ?, parent_group = ?, default_warranty_months = ?, min_stock_default = ?, description = ?, is_active = ? WHERE id = ?`,
    [code, name, parent_group, default_warranty_months, min_stock_default, description, is_active, id]
  );
  const item = await dbGet(`SELECT * FROM categories WHERE id = ?`, [id]);
  return sendJson(res, 200, { item, message: 'Đã cập nhật loại hàng.' });
}

export async function handleDeleteCategory(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['CATEGORIES'], 'xóa loại hàng');
  const id = parseIdParam(idParam, 'Mã loại hàng');
  const existing = await dbGet(`SELECT id FROM categories WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy loại hàng.');

  const cnt = await dbGet(`SELECT COUNT(*) AS cnt FROM products WHERE category_id = ?`, [id]);
  if (Number(cnt?.cnt || 0) > 0) {
    throw new HttpError(409, `Loại hàng đang chứa ${cnt.cnt} sản phẩm. Hãy chuyển danh mục sản phẩm trước khi xóa.`);
  }
  await dbRun(`DELETE FROM categories WHERE id = ?`, [id]);
  return sendJson(res, 200, { deleted: true, id, message: 'Đã xóa loại hàng.' });
}

export async function handleGetSuppliers(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const rows = await dbAll(`SELECT * FROM suppliers ORDER BY id ASC`);
  const stats = await dbAll(
    `SELECT supplier_id, COUNT(*) AS receipt_count, COALESCE(SUM(total_amount), 0) AS total_purchased
     FROM purchase_receipts GROUP BY supplier_id`
  );
  const statMap = new Map(stats.map((s) => [s.supplier_id, s]));

  const q = normVi(url.searchParams.get('q') || '');
  const hasDebt = url.searchParams.get('has_debt');
  const active = url.searchParams.get('is_active');

  const items = rows.map((s) => ({
    ...s,
    payable_debt: Number(s.payable_debt || 0),
    rating: Number(s.rating || 5),
    receipt_count: Number(statMap.get(s.id)?.receipt_count || 0),
    total_purchased: Number(statMap.get(s.id)?.total_purchased || 0)
  })).filter((s) => {
    if (active !== null && active !== '' && String(s.is_active) !== String(active)) return false;
    if (hasDebt === '1' && s.payable_debt <= 0) return false;
    if (hasDebt === '0' && s.payable_debt > 0) return false;
    if (q && !normVi(`${s.code} ${s.name} ${s.tax_code} ${s.contact_person} ${s.phone} ${s.email} ${s.address}`).includes(q)) return false;
    return true;
  });

  return sendJson(res, 200, { items, total: items.length });
}

export async function handleCreateSupplier(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SUPPLIERS'], 'thêm nhà cung cấp');
  const body = await readJsonBody(req);

  const code = requireNonEmpty(body.code || formatCode('NCC'), 'Mã nhà cung cấp', 3).toUpperCase();
  const name = requireNonEmpty(body.name, 'Tên nhà cung cấp', 2);
  const tax_code = cleanStr(body.tax_code, 50);
  const contact_person = cleanStr(body.contact_person, 150);
  const phone = requireNonEmpty(body.phone, 'Số điện thoại', 9).replace(/[\s.-]/g, '');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Số điện thoại nhà cung cấp không hợp lệ.');
  const email = requireNonEmpty(body.email, 'Email nhà cung cấp', 5).toLowerCase();
  if (!isValidEmail(email)) throw new HttpError(400, 'Email nhà cung cấp không hợp lệ.');
  const address = cleanStr(body.address, 300);
  const payment_terms_days = requireNumber(body.payment_terms_days ?? 30, 'Hạn thanh toán (ngày)', { min: 0, max: 365, integer: true });
  const lead_time_days = requireNumber(body.lead_time_days ?? 3, 'Thời gian giao hàng (ngày)', { min: 1, max: 180, integer: true });
  const rating = requireNumber(body.rating ?? 5, 'Đánh giá NCC', { min: 1, max: 5 });
  const is_active = body.is_active === 0 || body.is_active === '0' || body.is_active === false ? 0 : 1;

  const supConflicts = await collectDuplicateConflicts('suppliers', [
    { field: 'code', label: 'Mã nhà cung cấp', col: 'code', value: code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' },
    { field: 'phone', label: 'Số điện thoại', col: 'phone', value: phone, caseInsensitive: false, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' },
    { field: 'email', label: 'Email', col: 'email', value: email, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' },
    tax_code ? { field: 'tax_code', label: 'Mã số thuế', col: 'tax_code', value: tax_code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' } : null
  ]);
  if (supConflicts.length) throw buildDuplicateConflictError('Nhà cung cấp', supConflicts);

  const ins = await dbRun(
    `INSERT INTO suppliers (code, name, tax_code, contact_person, phone, email, address, payment_terms_days, lead_time_days, rating, payable_debt, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    [code, name, tax_code, contact_person, phone, email, address, payment_terms_days, lead_time_days, rating, is_active, localIsoNow()]
  );
  const item = await dbGet(`SELECT * FROM suppliers WHERE id = ?`, [ins.lastInsertRowid]);
  return sendJson(res, 201, { item, message: 'Đã thêm nhà cung cấp.' });
}

export async function handleUpdateSupplier(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SUPPLIERS'], 'cập nhật nhà cung cấp');
  const id = parseIdParam(idParam, 'Mã nhà cung cấp');
  const existing = await dbGet(`SELECT * FROM suppliers WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy nhà cung cấp.');

  const body = await readJsonBody(req);
  const code = requireNonEmpty(body.code ?? existing.code, 'Mã nhà cung cấp', 3).toUpperCase();
  const name = requireNonEmpty(body.name ?? existing.name, 'Tên nhà cung cấp', 2);
  const tax_code = cleanStr(body.tax_code ?? existing.tax_code, 50);
  const contact_person = cleanStr(body.contact_person ?? existing.contact_person, 150);
  const phone = requireNonEmpty(body.phone ?? existing.phone, 'Số điện thoại', 9).replace(/[\s.-]/g, '');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Số điện thoại không hợp lệ.');
  const email = requireNonEmpty(body.email ?? existing.email, 'Email', 5).toLowerCase();
  if (!isValidEmail(email)) throw new HttpError(400, 'Email không hợp lệ.');
  const address = cleanStr(body.address ?? existing.address, 300);
  const payment_terms_days = requireNumber(body.payment_terms_days ?? existing.payment_terms_days, 'Hạn thanh toán', { min: 0, max: 365, integer: true });
  const lead_time_days = requireNumber(body.lead_time_days ?? existing.lead_time_days, 'Lead time', { min: 1, max: 180, integer: true });
  const rating = requireNumber(body.rating ?? existing.rating, 'Đánh giá', { min: 1, max: 5 });
  const is_active = body.is_active === undefined ? Number(existing.is_active) : (Number(body.is_active) ? 1 : 0);

  const supUpdateConflicts = await collectDuplicateConflicts('suppliers', [
    { field: 'code', label: 'Mã nhà cung cấp', col: 'code', value: code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' },
    { field: 'phone', label: 'Số điện thoại', col: 'phone', value: phone, caseInsensitive: false, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' },
    { field: 'email', label: 'Email', col: 'email', value: email, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' },
    tax_code ? { field: 'tax_code', label: 'Mã số thuế', col: 'tax_code', value: tax_code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'nhà cung cấp' } : null
  ], id);
  if (supUpdateConflicts.length) throw buildDuplicateConflictError('Nhà cung cấp', supUpdateConflicts);

  await dbRun(
    `UPDATE suppliers SET code=?, name=?, tax_code=?, contact_person=?, phone=?, email=?, address=?, payment_terms_days=?, lead_time_days=?, rating=?, is_active=? WHERE id=?`,
    [code, name, tax_code, contact_person, phone, email, address, payment_terms_days, lead_time_days, rating, is_active, id]
  );
  const item = await dbGet(`SELECT * FROM suppliers WHERE id = ?`, [id]);
  return sendJson(res, 200, { item, message: 'Đã cập nhật nhà cung cấp.' });
}

export async function handleDeleteSupplier(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['SUPPLIERS'], 'xóa nhà cung cấp');
  const id = parseIdParam(idParam, 'Mã nhà cung cấp');
  const existing = await dbGet(`SELECT id FROM suppliers WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy nhà cung cấp.');

  const cnt = await dbGet(`SELECT COUNT(*) AS cnt FROM purchase_receipts WHERE supplier_id = ?`, [id]);
  if (Number(cnt?.cnt || 0) > 0) {
    throw new HttpError(409, 'Nhà cung cấp này đã phát sinh phiếu nhập hàng. Không thể xóa, hãy chuyển Ngừng hoạt động.');
  }
  await dbRun(`DELETE FROM suppliers WHERE id = ?`, [id]);
  return sendJson(res, 200, { deleted: true, id, message: 'Đã xóa nhà cung cấp.' });
}

export async function handleGetCustomers(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const rows = await dbAll(`SELECT * FROM customers ORDER BY id DESC`);
  const stats = await dbAll(`SELECT customer_id, COUNT(*) AS order_count FROM sales_invoices GROUP BY customer_id`);
  const statMap = new Map(stats.map((s) => [s.customer_id, Number(s.order_count || 0)]));

  const q = normVi(url.searchParams.get('q') || '');
  const type = url.searchParams.get('customer_type') || '';
  const region = url.searchParams.get('region') || '';
  const hasDebt = url.searchParams.get('has_debt');
  const active = url.searchParams.get('is_active');

  const items = rows.map((c) => ({
    ...stripCustomerSecret(c),
    credit_limit: Number(c.credit_limit || 0),
    receivable_debt: Number(c.receivable_debt || 0),
    total_spent: Number(c.total_spent || 0),
    order_count: statMap.get(c.id) || 0
  })).filter((c) => {
    if (type && c.customer_type !== type) return false;
    if (region && c.region !== region) return false;
    if (active !== null && active !== '' && String(c.is_active) !== String(active)) return false;
    if (hasDebt === '1' && c.receivable_debt <= 0) return false;
    if (hasDebt === '0' && c.receivable_debt > 0) return false;
    if (q && !normVi(`${c.code} ${c.name} ${c.phone} ${c.email} ${c.tax_code} ${c.address} ${c.region}`).includes(q)) return false;
    return true;
  });

  return sendJson(res, 200, { items, total: items.length });
}

export async function handleCreateCustomer(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['CUSTOMERS', 'SALES'], 'thêm khách hàng');
  const body = await readJsonBody(req);

  const code = requireNonEmpty(body.code || formatCode('KH'), 'Mã khách hàng', 3).toUpperCase();
  const name = requireNonEmpty(body.name, 'Tên khách hàng', 2);
  const customer_type = requireEnum(body.customer_type || 'RETAIL', ['RETAIL', 'VIP', 'B2B'], 'Phân hạng khách hàng');
  const tax_code = cleanStr(body.tax_code, 50);
  const phone = requireNonEmpty(body.phone, 'Số điện thoại', 9).replace(/[\s.-]/g, '');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Số điện thoại không hợp lệ.');
  const email = cleanStr(body.email, 150).toLowerCase();
  if (email && !isValidEmail(email)) throw new HttpError(400, 'Email khách hàng không hợp lệ.');
  const address = cleanStr(body.address, 300);
  const region = requireEnum(body.region || 'Miền Bắc', ['Miền Bắc', 'Miền Trung', 'Miền Nam', 'Toàn Quốc'], 'Khu vực');
  const credit_limit = requireNumber(body.credit_limit ?? (customer_type === 'B2B' ? 300000000 : 20000000), 'Hạn mức công nợ', { min: 0 });
  const is_active = body.is_active === 0 || body.is_active === '0' || body.is_active === false ? 0 : 1;

  const custConflicts = await collectDuplicateConflicts('customers', [
    { field: 'code', label: 'Mã khách hàng', col: 'code', value: code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'khách hàng' },
    { field: 'phone', label: 'Số điện thoại', col: 'phone', value: phone, caseInsensitive: false, ownerCol: 'name', ownerPrefix: 'khách hàng' },
    email ? { field: 'email', label: 'Email', col: 'email', value: email, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'khách hàng' } : null,
    tax_code ? { field: 'tax_code', label: 'Mã số thuế', col: 'tax_code', value: tax_code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'khách hàng' } : null
  ]);
  if (custConflicts.length) throw buildDuplicateConflictError('Khách hàng', custConflicts);

  const ins = await dbRun(
    `INSERT INTO customers (code, name, customer_type, tax_code, phone, email, address, region, credit_limit, receivable_debt, total_spent, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    [code, name, customer_type, tax_code, phone, email, address, region, credit_limit, is_active, localIsoNow()]
  );
  const item = stripCustomerSecret(await dbGet(`SELECT * FROM customers WHERE id = ?`, [ins.lastInsertRowid]));
  return sendJson(res, 201, { item, message: 'Đã thêm khách hàng mới.' });
}

export async function handleUpdateCustomer(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['CUSTOMERS', 'SALES'], 'cập nhật khách hàng');
  const id = parseIdParam(idParam, 'Mã khách hàng');
  const existing = await dbGet(`SELECT * FROM customers WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy khách hàng.');

  const body = await readJsonBody(req);
  const code = requireNonEmpty(body.code ?? existing.code, 'Mã khách hàng', 3).toUpperCase();
  const name = requireNonEmpty(body.name ?? existing.name, 'Tên khách hàng', 2);
  const customer_type = requireEnum(body.customer_type ?? existing.customer_type, ['RETAIL', 'VIP', 'B2B'], 'Phân hạng');
  const tax_code = cleanStr(body.tax_code ?? existing.tax_code, 50);
  const phone = requireNonEmpty(body.phone ?? existing.phone, 'Số điện thoại', 9).replace(/[\s.-]/g, '');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Số điện thoại không hợp lệ.');
  const email = cleanStr(body.email ?? existing.email, 150).toLowerCase();
  if (email && !isValidEmail(email)) throw new HttpError(400, 'Email không hợp lệ.');
  const address = cleanStr(body.address ?? existing.address, 300);
  const region = requireEnum(body.region ?? existing.region, ['Miền Bắc', 'Miền Trung', 'Miền Nam', 'Toàn Quốc'], 'Khu vực');
  const credit_limit = requireNumber(body.credit_limit ?? existing.credit_limit, 'Hạn mức công nợ', { min: 0 });
  const is_active = body.is_active === undefined ? Number(existing.is_active) : (Number(body.is_active) ? 1 : 0);

  const custUpdateConflicts = await collectDuplicateConflicts('customers', [
    { field: 'code', label: 'Mã khách hàng', col: 'code', value: code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'khách hàng' },
    { field: 'phone', label: 'Số điện thoại', col: 'phone', value: phone, caseInsensitive: false, ownerCol: 'name', ownerPrefix: 'khách hàng' },
    email ? { field: 'email', label: 'Email', col: 'email', value: email, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'khách hàng' } : null,
    tax_code ? { field: 'tax_code', label: 'Mã số thuế', col: 'tax_code', value: tax_code, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'khách hàng' } : null
  ], id);
  if (custUpdateConflicts.length) throw buildDuplicateConflictError('Khách hàng', custUpdateConflicts);

  await dbRun(
    `UPDATE customers SET code=?, name=?, customer_type=?, tax_code=?, phone=?, email=?, address=?, region=?, credit_limit=?, is_active=? WHERE id=?`,
    [code, name, customer_type, tax_code, phone, email, address, region, credit_limit, is_active, id]
  );
  const item = stripCustomerSecret(await dbGet(`SELECT * FROM customers WHERE id = ?`, [id]));
  return sendJson(res, 200, { item, message: 'Đã cập nhật thông tin khách hàng.' });
}

export async function handleDeleteCustomer(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['CUSTOMERS'], 'xóa khách hàng');
  const id = parseIdParam(idParam, 'Mã khách hàng');
  const existing = await dbGet(`SELECT id FROM customers WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy khách hàng.');

  const cnt = await dbGet(`SELECT COUNT(*) AS cnt FROM sales_invoices WHERE customer_id = ?`, [id]);
  if (Number(cnt?.cnt || 0) > 0) {
    throw new HttpError(409, 'Khách hàng đã có lịch sử hóa đơn mua hàng. Không thể xóa, hãy chuyển Ngừng hoạt động.');
  }
  await dbRun(`DELETE FROM customers WHERE id = ?`, [id]);
  return sendJson(res, 200, { deleted: true, id, message: 'Đã xóa khách hàng.' });
}

export async function handleGetProducts(req, res, url) {
  await requireAuth(req, { staffOnly: true });
  const [products, stocks] = await Promise.all([
    dbAll(
      `SELECT p.*, c.code AS category_code, c.name AS category_name,
              s.code AS supplier_code, s.name AS supplier_name
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       ORDER BY p.id DESC`
    ),
    dbAll(
      `SELECT ws.warehouse_id, ws.product_id, ws.bin_location, ws.qty_on_hand, ws.qty_reserved,
              w.code AS warehouse_code, w.name AS warehouse_name, w.region AS warehouse_region
       FROM warehouse_stocks ws
       JOIN warehouses w ON w.id = ws.warehouse_id
       ORDER BY ws.warehouse_id ASC`
    )
  ]);

  const stockByProd = new Map();
  for (const st of stocks) {
    if (!stockByProd.has(st.product_id)) stockByProd.set(st.product_id, []);
    stockByProd.get(st.product_id).push({
      warehouse_id: st.warehouse_id,
      warehouse_code: st.warehouse_code,
      warehouse_name: st.warehouse_name,
      warehouse_region: st.warehouse_region,
      bin_location: st.bin_location,
      qty_on_hand: Number(st.qty_on_hand || 0),
      qty_reserved: Number(st.qty_reserved || 0),
      qty_available: Number(st.qty_on_hand || 0) - Number(st.qty_reserved || 0)
    });
  }

  const q = normVi(url.searchParams.get('q') || '');
  const categoryId = url.searchParams.get('category_id');
  const supplierId = url.searchParams.get('supplier_id');
  const warehouseId = url.searchParams.get('warehouse_id') ? Number(url.searchParams.get('warehouse_id')) : null;
  const stockState = url.searchParams.get('stock_state') || '';
  const minPrice = url.searchParams.get('min_price') !== null && url.searchParams.get('min_price') !== '' ? Number(url.searchParams.get('min_price')) : null;
  const maxPrice = url.searchParams.get('max_price') !== null && url.searchParams.get('max_price') !== '' ? Number(url.searchParams.get('max_price')) : null;
  const active = url.searchParams.get('is_active');

  const items = products.map((p) => {
    const whList = stockByProd.get(p.id) || [];
    const total_on_hand = whList.reduce((acc, w) => acc + w.qty_on_hand, 0);
    const total_reserved = whList.reduce((acc, w) => acc + w.qty_reserved, 0);
    const total_available = total_on_hand - total_reserved;
    const whEntry = warehouseId ? whList.find((w) => w.warehouse_id === warehouseId) : null;
    const displayAvail = warehouseId ? (whEntry?.qty_available || 0) : total_available;
    return {
      ...p,
      cost_price: Number(p.cost_price || 0),
      retail_price: Number(p.retail_price || 0),
      wholesale_price: Number(p.wholesale_price || 0),
      warranty_months: Number(p.warranty_months || 0),
      min_reorder_level: Number(p.min_reorder_level || 0),
      track_serial: Number(p.track_serial || 0),
      is_active: Number(p.is_active || 0),
      total_on_hand,
      total_reserved,
      total_available,
      wh_qty_available: displayAvail,
      wh_bin_location: whEntry?.bin_location || (whList[0]?.bin_location || 'A01-R01-B01'),
      warehouse_stocks: whList
    };
  }).filter((p) => {
    if (categoryId && String(p.category_id) !== String(categoryId)) return false;
    if (supplierId && String(p.supplier_id || '') !== String(supplierId)) return false;
    if (active !== null && active !== '' && String(p.is_active) !== String(active)) return false;
    if (minPrice !== null && Number.isFinite(minPrice) && p.retail_price < minPrice) return false;
    if (maxPrice !== null && Number.isFinite(maxPrice) && p.retail_price > maxPrice) return false;
    if (stockState === 'out' && p.wh_qty_available > 0) return false;
    if (stockState === 'low' && !(p.wh_qty_available > 0 && p.wh_qty_available <= p.min_reorder_level)) return false;
    if (stockState === 'alert' && p.wh_qty_available > p.min_reorder_level) return false;
    if (stockState === 'ok' && p.wh_qty_available <= p.min_reorder_level) return false;
    if (q) {
      const hay = normVi(`${p.sku} ${p.name} ${p.category_name} ${p.sub_category} ${p.supplier_name || ''} ${p.specs_summary}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return sendJson(res, 200, { items, total: items.length });
}

export async function handleCreateProduct(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PRODUCTS'], 'thêm sản phẩm');
  const body = await readJsonBody(req);

  const sku = requireNonEmpty(body.sku || formatCode('SKU'), 'Mã SKU', 2).toUpperCase();
  const name = requireNonEmpty(body.name, 'Tên sản phẩm', 2);
  const category_id = requireNumber(body.category_id, 'Loại hàng', { min: 1, integer: true });
  const sub_category = cleanStr(body.sub_category, 150);
  const supplier_id = body.supplier_id ? requireNumber(body.supplier_id, 'Nhà cung cấp', { min: 1, integer: true }) : null;
  const unit = cleanStr(body.unit || 'Chiếc', 50);
  const cost_price = requireNumber(body.cost_price ?? 0, 'Giá vốn', { min: 0 });
  const retail_price = requireNumber(body.retail_price ?? 0, 'Giá bán lẻ', { min: 0 });
  const hasWholesale = body.wholesale_price !== undefined && body.wholesale_price !== '' && body.wholesale_price !== null;
  const wholesale_price = hasWholesale
    ? requireNumber(body.wholesale_price, 'Giá bán sỉ B2B', { min: 0 })
    : computeSafeDefaultWholesale(cost_price, retail_price);
  const warranty_months = requireNumber(body.warranty_months ?? 36, 'Bảo hành (tháng)', { min: 0, max: 120, integer: true });
  const min_reorder_level = requireNumber(body.min_reorder_level ?? 5, 'Mức tồn tối thiểu ROP', { min: 0, max: 10000, integer: true });
  const track_serial = Number(body.track_serial) ? 1 : 0;
  const specs_summary = cleanStr(body.specs_summary, 2000);
  const image_url = cleanStr(body.image_url, 500);
  const is_active = body.is_active === 0 || body.is_active === '0' || body.is_active === false ? 0 : 1;
  const initial_warehouse_id = body.initial_warehouse_id ? requireNumber(body.initial_warehouse_id, 'Kho khởi tạo', { min: 1, integer: true }) : 1;
  const initial_qty = requireNumber(body.initial_qty ?? 0, 'Tồn kho ban đầu', { min: 0, max: 100000, integer: true });
  const bin_location = cleanStr(body.bin_location || 'A01-R01-B01', 50);

  const cat = await dbGet(`SELECT id FROM categories WHERE id = ?`, [category_id]);
  if (!cat) throw new HttpError(400, 'Loại hàng không tồn tại.');

  const prodConflicts = await collectDuplicateConflicts('products', [
    { field: 'sku', label: 'Mã sản phẩm (SKU)', col: 'sku', value: sku, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'sản phẩm' },
    { field: 'name', label: 'Tên sản phẩm', col: 'name', value: name, caseInsensitive: true, ownerCol: 'sku', ownerPrefix: 'mã SKU' }
  ]);
  if (prodConflicts.length) throw buildDuplicateConflictError('Sản phẩm', prodConflicts);

  validateProductPricing({ cost_price, retail_price, wholesale_price });

  const productId = await dbTransaction(async (tx) => {
    const now = localIsoNow();
    const ins = await tx.run(
      `INSERT INTO products (sku, name, category_id, sub_category, supplier_id, unit, cost_price, retail_price, wholesale_price, warranty_months, min_reorder_level, track_serial, specs_summary, image_url, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [sku, name, category_id, sub_category, supplier_id, unit, cost_price, retail_price, wholesale_price, warranty_months, min_reorder_level, track_serial, specs_summary, image_url, is_active, now]
    );
    const pid = ins.lastInsertRowid;
    const warehouses = await tx.all(`SELECT id FROM warehouses ORDER BY id ASC`);
    for (const w of warehouses) {
      const qty = w.id === initial_warehouse_id ? initial_qty : 0;
      await tx.run(
        `INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved, updated_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
        [w.id, pid, bin_location, qty, now]
      );
    }
    if (initial_qty > 0) {
      await tx.run(
        `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, note, created_by, created_at)
         VALUES (?, ?, 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?)`,
        [initial_warehouse_id, pid, `INIT-${sku}`, initial_qty, initial_qty, cost_price, 'Khởi tạo tồn kho ban đầu khi tạo sản phẩm', me.id, now]
      );
    }
    return pid;
  });

  const item = await dbGet(`SELECT * FROM products WHERE id = ?`, [productId]);
  return sendJson(res, 201, { item, message: 'Đã thêm sản phẩm mới vào danh mục 5 kho.' });
}

export async function handleUpdateProduct(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PRODUCTS'], 'cập nhật sản phẩm');
  const id = parseIdParam(idParam, 'Mã sản phẩm');
  const existing = await dbGet(`SELECT * FROM products WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy sản phẩm.');

  const body = await readJsonBody(req);
  const sku = requireNonEmpty(body.sku ?? existing.sku, 'Mã SKU', 2).toUpperCase();
  const name = requireNonEmpty(body.name ?? existing.name, 'Tên sản phẩm', 2);
  const category_id = requireNumber(body.category_id ?? existing.category_id, 'Loại hàng', { min: 1, integer: true });
  const sub_category = cleanStr(body.sub_category ?? existing.sub_category, 150);
  const rawSupId = body.supplier_id !== undefined ? body.supplier_id : existing.supplier_id;
  const supplier_id = rawSupId === '' || rawSupId === null || rawSupId === undefined
    ? null
    : requireNumber(rawSupId, 'Nhà cung cấp', { min: 1, integer: true });
  const unit = cleanStr(body.unit ?? existing.unit, 50);
  const cost_price = requireNumber(body.cost_price ?? existing.cost_price, 'Giá vốn', { min: 0 });
  const retail_price = requireNumber(body.retail_price ?? existing.retail_price, 'Giá bán lẻ', { min: 0 });
  const wholesale_price = requireNumber(body.wholesale_price ?? existing.wholesale_price, 'Giá bán sỉ B2B', { min: 0 });
  const warranty_months = requireNumber(body.warranty_months ?? existing.warranty_months, 'Bảo hành', { min: 0, max: 120, integer: true });
  const min_reorder_level = requireNumber(body.min_reorder_level ?? existing.min_reorder_level, 'Mức ROP', { min: 0, max: 10000, integer: true });
  const track_serial = body.track_serial === undefined ? Number(existing.track_serial) : (Number(body.track_serial) ? 1 : 0);
  const specs_summary = cleanStr(body.specs_summary ?? existing.specs_summary, 2000);
  const image_url = cleanStr(body.image_url ?? existing.image_url, 500);
  const is_active = body.is_active === undefined ? Number(existing.is_active) : (Number(body.is_active) ? 1 : 0);

  const prodUpdateConflicts = await collectDuplicateConflicts('products', [
    { field: 'sku', label: 'Mã sản phẩm (SKU)', col: 'sku', value: sku, caseInsensitive: true, ownerCol: 'name', ownerPrefix: 'sản phẩm' },
    { field: 'name', label: 'Tên sản phẩm', col: 'name', value: name, caseInsensitive: true, ownerCol: 'sku', ownerPrefix: 'mã SKU' }
  ], id);
  if (prodUpdateConflicts.length) throw buildDuplicateConflictError('Sản phẩm', prodUpdateConflicts);

  validateProductPricing({ cost_price, retail_price, wholesale_price });

  await dbRun(
    `UPDATE products SET sku=?, name=?, category_id=?, sub_category=?, supplier_id=?, unit=?, cost_price=?, retail_price=?, wholesale_price=?, warranty_months=?, min_reorder_level=?, track_serial=?, specs_summary=?, image_url=?, is_active=? WHERE id=?`,
    [sku, name, category_id, sub_category, supplier_id, unit, cost_price, retail_price, wholesale_price, warranty_months, min_reorder_level, track_serial, specs_summary, image_url, is_active, id]
  );
  const item = await dbGet(`SELECT * FROM products WHERE id = ?`, [id]);
  return sendJson(res, 200, { item, message: 'Đã cập nhật sản phẩm.' });
}

export async function handleDeleteProduct(req, res, idParam) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PRODUCTS'], 'xóa sản phẩm');
  const id = parseIdParam(idParam, 'Mã sản phẩm');
  const existing = await dbGet(`SELECT id FROM products WHERE id = ?`, [id]);
  if (!existing) throw new HttpError(404, 'Không tìm thấy sản phẩm.');

  const refs = await dbGet(
    `SELECT (SELECT COUNT(*) FROM purchase_receipt_items WHERE product_id = ?)
          + (SELECT COUNT(*) FROM sales_invoice_items WHERE product_id = ?)
          + (SELECT COUNT(*) FROM stock_transfer_items WHERE product_id = ?) AS cnt`,
    [id, id, id]
  );
  if (Number(refs?.cnt || 0) > 0) {
    throw new HttpError(409, 'Sản phẩm đã phát sinh giao dịch nhập/xuất/điều chuyển. Hãy chuyển trạng thái Ngừng kinh doanh thay vì xóa.');
  }

  await dbTransaction(async (tx) => {
    await tx.run(`DELETE FROM inventory_ledger WHERE product_id = ?`, [id]);
    await tx.run(`DELETE FROM warehouse_stocks WHERE product_id = ?`, [id]);
    await tx.run(`DELETE FROM products WHERE id = ?`, [id]);
  });
  return sendJson(res, 200, { deleted: true, id, message: 'Đã xóa sản phẩm.' });
}

export async function handleUploadImage(req, res) {
  const me = await requireAuth(req, { staffOnly: true });
  requirePermission(me, ['PRODUCTS'], 'tải ảnh sản phẩm');
  const body = await readJsonBody(req, 8 * 1024 * 1024);
  const dataUrl = requireNonEmpty(body.dataUrl, 'Dữ liệu ảnh', 20);
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
  if (!match) {
    throw new HttpError(400, 'Chỉ hỗ trợ ảnh PNG, JPG, WEBP hoặc GIF dạng Base64.');
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) {
    throw new HttpError(413, 'Kích thước ảnh vượt quá 5MB.');
  }
  const baseName = cleanStr(body.filename || 'product', 60)
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 40) || 'product';
  const fileName = `${Date.now()}-${baseName}.${ext}`;
  fs.mkdirSync(CONFIG.UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(CONFIG.UPLOAD_DIR, fileName), buf);
  return sendJson(res, 201, { url: `./assets/images/uploads/${fileName}`, message: 'Tải ảnh thành công.' });
}
