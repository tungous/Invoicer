/**
 * Server-rendered pages, in the same voice as the document itself: monospace,
 * dashed rules, dim/bright hierarchy.
 *
 * The app chrome is dark, like a terminal, but anything that represents paper —
 * the sheet, the PDF — is shown on white with pure black text, so the screen
 * preview and the print agree. Every value that comes from a document is
 * escaped; nothing is ever interpolated raw.
 */

import { formatDate } from '../core/dates';
import { dec, decToMinor, formatMinor, localeFor } from '../core/money';
import type { ClientRecord } from '../invoice/clients';
import { currencyTotals, type CurrencyTotal, type Dashboard, type Outstanding } from '../invoice/summary';
import type { RecordSummary } from '../invoice/store';
import { barChartAscii, barChartSvg, escapeXml as h, type Bar } from './chart';
import { ITEM_ROWS, MAX_ITEM_ROWS, itemRowsUsed } from './form';

/** The application's name, as it appears in the browser tab. */
const APP_NAME = 'Invoicer';

/** A money formatter bound to one currency, in the Czech locale. */
export function formatterFor(currency: string): (minor: bigint) => string {
  return (minor) => formatMinor(minor, currency, { locale: localeFor('cs', currency), decimals: 2 });
}

/** A stored decimal string ('56800.00') as money text. */
export function money(value: string, currency: string): string {
  return formatterFor(currency)(decToMinor(dec(value), 2));
}

function moneyCells(totals: readonly CurrencyTotal[]): string {
  if (totals.length === 0) return '<span class="dim">—</span>';
  return totals
    .map((t) => `<span class="amount">${h(t.display)}</span>`)
    .join('<span class="dim"> · </span>');
}

/** One currency per line: a card that holds two currencies must not wrap. */
function moneyStacked(totals: readonly CurrencyTotal[]): string {
  if (totals.length === 0) return '<span class="dim">—</span>';
  return totals.map((t) => `<div class="amount">${h(t.display)}</div>`).join('');
}

/**
 * Exact per-currency totals over rows that carry their own decimal total.
 * Currencies are never summed together: EUR is not CZK.
 */
function totalsOf(rows: readonly { currency: string; total: string }[]): CurrencyTotal[] {
  const minor = new Map<string, bigint>();
  for (const row of rows) {
    minor.set(row.currency, (minor.get(row.currency) ?? 0n) + decToMinor(dec(row.total), 2));
  }
  return currencyTotals(minor);
}

const BADGE: Record<string, string> = {
  draft: 'dim',
  sent: 'info',
  paid: 'good',
  overdue: 'bad',
  void: 'faint',
};

const STATUS_CS: Record<string, string> = {
  draft: 'návrh',
  sent: 'vystaveno',
  paid: 'zaplaceno',
  overdue: 'po splatnosti',
  void: 'stornováno',
};

function badge(status: string): string {
  return `<span class="badge ${BADGE[status] ?? 'dim'}">${h(STATUS_CS[status] ?? status)}</span>`;
}

