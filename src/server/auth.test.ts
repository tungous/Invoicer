import { describe, expect, it } from 'vitest';
import {
  clearSessionCookieHeader,
  createSessionToken,
  parseCookies,
  sessionCookieHeader,
  verifySessionToken,
} from './auth';

describe('auth module', () => {
  const secret = 'super-secret-pass-123';

  it('creates and verifies a valid session token', () => {
    const token = createSessionToken(secret);
    expect(verifySessionToken(token, secret)).toBe(true);
  });

  it('rejects token with wrong password', () => {
    const token = createSessionToken(secret);
    expect(verifySessionToken(token, 'wrong-password')).toBe(false);
  });

  it('rejects tampered token', () => {
    const token = createSessionToken(secret);
    const tampered = token.slice(0, -3) + 'abc';
    expect(verifySessionToken(tampered, secret)).toBe(false);
  });

  it('rejects expired token', () => {
    const t0 = 1000000;
    const token = createSessionToken(secret, t0);
    const maxAgeMs = 3600 * 1000; // 1 hour
    expect(verifySessionToken(token, secret, maxAgeMs, t0 + maxAgeMs + 1)).toBe(false);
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

    const clearCookie = clearSessionCookieHeader();
    expect(clearCookie).toContain('invoicer_session=');
    expect(clearCookie).toContain('Max-Age=0');
  });
});
