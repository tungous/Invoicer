/**
 * The monthly overview: what the dashboard is built from (and, later, a
 * `monthly_summary` tool).
 *
 * Two properties matter more than the shape:
 *
 *  - totals are summed in integer minor units and only formatted at the edge,
 *    so a year of invoices cannot drift by a cent;
 *  - the month series is *contiguous*. A month with no invoices is a zero, not
 *    a gap — a chart with holes in it lies about the shape of the year.
 */

import { addDays, daysBetween, isoToday, parseIsoDate } from '../core/dates';
import { formatMinor, localeFor } from '../core/money';
import { recordSummaries, type RecordSummary, type StoreIssue } from './store';

export interface CurrencyTotal {
  currency: string;
  /** exact, in minor units */
  minor: bigint;
  /** formatted for display, in the Czech locale */
  display: string;
}

export function currencyTotals(minorByCurrency: ReadonlyMap<string, bigint>): CurrencyTotal[] {
  return [...minorByCurrency.entries()]
    .filter(([, minor]) => minor !== 0n)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, minor]) => ({
      currency,
      minor,
      display: formatMinor(minor, currency, { locale: localeFor('cs', currency), decimals: 2 }),
    }));
}

function add(into: Map<string, bigint>, currency: string, minor: bigint): void {
  into.set(currency, (into.get(currency) ?? 0n) + minor);
}

function nested(into: Map<string, Map<string, bigint>>, key: string): Map<string, bigint> {
  const found = into.get(key);
  if (found) return found;
  const fresh = new Map<string, bigint>();
  into.set(key, fresh);
  return fresh;
}

/** Ranked volume, summing minor units across currencies — a ranking only. */
function totalMinor(totals: readonly CurrencyTotal[]): bigint {
  return totals.reduce((sum, t) => sum + t.minor, 0n);
}

const MONTHS_CS = [
  'led',
  'úno',
  'bře',
  'dub',
  'kvě',
  'čvn',
  'čvc',
  'srp',
  'zář',
  'říj',
  'lis',
  'pro',
];

export function monthLabel(year: number, month: number): string {
  return `${MONTHS_CS[month - 1]} ${year}`;
}

export function monthKeyOf(iso: string): string {
  return iso.slice(0, 7);
}

const STATUS_ORDER = ['draft', 'sent', 'overdue', 'paid', 'void'] as const;

export interface MonthBucket {
  /** 'YYYY-MM', the series key */
  month: string;
  /** 'čvn 2026', for the axis */
  label: string;
  count: number;
  totals: CurrencyTotal[];
}

export interface YearBucket {
  year: string;
  count: number;
  totals: CurrencyTotal[];
}

export interface StatusBucket {
  status: string;
  count: number;
  totals: CurrencyTotal[];
}

export interface ClientBucket {
  name: string;
  count: number;
  totals: CurrencyTotal[];
}

export interface Outstanding {
  number: string;
  client: string;
  issued: string;
  due: string;
  currency: string;
  total: string;
  /** days past due at the reference date; 0 when not due yet */
  daysLate: number;
  status: string;
}

export interface Dashboard {
  generatedAt: string;
  /** the reference date the series and the ageing are computed against */
  asOf: string;
  count: number;
  currencies: string[];
  allTime: CurrencyTotal[];
  yearToDate: CurrencyTotal[];
  byYear: YearBucket[];
  months: MonthBucket[];
  byStatus: StatusBucket[];
  topClients: ClientBucket[];
  /** issued and not yet paid, oldest due first */
  outstanding: Outstanding[];
  /** newest first */
  recent: RecordSummary[];
  issues: StoreIssue[];
}