export const STYLE = `
:root {
  --bg: #0b0f14;
  --fg: #e2e8f0;
  --dim: #8896a6;
  --faint: #445163;
  --line: #202b38;
  --panel: #111720;
  --accent: #38bdf8;
  --info: #38bdf8;
  --good: #38bdf8;
  --warn: #fbbf24;
  --bad: #f87171;
  --paper: #ffffff;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 14px/1.55 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-ligatures: none;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; text-underline-offset: 2px; }
.wrap { max-width: 1120px; margin: 0 auto; padding: 26px 20px 90px; }
.dim { color: var(--dim); }
.faint { color: var(--faint); }
.amount { font-variant-numeric: tabular-nums; white-space: nowrap; }
.right { text-align: right; }
.nowrap { white-space: nowrap; }

header.top {
  display: flex; align-items: center; justify-content: space-between;
  gap: 18px; flex-wrap: wrap;
  border-bottom: 1px dashed var(--line); padding-bottom: 14px; margin-bottom: 24px;
}
.mark { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; letter-spacing: 0.02em; }
.mark .dim { font-weight: 400; }
.brand-link { display: inline-flex; align-items: center; gap: 8px; color: var(--fg); text-decoration: none; }
.brand-link:hover { text-decoration: none; color: var(--accent); }
.nav-logo { height: 18px; width: 18px; object-fit: contain; filter: invert(1); vertical-align: middle; }
nav { display: flex; align-items: center; }
nav a { margin-left: 16px; color: var(--dim); }
nav a.active { color: var(--fg); border-bottom: 1px solid var(--accent); }
nav a:hover { color: var(--fg); }

h1 { font-size: 20px; font-weight: 700; margin: 0 0 4px; }
h2 { font-size: 13px; font-weight: 400; text-transform: uppercase; letter-spacing: 0.12em;
     color: var(--dim); margin: 0 0 12px; }
p.sub { margin: 0 0 22px; color: var(--dim); }

.grid { display: grid; gap: 16px; margin-top: 16px; }
.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 820px) { .cols-4, .cols-2 { grid-template-columns: 1fr; } }

.panel { border: 1px dashed var(--line); background: var(--panel); padding: 15px 17px; margin-top: 16px; }
.grid > .panel { margin-top: 0; }
.kpi { display: flex; flex-direction: column; justify-content: space-between; height: 100%; }
.kpi .label { color: var(--dim); font-size: 12px; text-transform: uppercase; letter-spacing: 0.1em; }
.kpi .value { font-size: 20px; margin: 8px 0; font-variant-numeric: tabular-nums; }
.kpi .value.small { font-size: 18px; }
.kpi .note { color: var(--faint); font-size: 12px; }

table { width: 100%; border-collapse: collapse; }
th, td { padding: 7px 10px 7px 0; border-bottom: 1px dashed var(--line); text-align: left; vertical-align: baseline; }
th { color: var(--dim); font-weight: 400; font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; }
tr:last-child td { border-bottom: 0; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tbody tr:hover td { background: #161e2b; }

.badge { display: inline-block; padding: 1px 7px; border: 1px solid currentColor; font-size: 12px; }
.badge.good { color: var(--good); } .badge.info { color: var(--info); }
.badge.bad { color: var(--bad); } .badge.dim { color: var(--dim); } .badge.faint { color: var(--faint); }

.chart { display: block; width: 100%; height: auto; margin: 2px 0 6px; }
.chart-grid { stroke: var(--line); stroke-dasharray: 2 4; stroke-width: 1; }
.chart-base { stroke: var(--faint); stroke-width: 1; }
.chart-bar { fill: var(--accent); fill-opacity: 0.82; }
.chart-bar-now { fill-opacity: 1; }
.chart-bar:hover { fill-opacity: 1; }
.chart-tick, .chart-axis { fill: var(--dim); font-size: 11px; font-family: inherit; }
pre.ascii { margin: 10px 0 0; padding: 12px 14px; background: #0d131a; border: 1px dashed var(--line);
            overflow-x: auto; font-size: 12.5px; line-height: 1.5; color: var(--dim); }
pre.ascii b { color: var(--fg); font-weight: 400; }

.paper { background: var(--paper); color: #000; padding: 18px 20px; overflow-x: auto; }
.paper pre { margin: 0; font: 12px/1.35 'JetBrains Mono', monospace; white-space: pre; }
.warn { border: 1px solid var(--warn); color: var(--warn); padding: 10px 14px; margin-bottom: 16px; }
.actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin: 0 0 18px; }
.button {
  appearance: none;
  -webkit-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 1px solid var(--line);
  padding: 6px 12px;
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  border-radius: 0;
  box-sizing: border-box;
  text-decoration: none;
  white-space: nowrap;
  vertical-align: middle;
}
.button:hover {
  border-color: var(--accent);
  color: var(--accent);
  text-decoration: none;
  background: transparent;
}
.button:focus { outline: 0; }
.button.button-bad {
  border-color: var(--line);
  color: var(--bad);
}
.button.button-bad:hover {
  border-color: var(--bad);
  color: var(--bad);
  background: rgba(248, 113, 113, 0.08);
  text-decoration: none;
}

.status-form { display: inline-flex; align-items: center; gap: 8px; margin: 0; }
.status-form label {
  display: inline-block;
  color: var(--dim);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin: 0 0 0 4px;
}
.status-form select {
  appearance: none;
  -webkit-appearance: none;
  width: auto;
  background: #0d131a;
  color: var(--fg);
  border: 1px solid var(--line);
  padding: 6px 28px 6px 10px;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  border-radius: 0;
  cursor: pointer;
  box-sizing: border-box;
  background-image: url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="6" viewBox="0 0 10 6"><path fill="%238896a6" d="M0 0l5 6 5-6z"/></svg>');
  background-repeat: no-repeat;
  background-position: right 8px center;
}
.status-form select:focus { outline: 0; border-color: var(--accent); }
footer { margin-top: 34px; padding-top: 12px; border-top: 1px dashed var(--line);
         color: var(--faint); font-size: 12px; display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.empty { color: var(--dim); padding: 22px 0; }

/* the write form: same voice as the rest, one panel per part of the document */
form label { display: block; color: var(--dim); font-size: 12px; text-transform: uppercase;
             letter-spacing: 0.08em; margin-bottom: 4px; }
form input, form select, form textarea {
  width: 100%; background: #0d131a; color: var(--fg); font: inherit;
  border: 1px solid var(--line); padding: 6px 8px; border-radius: 0;
}
form input:focus, form select:focus, form textarea:focus { outline: 0; border-color: var(--accent); }
form textarea { min-height: 68px; resize: vertical; }
form .field + .field { margin-top: 0; }
form .grid { gap: 12px 16px; }
form .hint { color: var(--faint); font-size: 12px; margin: 12px 0 0; }
form table.items input { padding: 5px 7px; }
form table.items td { padding: 4px 8px 4px 0; border-bottom: 0; }
form .required { color: var(--bad); }
.errors { border: 1px solid var(--bad); color: var(--bad); padding: 10px 14px; margin: 0 0 16px; }
.errors ul { margin: 6px 0 0; padding-left: 18px; }
button.primary { border: 1px solid var(--accent); background: transparent; color: var(--accent);
                 font: inherit; padding: 7px 16px; cursor: pointer; }
button.primary:hover { background: var(--accent); color: var(--bg); }

.date-field { position: relative; }
.datepicker-popup {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 1000;
  background: var(--panel);
  border: 1px solid var(--line);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
  padding: 12px;
  width: 260px;
  user-select: none;
}
.datepicker-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
  font-weight: 600;
  font-size: 13px;
}
.datepicker-header button {
  background: transparent;
  border: 1px solid var(--line);
  color: var(--fg);
  cursor: pointer;
  padding: 2px 8px;
  font-family: inherit;
  font-size: 13px;
}
.datepicker-header button:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.datepicker-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
  font-size: 11px;
  color: var(--dim);
  margin-bottom: 6px;
}
.datepicker-days {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}
.datepicker-day {
  text-align: center;
  padding: 5px 0;
  font-size: 12px;
  cursor: pointer;
}
.datepicker-day:hover {
  background: #1a2230;
  color: var(--accent);
}
.datepicker-day.empty {
  cursor: default;
  background: transparent !important;
}
.datepicker-day.today {
  border: 1px solid var(--line);
}
.datepicker-day.selected {
  background: var(--accent);
  color: #0b0f14;
  font-weight: 700;
}
`;

export interface LayoutOptions {
  title: string;
  /** 'overview' | 'invoices' | 'detail' | 'new' */
  active: string;
  mark: string;
  body: string;
  footer: string;
  /**
   * Offer the write links and forms. Only a dashboard started writable has them
   * behind it; a read-only one must not advertise a door that answers 404.
   */
  writable?: boolean;
  authenticated?: boolean;
}

