import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import { addDays } from '../core/dates';
import { DEMO_PROFILE } from '../core/demo';
import { parseInvoice } from '../core/schema';
import { parseInvoiceDocument } from '../render/markdown';
import { findDocument, openStore, writeDocument, type Store } from './store';
import { recordPayment, setInvoiceStatus } from './update';

const NOW = '2026-07-01';

function repo(): { store: Store; path: string } {
  const root = mkdtempSync(join(tmpdir(), 'invoicer-update-'));
  writeFileSync(join(root, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
  const store = openStore({ root });
  const issued = '2026-06-12';
  const { path } = writeDocument(
    store,
    parseInvoice(
      {
        type: 'invoice',
        number: '2026-0007',
        issued,
        due: addDays(issued, 14),
        duzp: issued,
        client: { id: 'acme', name: 'Acme s.r.o.', address: [] },
        items: [
          { description: 'Platforma', qty: '1', unit_price: '1000' },
          { description: 'Konzultace', qty: '2', unit_price: '500' },
        ],
        status: 'draft',
      },
      { vatRegistered: false },
    ),
  );
  return { store, path };
}

function read(store: Store) {
  const found = findDocument(store.root, '2026-0007');
  if (!found) throw new Error('lost the record');
  return parseInvoiceDocument(readFileSync(found.path, 'utf8'), { vatRegistered: false });
}

describe('setInvoiceStatus', () => {
  it('rewrites the record in place, same file, with the new status', () => {
    const { store, path } = repo();
    const result = setInvoiceStatus(store, { number: '2026-0007', status: 'sent' });

    expect(result.path).toBe(path);
    expect(result.previous).toBe('draft');
    expect(result.status).toBe('sent');
    expect(result.changed).toEqual(['stav draft → sent']);
    expect(read(store).invoice.status).toBe('sent');
  });

  it('leaves the sheet byte-identical: paper does not change when money arrives', () => {
    const { store } = repo();
    const before = read(store).body;
    setInvoiceStatus(store, { number: '2026-0007', status: 'paid', now: NOW });
    expect(read(store).body).toBe(before);
  });

  it('keeps the totals and the variable symbol derived', () => {
    const { store } = repo();
    setInvoiceStatus(store, { number: '2026-0007', status: 'sent' });
    const text = readFileSync(findDocument(store.root, '2026-0007')?.path ?? '', 'utf8');
    expect(text).toContain('total_due: "2000.00"');
    expect(text).toContain('variable_symbol: "20260007"');
  });

  it('refuses a number that does not exist, and lists what does', () => {
    const { store } = repo();
    expect(() => setInvoiceStatus(store, { number: '2026-9999', status: 'sent' })).toThrow(
      /no invoice numbered 2026-9999[\s\S]*2026-0007/,
    );
  });

  it('reports no changes when nothing would change', () => {
    const { store } = repo();
    setInvoiceStatus(store, { number: '2026-0007', status: 'sent' });
    const again = setInvoiceStatus(store, { number: '2026-0007', status: 'sent' });
    expect(again.changed).toEqual([]);
  });

  it('appends a dated note when given one', () => {
    const { store } = repo();
    setInvoiceStatus(store, { number: '2026-0007', status: 'overdue', note: 'upomínka', now: NOW });
    expect(read(store).invoice.notes).toEqual([`${NOW}: upomínka`]);
  });
});

describe('recording a payment', () => {
  it('marks it paid and defaults the amount to the invoice total', () => {
    const { store } = repo();
    const result = recordPayment(store, { number: '2026-0007', date: '2026-06-30', now: NOW });

    expect(result.status).toBe('paid');
    expect(result.paid).toEqual({ date: '2026-06-30', amount: '2000.00', method: null });
    const stored = read(store).invoice;
    expect(stored.status).toBe('paid');
    expect(stored.paid).toMatchObject({ date: '2026-06-30', amount: '2000.00' });
  });

  it('defaults the date to the reference day', () => {
    const { store } = repo();
    expect(recordPayment(store, { number: '2026-0007', now: NOW }).paid.date).toBe(NOW);
  });

  it('keeps a partial payment amount and a method', () => {
    const { store } = repo();
    const result = recordPayment(store, {
      number: '2026-0007',
      amount: '1500',
      method: 'bank transfer',
      now: NOW,
    });
    expect(result.paid).toEqual({ date: NOW, amount: '1500.00', method: 'bank transfer' });
  });

  it('is idempotent: recording again does not rewrite a settled payment', () => {
    const { store } = repo();
    recordPayment(store, { number: '2026-0007', amount: '1500', method: 'cash', now: NOW });
    const again = recordPayment(store, { number: '2026-0007', now: NOW });
    expect(again.changed).toEqual([]);
    expect(again.paid).toEqual({ date: NOW, amount: '1500.00', method: 'cash' });
  });

  it('clears the payment when the invoice stops being paid', () => {
    const { store } = repo();
    recordPayment(store, { number: '2026-0007', method: 'cash', now: NOW });
    const reverted = setInvoiceStatus(store, { number: '2026-0007', status: 'sent' });

    expect(reverted.paid).toEqual({ date: null, amount: null, method: null });
    expect(reverted.changed).toContain('zrušena evidence platby');
    expect(read(store).invoice.paid).toMatchObject({ date: null, amount: null, method: null });
  });

  it('does not carry a payment over to a different status', () => {
    const { store } = repo();
    recordPayment(store, { number: '2026-0007', now: NOW });
    setInvoiceStatus(store, { number: '2026-0007', status: 'overdue' });
    const stored = read(store).invoice;
    expect(stored.status).toBe('overdue');
    expect(stored.paid?.date ?? null).toBeNull();
  });
});
