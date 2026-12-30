import crypto from 'crypto';
import { CONFIG } from './env.mjs';

const DEFAULT_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Hashes a plaintext password using per-user random salt and scrypt.
 */
export function hashPassword(plain) {
  const salt = crypto.randomBytes(12).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 32).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash or legacy literal.
 */
export function verifyPassword(plain, stored) {
  const raw = String(stored || '');
  if (raw.startsWith('scrypt:')) {
    const parts = raw.split(':');
    if (parts.length !== 3) return false;
    try {
      const derived = crypto.scryptSync(String(plain), parts[1], 32);
      const expected = Buffer.from(parts[2], 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  return String(plain) === raw;
}

/**
 * Signs a stateless HMAC-SHA256 session token with configurable secret and TTL.
 */
export function signSessionToken(payload, secret = CONFIG.AUTH_SECRET, ttlMs = DEFAULT_TOKEN_TTL_MS) {
  const now = Date.now();
  const data = { ...payload, iat: now, exp: now + ttlMs };
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/**
 * Verifies signature and expiration of a session token; returns decoded payload or null.
 */
export function verifySessionToken(token, secret = CONFIG.AUTH_SECRET) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}