export function layout(opts: LayoutOptions): string {
  const navItems = [
    { href: '/', label: 'Přehled', key: 'overview' },
    { href: '/invoices', label: 'Faktury', key: 'invoices' },
    { href: '/clients', label: 'Klienti', key: 'clients' },
    ...(opts.writable === true ? [{ href: '/invoices/new', label: 'Nová', key: 'new' }] : []),
  ];
  let nav = navItems
    .map(
      (item) =>
        `<a href="${item.href}"${item.key === opts.active ? ' class="active"' : ''}>${item.label}</a>`,
    )
    .join('');
  if (opts.authenticated === true) {
    nav += `<a href="/logout" style="color:var(--muted);margin-left:16px;" title="Odhlásit se">Odhlásit</a>`;
  }
  const cleanName = opts.mark.replace(/^[*]\s*/, '').trim();
  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(opts.title)}</title>
<link rel="icon" type="image/png" href="/assets/logo.png">
<link rel="apple-touch-icon" href="/assets/logo.png">
<link rel="stylesheet" href="/assets/app.css">
</head>
<body>
<div class="wrap">
<header class="top">
  <div class="mark">
    <a href="/" class="brand-link">
      <img src="/assets/logo.png" class="nav-logo" alt="" width="18" height="18" onerror="this.style.display='none'">
      <span>${h(cleanName)}</span>
    </a>
    <span class="dim"> / fakturace</span>
  </div>
  <nav>${nav}</nav>
</header>
${opts.body}
<footer>${opts.footer}</footer>
</div>
</body>
</html>
`;
}

function seriesBars(dashboard: Dashboard, currency: string): Bar[] {
  const format = formatterFor(currency);
  return dashboard.months.map((month) => {
    const total = month.totals.find((t) => t.currency === currency);
    return {
      label: month.label,
      value: total?.minor ?? 0n,
      display: total?.display ?? format(0n),
    };
  });
}

function chartPanel(dashboard: Dashboard, currency: string, mark: string): string {
  const bars = seriesBars(dashboard, currency);
  const format = formatterFor(currency);
  const billed = bars.filter((bar) => bar.value > 0n).length;
  const svg = barChartSvg({
    bars,
    format,
    title: `Fakturováno po měsících, ${currency}`,
    highlightLast: true,
  });
  const ascii = barChartAscii({ bars, format })
    .split('\n')
    .map((line) => line.replace(/(\S.*)$/, '<b>$1</b>'))
    .join('\n');
  return `<section class="panel">
  <h2>Fakturováno po měsících · ${h(currency)}</h2>
  <div class="dim">${billed} z ${bars.length} měsíců s fakturami · ${h(mark)}</div>
  ${svg}
  <details>
    <summary class="dim" style="cursor:pointer;margin-top:6px">textová verze</summary>
    <pre class="ascii">${ascii}</pre>
  </details>
</section>`;
}

function kpi(label: string, value: string, note: string, small = false): string {
  return `<div class="panel kpi">
  <div class="label">${h(label)}</div>
  <div class="value${small ? ' small' : ''}">${value}</div>
  <div class="note">${note}</div>
</div>`;
}

export interface DashboardView {
  dashboard: Dashboard;
  mark: string;
  root: string;
  writable?: boolean;
  authenticated?: boolean;
}

export function dashboardPage(view: DashboardView): string {
  const { dashboard, mark, root } = view;
  const late = dashboard.outstanding.filter((o) => o.daysLate > 0);
  const paid = dashboard.byStatus.find((bucket) => bucket.status === 'paid');

  const statusRows = dashboard.byStatus
    .map(
      (bucket) =>
        `<tr><td>${badge(bucket.status)}</td><td class="num">${bucket.count}</td>` +
        `<td class="num">${moneyCells(bucket.totals)}</td></tr>`,
    )
    .join('');

  const clientRows = dashboard.topClients
    .map(
      (client) =>
        `<tr><td>${h(client.name)}</td><td class="num">${client.count}</td>` +
        `<td class="num">${moneyCells(client.totals)}</td></tr>`,
    )
    .join('');

  const outstandingRows = dashboard.outstanding
    .slice(0, 10)
    .map(
      (o: Outstanding) =>
        `<tr><td><a href="/invoices/${h(o.number)}">${h(o.number)}</a></td>` +
        `<td class="dim">${h(o.client)}</td>` +
        `<td class="nowrap">${h(formatDate(o.due, 'cs'))}</td>` +
        `<td class="num">${h(money(o.total, o.currency))}</td>` +
        `<td class="num">${o.daysLate > 0 ? `<span class="badge bad">${o.daysLate} dní</span>` : '<span class="dim">—</span>'}</td></tr>`,
    )
    .join('');

  const recentRows = dashboard.recent
    .map(
      (r: RecordSummary) =>
        `<tr><td><a href="/invoices/${h(r.number)}">${h(r.number)}</a></td>` +
        `<td class="nowrap dim">${h(formatDate(r.issued, 'cs'))}</td>` +
        `<td>${h(r.client)}</td>` +
        `<td class="num">${h(money(r.total, r.currency))}</td>` +
        `<td class="num">${badge(r.status)}</td></tr>`,
    )
    .join('');

  const charts = dashboard.currencies.map((currency) => chartPanel(dashboard, currency, mark)).join('');

  const empty = dashboard.count === 0;

  const body = `
<h1>Přehled</h1>
<p class="sub">${empty ? 'Zatím žádné faktury.' : `${dashboard.count} faktur v evidenci · stav k ${h(formatDate(dashboard.asOf, 'cs'))}`}</p>

<section class="grid cols-4">
  ${kpi('Celkem', moneyStacked(dashboard.allTime), 'za všechny roky')}
  ${kpi('Letos', moneyStacked(dashboard.yearToDate), `rok ${h(String(dashboard.asOf.slice(0, 4)))}`)}
  ${kpi('Nezaplaceno', moneyStacked(totalsOf(dashboard.outstanding)), `${dashboard.outstanding.length} faktur, ${late.length} po splatnosti`, true)}
  ${kpi('Zaplaceno', moneyStacked(paid?.totals ?? []), `${paid?.count ?? 0} faktur`, true)}
