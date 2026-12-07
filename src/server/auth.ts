import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const COOKIE_NAME = 'invoicer_session';
export const DEFAULT_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const MAX_CLOCK_SKEW_MS = 60 * 1000;
const DUMMY_PASSWORD_DIGEST = createHash('sha256').update('invoicer-dummy-secret-for-timing').digest();

function deriveKey(username: string, secret: string): Buffer {
  return createHmac('sha256', 'invoicer-session-v2').update(`${username}:${secret}`).digest();
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, Buffer.from(salt, 'hex'), 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(submitted: string, expected: string): boolean {
  if (!expected) {
    // Still perform a fixed-length comparison to avoid timing side channels
    const a = createHash('sha256').update(submitted).digest();
    timingSafeEqual(a, DUMMY_PASSWORD_DIGEST);
    return false;
  }

  if (expected.startsWith('scrypt$')) {
    const parts = expected.split('$');
    if (parts.length !== 3) return false;
    const [, saltHex, hashHex] = parts;
    if (!saltHex || !hashHex) return false;
    try {
      const salt = Buffer.from(saltHex, 'hex');
      const expectedBuf = Buffer.from(hashHex, 'hex');
      const actualBuf = scryptSync(submitted, salt, expectedBuf.length);
      return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
    } catch {
      return false;
    }
  }

  // Hash both values to fixed 32-byte digests so password length is never leaked by timing
  const a = createHash('sha256').update(submitted).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function createSessionToken(
  username: string,
  secret: string,
  now: number = Date.now(),
): string {
  const userB64 = Buffer.from(username, 'utf8').toString('base64url');
  const nonce = randomBytes(16).toString('hex');
  const payload = `${userB64}.${now}.${nonce}`;
  const sig = createHmac('sha256', deriveKey(username, secret)).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined,
  resolveSecret: (username: string) => string | undefined,
  maxAgeMs: number = DEFAULT_MAX_AGE_SEC * 1000,
  now: number = Date.now(),
): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [userB64, timestampStr, nonce, sig] = parts;
  if (!userB64 || !timestampStr || !nonce || !sig) return null;

  let username: string;
  try {
    username = Buffer.from(userB64, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!username) return null;

  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  if (now - timestamp > maxAgeMs) return null;
  if (timestamp - now > MAX_CLOCK_SKEW_MS) return null;

  const secret = resolveSecret(username);
  const payload = `${userB64}.${timestampStr}.${nonce}`;
  const expectedSig = createHmac('sha256', deriveKey(username, secret ?? 'dummy')).update(payload).digest('hex');

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length) return null;
  if (!timingSafeEqual(a, b)) return null;
  return secret ? username : null;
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

export interface CookieOptions {
  maxAgeSec?: number;
  secure?: boolean;
}

export function sessionCookieHeader(token: string, opts: CookieOptions = {}): string {
  const maxAgeSec = opts.maxAgeSec ?? DEFAULT_MAX_AGE_SEC;
  const secure = opts.secure ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${secure}`;
}

export function clearSessionCookieHeader(opts: CookieOptions = {}): string {
  const secure = opts.secure ? '; Secure' : '';
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
}

export class LoginRateLimiter {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly maxAttempts: number = 10,
    private readonly windowMs: number = 5 * 60 * 1000,
    private readonly maxEntries: number = 1000,
  ) {}

  isBlocked(key: string, now: number = Date.now()): boolean {
    const entry = this.attempts.get(key);
    if (!entry) return false;
    if (now >= entry.resetAt) {
      this.attempts.delete(key);
      return false;
    }
    return entry.count >= this.maxAttempts;
  }

  recordFailure(key: string, now: number = Date.now()): void {
    const entry = this.attempts.get(key);
    if (!entry || now >= entry.resetAt) {
      if (this.attempts.size >= this.maxEntries) {
        const firstKey = this.attempts.keys().next().value;
        if (firstKey !== undefined) this.attempts.delete(firstKey);
      }
      this.attempts.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    entry.count += 1;
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}