export interface DashboardOptions {
  /** length of the monthly series; default 12 */
  months?: number;
  /** reference date, default today. Injectable so the tests are deterministic */
  now?: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type ChartRange = 'week' | 'month' | '12m' | 'custom';

export interface ChartRangeSeries {
  range: ChartRange;
  from: string;
  to: string;
  unitLabel: string;
  buckets: MonthBucket[];
}

function shortDayLabel(iso: string): string {
  const { d, m } = parseIsoDate(iso);
  return `${d}.${m}.`;
}

/**
 * Build a contiguous time-series of invoice totals for `week` (7 days), `month` (30 days),
 * `12m` (12 months), or `custom` (`from`..`to`, automatically choosing daily, weekly, or monthly buckets).
 */
export function buildChartSeries(
  root: string,
  opts: { now?: string; range?: string; from?: string; to?: string } = {},
): ChartRangeSeries {
  const asOf = opts.now ?? isoToday();
  const rawRange = (opts.range ?? '12m').toLowerCase();
  const range: ChartRange =
    rawRange === 'week' || rawRange === 'month' || rawRange === 'custom' ? rawRange : '12m';

  if (range === '12m') {
    const d = dashboard(root, opts.now ? { now: opts.now } : {});
    return {
      range: '12m',
      from: `${d.months[0]?.month ?? asOf.slice(0, 7)}-01`,
      to: asOf,
      unitLabel: 'měsíců',
      buckets: d.months,
    };
  }

  let from = range === 'week' ? addDays(asOf, -6) : addDays(asOf, -29);
  let to = asOf;
  if (range === 'custom') {
    const isoRe = /^\d{4}-\d{2}-\d{2}$/;
    if (opts.from && isoRe.test(opts.from)) from = opts.from;
    if (opts.to && isoRe.test(opts.to)) to = opts.to;
    if (from > to) [from, to] = [to, from];
  }

  const spanDays = Math.max(1, daysBetween(from, to) + 1);
  const { records } = recordSummaries(root);
  const buckets: MonthBucket[] = [];
  const bucketMinor = new Map<string, Map<string, bigint>>();
  const byKey = new Map<string, MonthBucket>();

  if (spanDays <= 45) {
    for (let i = 0; i < spanDays; i++) {
      const key = addDays(from, i);
      const b: MonthBucket = { month: key, label: shortDayLabel(key), count: 0, totals: [] };
      buckets.push(b);
      byKey.set(key, b);
      bucketMinor.set(key, new Map());
    }
    for (const r of records) {
      if (r.status === 'void' || r.issued < from || r.issued > to) continue;
      const b = byKey.get(r.issued);
      if (b) {
        b.count += 1;
        add(nested(bucketMinor, b.month), r.currency, r.minor);
      }
    }
    for (const b of buckets) b.totals = currencyTotals(bucketMinor.get(b.month)!);
    return { range, from, to, unitLabel: 'dní', buckets };
  }

  if (spanDays <= 180) {
    for (let i = 0; i < spanDays; i += 7) {
      const start = addDays(from, i);
      const b: MonthBucket = { month: start, label: shortDayLabel(start), count: 0, totals: [] };
      buckets.push(b);
      bucketMinor.set(start, new Map());
    }
    for (const r of records) {
      if (r.status === 'void' || r.issued < from || r.issued > to) continue;
      const idx = Math.floor(daysBetween(from, r.issued) / 7);
      const b = buckets[Math.min(buckets.length - 1, Math.max(0, idx))];
      if (b) {
        b.count += 1;
        add(nested(bucketMinor, b.month), r.currency, r.minor);
      }
    }
    for (const b of buckets) b.totals = currencyTotals(bucketMinor.get(b.month)!);
    return { range, from, to, unitLabel: 'týdnů', buckets };
  }

  const startRef = parseIsoDate(from);
  const endRef = parseIsoDate(to);
  let y = startRef.y;
  let m = startRef.m;
  while (y < endRef.y || (y === endRef.y && m <= endRef.m)) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const b: MonthBucket = { month: key, label: monthLabel(y, m), count: 0, totals: [] };
    buckets.push(b);
    byKey.set(key, b);
    bucketMinor.set(key, new Map());
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  for (const r of records) {
    if (r.status === 'void' || r.issued < from || r.issued > to) continue;
    const b = byKey.get(monthKeyOf(r.issued));
    if (b) {
      b.count += 1;
      add(nested(bucketMinor, b.month), r.currency, r.minor);
    }
  }
  for (const b of buckets) b.totals = currencyTotals(bucketMinor.get(b.month)!);
  return { range, from, to, unitLabel: 'měsíců', buckets };
}

export function dashboard(root: string, opts: DashboardOptions = {}): Dashboard {
  const span = opts.months ?? 12;
  const asOf = isoToday(opts.now);
  const ref = parseIsoDate(asOf);
  const { records, issues } = recordSummaries(root);

  // the series, oldest first, with no holes
  const months: MonthBucket[] = [];
  const byMonthKey = new Map<string, MonthBucket>();
  for (let i = span - 1; i >= 0; i--) {
    const ordinal = ref.y * 12 + (ref.m - 1) - i;
    const bucket: MonthBucket = {
      month: `${Math.floor(ordinal / 12)}-${String((ordinal % 12) + 1).padStart(2, '0')}`,
      label: monthLabel(Math.floor(ordinal / 12), (ordinal % 12) + 1),
      count: 0,
      totals: [],
    };
    months.push(bucket);
    byMonthKey.set(bucket.month, bucket);
  }

  const monthMinor = new Map<string, Map<string, bigint>>();
  const yearMinor = new Map<string, Map<string, bigint>>();
  const yearCount = new Map<string, number>();
  const allTime = new Map<string, bigint>();
  const yearToDate = new Map<string, bigint>();
  const statusMinor = new Map<string, Map<string, bigint>>();
  const statusCount = new Map<string, number>();
  const clientMinor = new Map<string, Map<string, bigint>>();
  const clientCount = new Map<string, number>();
  const outstanding: Outstanding[] = [];
  const currencies = new Set<string>();

  for (const record of records) {
    currencies.add(record.currency);
    statusCount.set(record.status, (statusCount.get(record.status) ?? 0) + 1);
    add(nested(statusMinor, record.status), record.currency, record.minor);

    if (record.status !== 'void') {
      add(allTime, record.currency, record.minor);
      if (record.issued.startsWith(`${ref.y}-`)) add(yearToDate, record.currency, record.minor);
      const yearKey = record.issued.slice(0, 4);
      if (/^\d{4}$/.test(yearKey)) {
        yearCount.set(yearKey, (yearCount.get(yearKey) ?? 0) + 1);
        add(nested(yearMinor, yearKey), record.currency, record.minor);
      }

      const bucket = byMonthKey.get(monthKeyOf(record.issued));
      if (bucket) {
        bucket.count += 1;
        add(nested(monthMinor, bucket.month), record.currency, record.minor);
      }

      clientCount.set(record.client, (clientCount.get(record.client) ?? 0) + 1);
      add(nested(clientMinor, record.client), record.currency, record.minor);
    }

    if (record.status === 'sent' || record.status === 'overdue') {
      const late = ISO_DATE.test(record.due) ? daysBetween(record.due, asOf) : 0;
      outstanding.push({
        number: record.number,
        client: record.client,
        issued: record.issued,
        due: record.due,
        currency: record.currency,
        total: record.total,
        daysLate: late > 0 ? late : 0,
        status: record.status,
      });
    }
  }

  for (const bucket of months) {
    bucket.totals = currencyTotals(monthMinor.get(bucket.month) ?? new Map());
  }

  const byYear = [...yearCount.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([year, count]) => ({
      year,
      count,
      totals: currencyTotals(yearMinor.get(year) ?? new Map()),
    }));

  const byStatus = [...statusCount.entries()]
    .map(([status, count]) => ({
      status,
      count,
      totals: currencyTotals(statusMinor.get(status) ?? new Map()),
    }))
    .sort((a, b) => STATUS_ORDER.indexOf(a.status as never) - STATUS_ORDER.indexOf(b.status as never));

  const topClients = [...clientCount.entries()]
    .map(([name, count]) => ({
      name,
      count,
      totals: currencyTotals(clientMinor.get(name) ?? new Map()),
    }))
    .sort((a, b) => {
      const av = totalMinor(a.totals);
      const bv = totalMinor(b.totals);
      if (av === bv) return a.name.localeCompare(b.name);
      return av > bv ? -1 : 1;
    })
    .slice(0, 8);

  outstanding.sort((a, b) => b.daysLate - a.daysLate || a.due.localeCompare(b.due));

  return {
    generatedAt: new Date().toISOString(),
    asOf,
    count: records.length,
    currencies: [...currencies].sort(),
    allTime: currencyTotals(allTime),
    yearToDate: currencyTotals(yearToDate),
    byYear,
    months,
    byStatus,
    topClients,
    outstanding,
    recent: [...records].reverse().slice(0, 8),
    issues,
  };
}