</section>

${charts || '<section class="panel"><h2>Fakturováno po měsících</h2><div class="empty">Žádná data.</div></section>'}

<section class="grid cols-2">
  <div class="panel">
    <h2>Podle stavu</h2>
    <table><thead><tr><th>Stav</th><th class="num">Počet</th><th class="num">Částka</th></tr></thead>
    <tbody>${statusRows || '<tr><td colspan="3" class="empty">—</td></tr>'}</tbody></table>
  </div>
  <div class="panel">
    <h2>Největší odběratelé</h2>
    <table><thead><tr><th>Odběratel</th><th class="num">Faktur</th><th class="num">Částka</th></tr></thead>
    <tbody>${clientRows || '<tr><td colspan="3" class="empty">—</td></tr>'}</tbody></table>
  </div>
</section>

<section class="panel">
  <h2>Nezaplaceno</h2>
  ${
    outstandingRows
      ? `<table><thead><tr><th>Faktura</th><th>Odběratel</th><th>Splatnost</th><th class="num">Částka</th><th class="num">Po splatnosti</th></tr></thead>
         <tbody>${outstandingRows}</tbody></table>`
      : '<div class="empty">Nic nevisí.</div>'
  }
</section>

<section class="panel">
  <h2>Poslední faktury</h2>
  ${
    recentRows
      ? `<table><thead><tr><th>Faktura</th><th>Vystaveno</th><th>Odběratel</th><th class="num">Částka</th><th class="num">Stav</th></tr></thead>
         <tbody>${recentRows}</tbody></table>`
      : '<div class="empty">Zatím nic.</div>'
  }
</section>
${issueList(dashboard.issues)}`;

  return layout({
    title: APP_NAME,
    active: 'overview',
    mark,
    body,
    footer: `<span>${h(root)}</span><span>${h(dashboard.generatedAt.replace('T', ' ').slice(0, 19))}</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
  });
}

function issueList(issues: readonly { path: string; message: string }[]): string {
  if (issues.length === 0) return '';
  const rows = issues
    .map((issue) => `<li><span class="dim">${h(issue.path)}</span> — ${h(issue.message)}</li>`)
    .join('');
  return `<section class="panel" style="margin-top:16px">
  <h2>Poškozené soubory</h2>
  <ul style="margin:0;padding-left:18px">${rows}</ul>
</section>`;
}

export interface ListView {
  records: readonly RecordSummary[];
  issues: readonly { path: string; message: string }[];
  mark: string;
  root: string;
  year?: number;
  status?: string;
  years: readonly number[];
  writable?: boolean;
  authenticated?: boolean;
}

export function listPage(view: ListView): string {
  const filters = ['', 'draft', 'sent', 'paid', 'overdue', 'void']
    .map((status) => {
      const label = status === '' ? 'vše' : (STATUS_CS[status] ?? status);
      const active = (view.status ?? '') === status;
      const href = status === '' ? '/invoices' : `/invoices?status=${status}`;
      return `<a href="${href}"${active ? ' class="active"' : ''}>${h(label)}</a>`;
    })
    .join('<span class="faint"> · </span>');

  const rows = view.records
    .map(
      (r) =>
        `<tr><td><a href="/invoices/${h(r.number)}">${h(r.number)}</a></td>` +
        `<td class="nowrap dim">${h(formatDate(r.issued, 'cs'))}</td>` +
        `<td class="nowrap dim">${h(formatDate(r.due, 'cs'))}</td>` +
        `<td>${h(r.client)}</td>` +
        `<td class="num">${h(money(r.total, r.currency))}</td>` +
        `<td class="num">${badge(r.status)}</td></tr>`,
    )
    .join('');

  const body = `
<h1>Faktury</h1>
<p class="sub">${view.records.length} položek · filtr stavu: ${filters}</p>
<section class="panel">
${
  rows
    ? `<table><thead><tr><th>Číslo</th><th>Vystaveno</th><th>Splatnost</th><th>Odběratel</th><th class="num">Částka</th><th class="num">Stav</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="empty">Žádné faktury.</div>'
}
</section>
${issueList(view.issues)}`;

  return layout({
    title: `${APP_NAME} · Faktury`,
    active: 'invoices',
    mark: view.mark,
    body,
    footer: `<span>${h(view.root)}</span><span>${view.records.length} faktur</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
  });
}

export interface ClientsView {
  clients: readonly ClientRecord[];
  issues: readonly { path: string; message: string }[];
  mark: string;
  root: string;
  writable?: boolean;
  authenticated?: boolean;
}

/**
 * The client directory. Nothing is stored separately: every row is derived from
 * the invoices, and "Zopakovat" opens the create form with the last invoice's
 * items already filled in — the monthly invoice becomes a review, not typing.
 */
export function clientsPage(view: ClientsView): string {
  const rows = view.clients
    .map((client) => {
      const details = [
        client.ico ? `IČO ${client.ico}` : '',
        client.email ? client.email : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const newHref = `/invoices/new?client=${encodeURIComponent(client.name)}`;
      const repeatHref = `${newHref}&repeat=1`;
      const actions =
        view.writable === true
          ? `<a class="button" href="${h(newHref)}">Nová</a>
             <a class="button" href="${h(repeatHref)}" title="Nová faktura s položkami z poslední faktury">Zopakovat</a>`
          : '';
      return (
        `<tr><td><strong>${h(client.name)}</strong>` +
        (details ? `<div class="dim" style="font-size:12px">${h(details)}</div>` : '') +
        `</td>` +
        `<td class="dim" style="font-size:12px">${
          client.address.length > 0 ? client.address.map((line) => h(line)).join('<br>') : '—'
        }</td>` +
        `<td class="num">${client.count}</td>` +
        `<td class="nowrap dim"><a href="/invoices/${h(client.lastNumber)}">${h(formatDate(client.lastIssued, 'cs'))}</a></td>` +
        `<td class="num">${h(money(client.lastTotal, client.lastCurrency))}</td>` +
        `<td class="num nowrap">${actions}</td></tr>`
      );
    })
    .join('');

  const body = `
<h1>Klienti</h1>
<p class="sub">${view.clients.length} odběratelů z uložených faktur${
    view.writable === true ? ' · „Zopakovat“ předvyplní položky z poslední faktury' : ''
  }</p>
<section class="panel">
${
  rows
    ? `<table><thead><tr><th>Odběratel</th><th>Adresa</th><th class="num">Faktur</th><th>Poslední</th><th class="num">Částka</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="empty">Zatím žádní odběratelé. Vzniknou první fakturou.</div>'
}
</section>
${issueList(view.issues)}`;

  return layout({
    title: `${APP_NAME} · Klienti`,
    active: 'clients',
    mark: view.mark,
    body,
    footer: `<span>${h(view.root)}</span><span>${view.clients.length} klientů</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
  });
}

