#!/usr/bin/env tsx
/**
 * `npm run pdf -- <invoice.md|invoice.yaml> [--profile PATH] [--out PATH] [--html PATH]`
 *
 * Renders a print-ready A4 PDF from the canonical record — never from the
 * markdown body, so the PDF cannot drift from the front matter.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { loadProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { parseInvoiceDocument } from '../render/markdown';
import { checkPdf, invoicePdf } from '../render/pdf';

function flag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (!value) throw new Error(`${name} needs a value`);
  return value;
}

const args = process.argv.slice(2);
const input = args[0];
if (!input || input.startsWith('--')) {
  process.stderr.write(
    'usage: npm run pdf -- <invoice.md|invoice.yaml> [--profile PATH] [--out PATH] [--html PATH]\n',
  );
  process.exit(2);
}

const inputPath = resolve(input);
const source = readFileSync(inputPath, 'utf8');
const profilePath = flag(args, '--profile') ?? join(process.env.HOME ?? '', 'TUNG/FAKTURY/profile.yaml');
const profile = loadProfile(profilePath);

// A markdown record carries front matter; a bare .yaml is the draft form.
const invoice = source.trimStart().startsWith('---')
  ? parseInvoiceDocument(source, { vatRegistered: profile.issuer.vat_registered }).invoice
  : parseInvoice(parseYaml(source), { vatRegistered: profile.issuer.vat_registered });

const result = await invoicePdf(invoice, profile, { includeHtml: true });

const outPath = resolve(flag(args, '--out') ?? join(dirname(inputPath), `${result.fileBaseName}.pdf`));
writeFileSync(outPath, result.bytes);

const htmlPath = flag(args, '--html');
if (htmlPath) writeFileSync(resolve(htmlPath), result.html ?? '', 'utf8');

const issues = checkPdf(result);
process.stderr.write(
  [
    '',
    `wrote     ${outPath}`,
    `pages     ${result.pageCount}`,
    `size      ${result.widthPt.toFixed(3)} x ${result.heightPt.toFixed(3)} pt (A4 = ${'595.276 x 841.890'})`,
    `fonts     ${result.fontNames.join(', ') || 'none'}`,
    `checks    ${issues.length === 0 ? 'all good' : JSON.stringify(issues)}`,
    '',
  ].join('\n'),
);
if (issues.length > 0) process.exitCode = 1;
