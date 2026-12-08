import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import { addDays } from '../core/dates';
import { DEMO_PROFILE } from '../core/demo';
import { parseInvoice } from '../core/schema';
import { buildChartSeries, dashboard, monthLabel } from './summary';
import { openStore, writeDocument, type Store } from './store';

function repo(): Store {
  const root = mkdtempSync(join(tmpdir(), 'invoicer-summary-'));
  writeFileSync(join(root, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
  return openStore({ root });
}

interface Spec {
  month: string;
  sequence: number;
  client?: string;
  currency?: string;
  status?: string;
  qty?: string;
  price?: string;
}

function seed(store: Store, spec: Spec): void {
  const issued = `${spec.month}-05`;
  const invoice = parseInvoice(
    {
      type: 'invoice',
      number: `${spec.month.slice(0, 4)}-${String(spec.sequence).padStart(4, '0')}`,
      currency: spec.currency ?? 'CZK',
      issued,
      due: addDays(issued, 14),
      duzp: issued,
      client: { name: spec.client ?? 'Acme s.r.o.', address: [] },
      items: [{ description: 'Práce', qty: spec.qty ?? '1', unit_price: spec.price ?? '100' }],
      status: spec.status ?? 'draft',
    },
    { vatRegistered: false },
  );
  writeDocument(store, invoice);
}

const NOW = '2026-10-17';

describe('the month series', () => {
  it('is contiguous and ends at the reference month', () => {
    const report = dashboard(repo().root, { now: NOW });
    expect(report.months).toHaveLength(12);
    expect(report.months[0]?.month).toBe('2025-11');
    expect(report.months[0]?.label).toBe('lis 2025');
    expect(report.months[11]?.month).toBe('2026-10');
    expect(report.asOf).toBe(NOW);
  });

  it('zero-fills a month with no invoices instead of leaving a hole', () => {
    const store = repo();
    seed(store, { month: '2026-06', sequence: 1, status: 'sent' });
    const report = dashboard(store.root, { now: NOW });

    const june = report.months.find((m) => m.month === '2026-06');
    const july = report.months.find((m) => m.month === '2026-07');
    expect(june?.count).toBe(1);
    expect(july?.count).toBe(0);
    expect(july?.totals).toEqual([]);
  });

  it('honours a shorter window', () => {
    const report = dashboard(repo().root, { now: NOW, months: 3 });
    expect(report.months.map((m) => m.month)).toEqual(['2026-08', '2026-09', '2026-10']);
  });

  it('produces a full series for an empty repo', () => {
    const report = dashboard(repo().root, { now: NOW });
    expect(report.count).toBe(0);
    expect(report.months).toHaveLength(12);
    expect(report.months.every((m) => m.count === 0)).toBe(true);
    expect(report.allTime).toEqual([]);
    expect(report.outstanding).toEqual([]);
    expect(report.topClients).toEqual([]);
  });

  it('ignores an invoice outside the window but still counts it overall', () => {
    const store = repo();
    seed(store, { month: '2024-01', sequence: 1, price: '500' });
    const report = dashboard(store.root, { now: NOW });
    expect(report.count).toBe(1);
    expect(report.allTime.map((t) => t.minor)).toEqual([50000n]);
    expect(report.months.every((m) => m.count === 0)).toBe(true);
  });
});

describe('currency', () => {
  it('never sums different currencies together', () => {
    const store = repo();
    seed(store, { month: '2026-06', sequence: 1, price: '100' });
    seed(store, { month: '2026-06', sequence: 2, currency: 'EUR', price: '200' });
    seed(store, { month: '2026-07', sequence: 3, price: '300' });

    const report = dashboard(store.root, { now: NOW });
    expect(report.currencies).toEqual(['CZK', 'EUR']);
    expect(report.allTime.map((t) => [t.currency, t.minor])).toEqual([
      ['CZK', 40000n],
      ['EUR', 20000n],
    ]);

    // and the same is true within one month
    const june = report.months.find((m) => m.month === '2026-06');
    expect(june?.totals.map((t) => [t.currency, t.minor])).toEqual([
      ['CZK', 10000n],
      ['EUR', 20000n],
    ]);
  });

  it('counts year-to-date against the reference year only', () => {
    const store = repo();
    seed(store, { month: '2025-12', sequence: 1, price: '100' });
    seed(store, { month: '2026-01', sequence: 1, price: '200' });
    const report = dashboard(store.root, { now: NOW });
    expect(report.yearToDate.map((t) => t.minor)).toEqual([20000n]);
    expect(report.allTime.map((t) => t.minor)).toEqual([30000n]);
  });

  it('formats the totals for display', () => {
    const store = repo();
    seed(store, { month: '2026-06', sequence: 1, price: '1234.56' });
    const report = dashboard(store.root, { now: NOW });
    expect(report.allTime[0]?.minor).toBe(123456n);
    // formatMinor normalises the separators to plain spaces, so the sheet and
    // the screen can never disagree about a non-breaking space
    expect(report.allTime[0]?.display).toBe('1 234,56 Kč');
  });
});

describe('breakdowns', () => {
  it('groups by status in lifecycle order', () => {
    const store = repo();
    seed(store, { month: '2026-01', sequence: 1, status: 'paid' });
    seed(store, { month: '2026-02', sequence: 2, status: 'sent' });
    seed(store, { month: '2026-03', sequence: 3, status: 'overdue' });
    seed(store, { month: '2026-04', sequence: 4, status: 'draft' });

    const report = dashboard(store.root, { now: NOW });
    expect(report.byStatus.map((b) => [b.status, b.count])).toEqual([
      ['draft', 1],
      ['sent', 1],
      ['overdue', 1],
      ['paid', 1],
    ]);
  });

  it('ranks clients by billed volume, not by count', () => {
    const store = repo();
    seed(store, { month: '2026-01', sequence: 1, client: 'Acme s.r.o.', price: '100' });
    seed(store, { month: '2026-02', sequence: 2, client: 'Acme s.r.o.', price: '100' });
    seed(store, { month: '2026-03', sequence: 3, client: 'Beta a.s.', price: '150' });

    const report = dashboard(store.root, { now: NOW });
    expect(report.topClients.map((c) => [c.name, c.count])).toEqual([
      ['Acme s.r.o.', 2],
      ['Beta a.s.', 1],
    ]);
  });
});

describe('outstanding', () => {
  it('holds what is issued and unpaid, oldest first, with days past due', () => {
    const store = repo();
    seed(store, { month: '2026-06', sequence: 1, status: 'paid' });
    seed(store, { month: '2026-08', sequence: 2, status: 'sent' });
    seed(store, { month: '2026-09', sequence: 3, status: 'overdue' });
    seed(store, { month: '2026-10', sequence: 4, status: 'draft' });

    const report = dashboard(store.root, { now: NOW });
    // paid and draft are not outstanding; sent and overdue are
    expect(report.outstanding.map((o) => o.number)).toEqual(['2026-0002', '2026-0003']);
    // due 19. 8. and 19. 9. against 17. 10.
    expect(report.outstanding.map((o) => o.daysLate)).toEqual([59, 28]);
  });

  it('reports zero days late for something not yet due', () => {
    const store = repo();
    seed(store, { month: '2026-10', sequence: 1, status: 'sent' });
    // issued 5. 10., due 19. 10., so a week before the reference date
    const report = dashboard(store.root, { now: '2026-10-12' });
    expect(report.outstanding[0]?.daysLate).toBe(0);
  });
});

describe('recent', () => {
  it('is newest first', () => {
    const store = repo();
    seed(store, { month: '2026-01', sequence: 1 });
    seed(store, { month: '2026-02', sequence: 2 });
    seed(store, { month: '2026-03', sequence: 3 });
    const report = dashboard(store.root, { now: NOW });
    expect(report.recent.map((r) => r.number)).toEqual(['2026-0003', '2026-0002', '2026-0001']);
  });
});

describe('broken input', () => {
  it('reports an unreadable document instead of failing the whole report', () => {
    const store = repo();
    seed(store, { month: '2026-06', sequence: 1, status: 'sent' });
    writeFileSync(join(store.root, '2026', 'broken.md'), 'not a document\n', 'utf8');
    const report = dashboard(store.root, { now: NOW });
    expect(report.count).toBe(1);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.message).toMatch(/front matter/);
  });
});

describe('void invoices', () => {
  it('excludes void invoices from revenue totals while keeping them in byStatus', () => {
    const store = repo();
    seed(store, { month: '2026-06', sequence: 1, status: 'sent', price: '1000' });
    seed(store, { month: '2026-06', sequence: 2, status: 'void', price: '5000' });
    const report = dashboard(store.root, { now: NOW });
    expect(report.allTime.find((t) => t.currency === 'CZK')?.minor).toBe(100000n);
    expect(report.yearToDate.find((t) => t.currency === 'CZK')?.minor).toBe(100000n);
    const voidBucket = report.byStatus.find((b) => b.status === 'void');
    expect(voidBucket?.count).toBe(1);
    expect(voidBucket?.totals[0]?.minor).toBe(500000n);
  });
});

describe('monthLabel', () => {
  it('names Czech months', () => {
    expect(monthLabel(2026, 1)).toBe('led 2026');
    expect(monthLabel(2026, 6)).toBe('čvn 2026');
    expect(monthLabel(2026, 12)).toBe('pro 2026');
  });
});

describe('buildChartSeries', () => {
  it('builds 7 daily buckets for week and 30 daily buckets for month', () => {
    const store = repo();
    seed(store, { month: '2026-07', sequence: 1, status: 'paid', price: '2000' }); // issued 2026-07-05
    const week = buildChartSeries(store.root, { now: '2026-07-08', range: 'week' });
    expect(week.buckets).toHaveLength(7);
    expect(week.buckets.find((b) => b.month === '2026-07-05')?.totals[0]?.minor).toBe(200000n);

    const month = buildChartSeries(store.root, { now: '2026-07-12', range: 'month' });
    expect(month.buckets).toHaveLength(30);
    expect(month.unitLabel).toBe('dní');
  });

  it('switches custom range granularity between daily, weekly, and monthly', () => {
    const store = repo();
    seed(store, { month: '2026-02', sequence: 1, status: 'paid', price: '1500' });
    const weekly = buildChartSeries(store.root, {
      now: NOW,
      range: 'custom',
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(weekly.unitLabel).toBe('týdnů');
    expect(weekly.buckets.reduce((s, b) => s + b.count, 0)).toBe(1);

    const monthly = buildChartSeries(store.root, {
      now: NOW,
      range: 'custom',
      from: '2026-01-01',
      to: '2026-09-30',
    });
    expect(monthly.unitLabel).toBe('měsíců');
    expect(monthly.buckets).toHaveLength(9);
  });
});
