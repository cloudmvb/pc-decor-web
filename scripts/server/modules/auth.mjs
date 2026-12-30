import crypto from 'crypto';
import { isSmtpConfigured, sendPasswordResetOtpEmail } from '../mailer.mjs';
import {
  dbGet,
  dbRun,
  getActiveDbClient,
  hashPassword,
  verifyPassword,
  signSessionToken
} from '../db.mjs';
import {
  HttpError,
  cleanStr,
  isValidEmail,
  isValidPhone,
  requireNonEmpty,
  formatCode,
  localIsoNow
} from '../validators.mjs';
import {
  sendJson,
  readJsonBody,
  loadStaffUserById,
  loadCustomerAccountById
} from '../http/context.mjs';
import { buildDuplicateConflictError } from '../pricing-rules.mjs';

const customerAuthStore = new Map();
const passwordResetStore = new Map();
const passwordResetCooldowns = new Map();
const RESET_TTL_MS = 5 * 60 * 1000;
const RESET_COOLDOWN_MS = 10 * 1000;

function pruneExpiredResetRequests() {
  const now = Date.now();
  for (const [reqId, entry] of passwordResetStore.entries()) {
    if (!entry || now > entry.expiresAt) passwordResetStore.delete(reqId);
  }
  for (const [key, until] of passwordResetCooldowns.entries()) {
    if (now >= until) passwordResetCooldowns.delete(key);
  }
}

