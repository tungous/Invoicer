#!/usr/bin/env tsx
/**
 * `npm run status -- <number> <status> [options]`
 *
 *   npm run status -- 2026-0001 sent
 *   npm run status -- 2026-0001 paid --paid-on 2026-07-01 --method "bank transfer"
 *   npm run status -- 2026-0001 overdue --note "upomínka e-mailem"
 *
 * Rewrites the record in place and prints the resulting sheet. See also
 * `npm run list` for the overview.
 */

import { statusText } from '../invoice/report';
import { openStore } from '../invoice/store';
import { STATUSES, setInvoiceStatus, type Status } from '../invoice/update';

function flag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (!value) throw new Error(`${name} needs a value`);
  return value;
}

const args = process.argv.slice(2);
const positional = args.filter((arg, i) => !arg.startsWith('--') && !args[i - 1]?.startsWith('--'));
const [number, status] = positional;

if (!number || !status) {
  process.stderr.write(
    `usage: npm run status -- <number> <${STATUSES.join('|')}> [--paid-on D] [--amount X] [--method M] [--note TEXT]\n`,
  );
  process.exit(2);
}
if (!(STATUSES as readonly string[]).includes(status)) {
  throw new Error(`unknown status ${JSON.stringify(status)}; expected one of ${STATUSES.join(', ')}`);
}

const root = flag(args, '--data') ?? process.env.INVOICER_DATA;
const profilePath = flag(args, '--profile') ?? process.env.INVOICER_PROFILE;
const store = openStore({
  ...(root ? { root } : {}),
  ...(profilePath ? { profilePath } : {}),
});

const paidOn = flag(args, '--paid-on');
const amount = flag(args, '--amount');
const method = flag(args, '--method');
const note = flag(args, '--note');

const report = setInvoiceStatus(store, {
  number,
  status: status as Status,
  ...(paidOn ? { paidOn } : {}),
  ...(amount !== undefined ? { amount } : {}),
  ...(method ? { method } : {}),
  ...(note ? { note } : {}),
});

process.stdout.write(`${statusText(report)}\n`);
