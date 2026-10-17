#!/usr/bin/env tsx
/**
 * `npm run ui [-- --data DIR] [--profile PATH] [--port 3000] [--host 127.0.0.1]`
 *
 * Serves the read-only dashboard. It never writes to the data repo.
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

const store = openStore({
  ...(root ? { root } : {}),
  ...(profilePath ? { profilePath } : {}),
});

const app = buildApp({ store });
await app.listen({ port, host });
process.stdout.write(
  `invoicer: http://${host}:${port}\ninvoicer: data ${store.root}\ninvoicer: profile ${store.profilePath}\n`,
);
