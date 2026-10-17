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
import { currencyTotals, type CurrencyTotal, type Dashboard, type Outstanding } from '../invoice/summary';
import type { RecordSummary } from '../invoice/store';
import { barChartAscii, barChartSvg, escapeXml as h, type Bar } from './chart';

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
  --bg: #080c0a;
  --fg: #cfe6d6;
  --dim: #6d8b78;
  --faint: #3b5446;
  --line: #27402f;
  --panel: #0c1410;
  --accent: #7fd2a3;
  --info: #7fb6d2;
  --good: #7fd2a3;
  --warn: #e2b95f;
  --bad: #e08b7a;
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
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 18px; flex-wrap: wrap;
  border-bottom: 1px dashed var(--line); padding-bottom: 12px; margin-bottom: 24px;
}
.mark { color: var(--accent); font-weight: 700; letter-spacing: 0.02em; }
.mark .dim { font-weight: 400; }
nav a { margin-left: 16px; color: var(--dim); }
nav a.active { color: var(--fg); border-bottom: 1px solid var(--accent); }
nav a:hover { color: var(--fg); }

h1 { font-size: 20px; font-weight: 700; margin: 0 0 4px; }
h2 { font-size: 13px; font-weight: 400; text-transform: uppercase; letter-spacing: 0.12em;
     color: var(--dim); margin: 0 0 12px; }
p.sub { margin: 0 0 22px; color: var(--dim); }

.grid { display: grid; gap: 16px; }
.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 820px) { .cols-4, .cols-2 { grid-template-columns: 1fr; } }

.panel { border: 1px dashed var(--line); background: var(--panel); padding: 15px 17px; }
.panel + .panel { margin-top: 16px; }
.kpi .label { color: var(--dim); font-size: 12px; text-transform: uppercase; letter-spacing: 0.1em; }
.kpi .value { font-size: 21px; margin-top: 6px; font-variant-numeric: tabular-nums; }
.kpi .value.small { font-size: 15px; }
.kpi .note { color: var(--faint); font-size: 12px; margin-top: 4px; }

table { width: 100%; border-collapse: collapse; }
th, td { padding: 7px 10px 7px 0; border-bottom: 1px dashed var(--line); text-align: left; vertical-align: baseline; }
th { color: var(--dim); font-weight: 400; font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; }
tr:last-child td { border-bottom: 0; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tbody tr:hover td { background: #0f1a14; }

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
pre.ascii { margin: 10px 0 0; padding: 12px 14px; background: #060a08; border: 1px dashed var(--line);
            overflow-x: auto; font-size: 12.5px; line-height: 1.5; color: var(--dim); }
pre.ascii b { color: var(--fg); font-weight: 400; }

.paper { background: var(--paper); color: #000; padding: 18px 20px; overflow-x: auto; }
.paper pre { margin: 0; font: 12px/1.35 'JetBrains Mono', monospace; white-space: pre; }
.warn { border: 1px solid var(--warn); color: var(--warn); padding: 10px 14px; margin-bottom: 16px; }
.actions { display: flex; gap: 10px; flex-wrap: wrap; margin: 0 0 18px; }
.button { border: 1px solid var(--line); padding: 6px 12px; color: var(--fg); }
.button:hover { border-color: var(--accent); color: var(--accent); text-decoration: none; }
footer { margin-top: 34px; padding-top: 12px; border-top: 1px dashed var(--line);
         color: var(--faint); font-size: 12px; display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.empty { color: var(--dim); padding: 22px 0; }
`;

export interface LayoutOptions {
  title: string;
  /** 'overview' | 'invoices' | 'detail' */
  active: string;
  mark: string;
  body: string;
  footer: string;
}

export function layout(opts: LayoutOptions): string {
  const nav = [
    { href: '/', label: 'Přehled', key: 'overview' },
    { href: '/invoices', label: 'Faktury', key: 'invoices' },
  ]
    .map(
      (item) =>
        `<a href="${item.href}"${item.key === opts.active ? ' class="active"' : ''}>${item.label}</a>`,
    )
    .join('');
  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(opts.title)}</title>
<link rel="stylesheet" href="/assets/app.css">
</head>
<body>
<div class="wrap">
<header class="top">
  <div class="mark">${h(opts.mark)}<span class="dim"> / fakturace</span></div>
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

<section class="grid cols-2" style="margin-top:16px">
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
    title: `${mark} · Přehled`,
    active: 'overview',
    mark,
    body,
    footer: `<span>${h(root)}</span><span>${h(dashboard.generatedAt.replace('T', ' ').slice(0, 19))}</span>`,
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
    title: `${view.mark} · Faktury`,
    active: 'invoices',
    mark: view.mark,
    body,
    footer: `<span>${h(view.root)}</span><span>${view.records.length} faktur</span>`,
  });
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
  <a class="button" href="/invoices/${h(view.number)}/pdf">PDF</a>
  <a class="button" href="/invoices/${h(view.number)}/isdoc">ISDOC</a>
  <a class="button" href="/invoices/${h(view.number)}/sheet">List .txt</a>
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
  <div class="panel">
    <h2>Soubor</h2>
    <table>
      <tr><td class="dim">Záznam</td><td class="right" title="${h(view.path)}">${h(view.fileName)}</td></tr>
      <tr><td class="dim">PDF</td><td class="right">${view.hasPdf ? 'na disku' : '<span class="dim">vygeneruje se při otevření</span>'}</td></tr>
      <tr><td class="dim">ISDOC</td><td class="right">${view.hasIsdoc ? 'na disku' : '<span class="dim">vygeneruje se při otevření</span>'}</td></tr>
      <tr><td class="dim">Kontrola</td><td class="right">${view.drifted ? badge('overdue') : '<span class="badge good">v pořádku</span>'}</td></tr>
    </table>
  </div>
</section>

<section class="panel" style="margin-top:16px;padding:0">
  <div class="paper"><pre>${h(view.sheet.replace(/\n+$/, ''))}</pre></div>
</section>`;

  return layout({
    title: `${view.number} · ${view.mark}`,
    active: 'invoices',
    mark: view.mark,
    body,
    footer: `<span>${h(view.path)}</span><span>${h(view.client)}</span>`,
  });
}

export function notFoundPage(number: string, known: readonly string[], mark: string): string {
  const list = known.length
    ? `<p class="dim">Známá čísla: ${known.map((n) => `<a href="/invoices/${h(n)}">${h(n)}</a>`).join(', ')}</p>`
    : '<p class="dim">Zatím nejsou žádné faktury.</p>';
  return layout({
    title: `404 · ${mark}`,
    active: 'invoices',
    mark,
    body: `<h1>Faktura ${h(number)} nenalezena</h1>${list}`,
    footer: '<span>invoicer</span>',
  });
}
