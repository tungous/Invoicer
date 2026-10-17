import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { normalizeSpaces } from '../core/money';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { invoiceMarkdown } from '../render/markdown';
import {
  DocumentExistsError,
  documentPath,
  findDocument,
  invoiceTotals,
  listing,
  nextNumberFor,
  openStore,
  overview,
  writeDocument,
} from './store';

function tempStore() {
  const root = mkdtempSync(join(tmpdir(), 'invoicer-store-'));
  writeFileSync(join(root, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
  return { root, store: openStore({ root }) };
}

function invoiceAt(number: string, currency = 'CZK') {
  return parseInvoice({ ...DEMO_INVOICE, number, currency }, { vatRegistered: false });
}

describe('numbering from disk', () => {
  it('starts at 0001 and advances past what is already written', () => {
    const { root, store } = tempStore();
    expect(nextNumberFor(root, 2026)).toBe('2026-0001');
    writeDocument(store, invoiceAt('2026-0001'));
    expect(nextNumberFor(root, 2026)).toBe('2026-0002');
    writeDocument(store, invoiceAt('2026-0002'));
    expect(nextNumberFor(root, 2026)).toBe('2026-0003');
  });

  it('keeps the sequences of different years independent', () => {
    const { root, store } = tempStore();
    writeDocument(store, invoiceAt('2026-0001'));
    expect(nextNumberFor(root, 2026)).toBe('2026-0002');
    expect(nextNumberFor(root, 2027)).toBe('2027-0001');
  });
});

describe('writing', () => {
  it('writes to <root>/<year>/<number> - <client>.md', () => {
    const { root, store } = tempStore();
    const invoice = invoiceAt('2026-0001');
    const { path } = writeDocument(store, invoice);
    expect(path).toBe(join(root, '2026', '2026-0001 - Acme s.r.o..md'));
    expect(documentPath(root, invoice)).toBe(path);
  });

  it('refuses to overwrite a document that already exists', () => {
    const { store, root } = tempStore();
    const invoice = invoiceAt('2026-0001');
    writeDocument(store, invoice);
    expect(() => writeDocument(store, invoice)).toThrow(DocumentExistsError);
    // and only when explicitly forced
    expect(() => writeDocument(store, invoice, { force: true })).not.toThrow();
    expect(listing(root).documents).toHaveLength(1);
  });

  it('never burns a number on a failed draft', () => {
    const { root, store } = tempStore();
    const invoice = invoiceAt('2026-0001');
    writeDocument(store, invoice);
    expect(() => writeDocument(store, invoice)).toThrow();
    // the failed attempt did not create 2026-0002
    expect(nextNumberFor(root, 2026)).toBe('2026-0002');
  });
});

describe('listing', () => {
  it('orders documents chronologically and locates them by number', () => {
    const { root, store } = tempStore();
    writeDocument(store, invoiceAt('2026-0002'));
    writeDocument(store, invoiceAt('2026-0001'));
    const { documents, issues } = listing(root);
    expect(issues).toEqual([]);
    expect(documents.map((d) => d.number)).toEqual(['2026-0001', '2026-0002']);
    expect(findDocument(root, '2026-0002')?.path).toContain('2026-0002 - Acme s.r.o..md');
    expect(findDocument(root, '2026-9999')).toBeUndefined();
  });

  it('reports a broken document instead of failing the whole listing', () => {
    const { root, store } = tempStore();
    writeDocument(store, invoiceAt('2026-0001'));
    writeFileSync(join(root, '2026', 'broken.md'), 'no front matter here\n', 'utf8');
    const { documents, issues } = listing(root);
    expect(documents).toHaveLength(1);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/front matter/);
  });
});

describe('overview', () => {
  it('sums exactly, keeping currencies apart', () => {
    const { root, store } = tempStore();
    writeDocument(store, invoiceAt('2026-0001'));
    writeDocument(store, invoiceAt('2026-0002'));
    writeDocument(store, invoiceAt('2026-0003', 'EUR'));

    const result = overview(root);
    expect(result.count).toBe(3);
    expect(Object.keys(result.totals).sort()).toEqual(['CZK', 'EUR']);
    expect(normalizeSpaces(result.totals.CZK)).toMatch(/113\s600,00/);
    expect(normalizeSpaces(result.totals.EUR)).toMatch(/56\s800,00/);
  });

  it('filters by year and by status', () => {
    const { root, store } = tempStore();
    writeDocument(store, invoiceAt('2026-0001'));
    writeDocument(store, invoiceAt('2027-0001'));
    expect(overview(root, { year: 2026 }).count).toBe(1);
    expect(overview(root, { year: 2027 }).count).toBe(1);
    expect(overview(root, { status: 'sent' }).count).toBe(0);
    expect(overview(root, { status: 'draft' }).count).toBe(2);
    expect(overview(root).years).toEqual([2026, 2027]);
  });

  it('reads the total back out of the stored front matter', () => {
    const { root, store } = tempStore();
    writeDocument(store, invoiceAt('2026-0001'));
    const [invoice] = overview(root).invoices;
    expect(invoice.total).toBe('56800.00');
    expect(invoice.client).toBe('Acme s.r.o.');
  });
});

describe('invoiceTotals', () => {
  it('matches the decimal strings stamped into the front matter', () => {
    const invoice = invoiceAt('2026-0001');
    const totals = invoiceTotals(invoice);
    expect(totals).toEqual({ subtotal: '56800.00', total: '56800.00' });

    const markdown = invoiceMarkdown(invoice, parseProfile(DEMO_PROFILE));
    // quoted, so the record cannot be read back as a float
    expect(markdown).toContain('subtotal: "56800.00"');
    expect(markdown).toContain('total_due: "56800.00"');
  });
});
