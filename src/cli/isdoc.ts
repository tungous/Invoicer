#!/usr/bin/env tsx
/**
 * `npm run isdoc -- <number|path> [options]`
 *
 *   npm run isdoc -- 2026-0007                 # writes 2026-0007.isdoc beside the record
 *   npm run isdoc -- 2026-0007 --stdout        # the XML, for piping
 *   npm run isdoc -- 2026-0007 --out /tmp/x.isdoc
 *
 * ISDOC is the Czech national e-invoicing format: this is the file an accountant
 * or an accounting system reads. It is generated from the same record as the PDF,
 * so the printed copy and the data copy cannot disagree.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { isdocXml } from '../export/isdoc';
import { findDocument, isdocPathFor, openStore, unknownNumberMessage } from '../invoice/store';
import { parseInvoiceDocument } from '../render/markdown';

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
const positional = args.filter((arg, i) => !arg.startsWith('--') && !args[i - 1]?.startsWith('--'));
const target = positional[0];

if (!target) {
  process.stderr.write('usage: npm run isdoc -- <number|record.md> [--out FILE] [--stdout]\n');
  process.exit(2);
}

const store = openStore({
  ...(root ? { root } : {}),
  ...(profilePath ? { profilePath } : {}),
});

const found = target.endsWith('.md') ? { path: target, number: '' } : findDocument(store.root, target);
if (!found) throw new Error(unknownNumberMessage(store.root, target));

const document = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
  vatRegistered: store.profile.issuer.vat_registered,
});

const { xml } = isdocXml(document.invoice, store.profile, store.profile.defaults.decimals);

if (args.includes('--stdout')) {
  process.stdout.write(xml);
} else {
  const out = flag(args, '--out') ?? isdocPathFor(found.path);
  writeFileSync(out, xml, 'utf8');
  process.stdout.write(`invoicer: ${out}\n`);
  process.stdout.write(`invoicer: ${xml.length} bytes\n`);
}
