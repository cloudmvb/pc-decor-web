import { HttpError } from '../validators.mjs';

/**
 * Maps positional `?` placeholders to T-SQL `@p0, @p1...` named parameters.
 */
export function convertPlaceholdersToMssql(sql, params = []) {
  let idx = 0;
  const mappedSql = sql.replace(/\?/g, () => `@p${idx++}`);
  return { mappedSql, count: idx, params };
}

/**
 * Formats a Date instance into local YYYY-MM-DD HH:MM:SS string for uniform API responses.
 */
export function formatDateValue(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Normalizes Date objects in SQL Server result records to ISO-like local date strings.
 */
export function normalizeMssqlRow(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Date ? formatDateValue(v) : v;
  }
  return out;
}

const UNIQUE_FIELD_META = {
  'products.sku': { field: 'sku', label: 'Mã sản phẩm (SKU)', tableLabel: 'Sản phẩm' },
  'categories.code': { field: 'code', label: 'Mã loại hàng', tableLabel: 'Loại hàng' },
  'categories.name': { field: 'name', label: 'Tên loại hàng', tableLabel: 'Loại hàng' },
  'users.username': { field: 'username', label: 'Tên đăng nhập', tableLabel: 'Người dùng' },
  'users.email': { field: 'email', label: 'Email', tableLabel: 'Người dùng' },
  'customers.code': { field: 'code', label: 'Mã khách hàng', tableLabel: 'Khách hàng' },
  'customers.phone': { field: 'phone', label: 'Số điện thoại', tableLabel: 'Khách hàng' },
  'suppliers.code': { field: 'code', label: 'Mã nhà cung cấp', tableLabel: 'Nhà cung cấp' },
  'warehouses.code': { field: 'code', label: 'Mã kho', tableLabel: 'Kho hàng' },
  'roles.code': { field: 'code', label: 'Mã vai trò', tableLabel: 'Vai trò' },
  'purchase_receipts.receipt_code': { field: 'receipt_code', label: 'Mã phiếu nhập', tableLabel: 'Phiếu nhập hàng' },
  'sales_invoices.invoice_code': { field: 'invoice_code', label: 'Mã hóa đơn', tableLabel: 'Hóa đơn bán hàng' },
  'stock_transfers.transfer_code': { field: 'transfer_code', label: 'Mã phiếu điều chuyển', tableLabel: 'Phiếu điều chuyển' },
  'payment_transactions.payment_code': { field: 'payment_code', label: 'Mã chứng từ thu chi', tableLabel: 'Sổ quỹ thu chi' },
  'payment_transactions.external_ref': { field: 'external_ref', label: 'Mã tham chiếu giao dịch (SePay)', tableLabel: 'Sổ quỹ thu chi' },
  'uq_pt_external_ref': { field: 'external_ref', label: 'Mã tham chiếu giao dịch (SePay)', tableLabel: 'Sổ quỹ thu chi' }
};

const TABLE_UNIQUE_HINTS = {
  products: ['Mã sản phẩm (SKU)'],
  categories: ['Mã loại hàng', 'Tên loại hàng'],
  users: ['Tên đăng nhập', 'Email'],
  customers: ['Mã khách hàng', 'Số điện thoại'],
  suppliers: ['Mã nhà cung cấp'],
  warehouses: ['Mã kho'],
  roles: ['Mã vai trò'],
  purchase_receipts: ['Mã phiếu nhập'],
  sales_invoices: ['Mã hóa đơn'],
  stock_transfers: ['Mã phiếu điều chuyển'],
  payment_transactions: ['Mã chứng từ thu chi', 'Mã tham chiếu giao dịch']
};