export interface DetailPayment {
  beneficiary: string;
  account?: string | null;
  iban: string;
  bic?: string | null;
  bank?: string | null;
  variableSymbol: string;
  qrDataUri?: string | null;
}

export interface DetailView {
  number: string;
  client: string;
  status: string;
  type: string;
  issued: string;
  due: string;
  duzp: string;
  currency: string;
  /** formatted for display by the caller */
  total: string;
  variableSymbol: string;
  payment?: DetailPayment;
  /** the recorded settlement, when there is one; every value already formatted */
  paid: { date: string; amount: string | null; method: string | null } | null;
  /** every money value already formatted */
  items: { description: string; qty: string; unit: string; unitPrice: string; total: string }[];
  sheet: string;
  drifted: boolean;
  hasPdf: boolean;
  /** whether an ISDOC export is already on disk; the route generates one if not */
  hasIsdoc: boolean;
  mark: string;
  /** the record path, absolute */
  path: string;
  /** just the file name, for display; the full path goes in the title */
  fileName: string;
  writable?: boolean;
  authenticated?: boolean;
}

export function detailPage(view: DetailView): string {
  const itemRows = view.items
    .map(
      (item) =>
        `<tr><td>${h(item.description)}</td><td class="num">${h(item.qty)}${item.unit ? ' ' + h(item.unit) : ''}</td>` +
        `<td class="num">${h(item.unitPrice)}</td>` +
        `<td class="num">${h(item.total)}</td></tr>`,
    )
    .join('');

  const body = `
<h1>Faktura ${h(view.number)}</h1>
<p class="sub">${h(view.client)} · ${badge(view.status)} · celkem <span class="amount">${h(view.total)}</span></p>

${
  view.drifted
    ? '<div class="warn">Uložený list se liší od průvodních dat. Tisk by neodpovídal evidenci — přegenerujte dokument.</div>'
    : ''
}

<div class="actions">
  ${
    view.writable
      ? `<a class="button" href="/invoices/${h(view.number)}/edit">Upravit</a>`
      : ''
  }
  <a class="button" href="/invoices/${h(view.number)}/pdf">PDF</a>
  <a class="button" href="/invoices/${h(view.number)}/isdoc">ISDOC</a>
  <a class="button" href="/invoices/${h(view.number)}/sheet">List .txt</a>
  ${
    view.writable
      ? `<form method="post" action="/invoices/${h(view.number)}/status" class="status-form">
          <label for="status-select">stav:</label>
          <select id="status-select" name="status">
            <option value="draft"${view.status === 'draft' ? ' selected' : ''}>návrh</option>
            <option value="sent"${view.status === 'sent' ? ' selected' : ''}>vystaveno</option>
            <option value="paid"${view.status === 'paid' ? ' selected' : ''}>zaplaceno</option>
            <option value="overdue"${view.status === 'overdue' ? ' selected' : ''}>po splatnosti</option>
            <option value="void"${view.status === 'void' ? ' selected' : ''}>stornováno</option>
          </select>
          <button class="button" type="submit">Změnit stav</button>
        </form>
        <form method="post" action="/invoices/${h(view.number)}/delete" onsubmit="return confirm('Opravdu smazat fakturu ${h(view.number)}? Tato akce je nevratná.');" style="margin-left:auto;display:inline-flex;">
          <button class="button button-bad" type="submit">Smazat fakturu</button>
        </form>`
      : ''
  }
</div>

<section class="panel">
  <h2>Položky</h2>
  <table><thead><tr><th>Popis</th><th class="num">Množství</th><th class="num">Cena</th><th class="num">Částka</th></tr></thead>
  <tbody>${itemRows}</tbody>
  <tfoot><tr><td colspan="3" class="right dim">Celkem</td><td class="num">${h(view.total)}</td></tr></tfoot>
  </table>
</section>

<section class="grid cols-2" style="margin-top:16px">
  <div class="panel">
    <h2>Údaje</h2>
    <table>
      <tr><td class="dim">Typ</td><td class="right">${h(view.type)}</td></tr>
      <tr><td class="dim">Vystaveno</td><td class="right">${h(formatDate(view.issued, 'cs'))}</td></tr>
      <tr><td class="dim">Splatnost</td><td class="right">${h(formatDate(view.due, 'cs'))}</td></tr>
      <tr><td class="dim">DUZP</td><td class="right">${h(formatDate(view.duzp, 'cs'))}</td></tr>
      <tr><td class="dim">Variabilní symbol</td><td class="right">${h(view.variableSymbol)}</td></tr>
      ${
        view.paid
          ? `<tr><td class="dim">Zaplaceno</td><td class="right">${h(formatDate(view.paid.date, 'cs'))}` +
            (view.paid.amount ? ` · <span class="amount">${h(view.paid.amount)}</span>` : '') +
            (view.paid.method ? ` · ${h(view.paid.method)}` : '') +
            `</td></tr>`
          : ''
      }
    </table>
  </div>
  ${
    view.payment
      ? `<div class="panel">
          <h2>Platba</h2>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;">
            <table style="flex:1;">
              <tr><td class="dim">Příjemce</td><td class="right">${h(view.payment.beneficiary)}</td></tr>
              ${view.payment.account ? `<tr><td class="dim">Účet</td><td class="right">${h(view.payment.account)}</td></tr>` : ''}
              ${view.currency !== 'CZK' || !view.payment.account ? `<tr><td class="dim">IBAN</td><td class="right" style="font-size:12px;">${h(view.payment.iban)}</td></tr>` : ''}
              <tr><td class="dim">Variabilní symbol</td><td class="right">${h(view.payment.variableSymbol)}</td></tr>
              <tr><td class="dim">Částka</td><td class="right amount">${h(view.total)}</td></tr>
            </table>
            ${
              view.payment.qrDataUri
                ? `<div style="display:flex;flex-direction:column;align-items:center;background:#fff;padding:6px;border:1px solid var(--line);flex-shrink:0;">
                    <img src="${view.payment.qrDataUri}" alt="Qr platba" style="width:116px;height:116px;display:block;">
                    <span style="font-size:10px;font-weight:700;letter-spacing:0.04em;color:#000;margin-top:4px;text-transform:none;">Qr platba</span>
                  </div>`
                : ''
            }
          </div>
        </div>`
      : `<div class="panel">
          <h2>Soubor</h2>
          <table>
            <tr><td class="dim">Záznam</td><td class="right" title="${h(view.path)}">${h(view.fileName)}</td></tr>
            <tr><td class="dim">PDF</td><td class="right">${view.hasPdf ? 'na disku' : '<span class="dim">vygeneruje se při otevření</span>'}</td></tr>
            <tr><td class="dim">ISDOC</td><td class="right">${view.hasIsdoc ? 'na disku' : '<span class="dim">vygeneruje se při otevření</span>'}</td></tr>
            <tr><td class="dim">Kontrola</td><td class="right">${view.drifted ? badge('overdue') : '<span class="badge good">v pořádku</span>'}</td></tr>
          </table>
        </div>`
  }
</section>

${
  view.payment
    ? `<section class="panel" style="margin-top:16px">
        <h2>Soubor</h2>
        <table>
          <tr><td class="dim">Záznam</td><td class="right" title="${h(view.path)}">${h(view.fileName)}</td></tr>
          <tr><td class="dim">PDF</td><td class="right">${view.hasPdf ? 'na disku' : '<span class="dim">vygeneruje se při otevření</span>'}</td></tr>
          <tr><td class="dim">ISDOC</td><td class="right">${view.hasIsdoc ? 'na disku' : '<span class="dim">vygeneruje se při otevření</span>'}</td></tr>
          <tr><td class="dim">Kontrola</td><td class="right">${view.drifted ? badge('overdue') : '<span class="badge good">v pořádku</span>'}</td></tr>
        </table>
      </section>`
    : ''
}

<section class="panel" style="margin-top:16px;padding:0">
  <div class="paper"><pre>${h(view.sheet.replace(/\n+$/, ''))}</pre></div>
</section>`;

  return layout({
    title: `${APP_NAME} · ${view.number}`,
    active: 'invoices',
    mark: view.mark,
    body,
    footer: `<span>${h(view.path)}</span><span>${h(view.client)}</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
  });
}

export function notFoundPage(
  number: string,
  known: readonly string[],
  mark: string,
  writable = false,
): string {
  const list = known.length
    ? `<p class="dim">Známá čísla: ${known.map((n) => `<a href="/invoices/${h(n)}">${h(n)}</a>`).join(', ')}</p>`
    : '<p class="dim">Zatím nejsou žádné faktury.</p>';
  return layout({
    title: `${APP_NAME} · 404`,
    active: 'invoices',
    mark,
    body: `<h1>Faktura ${h(number)} nenalezena</h1>${list}`,
    footer: '<span>invoicer</span>',
    ...(writable ? { writable: true } : {}),
  });
}

export interface NewInvoiceView {
  mark: string;
  /** where the record will be written: shown, so where it lands is never a guess */
  root: string;
  /** the number the next write will take (or the existing one, when editing) */
  nextNumber: string;
  /** how many days the profile allows before payment is due */
  dueDays: number;
  /** every field as it should be shown: profile defaults, then what was typed */
  values: Record<string, string>;
  /** what was wrong with the last submission, in Czech, from the form's own rules */
  errors?: readonly string[];
  /** `edit` rewrites an existing record instead of drafting a new number */
  mode?: 'new' | 'edit';
  /** the existing invoice number; required in edit mode */
  number?: string;
  /** how many item rows to show; enough for the record being edited */
  itemRows?: number;
  writable?: boolean;
  authenticated?: boolean;
}

const CURRENCY_CHOICES: readonly (readonly [string, string])[] = [
  ['CZK', 'CZK — koruna'],
  ['EUR', 'EUR — euro'],
];

const LANG_CHOICES: readonly (readonly [string, string])[] = [
  ['cs', 'česky'],
  ['en', 'anglicky'],
];

/** What can sensibly be true the moment an invoice is first written. */
const CREATABLE_STATUSES = ['draft', 'sent', 'paid'];

/**
 * The create form: one panel per part of the document, in the order you would
 * say it out loud — which document, who for, what is on it. Everything the
 * record needs but nobody wants to type is left blank and filled from the
 * profile, and each such field says what it will become.
 *
 * Dates are native date inputs, so the browser hands over YYYY-MM-DD and there
 * is no format to guess at, on a desktop or a phone.
 */
export function newInvoicePage(view: NewInvoiceView): string {
  const v = (name: string) => h(view.values[name] ?? '');
  const chosen = (name: string, option: string) =>
    (view.values[name] ?? '') === option ? ' selected' : '';
  const choices = (name: string, pairs: readonly (readonly [string, string])[]) =>
    pairs
      .map(([value, label]) => `<option value="${h(value)}"${chosen(name, value)}>${h(label)}</option>`)
      .join('');

  const editing = view.mode === 'edit';
  const number = view.number ?? view.nextNumber;
  const rows = Math.min(
    MAX_ITEM_ROWS,
    Math.max(view.itemRows ?? ITEM_ROWS, itemRowsUsed(view.values) + 2),
  );
  const action = editing ? `/invoices/${encodeURIComponent(number)}/edit` : '/invoices';

  const itemRows = Array.from({ length: rows }, (_, index) => index + 1)
    .map(
      (row) => `<tr>
      <td><input name="item_${row}_description" value="${v(`item_${row}_description`)}" aria-label="Popis, řádek ${row}"></td>
      <td><input name="item_${row}_detail" value="${v(`item_${row}_detail`)}" aria-label="Detail, řádek ${row}"></td>
      <td class="num"><input name="item_${row}_qty" value="${v(`item_${row}_qty`)}" inputmode="decimal" aria-label="Množství, řádek ${row}"></td>
      <td><input name="item_${row}_unit" value="${v(`item_${row}_unit`)}" aria-label="Jednotka, řádek ${row}"></td>
      <td class="num"><input name="item_${row}_price" value="${v(`item_${row}_price`)}" inputmode="decimal" aria-label="Cena za jednotku, řádek ${row}"></td>
    </tr>`,
    )
    .join('');

  const problems = view.errors?.length
    ? `<div class="errors">Doklad se neuložil.<ul>${view.errors
        .map((issue) => `<li>${h(issue)}</li>`)
        .join('')}</ul></div>`
    : '';

  const toDisplayDate = (val: string) => {
    if (!val) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val.trim());
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return val;
  };

  const heading = editing ? `Upravit fakturu ${h(number)}` : 'Nová faktura';
  const subtitle = editing
    ? `Číslo <span class="amount">${h(number)}</span> zůstává. Uložením se přepíše záznam i vygenerovaný list; staré PDF a ISDOC se zneplatní. Rok vystavení zůstává stejný.`
    : `Číslo přidělí systém při uložení — <span class="amount">${h(view.nextNumber)}</span>. Uložením vznikne záznam; číslo se pak už nedá vrátit.`;

  const body = `
<h1>${heading}</h1>
<p class="sub">${subtitle}</p>

${problems}

<form method="post" action="${action}">
  <section class="panel">
    <h2>Doklad</h2>
    <div class="grid cols-4">
      <div class="field date-field"><label for="issued">Vystaveno <span class="required">*</span></label>
        <input type="text" id="issued" name="issued" value="${toDisplayDate(v('issued'))}" placeholder="DD/MM/RRRR" autocomplete="off" class="date-input"></div>
      <div class="field date-field"><label for="due">Splatnost</label>
        <input type="text" id="due" name="due" value="${toDisplayDate(v('due'))}" placeholder="DD/MM/RRRR" autocomplete="off" class="date-input"></div>
      <div class="field date-field"><label for="duzp">DUZP</label>
        <input type="text" id="duzp" name="duzp" value="${toDisplayDate(v('duzp'))}" placeholder="DD/MM/RRRR" autocomplete="off" class="date-input"></div>
      <div class="field"><label for="currency">Měna</label>
        <select id="currency" name="currency">${choices('currency', CURRENCY_CHOICES)}</select></div>
      <div class="field"><label for="lang">Jazyk</label>
        <select id="lang" name="lang">${choices('lang', LANG_CHOICES)}</select></div>
      ${
        editing
          ? ''
          : `<div class="field"><label for="status">Stav</label>
        <select id="status" name="status">${choices(
          'status',
          CREATABLE_STATUSES.map((status) => [status, STATUS_CS[status] ?? status] as const),
        )}</select></div>`
      }
    </div>
    <p class="hint">Splatnost a DUZP klidně nechte prázdné: doplní se z profilu — splatnost ${view.dueDays} dní po vystavení, DUZP stejné jako vystavení.${
      editing ? ' Stav a platbu měňte na detailu faktury.' : ''
    }</p>
  </section>

  <section class="panel">
    <h2>Odběratel</h2>
    ${editing ? '' : '<p class="hint" style="margin:0 0 12px">Už známého odběratele najdete v <a href="/clients">seznamu klientů</a>.</p>'}
    <div class="grid cols-2">
      <div class="field"><label for="client_name">Název <span class="required">*</span></label>
        <input id="client_name" name="client_name" value="${v('client_name')}"></div>
      <div class="field"><label for="client_ico">IČO</label>
        <input id="client_ico" name="client_ico" value="${v('client_ico')}"></div>
      <div class="field"><label for="client_dic">DIČ</label>
        <input id="client_dic" name="client_dic" value="${v('client_dic')}"></div>
      <div class="field"><label for="client_country">Země</label>
        <input id="client_country" name="client_country" value="${v('client_country')}"></div>
      <div class="field"><label for="client_email">E-mail</label>
        <input id="client_email" name="client_email" value="${v('client_email')}"></div>
      <div class="field"><label for="client_address">Adresa</label>
        <textarea id="client_address" name="client_address" placeholder="Ulice 45&#10;602 00 Brno">${v('client_address')}</textarea></div>
    </div>
  </section>

  <section class="panel">
    <h2>Položky</h2>
    <table class="items">
      <thead><tr><th>Popis</th><th>Detail / období</th><th class="num">Množství</th><th>Jednotka</th><th class="num">Cena za jednotku</th></tr></thead>
      <tbody>${itemRows}</tbody>
    </table>
    <p class="hint">Řádek, který necháte prázdný, se přeskočí. Cena je za jednotku — množství je 1, když ho nevyplníte. Desetinná čárka i tečka jsou v pořádku (1 500,50).</p>
  </section>

  <section class="panel">
    <h2>Poznámka</h2>
    <textarea id="notes" name="notes" placeholder="řádek do patičky dokladu">${v('notes')}</textarea>
    <p class="hint">Každý řádek se vytiskne v patičce dokladu.</p>
  </section>

  <div class="actions">
    <button class="primary" type="submit">${editing ? 'Uložit změny' : 'Uložit doklad'}</button>
    <a class="button" href="${editing ? `/invoices/${encodeURIComponent(number)}` : '/invoices'}">Zrušit</a>
  </div>
</form>
<script>
(function() {
  const MONTHS_CS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];
  const WEEKDAYS_CS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];

  let activePopup = null;
  let activeInput = null;

  function parseInputDate(val) {
    if (!val) return new Date();
    const parts = val.trim().split(/[\/.]/);
    if (parts.length === 3) {
      if (parts[0].length === 4) return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      return new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
    }
    return new Date();
  }

  function closePopup() {
    if (activePopup) {
      activePopup.remove();
      activePopup = null;
      activeInput = null;
    }
  }

  function openPicker(input) {
    closePopup();
    activeInput = input;
    const initial = parseInputDate(input.value);
    let viewYear = initial.getFullYear();
    let viewMonth = initial.getMonth();

    const popup = document.createElement('div');
    popup.className = 'datepicker-popup';

    function render() {
      popup.innerHTML = '';
      const header = document.createElement('div');
      header.className = 'datepicker-header';

      const prev = document.createElement('button');
      prev.type = 'button';
      prev.textContent = '<';
      prev.onclick = (e) => {
        e.stopPropagation();
        viewMonth--;
        if (viewMonth < 0) { viewMonth = 11; viewYear--; }
        render();
      };

      const title = document.createElement('span');
      title.textContent = MONTHS_CS[viewMonth] + ' ' + viewYear;

      const next = document.createElement('button');
      next.type = 'button';
      next.textContent = '>';
      next.onclick = (e) => {
        e.stopPropagation();
        viewMonth++;
        if (viewMonth > 11) { viewMonth = 0; viewYear++; }
        render();
      };

      header.appendChild(prev);
      header.appendChild(title);
      header.appendChild(next);
      popup.appendChild(header);

      const weekdays = document.createElement('div');
      weekdays.className = 'datepicker-weekdays';
      WEEKDAYS_CS.forEach((day) => {
        const d = document.createElement('span');
        d.textContent = day;
        weekdays.appendChild(d);
      });
      popup.appendChild(weekdays);

      const daysGrid = document.createElement('div');
      daysGrid.className = 'datepicker-days';

      const firstDay = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;
      const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

      for (let i = 0; i < firstDay; i++) {
        const empty = document.createElement('div');
        empty.className = 'datepicker-day empty';
        daysGrid.appendChild(empty);
      }

      const today = new Date();
      for (let d = 1; d <= daysInMonth; d++) {
        const cell = document.createElement('div');
        cell.className = 'datepicker-day';
        cell.textContent = String(d);

        if (viewYear === today.getFullYear() && viewMonth === today.getMonth() && d === today.getDate()) {
          cell.classList.add('today');
        }

        const currVal = parseInputDate(activeInput.value);
        if (activeInput.value && viewYear === currVal.getFullYear() && viewMonth === currVal.getMonth() && d === currVal.getDate()) {
          cell.classList.add('selected');
        }

        cell.onclick = (e) => {
          e.stopPropagation();
          const dd = String(d).padStart(2, '0');
          const mm = String(viewMonth + 1).padStart(2, '0');
          activeInput.value = dd + '/' + mm + '/' + viewYear;
          activeInput.dispatchEvent(new Event('change', { bubbles: true }));
          closePopup();
        };
        daysGrid.appendChild(cell);
      }
      popup.appendChild(daysGrid);
    }

    render();
    input.parentElement.appendChild(popup);
    activePopup = popup;
  }

  document.querySelectorAll('.date-input').forEach((input) => {
    input.addEventListener('focus', () => openPicker(input));
    input.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!activePopup || activeInput !== input) openPicker(input);
    });
  });

  document.addEventListener('click', (e) => {
    if (activePopup && !activePopup.contains(e.target)) {
      closePopup();
    }
  });
})();
</script>`;

  return layout({
    title: `${APP_NAME} · ${editing ? `Upravit ${number}` : 'Nová faktura'}`,
    active: editing ? 'invoices' : 'new',
    mark: view.mark,
    body,
    footer: editing
      ? `<span>${h(view.root)}</span><span>${h(number)}</span>`
      : `<span>uloží se do ${h(view.root)}</span><span>číslo bude ${h(view.nextNumber)}</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
  });
}

