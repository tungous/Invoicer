/**
 * The data repo: one markdown document per invoice, one folder per year.
 *
 * This module is the only place that knows the layout on disk. The MCP server,
 * the CLIs and (later) the web UI all go through it, so numbering, overwrite
 * protection and "where does the PDF go" are decided once.
 *
 * Numbering is derived from the documents already on disk rather than a mutable
 * counter, so a failed draft cannot burn a number.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { dec, decToFixed, decToMinor, formatMinor, fromMinor, localeFor, type Dec } from '../core/money';
import { nextNumber, parseNumber } from '../core/numbering';
import { loadProfile, type LoadedProfile, type Profile } from '../core/profile';
import { computeTotals } from '../core/totals';
import {
  fileBaseName,
  frontMatterOf,
  invoiceMarkdown,
  parseInvoiceDocument,
  type InvoiceDocument,
  yearOf,
} from '../render/markdown';
import type { Invoice } from '../core/schema';

const YEAR_DIR_RE = /^\d{4}$/;

export interface Store {
  root: string;
  profilePath: string;
  profile: LoadedProfile;
}

export function defaultDataRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.INVOICER_DATA ?? join(env.HOME ?? '', 'TUNG', 'FAKTURY');
}

export interface OpenStoreOptions {
  root?: string;
  profilePath?: string;
  env?: NodeJS.ProcessEnv;
}

export function openStore(opts: OpenStoreOptions = {}): Store {
  const env = opts.env ?? process.env;
  const root = resolve(opts.root ?? defaultDataRoot(env));
  const profilePath = resolve(opts.profilePath ?? join(root, 'profile.yaml'));
  return { root, profilePath, profile: loadProfile(profilePath) };
}

export function yearDir(root: string, year: number): string {
  return join(root, String(year));
}

export function documentPath(root: string, invoice: Invoice): string {
  return join(yearDir(root, yearOf(invoice)), `${fileBaseName(invoice)}.md`);
}

export function pdfPathFor(documentPathOnDisk: string): string {
  return documentPathOnDisk.replace(/\.md$/, '.pdf');
}

/** The ISDOC export lands beside its record, like the PDF. */
export function isdocPathFor(documentPathOnDisk: string): string {
  return documentPathOnDisk.replace(/\.md$/, '.isdoc');
}

/** Every `*.md` under a `YYYY/` folder, in sorted order. */
export function documentPaths(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !YEAR_DIR_RE.test(entry.name)) continue;
    const dir = join(root, entry.name);
    for (const file of readdirSync(dir)) {
      if (file.endsWith('.md')) out.push(join(dir, file));
    }
  }
  return out.sort();
}

/** A document as the store sees it: enough to list, number and locate it. */
export interface StoredDocument {
  path: string;
  number: string;
  year: number;
  sequence: number;
  suffix: 'C' | 'P' | null;
  frontMatter: Record<string, unknown>;
}

export interface StoreIssue {
  path: string;
  message: string;
}

export interface Listing {
  documents: StoredDocument[];
  issues: StoreIssue[];
}

/** Read every document's front matter, chronologically ordered. */
export function listing(root: string): Listing {
  const documents: StoredDocument[] = [];
  const issues: StoreIssue[] = [];
  for (const path of documentPaths(root)) {
    try {
      const frontMatter = frontMatterOf(readFileSync(path, 'utf8'));
      const parsed = parseNumber(String(frontMatter.number ?? ''));
      if (!parsed) {
        throw new Error(`front matter has no usable number: ${JSON.stringify(frontMatter.number)}`);
      }
      documents.push({
        path,
        number: parsed.raw,
        year: parsed.year,
        sequence: parsed.sequence,
        suffix: parsed.suffix,
        frontMatter,
      });
    } catch (err) {
      issues.push({ path, message: (err as Error).message });
    }
  }
  documents.sort(
    (a, b) =>
      a.year - b.year ||
      a.sequence - b.sequence ||
      (a.suffix ?? '').localeCompare(b.suffix ?? ''),
  );
  return { documents, issues };
}

export function nextNumberFor(root: string, year: number, pad = 4): string {
  return nextNumber(listing(root).documents.map((d) => d.number), year, { pad });
}

export class DocumentExistsError extends Error {
  constructor(readonly path: string) {
    super(`refusing to overwrite an existing document: ${path}`);
    this.name = 'DocumentExistsError';
  }
}

export function writeDocument(
  store: Store,
  invoice: Invoice,
  opts: { force?: boolean } = {},
): { path: string } {
  const path = documentPath(store.root, invoice);
  if (!opts.force && existsSync(path)) throw new DocumentExistsError(path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, invoiceMarkdown(invoice, store.profile), 'utf8');
  return { path };
}

export function readDocumentAt(path: string, profile: Profile): InvoiceDocument {
  return parseInvoiceDocument(readFileSync(path, 'utf8'), {
    vatRegistered: profile.issuer.vat_registered,
  });
}