function inferMssqlDuplicateMeta(msg) {
  const idxMatch = msg.match(/unique index\s+['"]?([a-zA-Z0-9_]+)['"]?/i);
  const idxName = idxMatch ? idxMatch[1].toLowerCase() : '';
  const tblMatch = msg.match(/object\s+['"](?:dbo\.)?([a-zA-Z0-9_]+)['"]/i);
  const tableName = tblMatch ? tblMatch[1].toLowerCase() : '';
  const valMatch = msg.match(/duplicate key value is\s*\(([^)]+)\)/i);
  const dupValue = valMatch ? valMatch[1].trim() : '';

  if (idxName && UNIQUE_FIELD_META[idxName]) {
    return { ...UNIQUE_FIELD_META[idxName], dupValue, tableName };
  }

  const singleTableMeta = Object.entries(UNIQUE_FIELD_META).filter(([k]) => k.startsWith(`${tableName}.`));
  if (singleTableMeta.length === 1) {
    return { ...singleTableMeta[0][1], dupValue, tableName };
  }

  if (tableName && dupValue) {
    if (dupValue.includes('@')) {
      return { field: 'email', label: 'Email', tableLabel: tableName, dupValue, tableName };
    }
    const compactPhone = dupValue.replace(/[\s.-]/g, '');
    if (/^(0|\+84)\d{8,10}$/.test(compactPhone)) {
      return { field: 'phone', label: 'Số điện thoại', tableLabel: tableName, dupValue, tableName };
    }
    if (tableName === 'payment_transactions') {
      if (/^(PT|PC)-/i.test(dupValue)) {
        return { field: 'payment_code', label: 'Mã chứng từ thu chi', tableLabel: 'Sổ quỹ thu chi', dupValue, tableName };
      }
      return { field: 'external_ref', label: 'Mã tham chiếu giao dịch', tableLabel: 'Sổ quỹ thu chi', dupValue, tableName };
    }
    if (tableName === 'users') {
      return { field: 'username', label: 'Tên đăng nhập', tableLabel: 'Người dùng', dupValue, tableName };
    }
    if (tableName === 'customers') {
      return { field: 'code', label: 'Mã khách hàng', tableLabel: 'Khách hàng', dupValue, tableName };
    }
  }

  return {
    field: null,
    label: tableName && TABLE_UNIQUE_HINTS[tableName] ? TABLE_UNIQUE_HINTS[tableName].join(' hoặc ') : null,
    tableLabel: tableName,
    dupValue,
    tableName
  };
}

/**
 * Translates SQLite engine errors into domain HTTP conflicts (409), bad requests (400), or 500.
 */
export function normalizeSqliteError(err) {
  if (err instanceof HttpError) return err;
  const msg = String(err?.message || err || '');
  if (/UNIQUE constraint failed/i.test(msg)) {
    const col = msg.split(':').pop()?.trim() || 'dữ liệu';
    const meta = UNIQUE_FIELD_META[col.toLowerCase()];
    const factorLabel = meta ? meta.label : col;
    return new HttpError(
      409,
      `Dữ liệu bị trùng lặp ở yếu tố ${factorLabel} (${col}). Vui lòng kiểm tra và nhập giá trị khác.`,
      {
        code: 'DUPLICATE_DATA',
        duplicate_fields: [{ field: meta?.field || col.split('.').pop() || col, label: factorLabel, column: col }]
      }
    );
  }
  if (/FOREIGN KEY constraint failed/i.test(msg)) {
    return new HttpError(409, 'Không thể thực hiện vì bản ghi đang được liên kết dữ liệu (ràng buộc khóa ngoại).');
  }
  if (/CHECK constraint failed/i.test(msg)) {
    return new HttpError(400, `Dữ liệu vi phạm ràng buộc kiểm tra của CSDL (${msg}).`);
  }
  return new HttpError(500, `Lỗi CSDL SQLite: ${msg}`);
}

/**
 * Translates SQL Server error numbers (2627/2601 unique, 547 FK/CHECK) into uniform HttpError.
 */
export function normalizeMssqlError(err) {
  if (err instanceof HttpError) return err;
  const code = Number(err?.number || err?.originalError?.info?.number || 0);
  const msg = String(err?.message || err || '');
  if (code === 2627 || code === 2601 || /Violation of UNIQUE KEY|duplicate key/i.test(msg)) {
    const info = inferMssqlDuplicateMeta(msg);
    const valSuffix = info.dupValue ? ` (giá trị bị trùng: "${info.dupValue}")` : '';
    const text = info.label
      ? `Dữ liệu bị trùng lặp ở yếu tố ${info.label}${valSuffix}. Vui lòng nhập giá trị khác.`
      : `Dữ liệu bị trùng lặp${valSuffix} (mã, tên đăng nhập, email hoặc số điện thoại đã tồn tại trong SQL Server).`;
    return new HttpError(409, text, {
      code: 'DUPLICATE_DATA',
      duplicate_fields: info.field
        ? [{ field: info.field, label: info.label, value: info.dupValue || '' }]
        : []
    });
  }
  if (code === 547) {
    if (/REFERENCE constraint|FOREIGN KEY/i.test(msg)) {
      return new HttpError(409, 'Không thể thực hiện vì bản ghi đang được liên kết dữ liệu (ràng buộc khóa ngoại SQL Server).');
    }
    return new HttpError(400, `Dữ liệu vi phạm ràng buộc kiểm tra CHECK trong SQL Server (${msg}).`);
  }
  return new HttpError(500, `Lỗi SQL Server: ${msg}`);
}
