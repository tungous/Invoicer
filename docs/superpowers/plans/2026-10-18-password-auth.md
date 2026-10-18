# Password Protection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Protect the invoicer web application and invoice assets with a single master password using HMAC-SHA256 signed session cookies and a dark-mode login view.

**Architecture:** A standalone authentication module (`src/server/auth.ts`) handles HMAC-SHA256 token minting, verification, and cookie parsing. Fastify's `onRequest` hook guards all routes except `/login`, `/logout`, `/health`, and `/assets/*` when `AppOptions.password` (or `INVOICER_PASSWORD`) is configured. A sleek login page (`loginPage`) and logout navigation link are integrated into `src/server/views.ts`.

**Tech Stack:** Node.js `node:crypto`, TypeScript, Fastify, Vitest.

## Global Constraints
- Single master password: configured via `INVOICER_PASSWORD` env var or `--password` CLI flag.
- When `password` is unset or empty, authentication is bypassed completely (keeping existing tests and local runs intact).
- `/health` route must remain unauthenticated so Docker container healthchecks continue to pass.
- Sessions must use stateless HMAC-SHA256 signed cookies so they persist across container rebuilds/restarts.
- No new external runtime npm dependencies needed (`node:crypto` handles all hashing and timing-safe equality).

---

### Task 1: Auth Crypto Module (`src/server/auth.ts`)

**Files:**
- Create: `src/server/auth.ts`
- Test: `src/server/auth.test.ts`

**Interfaces:**
- Produces:
  ```typescript
  export function createSessionToken(password: string, now?: number): string;
  export function verifySessionToken(token: string, password: string, maxAgeMs?: number, now?: number): boolean;
  export function parseCookies(cookieHeader: string | undefined): Record<string, string>;
  export function sessionCookieHeader(token: string, maxAgeSec?: number): string;
  export function clearSessionCookieHeader(): string;
  ```

- [ ] **Step 1: Write the failing tests**

```typescript
// src/server/auth.test.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/server/auth.test.ts`
Expected: FAIL with "Cannot find module './auth'"

- [ ] **Step 3: Implement `src/server/auth.ts`**

```typescript
// src/server/auth.ts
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
    cookies[name] = decodeURIComponent(val);
  }
  return cookies;
}

export function sessionCookieHeader(token: string, maxAgeSec: number = DEFAULT_MAX_AGE_SEC): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`;
}

