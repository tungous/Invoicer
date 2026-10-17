import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { computeTotals } from '../core/totals';
import {
  checkDocument,
  extractSheet,
  fileBaseName,
  frontMatter,
  invoiceMarkdown,
  parseInvoiceDocument,
  renderSheetText,
  yearOf,
} from './markdown';

const profile = parseProfile(DEMO_PROFILE);
const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: profile.issuer.vat_registered });
const md = invoiceMarkdown(invoice, profile);

describe('invoiceMarkdown', () => {
  it('is front matter followed by a fenced terminal sheet', () => {
    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toContain('\n---\n');
    expect(md).toContain('```text\n');
    expect(extractSheet(md)).toBe(renderSheetText(invoice, profile));
  });

  it('carries the whole frame in the text layer', () => {
    const sheet = extractSheet(md);
    expect(sheet.split('\n')).toHaveLength(72);
    expect(sheet).toContain('[ Faktura ]');
    expect(sheet).toContain('Nejsem plátce DPH.');
  });

  it('names files after the number and the client', () => {
    expect(fileBaseName(invoice)).toBe('2026-0007 - Acme s.r.o.');
  });

  it('files the document under its issue year', () => {
    expect(yearOf(invoice)).toBe(2026);
  });
});

describe('front matter is the record', () => {
  it('round-trips back into the normalised invoice', () => {
    const doc = parseInvoiceDocument(md, { vatRegistered: false });
    // the record normalises on write: the VS is derived and the totals are
    // stamped, so a round-trip is a fixpoint rather than a raw echo
    const normalised = parseInvoice(frontMatter(invoice, profile), { vatRegistered: false });
    expect(doc.invoice).toEqual(normalised);
    expect(doc.invoice.variable_symbol).toBe('20260007');
    expect(doc.invoice.totals).toEqual({ subtotal: '56800.00', total_due: '56800.00' });
  });

  it('is idempotent: re-rendering produces byte-identical output', () => {
    const doc = parseInvoiceDocument(md, { vatRegistered: false });
    expect(invoiceMarkdown(doc.invoice, profile)).toBe(md);
  });

  it('writes computed totals as exact decimal strings', () => {
    const fm = frontMatter(invoice, profile);
    const totals = computeTotals(invoice.items, 2);
    expect(fm.totals).toEqual({ subtotal: '56800.00', total_due: '56800.00' });
    expect(totals.totalDueMinor).toBe(5_680_000n);
  });

  it('derives the variabilní symbol', () => {
    const fm = frontMatter(invoice, profile);
    expect(fm.variable_symbol).toBe('20260007');
  });

  it('omits optional blocks it does not need', () => {
    const fm = frontMatter(invoice, profile);
    expect(fm).not.toHaveProperty('payment');
    expect(fm).not.toHaveProperty('paid');
    expect(fm).not.toHaveProperty('notes');
    expect(fm).toHaveProperty('duzp');
  });

  it('is valid YAML', () => {
    const fm = /^---\n([\s\S]*?)\n---/.exec(md)![1];
    expect(() => parseYaml(fm)).not.toThrow();
  });
});

describe('drift detection', () => {
  it('passes on a freshly rendered document', () => {
    expect(checkDocument(md, profile)).toEqual([]);
  });

  it('catches a hand-edited sheet', () => {
    const tampered = md.replace('56 800,00 Kč', '99 999,00 Kč');
    expect(checkDocument(tampered, profile)).toContain('the stored sheet has drifted from the front matter');
  });

  it('catches a document with no sheet block', () => {
    const withoutSheet = md.replace(/```text[\s\S]*?```\n/, '');
    expect(checkDocument(withoutSheet, profile)).toContain(
      'no ```text sheet block found in the document',
    );
  });

  it('reports invalid front matter instead of throwing', () => {
    const broken = md.replace('number: 2026-0007', 'number: nope');
    expect(checkDocument(broken, profile).join(' ')).toMatch(/front matter is invalid/);
  });
});
