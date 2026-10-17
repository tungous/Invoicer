import { describe, expect, it } from 'vitest';
import type { Overview } from './store';
import { moneyText, draftText, listText, statusText } from './report';

describe('moneyText', () => {
  it('formats a decimal the way the report headings do', () => {
    expect(moneyText('12000.00', 'CZK', 'cs')).toBe('12 000,00 Kč');
    expect(moneyText('0', 'CZK', 'cs')).toBe('0,00 Kč');
  });
});

describe('listText', () => {
  const report: Overview = {
    count: 2,
    years: [2026],
    totals: { CZK: '12 500,00 Kč' },
    invoices: [
      {
        number: '2026-0001',
        path: '/tmp/2026/2026-0001.md',
        issued: '2026-07-02',
        due: '2026-07-16',
        status: 'paid',
        client: 'Acme s.r.o.',
        currency: 'CZK',
        total: '12000.00',
        type: 'invoice',
      },
      {
        number: '2026-0002',
        path: '/tmp/2026/2026-0002.md',
        issued: '2026-07-03',
        due: '2026-07-17',
        status: 'sent',
        client: 'Beta a.s.',
        currency: 'CZK',
        total: '500.00',
        type: 'invoice',
      },
    ],
    issues: [],
  };

  it('formats every amount, so no bare decimal leaks into the report', () => {
    const text = listText(report);
    expect(text).toContain('2 faktur, 2026');
    expect(text).toContain('celkem CZK 12 500,00 Kč');
    expect(text).toContain('12 000,00 Kč');
    expect(text).toContain('500,00 Kč');
    expect(text).not.toContain('12000.00');
  });

  it('keeps one line per invoice, with the status last', () => {
    const lines = listText(report).split('\n');
    expect(lines[3]).toMatch(/^ {2}2026-0001 {2}2026-07-02 {2}Acme s\.r\.o\. +12 000,00 Kč {2}paid$/);
    expect(lines[4]).toMatch(/^ {2}2026-0002 .*sent$/);
  });

  it('says so plainly when there is nothing yet', () => {
    expect(listText({ ...report, count: 0, invoices: [], years: [], totals: {} })).toBe(
      'Zatím žádné faktury.',
    );
  });

  it('surfaces a damaged record instead of hiding it', () => {
    const text = listText({ ...report, issues: [{ path: '/tmp/broken.md', message: 'bad yaml' }] });
    expect(text).toContain('! /tmp/broken.md: bad yaml');
  });
});

describe('draftText', () => {
  const draft = {
    number: '2026-0001',
    client: 'Acme s.r.o.',
    type: 'invoice',
    currency: 'CZK',
    lang: 'cs',
    total: '12000.00',
    subtotal: '12000.00',
    issued: '2026-07-02',
    due: '2026-07-16',
    duzp: '2026-07-02',
    variable_symbol: '20260001',
    written: false,
    path: '/tmp/2026/2026-0001.md',
    numberAssigned: false,
    sheet: '+ - - [ Faktura ] - - +',
  };

  it('marks a preview as a preview and formats the total', () => {
    const text = draftText(draft);
    expect(text).toContain('náhled');
    expect(text).toContain('12 000,00 Kč');
    expect(text).toContain('+ - - [ Faktura ] - - +');
  });

  it('says when a number was freshly assigned', () => {
    const text = draftText({ ...draft, written: true, numberAssigned: true });
    expect(text).toContain('uloženo');
    expect(text).toContain('bylo volné a bylo přiděleno');
  });
});

describe('statusText', () => {
  const base = {
    number: '2026-0001',
    path: '/tmp/2026/2026-0001.md',
    status: 'paid',
    previous: 'sent',
    currency: 'CZK',
    lang: 'cs',
    paid: { date: '2026-07-10', amount: '12000.00', method: 'bank transfer' },
    changed: ['stav sent → paid'],
    pages: 1,
    sheet: '+ - - [ Faktura ] - - +',
  };

  it('shows the transition, the settlement and the changes', () => {
    const text = statusText(base);
    expect(text).toContain('Faktura 2026-0001: sent → paid');
    expect(text).toContain('2026-07-10');
    expect(text).toContain('12 000,00 Kč');
    expect(text).toContain('bank transfer');
    expect(text).toContain('stav sent → paid');
  });

  it('omits the payment line when the invoice is not paid', () => {
    const text = statusText({ ...base, status: 'sent', paid: { date: null, amount: null, method: null } });
    expect(text).not.toContain('zaplaceno');
  });

  it('says "beze změny" for a no-op', () => {
    expect(statusText({ ...base, changed: [] })).toContain('beze změny');
  });
});