export function clearSessionCookieHeader(): string {
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/server/auth.test.ts`
Expected: PASS (all 6 tests passing)

- [ ] **Step 5: Commit**

```bash
git add src/server/auth.ts src/server/auth.test.ts
git commit -m "feat(auth): implement session token creation, verification and cookie parsing"
```

---

### Task 2: Login View & Nav Bar Updates (`src/server/views.ts`)

**Files:**
- Modify: `src/server/views.ts`

**Interfaces:**
- Produces:
  ```typescript
  export function loginPage(opts?: { error?: string; next?: string }): string;
  ```
- Modifies `nav(...)` in `src/server/views.ts` to include optional "Odhlásit" logout link when `authenticated` is true.

- [ ] **Step 1: Add `loginPage` and update `nav` in `src/server/views.ts`**

In `src/server/views.ts`:
1. Update `nav` signature or add `authenticated?: boolean` parameter:
```typescript
export function nav(active: 'dashboard' | 'invoices' | 'new', authenticated = false): string {
  const logoutLink = authenticated
    ? `<a href="/logout" style="color:var(--muted);text-decoration:none;font-size:12px;margin-left:12px;display:flex;align-items:center;transition:color 0.15s;" onmouseover="this.style.color='var(--fg)'" onmouseout="this.style.color='var(--muted)'">Odhlásit</a>`
    : '';
  return `
    <nav class="nav">
      <div class="nav-brand">
        <img src="/assets/tung-logo-256px-black.png" alt="" class="nav-logo">
        <a href="/" style="font-weight:700;color:var(--fg);text-decoration:none;">Thanh Tung Mai</a>
        <span style="color:var(--muted);margin:0 4px;">/</span>
        <span style="color:var(--muted);">fakturace</span>
      </div>
      <div class="nav-links" style="display:flex;align-items:center;">
        <a href="/" class="nav-link ${active === 'dashboard' ? 'active' : ''}">Přehled</a>
        <a href="/invoices" class="nav-link ${active === 'invoices' ? 'active' : ''}">Faktury</a>
        <a href="/invoices/new" class="nav-link ${active === 'new' ? 'active' : ''}">Nová</a>
        ${logoutLink}
      </div>
    </nav>
  `;
}
```
2. Pass `opts?.authenticated` through `dashboardPage`, `listPage`, `detailPage`, `newInvoicePage`.
3. Export `loginPage(opts?: { error?: string; next?: string }): string`:
```typescript
export function loginPage(opts: { error?: string; next?: string } = {}): string {
  const errorBanner = opts.error
    ? `<div style="background:rgba(248,81,73,0.15);border:1px solid #f85149;color:#ff7b72;padding:10px 14px;border-radius:6px;font-size:13px;margin-bottom:16px;text-align:center;">${opts.error}</div>`
    : '';
  const nextInput = opts.next ? `<input type="hidden" name="next" value="${opts.next}">` : '';

  return `<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Přihlášení · Invoicer</title>
  <style>
    ${STYLE}
    body {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      background: var(--bg);
    }
    .login-card {
      width: 100%;
      max-width: 360px;
      padding: 32px;
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.4);
    }
    .login-btn {
      width: 100%;
      padding: 10px;
      background: var(--accent);
      color: #000;
      border: none;
      border-radius: 6px;
      font-weight: 600;
      font-size: 14px;
      cursor: pointer;
      margin-top: 16px;
      transition: opacity 0.15s;
    }
    .login-btn:hover { opacity: 0.9; }
  </style>
</head>
<body>
  <div class="login-card">
    <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:24px;">
      <img src="/assets/tung-logo-256px-black.png" alt="" style="width:28px;height:28px;object-fit:contain;filter:brightness(0) invert(1);">
      <span style="font-weight:700;font-size:16px;color:var(--fg);">Thanh Tung Mai</span>
    </div>
    <h2 style="font-size:18px;margin:0 0 16px 0;text-align:center;color:var(--fg);font-weight:600;">Přihlášení</h2>
    ${errorBanner}
    <form method="POST" action="/login">
      ${nextInput}
      <div style="margin-bottom:12px;">
        <label for="password" style="display:block;font-size:12px;color:var(--muted);margin-bottom:6px;">Heslo</label>
        <input type="password" id="password" name="password" required autofocus style="width:100%;padding:10px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <button type="submit" class="login-btn">Přihlásit se</button>
    </form>
  </div>
</body>
</html>`;
}
```

- [ ] **Step 2: Run test suite to verify no regressions**

Run: `npm test`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add src/server/views.ts
git commit -m "feat(ui): add login page view and optional logout nav link"
```

---

### Task 3: Fastify Server Integration (`src/server/app.ts`)

**Files:**
- Modify: `src/server/app.ts`
- Test: `src/server/app.test.ts`

**Interfaces:**
- Updates `AppOptions`:
  ```typescript
  export interface AppOptions {
    store: Store;
    now?: string;
    writable?: boolean;
    password?: string;
  }
  ```
- Adds `onRequest` authentication guard, `GET /login`, `POST /login`, `GET /logout`, `POST /logout`.

- [ ] **Step 1: Write integration tests in `src/server/app.test.ts`**

Add tests for:
1. When `password` option is given, accessing `/` without cookie redirects to `/login`.
2. `/health` route remains accessible (200 OK) without cookie even when `password` is set.
3. `/login` GET renders the login form.
4. `POST /login` with wrong password returns 401 and error page.
5. `POST /login` with correct password returns 302 redirect with `Set-Cookie: invoicer_session=...`.
6. Accessing `/` with valid session cookie succeeds (200 OK).
7. `/logout` clears session cookie and redirects to `/login`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/server/app.test.ts`
Expected: FAIL on new auth tests

- [ ] **Step 3: Implement auth hook and routes in `src/server/app.ts`**

In `src/server/app.ts`:
1. Import `createSessionToken`, `verifySessionToken`, `parseCookies`, `sessionCookieHeader`, `clearSessionCookieHeader`, `COOKIE_NAME` from `./auth`.
2. In `buildApp(opts: AppOptions)`:
   - When `opts.password` is provided, register `app.addHook('onRequest', async (req, reply) => { ... })`:
     - If path is `/health`, `/login`, or starts with `/assets/`, return.
     - Parse `invoicer_session` cookie from `req.headers.cookie`.
     - If `verifySessionToken(token, opts.password)`, set `(req as any).authenticated = true; return;`.
     - Else redirect: `const next = req.url === '/' ? '' : `?next=${encodeURIComponent(req.url)}`; reply.redirect(302, `/login${next}`);`
   - Add routes:
     - `GET /login`: render `loginPage({ next: req.query.next })`.
     - `POST /login`: parse `password` and `next` from body. If matching `opts.password`, set cookie and redirect to `next || '/'`. Otherwise return 401 with `loginPage({ error: 'Nesprávné heslo', next })`.
     - `GET /logout` and `POST /logout`: clear cookie with `clearSessionCookieHeader()`, redirect to `/login`.
3. Pass `authenticated: !!opts.password` to page views.

- [ ] **Step 4: Run tests to verify all pass**

Run: `npx vitest run src/server/app.test.ts`
Expected: PASS

- [ ] **Step 5: Run full test suite**

Run: `npm test`
Expected: All 293+ tests pass

- [ ] **Step 6: Commit**

```bash
git add src/server/app.ts src/server/app.test.ts
git commit -m "feat(server): guard routes behind master password authentication"
```

---

### Task 4: CLI & Docker Configuration

**Files:**
- Modify: `src/cli/ui.ts`
- Modify: `docker/omv/compose.yml`
- Modify: `docker/docker-compose.yml`
- Modify: `docker/.env.example`

**Interfaces:**
- CLI: supports `--password <secret>` and `INVOICER_PASSWORD` environment variable.
- Docker: declares `INVOICER_PASSWORD` environment variable in compose templates.

- [ ] **Step 1: Update `src/cli/ui.ts`**

Add:
```typescript
const password = flag(args, '--password') ?? process.env.INVOICER_PASSWORD;
```
Pass `password` to `buildApp`:
```typescript
const app = buildApp({
  store,
  ...(writable ? { writable: true } : {}),
  ...(password ? { password } : {}),
});
```
Log startup mode:
```typescript
process.stdout.write(
  `invoicer: auth ${password ? 'enabled (password protected)' : 'disabled (open access)'}\n`,
);
```

- [ ] **Step 2: Update compose files and `.env.example`**

Add `INVOICER_PASSWORD: "${INVOICER_PASSWORD:-}"` under environment in:
- `docker/omv/compose.yml`
- `docker/docker-compose.yml`
Document `INVOICER_PASSWORD` in `docker/.env.example`.

- [ ] **Step 3: Test CLI with and without password flag**

Run tests: `npm test`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add src/cli/ui.ts docker/omv/compose.yml docker/docker-compose.yml docker/.env.example
git commit -m "feat(cli,docker): support INVOICER_PASSWORD environment variable and flag"
```

---

### Task 5: Live Verification & NAS Deployment

**Files:**
- NAS: `/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/invoicer/docker/omv/compose.yml`
- NAS: `/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/invoicer/docker/omv/update.sh`

- [ ] **Step 1: Push main branch to NAS git repo**

Run: `git push origin main`

- [ ] **Step 2: Run update script on NAS**

Run: `ssh root@192.168.1.2 "/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/invoicer/docker/omv/update.sh"`
Verify container rebuilds and starts up healthy.

- [ ] **Step 3: Verify authentication behavior**

Test in browser / curl:
1. `curl -I http://192.168.1.2:3000/health` -> 200 OK
2. Test setting `INVOICER_PASSWORD` on NAS to verify login screen and session cookie.