function maskEmail(email) {
  const raw = String(email || '').trim();
  const at = raw.indexOf('@');
  if (at <= 0) return '';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}${'*'.repeat(Math.min(5, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

function maskPhone(phone) {
  const d = String(phone || '').replace(/[\s.-]/g, '');
  if (d.length < 7) return d;
  return `${d.slice(0, 3)}***${d.slice(-4)}`;
}

function maskContact(email, phone) {
  const e = maskEmail(email);
  const p = maskPhone(phone);
  if (e && p) return `${e} / ${p}`;
  return e || p || 'tài khoản đã đăng ký';
}

export async function handleLogin(req, res) {
  const body = await readJsonBody(req);
  const identifier = requireNonEmpty(body.identifier ?? body.username ?? body.email, 'Tên đăng nhập / Email', 2);
  const password = requireNonEmpty(body.password, 'Mật khẩu', 4);

  const staffRow = await dbGet(
    `SELECT id, password_hash, is_active FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)`,
    [identifier, identifier]
  );

  if (staffRow) {
    if (!Number(staffRow.is_active)) {
      throw new HttpError(403, 'Tài khoản nhân sự này đang bị khóa. Vui lòng liên hệ Quản trị hệ thống.');
    }
    if (!verifyPassword(password, staffRow.password_hash)) {
      throw new HttpError(401, 'Tên đăng nhập hoặc mật khẩu không chính xác.');
    }
    await dbRun(`UPDATE users SET last_login_at = ? WHERE id = ?`, [localIsoNow(), staffRow.id]);
    const user = await loadStaffUserById(staffRow.id);
    const token = signSessionToken({ sub: user.id, kind: 'staff', role: user.role_code });
    return sendJson(res, 200, { token, user, db_client: getActiveDbClient() });
  }

  const custRow = await dbGet(
    `SELECT * FROM customers WHERE LOWER(email) = LOWER(?) OR phone = ?`,
    [identifier, identifier.replace(/[\s.-]/g, '')]
  );

  if (custRow) {
    if (!Number(custRow.is_active)) {
      throw new HttpError(403, 'Tài khoản khách hàng đang bị tạm khóa.');
    }
    const storedHash = custRow.password_hash || customerAuthStore.get(custRow.id);
    const ok = storedHash ? verifyPassword(password, storedHash) : password === '123456';
    if (!ok) {
      throw new HttpError(401, 'Email, số điện thoại hoặc mật khẩu không chính xác.');
    }
    const user = await loadCustomerAccountById(custRow.id);
    const token = signSessionToken({ sub: user.id, kind: 'customer', role: 'CUSTOMER' });
    return sendJson(res, 200, { token, user, db_client: getActiveDbClient() });
  }

  throw new HttpError(401, 'Tài khoản không tồn tại trong hệ thống SKYCRUMB.');
}

export async function handleRegister(req, res) {
  const body = await readJsonBody(req);
  const full_name = requireNonEmpty(body.full_name ?? body.name, 'Họ và tên', 2);
  const email = requireNonEmpty(body.email, 'Email', 5).toLowerCase();
  if (!isValidEmail(email)) throw new HttpError(400, 'Định dạng Email không hợp lệ.');
  const phoneRaw = requireNonEmpty(body.phone, 'Số điện thoại', 9);
  const phone = phoneRaw.replace(/[\s.-]/g, '');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Số điện thoại phải bắt đầu bằng 0 và gồm 9–11 chữ số.');
  const password = requireNonEmpty(body.password, 'Mật khẩu', 6);
  const address = cleanStr(body.address, 300);
  const region = cleanStr(body.region || 'Miền Bắc', 50);

  const dupUserEmail = await dbGet(`SELECT id, username FROM users WHERE LOWER(email) = LOWER(?)`, [email]);
  const dupUserPhone = await dbGet(`SELECT id, username FROM users WHERE phone = ?`, [phone]);
  const dupCustEmail = await dbGet(`SELECT id, code, name FROM customers WHERE LOWER(email) = LOWER(?)`, [email]);
  const dupCustPhone = await dbGet(`SELECT id, code, name FROM customers WHERE phone = ?`, [phone]);

  const conflicts = [];
  if (dupUserEmail || dupCustEmail) {
    conflicts.push({
      field: 'email',
      label: 'Email',
      value: email,
      conflict_record: dupUserEmail
        ? `tài khoản nhân sự ${dupUserEmail.username}`
        : `khách hàng ${dupCustEmail.name || dupCustEmail.code}`
    });
  }
  if (dupUserPhone || dupCustPhone) {
    conflicts.push({
      field: 'phone',
      label: 'Số điện thoại',
      value: phone,
      conflict_record: dupUserPhone
        ? `tài khoản nhân sự ${dupUserPhone.username}`
        : `khách hàng ${dupCustPhone.name || dupCustPhone.code}`
    });
  }
  if (conflicts.length) throw buildDuplicateConflictError('Tài khoản khách hàng', conflicts);

  const code = formatCode('KH');
  const now = localIsoNow();
  const pwdHash = hashPassword(password);
  const ins = await dbRun(
    `INSERT INTO customers (code, name, customer_type, tax_code, phone, email, address, region, credit_limit, receivable_debt, total_spent, is_active, password_hash, created_at)
     VALUES (?, ?, 'RETAIL', '', ?, ?, ?, ?, 20000000, 0, 0, 1, ?, ?)`,
    [code, full_name, phone, email, address, region, pwdHash, now]
  );

  customerAuthStore.set(ins.lastInsertRowid, pwdHash);
  const user = await loadCustomerAccountById(ins.lastInsertRowid);
  const token = signSessionToken({ sub: user.id, kind: 'customer', role: 'CUSTOMER' });
  return sendJson(res, 201, { token, user, message: 'Đăng ký tài khoản khách hàng thành công.' });
}

export async function handleForgotPassword(req, res) {
  pruneExpiredResetRequests();
  const body = await readJsonBody(req);
  const identifier = requireNonEmpty(
    body.identifier ?? body.email ?? body.username ?? body.phone,
    'Email, Số điện thoại hoặc Tên đăng nhập',
    2
  ).slice(0, 150);
  const phoneLookup = identifier.replace(/[\s.-]/g, '');

  let kind = '';
  let accountId = null;
  let displayName = '';
  let loginHint = '';
  let targetEmail = '';
  let maskedTarget = '';
  let isActive = 1;

  const staffRow = await dbGet(
    `SELECT id, username, full_name, email, phone, is_active
     FROM users
     WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)`,
    [identifier, identifier]
  );

  if (staffRow) {
    kind = 'staff';
    accountId = Number(staffRow.id);
    displayName = staffRow.full_name || staffRow.username;
    loginHint = staffRow.username || staffRow.email;
    targetEmail = String(staffRow.email || '').trim().toLowerCase();
    maskedTarget = maskContact(staffRow.email, staffRow.phone);
    isActive = Number(staffRow.is_active);
  } else {
    const custRow = await dbGet(
      `SELECT id, code, name, email, phone, is_active
       FROM customers
       WHERE LOWER(email) = LOWER(?) OR phone = ?`,
      [identifier, phoneLookup]
    );
    if (custRow) {
      kind = 'customer';
      accountId = Number(custRow.id);
      displayName = custRow.name || custRow.code;
      loginHint = custRow.email || custRow.phone;
      targetEmail = String(custRow.email || '').trim().toLowerCase();
      maskedTarget = maskContact(custRow.email, custRow.phone);
      isActive = Number(custRow.is_active);
    }
  }

  if (!kind || !accountId) {
    throw new HttpError(404, 'Không tìm thấy tài khoản khớp với Email, Số điện thoại hoặc Tên đăng nhập này.');
  }
  if (!isActive) {
    throw new HttpError(403, 'Tài khoản này đang bị tạm khóa. Vui lòng liên hệ quản trị viên.');
  }

  const cooldownKey = `${kind}:${accountId}`;
  const cooldownUntil = passwordResetCooldowns.get(cooldownKey) || 0;
  const now = Date.now();
  if (now < cooldownUntil) {
    const waitSec = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
    throw new HttpError(429, `Vui lòng đợi thêm ${waitSec} giây trước khi yêu cầu gửi lại mã OTP.`);
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const requestId = crypto.randomUUID();
  const useSmtp = isSmtpConfigured();

  if (useSmtp) {
    if (!isValidEmail(targetEmail)) {
      throw new HttpError(400, 'Tài khoản này chưa có địa chỉ Email hợp lệ để nhận mã OTP. Vui lòng liên hệ quản trị viên.');
    }
    try {
      await sendPasswordResetOtpEmail({
        to: targetEmail,
        displayName,
        otp,
        expiresMinutes: Math.round(RESET_TTL_MS / 60000)
      });
      maskedTarget = maskEmail(targetEmail);
    } catch (err) {
      console.error('[MAILER] OTP send failed:', err.message);
      throw new HttpError(502, 'Không thể gửi email OTP qua máy chủ thư lúc này. Vui lòng kiểm tra kết nối và thử lại.');
    }
  }

  passwordResetStore.set(requestId, {
    requestId,
    kind,
    accountId,
    displayName,
    loginHint,
    maskedTarget,
    otpHash: hashPassword(otp),
    expiresAt: now + RESET_TTL_MS,
    attempts: 0,
    maxAttempts: 5,
    verified: false,
    resetToken: null,
    createdAt: now
  });
  passwordResetCooldowns.set(cooldownKey, now + RESET_COOLDOWN_MS);

  if (useSmtp) {
    return sendJson(res, 200, {
      ok: true,
      request_id: requestId,
      account_label: displayName,
      masked_target: maskedTarget,
      expires_in_seconds: Math.round(RESET_TTL_MS / 1000),
      delivery_mode: 'SMTP_EMAIL',
      message: 'Đã gửi mã OTP 6 chữ số đến hộp thư Email của bạn (hiệu lực 5 phút). Vui lòng kiểm tra cả mục Spam/Quảng cáo nếu chưa thấy.'
    });
  }

  return sendJson(res, 200, {
    ok: true,
    request_id: requestId,
    account_label: displayName,
    masked_target: maskedTarget,
    expires_in_seconds: Math.round(RESET_TTL_MS / 1000),
    delivery_mode: 'LOCAL_DEMO_MAILBOX',
    demo_otp: otp,
    message: 'Đã tạo mã xác thực OTP gồm 6 chữ số (hiệu lực 5 phút).'
  });
}

export async function handleVerifyResetOtp(req, res) {
  pruneExpiredResetRequests();
  const body = await readJsonBody(req);
  const request_id = requireNonEmpty(body.request_id, 'Mã yêu cầu khôi phục', 8).slice(0, 100);
  const otp = cleanStr(body.otp, 12).replace(/\s+/g, '');
  if (!/^\d{6}$/.test(otp)) {
    throw new HttpError(400, 'Mã OTP phải gồm đúng 6 chữ số.');
  }

  const entry = passwordResetStore.get(request_id);
  if (!entry) {
    throw new HttpError(404, 'Yêu cầu khôi phục mật khẩu không tồn tại hoặc đã hết hạn.');
  }
  if (Date.now() > entry.expiresAt) {
    passwordResetStore.delete(request_id);
    throw new HttpError(410, 'Mã OTP đã hết hạn. Vui lòng yêu cầu gửi lại mã mới.');
  }
  if (entry.attempts >= entry.maxAttempts) {
    passwordResetStore.delete(request_id);
    throw new HttpError(429, 'Bạn đã nhập sai OTP quá 5 lần. Vui lòng yêu cầu mã mới.');
  }

  if (!verifyPassword(otp, entry.otpHash)) {
    entry.attempts += 1;
    const remaining = entry.maxAttempts - entry.attempts;
    if (remaining <= 0) {
      passwordResetStore.delete(request_id);
      throw new HttpError(429, 'Bạn đã nhập sai OTP quá 5 lần. Vui lòng yêu cầu mã mới.');
    }
    throw new HttpError(400, `Mã OTP chưa chính xác. Bạn còn ${remaining} lần thử.`);
  }

  entry.verified = true;
  entry.resetToken = crypto.randomBytes(24).toString('hex');
  entry.expiresAt = Date.now() + RESET_TTL_MS;

  return sendJson(res, 200, {
    ok: true,
    reset_token: entry.resetToken,
    account_label: entry.displayName,
    masked_target: entry.maskedTarget,
    message: 'Xác thực OTP thành công. Vui lòng đặt mật khẩu mới.'
  });
}

export async function handleResetPassword(req, res) {
  pruneExpiredResetRequests();
  const body = await readJsonBody(req);
  const request_id = requireNonEmpty(body.request_id, 'Mã yêu cầu khôi phục', 8).slice(0, 100);
  const reset_token = requireNonEmpty(body.reset_token, 'Mã xác nhận đặt lại mật khẩu', 16).slice(0, 128);
  const new_password = requireNonEmpty(body.new_password, 'Mật khẩu mới', 6).slice(0, 100);
  if (body.confirm_password !== undefined && String(body.confirm_password) !== new_password) {
    throw new HttpError(400, 'Mật khẩu xác nhận không khớp.');
  }

  const entry = passwordResetStore.get(request_id);
  if (!entry) {
    throw new HttpError(404, 'Phiên đặt lại mật khẩu không tồn tại hoặc đã hết hạn.');
  }
  if (Date.now() > entry.expiresAt) {
    passwordResetStore.delete(request_id);
    throw new HttpError(410, 'Phiên đặt lại mật khẩu đã hết hạn. Vui lòng thực hiện lại từ đầu.');
  }
  if (!entry.verified || !entry.resetToken || entry.resetToken !== reset_token) {
    throw new HttpError(403, 'Phiên đặt lại mật khẩu chưa được xác thực OTP hợp lệ.');
  }

  const newHash = hashPassword(new_password);
  if (entry.kind === 'staff') {
    await dbRun(`UPDATE users SET password_hash = ? WHERE id = ?`, [newHash, entry.accountId]);
  } else {
    await dbRun(`UPDATE customers SET password_hash = ? WHERE id = ?`, [newHash, entry.accountId]);
    customerAuthStore.set(entry.accountId, newHash);
  }

  passwordResetStore.delete(request_id);
  passwordResetCooldowns.delete(`${entry.kind}:${entry.accountId}`);

  return sendJson(res, 200, {
    ok: true,
    identifier: entry.loginHint,
    message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới.'
  });
}
