import { describe, expect, it } from 'vitest';
import {
  clearSessionCookieHeader,
  createSessionToken,
  hashPassword,
  LoginRateLimiter,
  parseCookies,
  sessionCookieHeader,
  verifyPassword,
  verifySessionToken,
} from './auth';

describe('auth module', () => {
  const user = 'tung';
  const secret = 'super-secret-pass-123';
  const resolve = (u: string) => (u === user ? secret : undefined);

  it('creates and verifies a valid session token bound to username', () => {
    const token = createSessionToken(user, secret);
    expect(verifySessionToken(token, resolve)).toBe(user);
  });

  it('rejects token with wrong password', () => {
    const token = createSessionToken(user, secret);
    expect(verifySessionToken(token, () => 'wrong-password')).toBeNull();
  });

  it('rejects token for unknown user', () => {
    const token = createSessionToken('other', secret);
    expect(verifySessionToken(token, resolve)).toBeNull();
  });

  it('rejects tampered token', () => {
    const token = createSessionToken(user, secret);
    const tampered = token.slice(0, -3) + 'abc';
    expect(verifySessionToken(token, () => undefined)).toBeNull();
    expect(verifySessionToken(tampered, resolve)).toBeNull();
  });

  it('rejects expired or future-dated token', () => {
    const t0 = 1000000;
    const token = createSessionToken(user, secret, t0);
    const maxAgeMs = 3600 * 1000;
    expect(verifySessionToken(token, resolve, maxAgeMs, t0 + maxAgeMs + 1)).toBeNull();
    expect(verifySessionToken(token, resolve, maxAgeMs, t0 - 120_000)).toBeNull();
  });

  it('hashes and verifies scrypt and plaintext passwords', () => {
    const hashed = hashPassword(secret);
    expect(hashed.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword(secret, hashed)).toBe(true);
    expect(verifyPassword('wrong', hashed)).toBe(false);

    expect(verifyPassword(secret, secret)).toBe(true);
    expect(verifyPassword('wrong', secret)).toBe(false);
    expect(verifyPassword(secret, '')).toBe(false);
  });

  it('rate-limits repeated login failures and resets on success', () => {
    const limiter = new LoginRateLimiter(3, 60_000);
    const t0 = 1000;
    expect(limiter.isBlocked('1.2.3.4', t0)).toBe(false);
    limiter.recordFailure('1.2.3.4', t0);
    limiter.recordFailure('1.2.3.4', t0 + 10);
    expect(limiter.isBlocked('1.2.3.4', t0 + 20)).toBe(false);
    limiter.recordFailure('1.2.3.4', t0 + 30);
    expect(limiter.isBlocked('1.2.3.4', t0 + 40)).toBe(true);
    expect(limiter.isBlocked('1.2.3.4', t0 + 60_001)).toBe(false);

    limiter.recordFailure('1.2.3.4', t0 + 70_000);
    limiter.reset('1.2.3.4');
    expect(limiter.isBlocked('1.2.3.4', t0 + 70_010)).toBe(false);
  });

  it('parses cookies header correctly', () => {
    const header = 'theme=dark; invoicer_session=xyz123; other=value';
    const parsed = parseCookies(header);
    expect(parsed.invoicer_session).toBe('xyz123');
    expect(parsed.theme).toBe('dark');
  });

  it('handles empty cookie header', () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('')).toEqual({});
  });

  it('survives malformed percent-encoding in cookies', () => {
    expect(parseCookies('bad=%E0%A4%A; invoicer_session=ok')).toEqual({
      bad: '%E0%A4%A',
      invoicer_session: 'ok',
    });
  });

  it('formats session cookie headers properly', () => {
    const setCookie = sessionCookieHeader('abc.123');
    expect(setCookie).toContain('invoicer_session=abc.123');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');

    const secureCookie = sessionCookieHeader('abc.123', { secure: true });
    expect(secureCookie).toContain('; Secure');

    const clearCookie = clearSessionCookieHeader();
    expect(clearCookie).toContain('invoicer_session=');
    expect(clearCookie).toContain('Max-Age=0');
  });
});
