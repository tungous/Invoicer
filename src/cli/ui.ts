#!/usr/bin/env tsx
/**
 * `npm run ui [-- --data DIR] [--profile PATH] [--port 3000] [--host 127.0.0.1] [--writable]`
 *
 * Serves the dashboard. Read-only unless asked otherwise: `--writable` (or
 * `INVOICER_WRITABLE=1`) adds the create/edit/status/delete routes, and the
 * process announces which mode it is in at startup rather than leaving it to be
 * discovered.
 */

import { openStore } from '../invoice/store';
import { buildApp } from '../server/app';

function flag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (!value) throw new Error(`${name} needs a value`);
  return value;
}

const args = process.argv.slice(2);
const root = flag(args, '--data') ?? process.env.INVOICER_DATA;
const profilePath = flag(args, '--profile') ?? process.env.INVOICER_PROFILE;
const port = Number(flag(args, '--port') ?? process.env.INVOICER_PORT ?? 3000);
const host = flag(args, '--host') ?? process.env.INVOICER_HOST ?? '127.0.0.1';
const writable =
  args.includes('--writable') || ['1', 'true', 'yes'].includes((process.env.INVOICER_WRITABLE ?? '').toLowerCase());
const store = openStore({
  ...(root ? { root } : {}),
  ...(profilePath ? { profilePath } : {}),
});

const username = (flag(args, '--user') ?? process.env.INVOICER_USER ?? 'tung').trim().toLowerCase() || 'tung';
const password = flag(args, '--password') ?? process.env.INVOICER_PASSWORD ?? store.profile.auth?.password;

let users: { username: string; password: string; store: ReturnType<typeof openStore> }[] | undefined;
if (process.env.INVOICER_USERS) {
  const parsed = JSON.parse(process.env.INVOICER_USERS) as {
    username: string;
    password: string;
    data: string;
    profile?: string;
  }[];
  users = parsed.map((u) => ({
    username: u.username,
    password: u.password,
    store: openStore({
      root: u.data,
      ...(u.profile ? { profilePath: u.profile } : {}),
    }),
  }));
}

const app = buildApp({
  store,
  ...(writable ? { writable: true } : {}),
  ...(users ? { users } : password ? { username, password } : {}),
});
await app.listen({ port, host });
const authDesc = users
  ? `enabled (${users.length} users: ${users.map((u) => u.username).join(', ')})`
  : password
    ? `enabled (user: ${username})`
    : 'disabled (open access)';
process.stdout.write(
  `invoicer: http://${host}:${port}\ninvoicer: data ${store.root}\ninvoicer: profile ${store.profilePath}\n` +
    `invoicer: mode ${writable ? 'writable — the new/edit forms are served' : 'read-only'}\n` +
    `invoicer: auth ${authDesc}\n`,
);