export function findDocument(root: string, number: string): StoredDocument | undefined {
  const parsedWanted = parseNumber(number);
  const wanted = parsedWanted?.raw ?? number;
  if (parsedWanted) {
    const dir = yearDir(root, parsedWanted.year);
    if (existsSync(dir)) {
      const files = readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort((a, b) => {
          const aMatch = a.startsWith(`${wanted} - `) || a === `${wanted}.md` ? 0 : 1;
          const bMatch = b.startsWith(`${wanted} - `) || b === `${wanted}.md` ? 0 : 1;
          return aMatch - bMatch || a.localeCompare(b);
        });
      for (const file of files) {
        const path = join(dir, file);
        try {
          const frontMatter = frontMatterOf(readFileSync(path, 'utf8'));
          const parsed = parseNumber(String(frontMatter.number ?? ''));
          if (parsed && parsed.raw === wanted) {
            return {
              path,
              number: parsed.raw,
              year: parsed.year,
              sequence: parsed.sequence,
              suffix: parsed.suffix,
              frontMatter,
            };
          }
        } catch {
          // ignore unreadable files here; listing() reports them as issues
        }
      }
    }
    return undefined;
  }
  return listing(root).documents.find((d) => d.number === wanted);
}

/** A failure that tells the caller which numbers do exist. */
export function unknownNumberMessage(root: string, number: string): string {
  const known = recordSummaries(root).records.map((r) => r.number);
  return (
    `no invoice numbered ${number} in ${root}.` +
    (known.length > 0 ? `\nKnown numbers: ${known.join(', ')}` : '\nThere are no invoices yet.')
  );
}

export interface ListedInvoice {
  number: string;
  path: string;
  issued: string;
  due: string;
  status: string;
  client: string;
  currency: string;
  total: string;
  type: string;
}

export interface Overview {
  count: number;
  years: number[];
  /** exact totals per currency, as decimal strings */
  totals: Record<string, string>;
  invoices: ListedInvoice[];
  issues: StoreIssue[];
}

/**
 * One document reduced to what a dashboard needs: the exact total as minor
 * units, so nothing downstream has to parse a formatted string back.
 */
export interface RecordSummary {
  number: string;
  path: string;
  year: number;
  sequence: number;
  issued: string;
  due: string;
  status: string;
  type: string;
  client: string;
  currency: string;
  /** exact total, in minor units */
  minor: bigint;
  /** the same total as a decimal string, for display */
  total: string;
}

export function recordSummaries(root: string): {
  records: RecordSummary[];
  issues: StoreIssue[];
} {
  const { documents, issues } = listing(root);
  const records: RecordSummary[] = [];
  for (const doc of documents) {
    try {
      const fm = doc.frontMatter;
      const rawTotal = (fm.totals as { total_due?: string } | undefined)?.total_due ?? '0';
      const exact: Dec = dec(String(rawTotal));
      records.push({
        number: doc.number,
        path: doc.path,
        year: doc.year,
        sequence: doc.sequence,
        issued: String(fm.issued ?? ''),
        due: String(fm.due ?? ''),
        status: String(fm.status ?? 'draft'),
        type: String(fm.type ?? 'invoice'),
        client: (fm.client as { name?: string } | undefined)?.name ?? '?',
        currency: String(fm.currency ?? 'CZK'),
        minor: decToMinor(exact, 2),
        total: decToFixed(exact, 2),
      });
    } catch (err) {
      issues.push({ path: doc.path, message: (err as Error).message });
    }
  }
  return { records, issues };
}

/** Exact per-currency totals over the listed documents, with no float maths. */
export function overview(root: string, opts: { year?: number; status?: string } = {}): Overview {
  const { records, issues } = recordSummaries(root);
  const kept = records.filter(
    (r) =>
      (opts.year === undefined || r.year === opts.year) &&
      (opts.status === undefined || r.status === opts.status),
  );

  const minorByCurrency = new Map<string, bigint>();
  for (const record of kept) {
    minorByCurrency.set(record.currency, (minorByCurrency.get(record.currency) ?? 0n) + record.minor);
  }

  const invoices: ListedInvoice[] = kept.map((r) => ({
    number: r.number,
    path: r.path,
    issued: r.issued,
    due: r.due,
    status: r.status,
    client: r.client,
    currency: r.currency,
    total: r.total,
    type: r.type,
  }));

  const totals: Record<string, string> = {};
  for (const [currency, minor] of minorByCurrency) {
    totals[currency] = formatMinor(minor, currency, { locale: localeFor('cs', currency), decimals: 2 });
  }

  const years = [...new Set(records.map((r) => r.year))].sort();
  return { count: kept.length, years, totals, invoices, issues };
}

/** Totals for one invoice, as decimal strings, for tool output. */
export function invoiceTotals(invoice: Invoice): { subtotal: string; total: string } {
  const computed = computeTotals(invoice.items, 2);
  return {
    subtotal: decToFixed(fromMinor(computed.subtotalMinor, 2), 2),
    total: decToFixed(fromMinor(computed.totalDueMinor, 2), 2),
  };
}
