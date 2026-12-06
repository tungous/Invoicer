import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const COOKIE_NAME = 'invoicer_session';
export const DEFAULT_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days

function deriveKey(password: string): Buffer {
  return createHmac('sha256', 'invoicer-session-salt').update(password).digest();
}

export function createSessionToken(password: string, now: number = Date.now()): string {
  const nonce = randomBytes(16).toString('hex');
  const payload = `${now}.${nonce}`;
  const sig = createHmac('sha256', deriveKey(password)).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined,
  password: string,
  maxAgeMs: number = DEFAULT_MAX_AGE_SEC * 1000,
  now: number = Date.now(),
): boolean {
  if (!token || !password) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [timestampStr, nonce, sig] = parts;
  const timestamp = parseInt(timestampStr, 10);
  if (isNaN(timestamp) || timestamp <= 0) return false;

  if (now - timestamp > maxAgeMs) return false;

  const payload = `${timestampStr}.${nonce}`;
  const expectedSig = createHmac('sha256', deriveKey(password)).update(payload).digest('hex');

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[name] = decodeURIComponent(val);
    } catch {
      cookies[name] = val;
    }
  }
  return cookies;
}

export function sessionCookieHeader(token: string, maxAgeSec: number = DEFAULT_MAX_AGE_SEC): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`;
}

export function clearSessionCookieHeader(): string {
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}
