import nodemailer from 'nodemailer';
import { CONFIG } from './env.mjs';

let cachedTransporter = null;

function escHtml(val) {
  return String(val ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

export function isSmtpConfigured() {
  return Boolean(CONFIG.SMTP.host && CONFIG.SMTP.user && CONFIG.SMTP.pass);
}

export function getMailerTransporter() {
  if (!isSmtpConfigured()) return null;
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: CONFIG.SMTP.host,
      port: CONFIG.SMTP.port,
      secure: CONFIG.SMTP.secure,
      auth: {
        user: CONFIG.SMTP.user,
        pass: CONFIG.SMTP.pass
      }
    });
  }
  return cachedTransporter;
}

export async function verifySmtpConnection() {
  const transporter = getMailerTransporter();
  if (!transporter) {
    return { configured: false, ok: false };
  }
  await transporter.verify();
  return { configured: true, ok: true, user: CONFIG.SMTP.user, host: CONFIG.SMTP.host, port: CONFIG.SMTP.port };
}

export async function sendPasswordResetOtpEmail({ to, displayName, otp, expiresMinutes = 5 }) {
  const transporter = getMailerTransporter();
  if (!transporter) {
    throw new Error('Máy chủ gửi Email SMTP chưa được cấu hình.');
  }

  const safeName = escHtml(displayName || 'Quý khách');
  const safeOtp = escHtml(otp);
  const ttl = Number(expiresMinutes || 5);
  const from = CONFIG.SMTP.from || `SKYCRUMB Studio <${CONFIG.SMTP.user}>`;

  const text = [
    `Xin chào ${displayName || 'Quý khách'},`,
    '',
    `Mã xác thực OTP để đặt lại mật khẩu tài khoản SKYCRUMB Studio của bạn là: ${otp}`,
    `Mã có hiệu lực trong ${ttl} phút và chỉ sử dụng 1 lần.`,
    '',
    'Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email này và không chia sẻ mã cho bất kỳ ai.',
    'SKYCRUMB Studio'
  ].join('\n');

  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:540px;margin:0 auto;padding:24px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:12px;color:#071a33;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.12em;color:#0284c7;text-transform:uppercase;margin-bottom:6px;">SKYCRUMB STUDIO // BẢO MẬT TÀI KHOẢN</div>
      <h2 style="margin:0 0 12px;font-size:20px;color:#071a33;">Mã OTP đặt lại mật khẩu</h2>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#355070;">Xin chào <strong>${safeName}</strong>, bạn vừa yêu cầu khôi phục mật khẩu cho tài khoản SKYCRUMB Studio. Vui lòng nhập mã OTP bên dưới để tiếp tục:</p>
      <div style="margin:18px 0;padding:18px;text-align:center;background:#ffffff;border:1px dashed #0284c7;border-radius:10px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#64748b;margin-bottom:6px;">MÃ XÁC THỰC 6 CHỮ SỐ</div>
        <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#0284c7;">${safeOtp}</div>
      </div>
      <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#355070;">Mã có hiệu lực trong <strong>${ttl} phút</strong> (tối đa 5 lần nhập). Tuyệt đối không chia sẻ mã OTP này cho bất kỳ ai.</p>
      <p style="margin:0;font-size:12px;color:#64748b;">Nếu bạn không gửi yêu cầu này, bạn có thể yên tâm bỏ qua email này.</p>
    </div>
  `;

  return await transporter.sendMail({
    from,
    to,
    subject: `[SKYCRUMB Studio] Mã xác thực OTP đặt lại mật khẩu: ${otp}`,
    text,
    html
  });
}