export function loginPage(opts: { error?: string; next?: string } = {}): string {
  const errorBanner = opts.error
    ? `<div style="background:rgba(248,81,73,0.15);border:1px solid #f85149;color:#ff7b72;padding:10px 14px;border-radius:6px;font-size:13px;margin-bottom:16px;text-align:center;">${h(opts.error)}</div>`
    : '';
  const nextInput = opts.next ? `<input type="hidden" name="next" value="${h(opts.next)}">` : '';

  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoicer · Přihlášení</title>
<link rel="icon" type="image/png" href="/assets/logo.png">
<link rel="apple-touch-icon" href="/assets/logo.png">
<link rel="stylesheet" href="/assets/app.css">
<style>
  body {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
    margin: 0;
    background: var(--bg);
  }
  .login-card {
    width: 100%;
    max-width: 360px;
    padding: 32px;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.4);
  }
  .login-btn {
    width: 100%;
    padding: 10px;
    background: var(--accent);
    color: #0b0f14;
    border: none;
    border-radius: 6px;
    font-weight: 600;
    font-size: 14px;
    cursor: pointer;
    margin-top: 16px;
    transition: opacity 0.15s;
  }
  .login-btn:hover { opacity: 0.9; }
</style>
</head>
<body>
  <div class="login-card">
    <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:24px;">
      <img src="/assets/logo.png" class="nav-logo" alt="" width="24" height="24" onerror="this.style.display='none'">
      <span style="font-weight:700;font-size:16px;color:var(--fg);">Invoicer</span>
    </div>
    ${errorBanner}
    <form method="POST" action="/login">
      ${nextInput}
      <div style="margin-bottom:12px;">
        <label for="password" style="display:block;font-size:12px;color:var(--muted);margin-bottom:6px;">Heslo</label>
        <input type="password" id="password" name="password" required autofocus style="width:100%;padding:10px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <button type="submit" class="login-btn">Přihlásit se</button>
    </form>
  </div>
</body>
</html>`;
}
