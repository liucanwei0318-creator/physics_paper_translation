import crypto from 'crypto';
import type express from 'express';

const USERNAME_ACCOUNT_REGEX = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const EMAIL_ACCOUNT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SESSION_TOKEN_HEX_REGEX = /^[a-f0-9]{64}$/i;

export const AUTH_COOKIE_NAME = 'physica_session';
export const SESSION_TTL_SECONDS = 30 * 86_400;

export function normalizeAccountId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  if (clean.length < 3 || clean.length > 64) return null;
  if (EMAIL_ACCOUNT_REGEX.test(clean) || USERNAME_ACCOUNT_REGEX.test(clean)) {
    return clean;
  }
  return null;
}

export function normalizeDisplayName(raw: unknown, fallbackAccountId: string): string {
  const cleaned =
    typeof raw === 'string'
      ? raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 40)
      : '';
  if (cleaned) return cleaned;
  const atIdx = fallbackAccountId.indexOf('@');
  const fallback = atIdx > 0 ? fallbackAccountId.slice(0, atIdx) : fallbackAccountId;
  return fallback.slice(0, 40) || '科研用户';
}

export function hashAccountId(normalizedAccountId: string): string {
  return crypto
    .createHash('sha256')
    .update(`physica-account-id-v1:${normalizedAccountId}`)
    .digest('hex');
}

export function hashUserWorkspaceKey(userId: string): string {
  return crypto
    .createHash('sha256')
    .update(`physica-account-ws-v1:${userId}`)
    .digest('hex');
}

export function hashSessionToken(rawToken: string): string {
  return crypto
    .createHash('sha256')
    .update(`physica-session-v1:${rawToken.trim().toLowerCase()}`)
    .digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashPasswordScrypt(
  password: string,
  salt: string = crypto.randomBytes(16).toString('hex')
): { salt: string; hash: string } {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPasswordScrypt(
  password: string,
  salt: string,
  expectedHash: string
): boolean {
  if (!salt || !expectedHash) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

export function extractAuthTokenFromRequest(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const bearerMatch = authHeader.match(/^Bearer\s+([A-Za-z0-9]+)$/i);
    if (bearerMatch && SESSION_TOKEN_HEX_REGEX.test(bearerMatch[1])) {
      return bearerMatch[1].toLowerCase();
    }
  }

  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string' && cookieHeader) {
    const parts = cookieHeader.split(';');
    for (const part of parts) {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const name = part.slice(0, eqIdx).trim();
      if (name === AUTH_COOKIE_NAME) {
        const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
        if (SESSION_TOKEN_HEX_REGEX.test(val)) {
          return val.toLowerCase();
        }
      }
    }
  }

  return null;
}

function isHttpsRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function setSessionCookie(
  req: express.Request,
  res: express.Response,
  token: string
): void {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(
      token
    )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secureAttr}`
  );
}

export function clearSessionCookie(req: express.Request, res: express.Response): void {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
  );
}
