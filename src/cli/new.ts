#!/usr/bin/env tsx
/**
 * `npm run new -- <invoice.yaml> [--profile PATH] [--data DIR] [--dry]`
 *
 * Validates a drafted invoice, renders the terminal sheet and writes the
 * markdown record to `<data>/<year>/<number> - <client>.md`.
 *
 * It refuses to overwrite an existing invoice: a written number is real, and
 * silently replacing a document that may already have been sent is exactly the
 * kind of thing an invoicing tool must never do.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { loadProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { fileBaseName, invoiceMarkdown, yearOf } from '../render/markdown';

function flag(args: readonly string[], name: string, fallback: string): string {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = args[i + 1];
  if (!value) throw new Error(`${name} needs a value`);
  return value;
}

const args = process.argv.slice(2);
const input = args[0];

if (!input || input.startsWith('--')) {
  process.stderr.write(
    'usage: npm run new -- <invoice.yaml> [--profile PATH] [--data DIR] [--dry]\n',
  );
  process.exit(2);
}

const inputPath = resolve(input);
const home = process.env.HOME ?? '';
const profilePath = flag(args, '--profile', join(home, 'TUNG/FAKTURY/profile.yaml'));
const dataDir = flag(args, '--data', dirname(inputPath));
const dryRun = args.includes('--dry');

const profile = loadProfile(profilePath);
const invoice = parseInvoice(parseYaml(readFileSync(inputPath, 'utf8')), {
  vatRegistered: profile.issuer.vat_registered,
});
const markdown = invoiceMarkdown(invoice, profile);

if (dryRun) {
  process.stdout.write(markdown);
  process.exit(0);
}

const outDir = join(dataDir, String(yearOf(invoice)));
const outPath = join(outDir, `${fileBaseName(invoice)}.md`);
if (existsSync(outPath)) {
  process.stderr.write(`refusing to overwrite the existing invoice: ${outPath}\n`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
writeFileSync(outPath, markdown, 'utf8');
process.stderr.write(`wrote ${outPath}\n`);
