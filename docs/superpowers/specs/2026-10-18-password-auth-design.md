# Password Protection Design Specification

## Overview
The invoicer web dashboard runs on a local home server/NAS and is accessible to devices on the local network. This feature protects the dashboard behind a single master password with a sleek, integrated login UI and secure session cookie management.

## Goals
- Protect all dashboard pages and invoice assets behind a single master password.
- Provide a dark-mode login form matching the existing invoicer aesthetic.
- Use stateless, signed session cookies (HMAC-SHA256) so sessions survive container restarts.
- Keep `/health` unauthenticated so Docker healthchecks continue to operate without interference.
- Provide an "Odhlásit" (Log out) button in the navigation header.
- Allow running without authentication when `INVOICER_PASSWORD` is unset (preserving tests and local CLI convenience).

## Non-Goals
- Multi-user support or permission tiers (single master password suffices).
- OAuth / external identity provider integration.

## Architecture & Security

### 1. Configuration
- Environment variable: `INVOICER_PASSWORD`
- CLI flag: `--password <secret>`
- App options: `AppOptions.password?: string`
- If `password` is undefined or empty string `""`, authentication is completely bypassed.

### 2. Session Token Format & Signing
To avoid an in-memory session database that loses logins on container restarts:
- Cookie name: `invoicer_session`
- Token payload: `<issued_timestamp>.<random_nonce>`
- Token signature: `HMAC-SHA256(payload, secret_key)` where `secret_key` is derived from `INVOICER_PASSWORD`.
- Full cookie value: `<payload>.<signature>`
- Validation:
  - Token components are split.
  - Signature is computed and verified using `crypto.timingSafeEqual` to avoid timing attacks.
  - Token expiration: 30 days (configurable/standard). Expired tokens are rejected.
- Cookie headers:
  - `HttpOnly`: Accessible only by the HTTP server, not JavaScript.
  - `SameSite=Lax`: Protects against CSRF on top-level navigations.
  - `Path=/`: Applies to all dashboard routes.
  - `Max-Age=2592000` (30 days).

### 3. Route Handling & Fastify Hook
- An `onRequest` hook checks every incoming request:
  - If `password` is not configured, proceed immediately.
  - If request path is `/health`, `/login`, or starts with `/assets/`, proceed immediately.
  - Check for `invoicer_session` cookie in request headers.
  - If valid, proceed.
  - If invalid or missing:
    - For API/ISDOC/PDF download requests or HTML page requests, redirect to `/login?next=<encoded_path>`.

### 4. User Interface
- **Login View (`GET /login`)**:
  - Centered dark card matching the theme (`--bg: #090a0f`, `--card: #12151e`, `--accent: #79c0ff`).
  - Displays the brand mark / asterisk logo and "Thanh Tung Mai · Invoicer".
  - Password input field (`type="password"`, `autofocus`, `required`, styled with `--line: #21262d`).
  - Submit button "Přihlásit se" styled consistently with primary buttons.
  - Optional error banner "Nesprávné heslo" if login fails.
- **Navigation Header (`views.ts`)**:
  - When authentication is active (`opts.authenticated`), render an "Odhlásit" link at the top-right of the nav bar (`<a href="/logout" class="nav-link">Odhlásit</a>`).
- **Logout Route (`GET /logout` and `POST /logout`)**:
  - Sets `invoicer_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`.
  - Redirects to `/login`.

## Deployment & Docker Integration
- In `docker/omv/compose.yml` and `docker/docker-compose.yml`:
  - Add optional `INVOICER_PASSWORD: "${INVOICER_PASSWORD:-}"`.
  - In `docker/.env.example` and documentation, explain how to set `INVOICER_PASSWORD`.

## Testing Plan
- **Unit Tests (`src/server/auth.test.ts`)**:
  - Test token creation, signing, and verification.
  - Test expired token rejection.
  - Test invalid signature rejection.
  - Test timing-safe password comparison.
- **Server Integration Tests (`src/server/app.test.ts`)**:
  - Test that requests without auth are redirected to `/login`.
  - Test `/health` is always 200 OK without cookie.
  - Test valid `/login` submission sets cookie and redirects to destination.
  - Test invalid `/login` submission returns 401 with error message.
  - Test `/logout` clears cookie.
  - Test that existing tests continue to pass when no password is set.
