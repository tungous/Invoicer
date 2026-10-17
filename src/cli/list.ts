#!/usr/bin/env tsx
/**
 * `npm run list [-- --data DIR] [--year YYYY] [--status S] [--json]`
 *
 * Lists the invoices with exact per-currency totals — the same report the MCP
 * tool returns, so the terminal and a chat turn agree.
 */

import { listText } from '../invoice/report';
import { openStore, overview } from '../invoice/store';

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
const year = flag(args, '--year');
const status = flag(args, '--status');

const store = openStore({
  ...(root ? { root } : {}),
  ...(profilePath ? { profilePath } : {}),
});

const report = overview(store.root, {
  ...(year ? { year: Number(year) } : {}),
  ...(status ? { status } : {}),
});

if (args.includes('--json')) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else {
  process.stdout.write(`${listText(report)}\n`);
}
