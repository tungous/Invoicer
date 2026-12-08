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
import type { Profile } from '../core/profile';
import { currencyTotals, type ChartRangeSeries, type CurrencyTotal, type Dashboard, type MonthBucket, type Outstanding } from '../invoice/summary';
import type { RecordSummary } from '../invoice/store';
import { areaChartSvg, barChartAscii, escapeXml as h, type Bar } from './chart';
import { ITEM_ROWS, MAX_ITEM_ROWS, itemRowsUsed } from './form';

/** The application's name, as it appears in the browser tab. */
const APP_NAME = 'Invoicer';

/** Format an ISO timestamp in Europe/Prague local time (`YYYY-MM-DD HH:MM:SS`). */
function formatPragueDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.replace('T', ' ').slice(0, 19);
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Prague',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(dt);
}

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
    .join('<span class="dim">, </span>');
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
  const cls = BADGE[status] ?? 'dim';
  return `<span class="badge ${cls}">${h(STATUS_CS[status] ?? status)}</span>`;
}

function shadcnSelect(opts: {
  id: string;
  name: string;
  value: string;
  options: readonly (readonly [string, string])[];
  inline?: boolean;
}): string {
  const selected = opts.options.find(([val]) => val === opts.value) ?? opts.options[0];
  const label = selected ? selected[1] : opts.value;
  const items = opts.options
    .map(
      ([val, text]) =>
        `<button type="button" class="ui-select-item" role="option" data-value="${h(val)}" aria-selected="${val === opts.value ? 'true' : 'false'}">` +
        `<span>${h(text)}</span>` +
        `<svg class="ui-select-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg></button>`,
    )
    .join('');
  return `<div class="ui-select${opts.inline ? ' ui-select-inline' : ''}" data-select>
  <input type="hidden" id="${h(opts.id)}" name="${h(opts.name)}" value="${h(opts.value)}">
  <button type="button" class="ui-select-trigger" aria-haspopup="listbox" aria-expanded="false">
    <span class="ui-select-value">${h(label)}</span>
    <svg class="ui-select-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </button>
  <div class="ui-select-content" role="listbox">${items}</div>
</div>`;
}

export const STYLE = `
@view-transition { navigation: auto; }
::view-transition-old(root), ::view-transition-new(root) { animation-duration: 140ms; }
:root {
  color-scheme: dark;
  --bg: #171717;
  --fg: #fafafa;
  --dim: #a1a1aa;
  --faint: #71717a;
  --line: #2a2a2a;
  --line-strong: #404040;
  --panel: #171717;
  --panel-elevated: #212121;
  --inset: #171717;
  --accent: #fafafa;
  --info: #fbbf24;
  --good: #4ade80;
  --warn: #fbbf24;
  --bad: #f87171;
  --paper: #ffffff;
  --mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  --sans: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, sans-serif;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-behavior: smooth; scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.14) transparent; }
::selection { background: rgba(255, 255, 255, 0.16); color: #ffffff; }
:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.35); outline-offset: 2px; }
.table-wrap, .paper, pre.ascii { scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.14) transparent; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 14px/1.55 var(--sans);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
a { color: var(--fg); text-decoration: none; transition: color 0.15s ease; }
a, button, select { touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
input, textarea { -webkit-tap-highlight-color: transparent; caret-color: var(--fg); }
a:hover { color: #ffffff; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: rgba(255,255,255,0.35); }
.wrap { width: 100%; flex: 1; padding: 24px 28px 24px; }
.dim { color: var(--dim); }
.faint { color: var(--faint); }
.amount { font-family: var(--mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
.mono { font-family: var(--mono); white-space: nowrap; }
.right { text-align: right; }
.nowrap { white-space: nowrap; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; }

.shell { display: flex; min-height: 100vh; }
aside.sidebar {
  width: 240px;
  flex-shrink: 0;
  background: var(--bg);
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  position: sticky;
  top: 0;
  height: 100vh;
  overflow: hidden;
  transition: width 0.2s cubic-bezier(0.2, 0, 0, 1);
  z-index: 40;
}
.sidebar-header {
  height: 52px; flex-shrink: 0;
  display: flex; align-items: center; gap: 10px;
  padding: 0 10px;
  border-bottom: 1px solid var(--line);
  text-decoration: none; color: var(--fg);
  overflow: hidden; white-space: nowrap;
}
.sidebar-header:hover { text-decoration: none; color: #ffffff; }
.sidebar-logo-wrap {
  width: 28px; height: 28px; border-radius: 7px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  background: #18181b; border: 1px solid var(--line);
}
.sidebar-logo-wrap .nav-logo { height: 18px; width: 18px; object-fit: contain; }
.sidebar-brand-text { font-size: 14px; font-weight: 600; letter-spacing: -0.01em; transition: opacity 0.14s ease; }
.sidebar-group-label {
  font-size: 11px; font-weight: 500; color: var(--faint);
  padding: 12px 16px 4px; white-space: nowrap; overflow: hidden;
  transition: opacity 0.14s ease;
}
.sidebar-nav { display: flex; flex-direction: column; gap: 2px; flex: 1; padding: 8px; }
.sidebar-link {
  display: flex; align-items: center; gap: 10px;
  height: 32px; padding: 0 8px; border-radius: 6px;
  color: var(--dim); font-size: 13.5px; font-weight: 500;
  white-space: nowrap; overflow: hidden;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.sidebar-link svg { width: 16px; height: 16px; flex-shrink: 0; color: var(--faint); transition: color 0.12s ease; }
.sidebar-link span { transition: opacity 0.14s ease; }
.sidebar-link:hover { color: var(--fg); background: #18181b; text-decoration: none; }
.sidebar-link:hover svg { color: var(--fg); }
.sidebar-link.active { color: #fafafa; background: #27272a; }
.sidebar-link.active svg { color: #fafafa; }
.sidebar-footer { margin-top: auto; height: 52px; padding: 0 8px; border-top: 1px solid var(--line); display: flex; flex-direction: column; justify-content: center; gap: 2px; }
.sidebar-backdrop { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 1150; }
.sidebar-trigger {
  width: 32px; height: 32px; border-radius: 6px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 1px solid transparent; color: var(--dim); cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}
.sidebar-trigger:hover { background: #18181b; border-color: var(--line); color: var(--fg); }
body[data-sidebar="collapsed"] aside.sidebar { width: 49px; }
body[data-sidebar="collapsed"] .sidebar-brand-text,
body[data-sidebar="collapsed"] .sidebar-group-label,
body[data-sidebar="collapsed"] .sidebar-link span { opacity: 0; pointer-events: none; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; }

header.topbar {
  height: 52px;
  border-bottom: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 28px 0 12px;
  gap: 12px;
}
.topbar-left { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.topbar-sep { width: 1px; height: 16px; background: var(--line); }
.topbar-title {
  display: inline-flex; align-items: center; gap: 8px;
  font-size: 13.5px; font-weight: 500; color: var(--dim);
}
.topbar-title strong { color: var(--fg); font-weight: 600; }
.topbar-actions { display: flex; align-items: center; gap: 8px; }
.topbar-actions .button { height: 28px; min-height: 28px; padding: 0 10px; font-size: 12.5px; border-radius: 6px; }
.table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
.payment-flex { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.delete-form { margin-left: auto; display: inline-flex; }
.detail-top { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 4px; }
.detail-header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.detail-header h1 { margin: 0; }
.detail-total { font-size: 24px; font-weight: 600; letter-spacing: -0.025em; color: var(--fg); line-height: 1.2; }

@media (max-width: 960px) {
  .overview-grid { grid-template-columns: 1fr; }
}
@media (max-width: 760px) {
  .overview-kpis { grid-template-columns: 1fr; }
  body { font-size: 13px; }
  aside.sidebar {
    position: fixed; inset: 0 auto 0 0; z-index: 1200;
    width: 240px !important;
    transform: translateX(-100%);
    transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  }
  body[data-sidebar-mobile="open"] aside.sidebar { transform: translateX(0); }
  body[data-sidebar-mobile="open"] .sidebar-backdrop { display: block; }
  body[data-sidebar="collapsed"] .sidebar-brand-text,
  body[data-sidebar="collapsed"] .sidebar-group-label,
  body[data-sidebar="collapsed"] .sidebar-link span { opacity: 1; pointer-events: auto; }
  header.topbar { padding: 10px 14px; height: 50px; }
  .wrap { padding: 14px 12px 20px; }
  .panel { padding: 13px 13px; border-radius: 10px; }
  h1, .detail-total { font-size: 19px; }
  h2 { font-size: 12.5px; margin-bottom: 10px; }
  p.sub { font-size: 12.5px; margin-bottom: 16px; }
  .page-head { margin-bottom: 16px; }
  .kpi { padding: 14px 14px 12px; }
  .kpi-head { font-size: 12px; }
  .kpi .value { font-size: 19px; }
  .kpi .value.small { font-size: 17px; }
  th, td { font-size: 12px; padding: 8px 10px 8px 0; }
  .badge { font-size: 11px; padding: 1px 7px; }
  .payment-flex { flex-direction: column; align-items: stretch; }
  .payment-flex .qr-card { align-self: center; }
  .delete-form { margin-left: 0; }
  .actions { gap: 6px; }
  .button, .seg-item { font-size: 12px; padding: 5px 10px; min-height: 34px; }
  .topbar-actions .button { height: 28px; min-height: 28px; padding: 0 9px; font-size: 11.5px; gap: 5px; border-radius: 6px; }
  .topbar-actions .button svg { width: 13px; height: 13px; }
  .chart-scroll .area-chart { min-width: 640px; }
  .chart-tick, .chart-axis { font-size: 12px; }
  form label { font-size: 11px; }
  form .hint { font-size: 11.5px; }
  form input, form textarea { font-size: 16px; }
  footer { font-size: 11px; padding: 10px 12px; min-height: 44px; }
  .datepicker-popup { max-width: calc(100vw - 28px); }
  form table.items thead { display: none; }
  form table.items, form table.items tbody { display: block; width: 100%; }
  form table.items tr {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
  }
  form table.items tr:last-child { border-bottom: 0; padding-bottom: 0; }
  form table.items td { display: block; padding: 0; text-align: left; }
  form table.items td:nth-child(1),
  form table.items td:nth-child(2) { grid-column: 1 / -1; }
  form table.items td::before {
    content: attr(data-label);
    display: block;
    font-size: 10.5px;
    color: var(--faint);
    margin-bottom: 3px;
  }
}

h1 { font-size: 24px; font-weight: 600; letter-spacing: -0.025em; margin: 0 0 4px; }
h2 { font-size: 13.5px; font-weight: 600; letter-spacing: -0.01em;
     color: var(--fg); margin: 0 0 14px; }
p.sub { margin: 0 0 22px; color: var(--dim); font-size: 13.5px; }

.segmented {
  display: inline-flex; align-items: center; gap: 2px;
  background: var(--panel); border: 1px solid var(--line);
  border-radius: 10px; padding: 3px; margin: -4px 0 20px; flex-wrap: wrap;
}
.seg-item {
  padding: 5px 12px; border-radius: 7px; font-size: 12.5px; font-weight: 500;
  color: var(--dim); border: 1px solid transparent;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.seg-item:hover { color: var(--fg); text-decoration: none; }
.seg-item.active {
  color: #ffffff;
  background: #27272b;
  border-color: rgba(255, 255, 255, 0.10);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
}

.grid { display: grid; gap: 16px; margin-top: 16px; }
.cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 820px) { .cols-4, .cols-3, .cols-2 { grid-template-columns: 1fr; } }

.panel {
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 12px;
  padding: 18px 20px;
  margin-top: 16px;
  transition: border-color 0.18s ease;
}
.grid > .panel,
.wrap > form > .panel:first-child,
.editor-split > form > .panel:first-child,
.editor-split > .preview-pane > .panel:first-child,
.data-table-toolbar + .panel,
.export-panel + .panel { margin-top: 0; }
.kpi { display: flex; flex-direction: column; justify-content: space-between; padding: 18px 20px 14px; }
.kpi:hover, .summary-card:hover { border-color: var(--line-strong); }
.kpi-head { display: flex; align-items: center; gap: 7px; color: var(--dim); font-size: 13px; font-weight: 500; }
.kpi-head svg { width: 15px; height: 15px; color: var(--faint); flex-shrink: 0; }
.kpi-head .kpi-delta { margin-left: auto; gap: 4px; font-variant-numeric: tabular-nums; }
.kpi-head .kpi-delta svg { width: 13px; height: 13px; color: currentColor; }
.kpi-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 12px 0 10px; flex-wrap: wrap; }
.kpi .value { font-family: var(--mono); font-size: 24px; font-weight: 600; letter-spacing: -0.025em; font-variant-numeric: tabular-nums; line-height: 1.2; }
.kpi .value.small { font-size: 21px; }
.kpi-spark { display: block; width: 100%; height: 42px; margin-top: 2px; overflow: visible; }
.overview-grid { display: grid; grid-template-columns: minmax(250px, 1fr) 2fr; gap: 12px; align-items: stretch; }
.overview-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.overview-kpis > .panel { margin-top: 0; }
.summary-card { display: flex; flex-direction: column; padding: 18px 20px; margin-top: 0; }
.summary-label { display: flex; align-items: center; gap: 7px; color: var(--dim); font-size: 13px; font-weight: 500; }
.summary-label svg { width: 15px; height: 15px; color: var(--faint); flex-shrink: 0; }
.summary-label .badge { margin-left: auto; }
.summary-value { font-family: var(--mono); font-size: 26px; font-weight: 600; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; line-height: 1.2; margin: 12px 0 14px; }
.summary-breakdown { background: rgba(255, 255, 255, 0.025); border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; margin-top: auto; }
.summary-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 5px 0; font-size: 13px; color: var(--dim); }
.summary-line .mono { color: var(--fg); font-variant-numeric: tabular-nums; }

table { width: 100%; border-collapse: collapse; }
th, td { padding: 10px 12px 10px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.06); text-align: left; vertical-align: middle; }
th { color: var(--faint); font-weight: 500; font-size: 12px; }
tr:last-child td { border-bottom: 0; }
tbody tr { transition: background-color 0.12s ease; }
.panel table:not(.items) tbody tr:hover td { background: rgba(255, 255, 255, 0.02); }
td.num, th.num { text-align: right; font-family: var(--mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
.data-table th, .data-table td { padding: 10px 20px 10px 0; }
.data-table th:last-child, .data-table td:last-child { padding-right: 0; }
.data-table th.num + th:not(.num), .data-table td.num + td:not(.num) { padding-left: 16px; }
.data-table .btn-group .button { height: 22px; min-height: 22px; padding: 0 8px; font-size: 11.5px; line-height: 1; }
.ui-select { position: relative; width: 100%; }
.ui-select-inline { width: auto; min-width: 148px; }
.ui-select-trigger {
  width: 100%; height: 36px;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  background: var(--bg); color: var(--fg);
  border: 1px solid var(--line); border-radius: 6px; padding: 0 10px;
  font: inherit; font-size: 13.5px; cursor: pointer; text-align: left;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.ui-select-trigger:hover { border-color: var(--line-strong); }
.ui-select[data-open="true"] .ui-select-trigger {
  border-color: var(--line-strong); box-shadow: 0 0 0 2px rgba(212, 212, 216, 0.14);
}
.ui-select-chevron { color: var(--faint); flex-shrink: 0; transition: transform 0.14s ease; }
.ui-select[data-open="true"] .ui-select-chevron { transform: rotate(180deg); }
.ui-select-content {
  position: absolute; top: calc(100% + 4px); left: 0; right: 0; min-width: 100%; z-index: 1050;
  background: #111113; border: 1px solid var(--line); border-radius: 8px; padding: 4px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.7);
  display: none; flex-direction: column; gap: 2px;
}
.ui-select[data-open="true"] .ui-select-content { display: flex; animation: pop-in 0.12s cubic-bezier(0.16, 1, 0.3, 1); }
.ui-select-item {
  width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 6px 10px; border-radius: 6px; border: 0; background: transparent;
  color: var(--fg); font: inherit; font-size: 13px; cursor: pointer; text-align: left;
  transition: background-color 0.1s ease, color 0.1s ease;
}
.ui-select-item:hover { background: #27272a; color: #fafafa; }
.ui-select-item[aria-selected="true"] { color: #fafafa; background: #27272a; font-weight: 500; }
.ui-select-check { opacity: 0; flex-shrink: 0; color: #fafafa; }
.ui-select-item[aria-selected="true"] .ui-select-check { opacity: 1; }

.badge {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 2px 9px; border-radius: 9999px; font-size: 12px; font-weight: 500;
  border: 1px solid transparent; line-height: 1.45;
}
.badge-dot { width: 6px; height: 6px; border-radius: 9999px; background: currentColor; display: inline-block; }
.badge.good { color: var(--good); background: rgba(74, 222, 128, 0.11); border-color: rgba(74, 222, 128, 0.22); }
.badge.info { color: var(--info); background: rgba(251, 191, 36, 0.11); border-color: rgba(251, 191, 36, 0.22); }
.badge.bad { color: var(--bad); background: rgba(248, 113, 113, 0.12); border-color: rgba(248, 113, 113, 0.24); }
.badge.dim { color: #d4d4d8; background: rgba(255, 255, 255, 0.07); border-color: rgba(255, 255, 255, 0.10); }
.badge.faint { color: var(--faint); background: rgba(255, 255, 255, 0.03); border-color: rgba(255, 255, 255, 0.07); }

.chart-scroll { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.14) transparent; }
.chart { display: block; width: 100%; height: auto; margin: 4px 0 8px; }
.shadcn-chart { width: 100%; margin-top: 8px; }
.shadcn-chart .area-chart { margin: 0; }
.shadcn-x-axis {
  position: relative; height: 24px; margin-top: 4px;
  font-size: 12px; font-family: var(--sans); color: var(--faint);
}
.shadcn-x-label { position: absolute; top: 2px; transform: translateX(-50%); white-space: nowrap; }
.chart-custom-form[hidden] { display: none !important; }
.chart-grid { stroke: rgba(255, 255, 255, 0.06); stroke-width: 1; }
.chart-base { stroke: rgba(255, 255, 255, 0.12); stroke-width: 1; }
.chart-bar {
  fill: #a1a1aa; fill-opacity: 0.72; rx: 3px; cursor: pointer;
  transition: fill-opacity 0.14s ease, fill 0.14s ease;
}
.chart-bar-now { fill: #f4f4f5; fill-opacity: 1; }
.chart:hover .chart-bar:not(:hover) { fill-opacity: 0.42; }
.chart-bar:hover { fill: #ffffff; fill-opacity: 1; }
.chart-tick, .chart-axis { fill: var(--faint); font-size: 11px; font-family: var(--mono); }
.chart-tip {
  position: fixed; top: 0; left: 0; z-index: 1100; pointer-events: none;
  padding: 8px 10px; border-radius: 8px; font-size: 12px;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
  opacity: 0; transition: opacity 0.12s ease; white-space: nowrap;
  display: flex; align-items: center; gap: 8px;
}
.chart-tip.visible {
  transition: transform 0.12s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.12s ease;
}
.chart-tip-swatch { width: 8px; height: 8px; border-radius: 2px; flex-shrink: 0; }
.chart-tip-label { color: var(--dim); }
.chart-tip strong { color: #fafafa; font-family: var(--mono); font-weight: 600; font-variant-numeric: tabular-nums; }
.area-dot, .area-crosshair { transition: opacity 0.1s ease; pointer-events: none; }
.area-hit { cursor: crosshair; }

.btn-group {
  display: inline-flex;
  align-items: center;
  vertical-align: middle;
}
.btn-group .button {
  border-radius: 0;
  margin-left: -1px;
}
.btn-group .button:first-child {
  margin-left: 0;
  border-top-left-radius: 6px;
  border-bottom-left-radius: 6px;
}
.btn-group .button:last-child {
  border-top-right-radius: 6px;
  border-bottom-right-radius: 6px;
}
.btn-group .button:hover,
.btn-group .button:focus-visible { z-index: 1; position: relative; }

.button.btn-primary {
  height: 28px;
  padding: 0 10px;
  gap: 5px;
  border-radius: 6px;
  background: var(--fg);
  color: #18181b;
  border-color: var(--fg);
  font-size: 12.5px;
  font-weight: 500;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
}
.button.btn-primary:hover {
  background: #e4e4e7;
  border-color: #e4e4e7;
  color: #18181b;
}

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 22px;
}
.page-head h1 { margin: 0 0 4px; }
.page-head p.sub { margin: 0; }
.page-head-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-height: 40px;
}
.page-head-controls .segmented { margin: 0; }
.page-head + .panel,
.page-head + .export-panel + .panel { margin-top: 0; }
.data-table-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 40px;
  margin-bottom: 14px;
}
.data-table-toolbar .segmented { margin: 0; }
.data-table-search {
  width: 240px;
  max-width: 100%;
  height: 36px;
  background: var(--bg);
  color: var(--fg);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 6px 11px;
  font: inherit;
  font-size: 13px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.data-table-search:focus {
  outline: 0;
  border-color: var(--line-strong);
  box-shadow: 0 0 0 2px rgba(212, 212, 216, 0.14);
}
.data-table-search::placeholder { color: var(--faint); }
@media (max-width: 960px) {
  .overview-grid { grid-template-columns: 1fr; }
}
@media (max-width: 760px) {
  .overview-kpis { grid-template-columns: 1fr; }
  .data-table-search { width: 100%; font-size: 16px; }
}

.alert-backdrop {
  position: fixed; inset: 0; z-index: 1200;
  background: rgba(0, 0, 0, 0.76);
  display: none; align-items: center; justify-content: center; padding: 16px;
}
.alert-backdrop[data-open="true"] { display: flex; }
.alert-dialog {
  width: 100%; max-width: 420px;
  background: var(--bg); border: 1px solid var(--line); border-radius: 12px;
  padding: 22px 24px; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.75);
  animation: dialog-in 0.14s cubic-bezier(0.16, 1, 0.3, 1);
}
@keyframes pop-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes dialog-in {
  from { opacity: 0; transform: scale(0.97) translateY(4px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}
.alert-title { font-size: 16px; font-weight: 600; color: var(--fg); margin: 0 0 8px; letter-spacing: -0.015em; }
.alert-desc { font-size: 13.5px; color: var(--dim); margin: 0 0 20px; line-height: 1.5; }
.alert-footer { display: flex; justify-content: flex-end; gap: 8px; }
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  @view-transition { navigation: none; }
  aside.sidebar, .sidebar-brand-text, .sidebar-group-label, .sidebar-link, .sidebar-link svg, .sidebar-link span, .button, .panel, tbody tr { transition: none; }
  .ui-select[data-open="true"] .ui-select-content, .alert-dialog { animation: none; }
  .chart-tip.visible { transition: opacity 0.1s ease; }
}
pre.ascii { margin: 12px 0 0; padding: 14px 16px; background: var(--inset); border: 1px solid var(--line);
            border-radius: 8px; overflow-x: auto; font-family: var(--mono); font-size: 12.5px; line-height: 1.5; color: var(--dim); }
pre.ascii b { color: var(--fg); font-weight: 500; }

.paper { background: var(--paper); color: #000; padding: 20px 22px; overflow-x: auto; border-radius: 12px; }
.paper pre { margin: 0; font: 12px/1.35 var(--mono); white-space: pre; }
.paper-frame { display: block; width: 100%; aspect-ratio: 210 / 297; max-height: 980px; border: 0; border-radius: 12px; background: #ffffff; }
.warn { border: 1px solid rgba(251, 191, 36, 0.3); background: rgba(251, 191, 36, 0.08); color: var(--warn);
        padding: 10px 14px; border-radius: 10px; margin-bottom: 16px; font-size: 13px; }
.actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 0 0 18px; }
.button {
  appearance: none;
  -webkit-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--panel-elevated);
  border: 1px solid var(--line-strong);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  padding: 6px 13px;
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  border-radius: 8px;
  box-sizing: border-box;
  text-decoration: none;
  white-space: nowrap;
  vertical-align: middle;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.button:hover {
  border-color: rgba(255, 255, 255, 0.24);
  color: #ffffff;
  text-decoration: none;
  background: #27272b;
}
.button:focus { outline: 0; box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.15); }
.button.button-bad {
  background: transparent;
  border-color: rgba(248, 113, 113, 0.25);
  color: var(--bad);
  box-shadow: none;
}
.button.button-bad:hover {
  border-color: var(--bad);
  color: var(--bad);
  background: rgba(248, 113, 113, 0.1);
  text-decoration: none;
}

.status-form { display: inline-flex; align-items: center; gap: 8px; margin: 0; }
.status-form label {
  display: inline-block;
  color: var(--dim);
  font-size: 12px;
  font-weight: 500;
  margin: 0 0 0 4px;
}
.status-form select {
  width: auto;
  background: var(--inset);
  color: var(--fg);
  border: 1px solid var(--line-strong);
  padding: 6px 10px;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  border-radius: 8px;
  cursor: pointer;
  box-sizing: border-box;
}
.status-form select:focus { outline: 0; border-color: rgba(255, 255, 255, 0.3); }
footer { margin-top: auto; min-height: 52px; padding: 0 28px; border-top: 1px solid var(--line);
         color: var(--faint); font-size: 12px; font-family: var(--mono); display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.empty { color: var(--dim); padding: 22px 0; font-size: 13.5px; }

/* the write form */
form label { display: block; color: var(--dim); font-size: 12px; font-weight: 500; margin-bottom: 5px; }
form input, form select, form textarea {
  width: 100%; background: var(--inset); color: var(--fg); font: inherit; font-size: 13.5px;
  border: 1px solid var(--line); padding: 8px 11px; border-radius: 8px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
form input:focus, form select:focus, form textarea:focus {
  outline: 0; border-color: rgba(255, 255, 255, 0.28); box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.08);
}
form textarea { min-height: 74px; resize: vertical; }
.file-picker {
  display: flex; align-items: center; gap: 10px; height: 38px;
  padding: 3px 10px 3px 3px; border: 1px solid var(--line); border-radius: 8px; background: var(--inset);
}
.file-btn { flex-shrink: 0; height: 30px; padding: 0 10px; font-size: 12.5px; gap: 5px; border-radius: 6px; }
.file-status { font-size: 12.5px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.input-row { display: flex; align-items: stretch; gap: 8px; }
.input-row input { flex: 1; min-width: 0; }
.ares-msg { font-size: 12px; margin-top: 5px; color: var(--dim); }
.ares-msg.err { color: var(--bad); }
.ares-msg.ok { color: var(--good); }
.dropzone {
  border: 1px dashed var(--line-strong); border-radius: 12px;
  padding: 28px 20px; text-align: center; cursor: pointer;
  background: rgba(255, 255, 255, 0.015);
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.dropzone:hover, .dropzone.dragover {
  border-color: rgba(255, 255, 255, 0.45);
  background: rgba(255, 255, 255, 0.04);
}
.import-table input, .import-table select { padding: 6px 8px; font-size: 13px; }
form .field + .field { margin-top: 0; }
form .grid { gap: 14px 16px; }
form .hint { color: var(--faint); font-size: 12px; margin: 12px 0 0; }
form table.items input { padding: 6px 9px; }
form table.items td { padding: 5px 8px 5px 0; border-bottom: 0; }
form .required { color: var(--bad); }
.errors { border: 1px solid rgba(248, 113, 113, 0.35); background: rgba(248, 113, 113, 0.08); color: #fca5a5;
          padding: 12px 16px; border-radius: 10px; margin: 0 0 18px; font-size: 13px; }
.errors ul { margin: 6px 0 0; padding-left: 18px; }
button.primary {
  border: 1px solid rgba(255, 255, 255, 0.9);
  background: var(--fg);
  color: var(--bg);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  padding: 7px 16px;
  border-radius: 8px;
  cursor: pointer;
  transition: opacity 0.15s ease;
}
button.primary:hover { opacity: 0.9; }

.date-field { position: relative; }
.datepicker-popup {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 1000;
  background: var(--panel-elevated);
  border: 1px solid var(--line-strong);
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
  padding: 12px;
  width: 268px;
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
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--fg);
  cursor: pointer;
  padding: 2px 9px;
  font-family: inherit;
  font-size: 13px;
}
.datepicker-header button:hover {
  border-color: var(--line-strong);
  background: #27272b;
}
.datepicker-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
  font-size: 11px;
  color: var(--faint);
  margin-bottom: 6px;
}
.datepicker-days {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}
.datepicker-day {
  text-align: center;
  padding: 6px 0;
  font-size: 12px;
  border-radius: 6px;
  cursor: pointer;
}
.datepicker-day:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}
.datepicker-day.empty {
  cursor: default;
  background: transparent !important;
}
.datepicker-day.today {
  border: 1px solid var(--line-strong);
}
.datepicker-day.selected {
  background: var(--fg);
  color: var(--bg);
  font-weight: 600;
}
.export-panel {
  margin-bottom: 16px;
}
.export-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: end;
}
.export-grid .field {
  min-width: 150px;
}
.editor-split {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(380px, 0.85fr);
  gap: 20px;
  align-items: start;
}
.preview-pane {
  position: sticky;
  top: 16px;
}
.preview-card {
  padding: 14px;
}
.preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.preview-head h2 {
  margin: 0;
}
.preview-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}
.preview-total {
  font-family: var(--mono);
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 3px 10px;
}
.preview-stage {
  width: 100%;
  aspect-ratio: 210 / 297;
  background: #ffffff;
  border-radius: calc(var(--radius) - 2px);
  border: 1px solid var(--border);
  overflow: hidden;
  position: relative;
}
.preview-stage iframe {
  position: absolute;
  top: 0;
  left: 0;
  width: 794px;
  height: 1123px;
  border: 0;
  transform-origin: top left;
  background: #ffffff;
}
@media (max-width: 1100px) {
  .editor-split {
    grid-template-columns: 1fr;
  }
  .preview-pane {
    position: static;
  }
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
  username?: string;
  topbarActions?: string;
}

const RAIL_ICON: Record<string, string> = {
  overview: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  invoices: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>',
  clients: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  new: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8"/><path d="M8 12h8"/></svg>',
  settings: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  logout: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
};

export function layout(opts: LayoutOptions): string {
  const navItems = [
    { href: '/', label: 'Přehled', key: 'overview' },
    { href: '/invoices', label: 'Faktury', key: 'invoices' },
    { href: '/clients', label: 'Klienti', key: 'clients' },
    ...(opts.writable === true
      ? [
          { href: '/invoices/new', label: 'Nová faktura', key: 'new' },
          { href: '/settings', label: 'Nastavení', key: 'settings' },
        ]
      : []),
  ];
  const activeLabel = navItems.find((i) => i.key === opts.active)?.label ?? 'Přehled';

  const sidebarLinks = navItems
    .filter((item) => item.key !== 'settings')
    .map(
      (item) =>
        `<a href="${item.href}" class="sidebar-link${item.key === opts.active ? ' active' : ''}" title="${item.label}">${RAIL_ICON[item.key] ?? ''}<span>${item.label}</span></a>`,
    )
    .join('');

  const settingsSidebar =
    opts.writable === true
      ? `<a href="/settings" class="sidebar-link${opts.active === 'settings' ? ' active' : ''}" style="margin-top:auto;" title="Nastavení">${RAIL_ICON.settings}<span>Nastavení</span></a>`
      : '';

  const logoutSidebar =
    opts.authenticated === true
      ? `<button type="button" class="sidebar-link" data-alert-open="logout-dialog" title="Odhlásit se" style="width:100%;border:0;background:transparent;cursor:pointer;text-align:left;font-family:inherit;">${RAIL_ICON.logout}<span>${opts.username ? `Odhlásit (${h(opts.username)})` : 'Odhlásit'}</span></button>`
      : '';
  const logoutDialog =
    opts.authenticated === true
      ? `<div id="logout-dialog" class="alert-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="logout-title" aria-describedby="logout-desc">
  <div class="alert-dialog">
    <h3 id="logout-title" class="alert-title">Odhlásit se?</h3>
    <p id="logout-desc" class="alert-desc">Budete odhlášeni${opts.username ? ` z účtu <strong>${h(opts.username)}</strong>` : ''} a přesměrováni na přihlašovací stránku.</p>
    <div class="alert-footer">
      <button type="button" class="button" data-alert-close>Zrušit</button>
      <form method="POST" action="/logout" style="display:inline-flex;margin:0;">
        <button type="submit" class="button btn-primary">Odhlásit se</button>
      </form>
    </div>
  </div>
</div>`
      : '';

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
<script>
try { if (localStorage.getItem('invoicer_sidebar') === 'collapsed') document.body.setAttribute('data-sidebar', 'collapsed'); } catch(e) {}
</script>
<div class="shell">
  <div class="sidebar-backdrop" data-sidebar-close></div>
  <aside class="sidebar" id="app-sidebar" aria-label="Navigace">
    <a href="/" class="sidebar-header">
      <span class="sidebar-logo-wrap">
        <img src="/assets/logo.png" class="nav-logo" alt="${APP_NAME}" width="16" height="16" onerror="this.style.display='none'">
      </span>
      <span class="sidebar-brand-text">${APP_NAME}</span>
    </a>
    <nav class="sidebar-nav">${sidebarLinks}${settingsSidebar}</nav>
    ${logoutSidebar ? `<div class="sidebar-footer">${logoutSidebar}</div>` : ''}
  </aside>
  <div class="main">
    <header class="topbar">
      <div class="topbar-left">
        <button type="button" class="sidebar-trigger" data-sidebar-toggle aria-label="Přepnout postranní panel" title="Přepnout postranní panel">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>
        </button>
        <span class="topbar-sep" aria-hidden="true"></span>
        <div class="topbar-title">
          <strong>${APP_NAME}</strong>
          <span class="faint">/</span>
          <span>${h(activeLabel)}</span>
        </div>
      </div>
      <div class="topbar-actions">
        ${opts.topbarActions ?? ''}
        ${opts.writable === true && opts.active !== 'new' ? '<a href="/invoices/new" class="button btn-primary"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8"/><path d="M8 12h8"/></svg><span>Nová faktura</span></a>' : ''}
      </div>
    </header>
    <div class="wrap">
      ${opts.body}
    </div>
    <footer>${opts.footer}</footer>
  </div>
</div>
${logoutDialog}
<div id="chart-tip" class="chart-tip" role="status" aria-hidden="true"></div>
<script>
(function() {
  var tip = document.getElementById('chart-tip');
  if (tip) {
    function showTip(label, value, color, anchorRect) {
      tip.innerHTML = '';
      var sw = document.createElement('span');
      sw.className = 'chart-tip-swatch';
      sw.style.background = color || '#3b82f6';
      var s1 = document.createElement('span');
      s1.className = 'chart-tip-label';
      s1.textContent = label;
      var s2 = document.createElement('strong');
      s2.textContent = value;
      tip.appendChild(sw);
      tip.appendChild(s1);
      tip.appendChild(s2);
      var tw = tip.offsetWidth;
      var th = tip.offsetHeight;
      var x = Math.min(Math.max(8, anchorRect.left + anchorRect.width / 2 - tw / 2), window.innerWidth - tw - 8);
      var y = Math.max(8, anchorRect.top - th - 10);
      tip.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
      tip.style.opacity = '1';
      requestAnimationFrame(function() { tip.classList.add('visible'); });
    }
    function hideTip() {
      tip.style.opacity = '0';
      tip.classList.remove('visible');
    }
    document.querySelectorAll('.area-chart').forEach(function(svg) {
      var cross = svg.querySelector('.area-crosshair');
      var dots = svg.querySelectorAll('.area-dot');
      function clearSvg() {
        if (cross) cross.setAttribute('opacity', '0');
        dots.forEach(function(d) { d.setAttribute('opacity', '0'); });
        hideTip();
      }
      svg.querySelectorAll('.area-hit').forEach(function(hit) {
        function activate() {
          var idx = hit.getAttribute('data-idx');
          var px = hit.getAttribute('data-x') || '0';
          if (cross) {
            cross.setAttribute('x1', px);
            cross.setAttribute('x2', px);
            cross.setAttribute('opacity', '1');
          }
          var activeDot = null;
          dots.forEach(function(d) {
            var match = d.getAttribute('data-dot-idx') === idx;
            d.setAttribute('opacity', match ? '1' : '0');
            if (match) activeDot = d;
          });
          var rect = (activeDot || hit).getBoundingClientRect();
          showTip(hit.getAttribute('data-label') || '', hit.getAttribute('data-value') || '', hit.getAttribute('data-color') || '#3b82f6', rect);
        }
        hit.addEventListener('mouseenter', activate);
        hit.addEventListener('touchstart', activate, { passive: true });
      });
      svg.addEventListener('mouseleave', clearSvg);
    });
    document.addEventListener('scroll', hideTip, { passive: true });
  }

  document.querySelectorAll('[data-table-search]').forEach(function(input) {
    var targetId = input.getAttribute('data-table-search');
    var table = targetId ? document.getElementById(targetId) : null;
    if (!table) return;
    var rows = Array.prototype.slice.call(table.querySelectorAll('tbody tr'));
    input.addEventListener('input', function() {
      var q = input.value.trim().toLowerCase();
      rows.forEach(function(row) {
        var text = (row.textContent || '').toLowerCase();
        row.style.display = !q || text.indexOf(q) !== -1 ? '' : 'none';
      });
    });
  });

  document.querySelectorAll('[data-alert-open]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var id = btn.getAttribute('data-alert-open');
      var dlg = id ? document.getElementById(id) : null;
      if (dlg) dlg.setAttribute('data-open', 'true');
    });
  });
  document.querySelectorAll('[data-alert-close]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var dlg = btn.closest('.alert-backdrop');
      if (dlg) dlg.removeAttribute('data-open');
    });
  });
  document.querySelectorAll('.alert-backdrop').forEach(function(backdrop) {
    backdrop.addEventListener('click', function(e) {
      if (e.target === backdrop) backdrop.removeAttribute('data-open');
    });
  });
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      document.querySelectorAll('.alert-backdrop[data-open="true"]').forEach(function(dlg) {
        dlg.removeAttribute('data-open');
      });
      document.querySelectorAll('[data-select][data-open="true"]').forEach(function(sel) {
        sel.removeAttribute('data-open');
        var trig = sel.querySelector('.ui-select-trigger');
        if (trig) trig.setAttribute('aria-expanded', 'false');
      });
      document.body.removeAttribute('data-sidebar-mobile');
    }
  });

  document.querySelectorAll('[data-sidebar-toggle]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      if (window.innerWidth <= 760) {
        var open = document.body.getAttribute('data-sidebar-mobile') === 'open';
        if (open) document.body.removeAttribute('data-sidebar-mobile');
        else document.body.setAttribute('data-sidebar-mobile', 'open');
      } else {
        var collapsed = document.body.getAttribute('data-sidebar') === 'collapsed';
        if (collapsed) {
          document.body.removeAttribute('data-sidebar');
          try { localStorage.setItem('invoicer_sidebar', 'expanded'); } catch(e) {}
        } else {
          document.body.setAttribute('data-sidebar', 'collapsed');
          try { localStorage.setItem('invoicer_sidebar', 'collapsed'); } catch(e) {}
        }
      }
    });
  });
  document.querySelectorAll('[data-sidebar-close]').forEach(function(el) {
    el.addEventListener('click', function() {
      document.body.removeAttribute('data-sidebar-mobile');
    });
  });

  function closeAllSelects(except) {
    document.querySelectorAll('[data-select][data-open="true"]').forEach(function(sel) {
      if (sel === except) return;
      sel.removeAttribute('data-open');
      var trig = sel.querySelector('.ui-select-trigger');
      if (trig) trig.setAttribute('aria-expanded', 'false');
    });
  }
  document.querySelectorAll('[data-select]').forEach(function(sel) {
    var input = sel.querySelector('input[type="hidden"]');
    var trigger = sel.querySelector('.ui-select-trigger');
    var valueEl = sel.querySelector('.ui-select-value');
    var items = sel.querySelectorAll('.ui-select-item');
    if (!input || !trigger || !valueEl) return;
    trigger.addEventListener('click', function(e) {
      e.stopPropagation();
      var isOpen = sel.getAttribute('data-open') === 'true';
      closeAllSelects(sel);
      if (isOpen) {
        sel.removeAttribute('data-open');
        trigger.setAttribute('aria-expanded', 'false');
      } else {
        sel.setAttribute('data-open', 'true');
        trigger.setAttribute('aria-expanded', 'true');
      }
    });
    items.forEach(function(item) {
      item.addEventListener('click', function() {
        var val = item.getAttribute('data-value') || '';
        input.value = val;
        var span = item.querySelector('span');
        valueEl.textContent = span ? span.textContent : val;
        items.forEach(function(other) {
          other.setAttribute('aria-selected', other === item ? 'true' : 'false');
        });
        sel.removeAttribute('data-open');
        trigger.setAttribute('aria-expanded', 'false');
      });
    });
  });
  document.addEventListener('click', function() { closeAllSelects(null); });
})();
</script>
</body>
</html>
`;
}

function seriesBars(buckets: readonly MonthBucket[], currency: string): Bar[] {
  const format = formatterFor(currency);
  return buckets.map((bucket) => {
    const total = bucket.totals.find((t) => t.currency === currency);
    return {
      label: bucket.label,
      value: total?.minor ?? 0n,
      display: total?.display ?? format(0n),
    };
  });
}

function chartPanel(
  dashboard: Dashboard,
  currency: string,
  _mark: string,
  series?: ChartRangeSeries,
): string {
  const activeRange = series?.range ?? '12m';
  const buckets = series?.buckets ?? dashboard.months;
  const unitLabel = series?.unitLabel ?? 'měsíců';
  const fromVal = series?.from ?? '';
  const toVal = series?.to ?? dashboard.asOf;
  const bars = seriesBars(buckets, currency);
  const format = formatterFor(currency);
  const billed = bars.filter((bar) => bar.value > 0n).length;
  const periodSum = buckets.reduce(
    (sum, b) => sum + (b.totals.find((t) => t.currency === currency)?.minor ?? 0n),
    0n,
  );
  const color = currency === 'CZK' ? '#3b82f6' : '#22c55e';
  const svg = areaChartSvg({
    bars,
    format,
    width: 1080,
    height: 180,
    title: `Fakturováno, ${currency}`,
    color,
    id: currency.toLowerCase(),
  });
  const ascii = barChartAscii({ bars, format })
    .split('\n')
    .map((line) => line.replace(/(\S.*)$/, '<b>$1</b>'))
    .join('\n');

  const tabs = [
    { key: 'week', label: 'Týden', href: '/?range=week' },
    { key: 'month', label: 'Měsíc', href: '/?range=month' },
    { key: '12m', label: '12 měsíců', href: '/?range=12m' },
  ]
    .map(
      (t) =>
        `<a href="${t.href}" class="seg-item${activeRange === t.key ? ' active' : ''}">${t.label}</a>`,
    )
    .join('');

  const customOpen = activeRange === 'custom';

  const heading = activeRange === '12m' ? `Fakturováno po měsících (${currency})` : `Fakturováno (${currency})`;

  return `<section class="panel">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:6px;">
    <div>
      <h2 style="margin:0 0 2px;">${h(heading)}</h2>
      <div class="dim" style="font-size:12.5px;">${billed} z ${bars.length} ${h(unitLabel)} · celkem <strong style="color:var(--fg);font-weight:500;">${h(format(periodSum))}</strong></div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <div class="segmented" role="navigation" aria-label="Období grafu">
        ${tabs}
        <button type="button" class="seg-item${customOpen ? ' active' : ''}" onclick="var f=this.closest('section').querySelector('.chart-custom-form');if(f)f.hidden=!f.hidden;">Vlastní</button>
      </div>
    </div>
  </div>
  <form method="GET" action="/" class="chart-custom-form"${customOpen ? '' : ' hidden'} style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0 6px;">
    <input type="hidden" name="range" value="custom">
    <label style="margin:0;font-size:12px;">Od <input type="date" name="from" value="${h(fromVal)}" style="width:auto;padding:4px 8px;font-size:12.5px;margin-left:4px;" required></label>
    <label style="margin:0;font-size:12px;">Do <input type="date" name="to" value="${h(toVal)}" style="width:auto;padding:4px 8px;font-size:12.5px;margin-left:4px;" required></label>
    <button type="submit" class="button" style="height:30px;padding:0 10px;font-size:12.5px;">Použít</button>
  </form>
  <div class="chart-scroll">${svg}</div>
  <details>
    <summary class="dim" style="cursor:pointer;margin-top:6px">textová verze</summary>
    <pre class="ascii">${ascii}</pre>
  </details>
</section>`;
}

const KPI_ICON = {
  total: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
  month: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>',
  ytd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  unpaid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  paid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
};

function sparklineSvg(values: readonly number[], color: string, id: string): string {
  const w = 320;
  const h = 42;
  const pts = values.length >= 2 ? values : [0, ...values];
  const max = Math.max(...pts, 1);
  const coords = pts.map((v, i) => {
    const x = (i / Math.max(pts.length - 1, 1)) * (w - 6) + 2;
    const y = h - 5 - (v / max) * (h - 12);
    return [x, y] as const;
  });
  const line = coords
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  const area = `${line} L${last[0].toFixed(1)},${h} L${first[0].toFixed(1)},${h} Z`;
  return `<svg class="kpi-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="sg-${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <path d="${area}" fill="url(#sg-${id})"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.6" fill="${color}"/>
  </svg>`;
}

const TREND_UP_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>';
const TREND_DOWN_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 17 13.5 8.5 8.5 13.5 2 7"/><polyline points="16 17 22 17 22 11"/></svg>';

function monthDeltaBadge(series: readonly number[]): string {
  if (series.length < 2) return '';
  const prev = series[series.length - 2] ?? 0;
  const curr = series[series.length - 1] ?? 0;
  if (prev <= 0) return '';
  const pct = Math.round(((curr - prev) / prev) * 100);
  if (pct > 0) {
    return `<span class="badge good kpi-delta" title="Meziměsíční změna">${TREND_UP_ICON}<span>${pct}%</span></span>`;
  }
  if (pct < 0) {
    return `<span class="badge bad kpi-delta" title="Meziměsíční změna">${TREND_DOWN_ICON}<span>${Math.abs(pct)}%</span></span>`;
  }
  return '<span class="badge dim kpi-delta" title="Meziměsíční změna">0%</span>';
}

function kpi(opts: {
  label: string;
  icon: string;
  value: string;
  pill: string;
  pillClass?: string;
  delta?: string;
  series: readonly number[];
  color: string;
  id: string;
  small?: boolean;
}): string {
  return `<div class="panel kpi">
  <div class="kpi-head">${opts.icon}<span>${h(opts.label)}</span>${opts.delta ?? ''}</div>
  <div class="kpi-row">
    <div class="value${opts.small ? ' small' : ''}">${opts.value}</div>
    <span class="badge ${opts.pillClass ?? 'dim'}">${opts.pill}</span>
  </div>
  ${sparklineSvg(opts.series, opts.color, opts.id)}
</div>`;
}

export interface DashboardView {
  dashboard: Dashboard;
  chartSeries?: ChartRangeSeries;
  mark: string;
  root: string;
  writable?: boolean;
  authenticated?: boolean;
  username?: string;
  topbarActions?: string;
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
        `<tr><td><a class="mono" href="/invoices/${h(o.number)}">${h(o.number)}</a></td>` +
        `<td class="dim">${h(o.client)}</td>` +
        `<td class="nowrap">${h(formatDate(o.due, 'cs'))}</td>` +
        `<td class="num">${h(money(o.total, o.currency))}</td>` +
        `<td class="num">${o.daysLate > 0 ? `<span class="badge bad">${o.daysLate} dní</span>` : '<span class="dim">—</span>'}</td></tr>`,
    )
    .join('');

  const recentRows = dashboard.recent
    .map(
      (r: RecordSummary) =>
        `<tr><td><a class="mono" href="/invoices/${h(r.number)}">${h(r.number)}</a></td>` +
        `<td class="nowrap dim">${h(formatDate(r.issued, 'cs'))}</td>` +
        `<td>${h(r.client)}</td>` +
        `<td class="num">${h(money(r.total, r.currency))}</td>` +
        `<td class="num">${badge(r.status)}</td></tr>`,
    )
    .join('');

  const charts = dashboard.currencies.map((currency) => chartPanel(dashboard, currency, mark, view.chartSeries)).join('');

  const empty = dashboard.count === 0;

  const monthlySeries = dashboard.months.map((m) =>
    Number(m.totals.reduce((sum, t) => sum + t.minor, 0n)),
  );
  const currentMonth = dashboard.months[dashboard.months.length - 1];
  const ytdYear = dashboard.asOf.slice(0, 4);
  const paidCount = paid?.count ?? 0;

  const yearRows =
    dashboard.byYear.length > 0
      ? dashboard.byYear
          .map(
            (y) =>
              `<div class="summary-line"><span>${h(y.year)}</span><span class="mono">${moneyStacked(y.totals)}</span></div>`,
          )
          .join('')
      : `<div class="summary-line"><span>${h(ytdYear)}</span><span class="mono">${moneyStacked([])}</span></div>`;

  const body = `
<h1>Přehled</h1>
<p class="sub">${empty ? 'Zatím žádné faktury.' : `${dashboard.count} faktur, ${h(formatDate(dashboard.asOf, 'cs').replace(/\.\s+/g, '.').replace(/\b0(\d)\./g, '$1.'))}`}</p>

<section class="overview-grid">
  <div class="panel summary-card">
    <div class="summary-label">${KPI_ICON.total}<span>Celkem</span><span class="badge dim">${dashboard.count} faktur</span></div>
    <div class="summary-value">${moneyStacked(dashboard.allTime)}</div>
    <div class="summary-breakdown">${yearRows}</div>
  </div>

  <div class="overview-kpis">
    ${kpi({
      label: 'Měsíc',
      icon: KPI_ICON.month,
      value: moneyStacked(currentMonth?.totals ?? []),
      pill: currentMonth ? h(currentMonth.label) : h(ytdYear),
      delta: monthDeltaBadge(monthlySeries),
      series: monthlySeries,
      color: '#60a5fa',
      id: 'month',
    })}
    ${kpi({
      label: 'Rok',
      icon: KPI_ICON.ytd,
      value: moneyStacked(dashboard.yearToDate),
      pill: `rok ${h(ytdYear)}`,
      series: monthlySeries,
      color: '#60a5fa',
      id: 'ytd',
    })}
    ${kpi({
      label: 'Nezaplaceno',
      icon: KPI_ICON.unpaid,
      value: moneyStacked(totalsOf(dashboard.outstanding)),
      pill: late.length > 0 ? `${late.length} po splatnosti` : `${dashboard.outstanding.length} čeká`,
      pillClass: late.length > 0 ? 'bad' : 'info',
      series: monthlySeries.slice(-6),
      color: late.length > 0 ? '#f87171' : '#fbbf24',
      id: 'unpaid',
      small: true,
    })}
    ${kpi({
      label: 'Zaplaceno',
      icon: KPI_ICON.paid,
      value: moneyStacked(paid?.totals ?? []),
      pill: `${paidCount} zaplaceno`,
      pillClass: 'good',
      series: monthlySeries,
      color: '#4ade80',
      id: 'paid',
      small: true,
    })}
  </div>
</section>

${charts || '<section class="panel"><h2>Fakturováno po měsících</h2><div class="empty">Žádná data.</div></section>'}

<section class="grid cols-2">
  <div class="panel">
    <h2>Podle stavu</h2>
    <div class="table-wrap"><table><thead><tr><th>Stav</th><th class="num">Počet</th><th class="num">Částka</th></tr></thead>
    <tbody>${statusRows || '<tr><td colspan="3" class="empty">—</td></tr>'}</tbody></table></div>
  </div>
  <div class="panel">
    <h2>Největší odběratelé</h2>
    <div class="table-wrap"><table><thead><tr><th>Odběratel</th><th class="num">Faktur</th><th class="num">Částka</th></tr></thead>
    <tbody>${clientRows || '<tr><td colspan="3" class="empty">—</td></tr>'}</tbody></table></div>
  </div>
</section>

<section class="panel">
  <h2>Nezaplaceno</h2>
  ${
    outstandingRows
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Faktura</th><th>Odběratel</th><th>Splatnost</th><th class="num">Částka</th><th class="num">Po splatnosti</th></tr></thead>
         <tbody>${outstandingRows}</tbody></table></div>`
      : '<div class="empty">Nic nevisí.</div>'
  }
</section>

<section class="panel">
  <h2>Poslední faktury</h2>
  ${
    recentRows
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Faktura</th><th>Vystaveno</th><th>Odběratel</th><th class="num">Částka</th><th class="num">Stav</th></tr></thead>
         <tbody>${recentRows}</tbody></table></div>`
      : '<div class="empty">Zatím nic.</div>'
  }
</section>
${issueList(dashboard.issues)}`;

  return layout({
    title: APP_NAME,
    active: 'overview',
    mark,
    body,
    footer: `<span>${h(root)}</span><span>${h(formatPragueDateTime(dashboard.generatedAt))}</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
    ...(view.username ? { username: view.username } : {}),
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
  username?: string;
  topbarActions?: string;
}

export function listPage(view: ListView): string {
  const filters = ['', 'draft', 'sent', 'paid', 'overdue', 'void']
    .map((status) => {
      const label = status === '' ? 'Vše' : (STATUS_CS[status] ?? status);
      const active = (view.status ?? '') === status;
      const href = status === '' ? '/invoices' : `/invoices?status=${status}`;
      return `<a href="${href}" class="seg-item${active ? ' active' : ''}">${h(label)}</a>`;
    })
    .join('');

  const rows = view.records
    .map(
      (r) =>
        `<tr><td><a class="mono" href="/invoices/${h(r.number)}">${h(r.number)}</a></td>` +
        `<td class="nowrap dim">${h(formatDate(r.issued, 'cs'))}</td>` +
        `<td class="nowrap dim">${h(formatDate(r.due, 'cs'))}</td>` +
        `<td>${h(r.client)}</td>` +
        `<td class="num">${h(money(r.total, r.currency))}</td>` +
        `<td class="num">${badge(r.status)}</td></tr>`,
    )
    .join('');

  const currentYear = String(view.year ?? new Date().getFullYear());
  const exportYears = view.years.length ? view.years : [Number(currentYear)];
  const yearOptions = exportYears.map((y) => [String(y), String(y)] as const);
  const monthNames = [
    'Leden', 'Únor', 'Březen', 'Duben',
    'Květen', 'Červen', 'Červenec', 'Srpen',
    'Září', 'Říjen', 'Listopad', 'Prosinec',
  ];
  const monthOptions = monthNames.map((label, idx) => [String(idx + 1), `${idx + 1} — ${label}`] as const);
  const currentMonth = String(new Date().getMonth() + 1);

  const body = `
<div class="page-head">
  <div>
    <h1>Faktury</h1>
    <p class="sub">${view.records.length} položek</p>
  </div>
  <div class="page-head-controls">
    <div class="segmented" role="navigation" aria-label="Filtr stavu">${filters}</div>
    <input type="search" class="data-table-search" data-table-search="invoices-table" placeholder="Hledat odběratele nebo číslo..." aria-label="Hledat faktury">
  </div>
</div>
<section id="export-panel" class="panel export-panel" hidden>
  <h2 style="margin-top:0;margin-bottom:12px;">Export</h2>
  <div class="export-grid">
    <div class="field">
      <label for="exp-period">Období</label>
      ${shadcnSelect({
        id: 'exp-period',
        name: 'exp-period',
        value: 'all',
        options: [
          ['all', 'Celý rok'],
          ['month', 'Měsíc'],
          ['quarter', 'Čtvrtletí'],
          ['custom', 'Vlastní rozsah'],
        ],
      })}
    </div>
    <div class="field" id="exp-year-wrap">
      <label for="exp-year">Rok</label>
      ${shadcnSelect({ id: 'exp-year', name: 'exp-year', value: currentYear, options: yearOptions })}
    </div>
    <div class="field" id="exp-month-wrap" hidden>
      <label for="exp-month">Měsíc</label>
      ${shadcnSelect({ id: 'exp-month', name: 'exp-month', value: currentMonth, options: monthOptions })}
    </div>
    <div class="field" id="exp-quarter-wrap" hidden>
      <label for="exp-quarter">Čtvrtletí</label>
      ${shadcnSelect({
        id: 'exp-quarter',
        name: 'exp-quarter',
        value: '1',
        options: [
          ['1', 'Q1 (leden–březen)'],
          ['2', 'Q2 (duben–červen)'],
          ['3', 'Q3 (červenec–září)'],
          ['4', 'Q4 (říjen–prosinec)'],
        ],
      })}
    </div>
    <div class="field" id="exp-from-wrap" hidden>
      <label for="exp-from">Od</label>
      <input type="date" id="exp-from">
    </div>
    <div class="field" id="exp-to-wrap" hidden>
      <label for="exp-to">Do</label>
      <input type="date" id="exp-to">
    </div>
    <div class="field">
      <label for="exp-status">Stav</label>
      ${shadcnSelect({
        id: 'exp-status',
        name: 'exp-status',
        value: '',
        options: [
          ['', 'Všechny stavy'],
          ['paid', 'zaplaceno'],
          ['sent', 'vystaveno'],
          ['overdue', 'po splatnosti'],
          ['draft', 'návrh'],
          ['void', 'stornováno'],
        ],
      })}
    </div>
  </div>
  <div class="actions" style="margin-top:14px;">
    <a id="exp-zip-link" class="primary button" href="/invoices/export.zip">Stáhnout ZIP (PDF + ISDOC + CSV)</a>
    <a id="exp-csv-link" class="button" href="/invoices/export.csv">Stáhnout pouze CSV</a>
  </div>
</section>
<section class="panel">
${
  rows
    ? `<div class="table-wrap"><table id="invoices-table" class="data-table"><thead><tr><th>Číslo</th><th>Vystaveno</th><th>Splatnost</th><th>Odběratel</th><th class="num">Částka</th><th class="num">Stav</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<div class="empty">Žádné faktury.</div>'
}
</section>
${issueList(view.issues)}
<script>
(function() {
  var btn = document.getElementById('export-toggle-btn');
  var panel = document.getElementById('export-panel');
  if (!btn || !panel) return;
  btn.addEventListener('click', function() {
    panel.hidden = !panel.hidden;
  });

  var periodEl = document.getElementById('exp-period');
  var yearEl = document.getElementById('exp-year');
  var monthEl = document.getElementById('exp-month');
  var quarterEl = document.getElementById('exp-quarter');
  var fromEl = document.getElementById('exp-from');
  var toEl = document.getElementById('exp-to');
  var statusEl = document.getElementById('exp-status');
  var zipLink = document.getElementById('exp-zip-link');
  var csvLink = document.getElementById('exp-csv-link');

  function syncExportUi() {
    var p = periodEl.value;
    document.getElementById('exp-year-wrap').hidden = p === 'custom';
    document.getElementById('exp-month-wrap').hidden = p !== 'month';
    document.getElementById('exp-quarter-wrap').hidden = p !== 'quarter';
    document.getElementById('exp-from-wrap').hidden = p !== 'custom';
    document.getElementById('exp-to-wrap').hidden = p !== 'custom';

    var params = new URLSearchParams();
    params.set('period', p);
    if (p !== 'custom' && yearEl.value) params.set('year', yearEl.value);
    if (p === 'month') params.set('month', monthEl.value);
    if (p === 'quarter') params.set('quarter', quarterEl.value);
    if (p === 'custom') {
      if (fromEl.value) params.set('from', fromEl.value);
      if (toEl.value) params.set('to', toEl.value);
    }
    if (statusEl.value) params.set('status', statusEl.value);
    var qs = '?' + params.toString();
    zipLink.href = '/invoices/export.zip' + qs;
    csvLink.href = '/invoices/export.csv' + qs;
  }

  [periodEl, yearEl, monthEl, quarterEl, fromEl, toEl, statusEl].forEach(function(el) {
    el.addEventListener('change', syncExportUi);
  });
  syncExportUi();
})();
</script>`;

  const topbarActions =
    '<button type="button" id="export-toggle-btn" class="button">Export</button>' +
    (view.writable === true ? '<a href="/invoices/import" class="button">Importovat PDF</a>' : '');

  return layout({
    title: `${APP_NAME} · Faktury`,
    active: 'invoices',
    mark: view.mark,
    body,
    topbarActions,
    footer: `<span>${h(view.root)}</span><span>${view.records.length} faktur</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
    ...(view.username ? { username: view.username } : {}),
  });
}

export interface ClientsView {
  clients: readonly ClientRecord[];
  issues: readonly { path: string; message: string }[];
  mark: string;
  root: string;
  writable?: boolean;
  authenticated?: boolean;
  username?: string;
  topbarActions?: string;
}

/**
 * The client directory. Nothing is stored separately: every row is derived from
 * the invoices, and "Zopakovat" opens the create form with the last invoice's
 * items already filled in — the monthly invoice becomes a review, not typing.
 */
export function clientsPage(view: ClientsView): string {
  const rows = view.clients
    .map((client) => {
      const newHref = `/invoices/new?client=${encodeURIComponent(client.name)}`;
      const repeatHref = `${newHref}&repeat=1`;
      const actions =
        view.writable === true
          ? `<div class="btn-group"><a class="button" href="${h(newHref)}">Nová</a><a class="button" href="${h(repeatHref)}" title="Nová faktura s položkami z poslední faktury">Zopakovat</a></div>`
          : '';
      return (
        `<tr><td${client.email ? ` title="${h(client.email)}"` : ''}><strong>${h(client.name)}</strong>` +
        (client.ico ? `<span class="dim mono" style="font-size:11.5px;margin-left:8px;">IČO ${h(client.ico)}</span>` : '') +
        `</td>` +
        `<td class="dim" style="font-size:12px">${
          client.address.length > 0 ? h(client.address.join(', ')) : '—'
        }</td>` +
        `<td class="num">${client.count}</td>` +
        `<td class="nowrap dim"><a class="mono" href="/invoices/${h(client.lastNumber)}">${h(formatDate(client.lastIssued, 'cs'))}</a></td>` +
        `<td class="num">${h(money(client.lastTotal, client.lastCurrency))}</td>` +
        `<td class="num nowrap">${actions}</td></tr>`
      );
    })
    .join('');

  const body = `
<div class="page-head">
  <div>
    <h1>Klienti</h1>
    <p class="sub">${view.clients.length} odběratelů z uložených faktur${
      view.writable === true ? ' — „Zopakovat“ předvyplní položky z poslední faktury' : ''
    }</p>
  </div>
  <div class="page-head-controls">
    <input type="search" class="data-table-search" data-table-search="clients-table" placeholder="Hledat odběratele nebo IČO..." aria-label="Hledat klienty">
  </div>
</div>
<section class="panel">
${
  rows
    ? `<div class="table-wrap"><table id="clients-table" class="data-table"><thead><tr><th>Odběratel</th><th>Adresa</th><th class="num">Faktur</th><th>Poslední</th><th class="num">Částka</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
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
    ...(view.username ? { username: view.username } : {}),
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
  previewHtml?: string;
  previewPdfUrl?: string;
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
  username?: string;
  topbarActions?: string;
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
<div class="detail-top">
  <div class="detail-header">
    <h1>Faktura ${h(view.number)}</h1>
    ${badge(view.status)}
  </div>
  <div class="detail-total amount">${h(view.total)}</div>
</div>
<p class="sub">${h(view.client)}</p>

${
  view.drifted
    ? '<div class="warn">Uložený list se liší od průvodních dat. Tisk by neodpovídal evidenci — přegenerujte dokument.</div>'
    : ''
}

<div class="actions">
  ${
    view.writable
      ? `<a class="button btn-primary" href="/invoices/${h(view.number)}/edit">Upravit</a>`
      : ''
  }
  <div class="btn-group">
    <a class="button" href="/invoices/${h(view.number)}/pdf" target="_blank" rel="noopener">PDF</a>
    <a class="button" href="/invoices/${h(view.number)}/isdoc">ISDOC</a>
    <a class="button" href="/invoices/${h(view.number)}/sheet">List .txt</a>
  </div>
  ${
    view.writable
      ? `<form method="post" action="/invoices/${h(view.number)}/status" class="status-form">
          <label for="status-select">Stav</label>
          ${shadcnSelect({
            id: 'status-select',
            name: 'status',
            value: view.status,
            inline: true,
            options: [
              ['draft', 'návrh'],
              ['sent', 'vystaveno'],
              ['paid', 'zaplaceno'],
              ['overdue', 'po splatnosti'],
              ['void', 'stornováno'],
            ],
          })}
          <button class="button" type="submit">Změnit stav</button>
        </form>
        <div class="delete-form">
          <button class="button button-bad" type="button" data-alert-open="delete-dialog">Smazat fakturu</button>
        </div>`
      : ''
  }
</div>
${
  view.writable
    ? `<div id="delete-dialog" class="alert-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-desc">
        <div class="alert-dialog">
          <h3 id="delete-title" class="alert-title">Smazat fakturu ${h(view.number)}?</h3>
          <p id="delete-desc" class="alert-desc">Tato akce je nevratná. Záznam i vygenerované soubory PDF a ISDOC budou trvale odstraněny.</p>
          <div class="alert-footer">
            <button type="button" class="button" data-alert-close>Zrušit</button>
            <form method="post" action="/invoices/${h(view.number)}/delete" style="margin:0;">
              <button type="submit" class="button button-bad">Smazat</button>
            </form>
          </div>
        </div>
      </div>`
    : ''
}

<section class="panel">
  <h2>Položky</h2>
  <div class="table-wrap"><table><thead><tr><th>Popis</th><th class="num">Množství</th><th class="num">Cena</th><th class="num">Částka</th></tr></thead>
  <tbody>${itemRows}</tbody>
  <tfoot><tr><td colspan="3" class="right dim">Celkem</td><td class="num">${h(view.total)}</td></tr></tfoot>
  </table></div>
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
          <div class="payment-flex">
            <table style="flex:1;">
              <tr><td class="dim">Příjemce</td><td class="right">${h(view.payment.beneficiary)}</td></tr>
              ${view.payment.account ? `<tr><td class="dim">Účet</td><td class="right">${h(view.payment.account)}</td></tr>` : ''}
              ${view.currency !== 'CZK' || !view.payment.account ? `<tr><td class="dim">IBAN</td><td class="right" style="font-size:12px;">${h(view.payment.iban)}</td></tr>` : ''}
              <tr><td class="dim">Variabilní symbol</td><td class="right">${h(view.payment.variableSymbol)}</td></tr>
              <tr><td class="dim">Částka</td><td class="right amount">${h(view.total)}</td></tr>
            </table>
            ${
              view.payment.qrDataUri
                ? `<div class="qr-card" style="display:flex;flex-direction:column;align-items:center;background:#fff;padding:8px;border-radius:8px;border:1px solid var(--line);flex-shrink:0;">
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
  ${
    view.previewHtml
      ? `<iframe class="paper-frame" sandbox="" srcdoc="${h(view.previewHtml)}" title="Náhled faktury"></iframe>`
      : view.previewPdfUrl
        ? `<iframe class="paper-frame" src="${h(view.previewPdfUrl)}" title="Náhled faktury"></iframe>`
        : `<div class="paper"><pre>${h(view.sheet.replace(/\n+$/, ''))}</pre></div>`
  }
</section>`;

  return layout({
    title: `${APP_NAME} · ${view.number}`,
    active: 'invoices',
    mark: view.mark,
    body,
    footer: `<span>${h(view.path)}</span><span>${h(view.client)}</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
    ...(view.username ? { username: view.username } : {}),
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
  username?: string;
  topbarActions?: string;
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
      <td data-label="Popis"><input name="item_${row}_description" value="${v(`item_${row}_description`)}" aria-label="Popis, řádek ${row}"></td>
      <td data-label="Detail / období"><input name="item_${row}_detail" value="${v(`item_${row}_detail`)}" aria-label="Detail, řádek ${row}"></td>
      <td data-label="Množství" class="num"><input name="item_${row}_qty" value="${v(`item_${row}_qty`)}" inputmode="decimal" aria-label="Množství, řádek ${row}"></td>
      <td data-label="Jednotka"><input name="item_${row}_unit" value="${v(`item_${row}_unit`)}" aria-label="Jednotka, řádek ${row}"></td>
      <td data-label="Cena / ks" class="num"><input name="item_${row}_price" value="${v(`item_${row}_price`)}" inputmode="decimal" aria-label="Cena za jednotku, řádek ${row}"></td>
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

<div class="editor-split">
<form id="invoice-editor-form" method="post" action="${action}" data-preview-number="${h(number)}">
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
        ${shadcnSelect({ id: 'currency', name: 'currency', value: view.values['currency'] ?? 'CZK', options: CURRENCY_CHOICES })}</div>
      <div class="field"><label for="lang">Jazyk</label>
        ${shadcnSelect({ id: 'lang', name: 'lang', value: view.values['lang'] ?? 'cs', options: LANG_CHOICES })}</div>
      ${
        editing
          ? ''
          : `<div class="field"><label for="status">Stav</label>
        ${shadcnSelect({
          id: 'status',
          name: 'status',
          value: view.values['status'] ?? 'draft',
          options: CREATABLE_STATUSES.map((status) => [status, STATUS_CS[status] ?? status] as const),
        })}</div>`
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
        <div class="input-row">
          <input id="client_ico" name="client_ico" value="${v('client_ico')}" inputmode="numeric" placeholder="např. 27082440">
          <button type="button" id="client_ares_btn" class="button file-btn">Načíst z ARES</button>
        </div>
        <div id="client_ares_msg" class="ares-msg" hidden></div>
      </div>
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
<aside class="preview-pane" aria-label="Náhled faktury">
  <section class="panel preview-card">
    <div class="preview-head">
      <h2>Náhled dokladu</h2>
      <div class="preview-meta">
        <span id="preview-status" class="dim" style="font-size:12px;">Načítám…</span>
        <span id="preview-total" class="preview-total">—</span>
      </div>
    </div>
    <div id="preview-stage" class="preview-stage">
      <iframe id="preview-frame" sandbox="allow-same-origin" title="Náhled faktury"></iframe>
    </div>
  </section>
</aside>
</div>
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

  // Live split-screen A4 preview
  const editorForm = document.getElementById('invoice-editor-form');
  const previewStage = document.getElementById('preview-stage');
  const previewFrame = document.getElementById('preview-frame');
  const previewTotal = document.getElementById('preview-total');
  const previewStatus = document.getElementById('preview-status');

  function fitPreviewFrame() {
    if (!previewStage || !previewFrame) return;
    const scale = previewStage.clientWidth / 794;
    previewFrame.style.transform = 'scale(' + scale + ')';
  }

  if (previewStage && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(fitPreviewFrame).observe(previewStage);
    fitPreviewFrame();
  }

  let previewTimer = null;
  let previewSeq = 0;

  async function refreshPreview() {
    if (!editorForm || !previewFrame) return;
    const seq = ++previewSeq;
    if (previewStatus) previewStatus.textContent = 'Aktualizuji…';
    const payload = { _preview_number: editorForm.getAttribute('data-preview-number') || '' };
    const fd = new FormData(editorForm);
    fd.forEach((value, key) => {
      payload[key] = typeof value === 'string' ? value : '';
    });
    try {
      const res = await fetch('/api/invoices/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok || seq !== previewSeq) {
        if (previewStatus && seq === previewSeq) previewStatus.textContent = 'Nelze zobrazit';
        return;
      }
      const data = await res.json();
      if (seq !== previewSeq) return;
      previewFrame.srcdoc = data.html || '';
      if (previewTotal && data.totalDisplay) previewTotal.textContent = data.totalDisplay;
      if (previewStatus) previewStatus.textContent = 'Živý náhled';
      fitPreviewFrame();
    } catch {
      if (previewStatus && seq === previewSeq) previewStatus.textContent = 'Chyba náhledu';
    }
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreview, 250);
  }

  if (editorForm) {
    editorForm.addEventListener('input', schedulePreview);
    editorForm.addEventListener('change', schedulePreview);
    refreshPreview();
  }
})();
</script>
${aresLookupScript({
  btnId: 'client_ares_btn',
  icoId: 'client_ico',
  msgId: 'client_ares_msg',
  nameIds: ['client_name'],
  dicId: 'client_dic',
  countryId: 'client_country',
  addrId: 'client_address',
})}`;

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
    ...(view.username ? { username: view.username } : {}),
  });
}

export interface SettingsView {
  profile: Profile;
  mark: string;
  root: string;
  saved?: boolean;
  error?: string;
  writable?: boolean;
  authenticated?: boolean;
  username?: string;
  topbarActions?: string;
}

export function settingsPage(view: SettingsView): string {
  const { profile } = view;
  const tpl = profile.print.template ?? 'sheet';
  const offset = profile.print.template_offset_mm ?? { top: 44, right: 16, bottom: 24, left: 16 };
  const banner = view.saved
    ? `<div class="panel" style="border-color:rgba(74,222,128,0.35);background:rgba(74,222,128,0.08);color:var(--good);margin-bottom:16px;">Nastavení bylo uloženo.</div>`
    : view.error
      ? `<div class="errors"><ul><li>${h(view.error)}</li></ul></div>`
      : '';

  const body = `
<h1>Nastavení</h1>
<p class="sub">Profil dodavatele, bankovní údaje a šablona PDF faktury.</p>
${banner}

<form method="POST" action="/settings">
  <div class="grid cols-2" style="margin-top:0">
    <section class="panel">
      <h2>Dodavatel</h2>
      <div class="grid cols-2" style="margin-top:0">
        <div class="field">
          <label for="issuerName">Název / Jméno</label>
          <input id="issuerName" name="issuerName" value="${h(profile.issuer.name)}" required>
        </div>
        <div class="field">
          <label for="legalName">Právní název</label>
          <input id="legalName" name="legalName" value="${h(profile.issuer.legal_name ?? profile.issuer.name)}">
        </div>
        <div class="field">
          <label for="ico">IČO</label>
          <div class="input-row">
            <input id="ico" name="ico" value="${h(profile.issuer.ico ?? '')}" inputmode="numeric">
            <button type="button" id="issuerAresBtn" class="button file-btn">Načíst z ARES</button>
          </div>
          <div id="issuerAresMsg" class="ares-msg" hidden></div>
        </div>
        <div class="field">
          <label for="issuerEmail">E-mail</label>
          <input id="issuerEmail" name="issuerEmail" value="${h(profile.issuer.email ?? '')}">
        </div>
      </div>
      <div class="field" style="margin-top:14px">
        <label for="issuerAddress">Adresa (jeden řádek = jeden řádek na faktuře)</label>
        <textarea id="issuerAddress" name="issuerAddress" rows="2">${h(profile.issuer.address.join('\n'))}</textarea>
      </div>
    </section>

    <section class="panel">
      <h2>Bankovní údaje</h2>
      <div class="grid cols-2" style="margin-top:0">
        <div class="field">
          <label for="beneficiary">Příjemce platby</label>
          <input id="beneficiary" name="beneficiary" value="${h(profile.bank.beneficiary)}" required>
        </div>
        <div class="field">
          <label for="account">Číslo účtu</label>
          <input id="account" name="account" value="${h(profile.bank.account ?? '')}">
        </div>
        <div class="field">
          <label for="iban">IBAN</label>
          <input id="iban" name="iban" value="${h(profile.bank.iban)}" required>
        </div>
        <div class="field">
          <label for="bic">BIC / Banka</label>
          <input id="bic" name="bic" value="${h(profile.bank.bic ?? '')}">
        </div>
      </div>
    </section>
  </div>

  <section class="panel">
    <h2>Šablona PDF faktury</h2>
    <p class="hint" style="margin:0 0 16px">Vyberte výchozí terminálový vzhled, Studio typografii, nebo vlastní šablonu z Adobe Illustratoru / Figmy či HTML.</p>

    <div class="grid cols-2" style="margin-top:0">
      <div class="field">
        <label for="template">Typ šablony</label>
        ${shadcnSelect({
          id: 'template',
          name: 'template',
          value: tpl,
          options: [
            ['sheet', 'Terminálová (tečkovaná, výchozí)'],
            ['studio', 'Leo Template (čistá typografie + logo dole)'],
            ['modern', 'Moderní vektorová'],
            ['illustrator', 'Vlastní podklad (Illustrator PDF / SVG / PNG)'],
            ['custom_html', 'Vlastní HTML šablona (.html)'],
          ],
        })}
      </div>
      <div class="field">
        <label for="templateAccent">Akcentová barva</label>
        <input id="templateAccent" name="templateAccent" value="${h(profile.print.template_accent ?? '#18181b')}" placeholder="#18181b">
      </div>
    </div>

    <div class="grid cols-3" style="margin-top:14px">
      <div class="field">
        <label for="templateFile">Soubor šablony (cesta v datovém adresáři)</label>
        <input id="templateFile" name="templateFile" value="${h(profile.print.template_file ?? '')}" placeholder="templates/invoice-bg.pdf">
      </div>
      <div class="field">
        <label for="templateFontFile">Vlastní font (cesta v datovém adresáři)</label>
        <input id="templateFontFile" name="templateFontFile" value="${h(profile.print.template_font_file ?? '')}" placeholder="templates/MyFont.woff2">
      </div>
      <div class="field">
        <label for="templateLogoFile">Logo v patičce pro Leo Template</label>
        <input id="templateLogoFile" name="templateLogoFile" value="${h(profile.print.template_logo_file ?? '')}" placeholder="templates/logo.svg">
      </div>
    </div>

    <div class="grid cols-3" style="margin-top:14px">
      <div class="field">
        <label for="tplUpload">Nahrát šablonu (.pdf, .svg, .png, .html)</label>
        <div class="file-picker">
          <input type="file" id="tplUpload" class="sr-only" accept=".pdf,.svg,.png,.jpg,.jpeg,.webp,.html">
          <label for="tplUpload" class="button file-btn" style="margin:0"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>Vybrat soubor</span></label>
          <span id="tplUploadMsg" class="file-status">Žádný soubor</span>
        </div>
      </div>
      <div class="field">
        <label for="fontUpload">Nahrát font (.woff2, .woff, .ttf, .otf)</label>
        <div class="file-picker">
          <input type="file" id="fontUpload" class="sr-only" accept=".woff2,.woff,.ttf,.otf">
          <label for="fontUpload" class="button file-btn" style="margin:0"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>Vybrat soubor</span></label>
          <span id="fontUploadMsg" class="file-status">Žádný soubor</span>
        </div>
      </div>
      <div class="field">
        <label for="logoUpload">Nahrát logo (.svg, .png, .jpg)</label>
        <div class="file-picker">
          <input type="file" id="logoUpload" class="sr-only" accept=".svg,.png,.jpg,.jpeg,.webp">
          <label for="logoUpload" class="button file-btn" style="margin:0"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>Vybrat soubor</span></label>
          <span id="logoUploadMsg" class="file-status">Žádný soubor</span>
        </div>
      </div>
    </div>

    <div class="grid cols-4" style="margin-top:16px">
      <div class="field">
        <label for="offsetTop">Okraj shora (mm)</label>
        <input id="offsetTop" name="offsetTop" type="number" step="0.5" value="${offset.top}">
      </div>
      <div class="field">
        <label for="offsetRight">Zprava (mm)</label>
        <input id="offsetRight" name="offsetRight" type="number" step="0.5" value="${offset.right}">
      </div>
      <div class="field">
        <label for="offsetBottom">Zdola (mm)</label>
        <input id="offsetBottom" name="offsetBottom" type="number" step="0.5" value="${offset.bottom}">
      </div>
      <div class="field">
        <label for="offsetLeft">Zleva (mm)</label>
        <input id="offsetLeft" name="offsetLeft" type="number" step="0.5" value="${offset.left}">
      </div>
    </div>
  </section>

  <div class="actions" style="margin-top:16px">
    <button type="submit" class="button btn-primary">Uložit nastavení</button>
  </div>
</form>

<script>
(function() {
  function wireUpload(inputId, targetId, msgId) {
    var fileInput = document.getElementById(inputId);
    var msg = document.getElementById(msgId);
    var targetInput = document.getElementById(targetId);
    if (!fileInput || !msg || !targetInput) return;
    fileInput.addEventListener('change', function() {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      msg.textContent = 'Nahrávám ' + f.name + '...';
      var reader = new FileReader();
      reader.onload = function() {
        var res = String(reader.result || '');
        var idx = res.indexOf(',');
        var b64 = idx >= 0 ? res.slice(idx + 1) : '';
        fetch('/settings/template', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filename: f.name, contentBase64: b64 })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, d: d }; }); })
        .then(function(x) {
          if (!x.ok) {
            msg.textContent = x.d.error || 'Nahrání selhalo.';
            return;
          }
          targetInput.value = x.d.path;
          msg.textContent = 'Nahráno: ' + x.d.path + ' (klikněte na Uložit nastavení)';
        })
        .catch(function() { msg.textContent = 'Nahrání selhalo.'; });
      };
      reader.readAsDataURL(f);
    });
  }
  wireUpload('tplUpload', 'templateFile', 'tplUploadMsg');
  wireUpload('fontUpload', 'templateFontFile', 'fontUploadMsg');
  wireUpload('logoUpload', 'templateLogoFile', 'logoUploadMsg');
})();
</script>
${aresLookupScript({
  btnId: 'issuerAresBtn',
  icoId: 'ico',
  msgId: 'issuerAresMsg',
  nameIds: ['issuerName', 'legalName'],
  addrId: 'issuerAddress',
})}`;

  return layout({
    title: `${view.mark} · Nastavení`,
    active: 'settings',
    mark: view.mark,
    body,
    footer: `${h(view.root)}`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
    ...(view.username ? { username: view.username } : {}),
  });
}

export function setupPage(opts: { error?: string; username?: string; issuerName?: string; hasExistingUsers?: boolean } = {}): string {
  const errorBanner = opts.error
    ? `<div style="background:rgba(248,81,73,0.15);border:1px solid #f85149;color:#ff7b72;padding:10px 14px;border-radius:6px;font-size:13px;margin-bottom:16px;text-align:center;">${h(opts.error)}</div>`
    : '';
  const loginLink = opts.hasExistingUsers
    ? `<p style="margin:14px 0 0;text-align:center;font-size:12.5px;color:var(--dim);">Máte už účet? <a href="/login">Přihlásit se</a></p>`
    : '';

  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoicer · Vytvoření účtu</title>
<link rel="icon" type="image/png" href="/assets/logo.png">
<link rel="stylesheet" href="/assets/app.css">
<style>
  body { display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: var(--bg); }
  .login-card { width: 100%; max-width: 390px; padding: 32px; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 16px 40px rgba(0,0,0,0.55); }
  .login-btn { width: 100%; padding: 10px; background: var(--fg); color: var(--bg); border: none; border-radius: 8px; font-weight: 600; font-size: 14px; cursor: pointer; margin-top: 16px; transition: opacity 0.15s; }
  .login-btn:hover { opacity: 0.9; }
</style>
</head>
<body>
  <div class="login-card">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
      <img src="/assets/logo.png" class="nav-logo" alt="" width="20" height="20" onerror="this.style.display='none'">
      <h1 style="font-size:18px;margin:0;letter-spacing:-0.02em;">Vítejte v Invoiceru</h1>
    </div>
    <p style="margin:0 0 20px;font-size:13px;color:var(--dim);">Vytvořte si místní účet (uživatel + heslo). Vaše faktury a šablony budou uloženy bezpečně pod tímto účtem.</p>
    ${errorBanner}
    <form method="POST" action="/setup">
      <div style="margin-bottom:14px;">
        <label for="username" style="display:block;font-size:13px;font-weight:500;color:var(--fg);margin-bottom:6px;">Uživatelské jméno</label>
        <input type="text" id="username" name="username" value="${h(opts.username ?? '')}" required autocomplete="username" autocapitalize="none" spellcheck="false" autofocus placeholder="např. karel" style="width:100%;height:38px;padding:8px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <div style="margin-bottom:14px;">
        <label for="issuerName" style="display:block;font-size:13px;font-weight:500;color:var(--fg);margin-bottom:6px;">Jméno nebo název studia (volitelné)</label>
        <input type="text" id="issuerName" name="issuerName" value="${h(opts.issuerName ?? '')}" placeholder="např. Karel Novák" style="width:100%;height:38px;padding:8px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <div style="margin-bottom:14px;">
        <label for="password" style="display:block;font-size:13px;font-weight:500;color:var(--fg);margin-bottom:6px;">Heslo (min. 6 znaků)</label>
        <input type="password" id="password" name="password" required minlength="6" autocomplete="new-password" style="width:100%;height:38px;padding:8px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <div style="margin-bottom:14px;">
        <label for="confirmPassword" style="display:block;font-size:13px;font-weight:500;color:var(--fg);margin-bottom:6px;">Potvrzení hesla</label>
        <input type="password" id="confirmPassword" name="confirmPassword" required minlength="6" autocomplete="new-password" style="width:100%;height:38px;padding:8px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <button type="submit" class="login-btn">Vytvořit účet a začít</button>
    </form>
    ${loginLink}
  </div>
</body>
</html>`;
}

export function loginPage(opts: { error?: string; next?: string; username?: string; allowSetup?: boolean } = {}): string {
  const errorBanner = opts.error
    ? `<div style="background:rgba(248,81,73,0.15);border:1px solid #f85149;color:#ff7b72;padding:10px 14px;border-radius:6px;font-size:13px;margin-bottom:16px;text-align:center;">${h(opts.error)}</div>`
    : '';
  const nextInput = opts.next ? `<input type="hidden" name="next" value="${h(opts.next)}">` : '';
  const usernameVal = opts.username ?? '';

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
    border-radius: 12px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
  }
  .login-btn {
    width: 100%;
    padding: 10px;
    background: var(--fg);
    color: var(--bg);
    border: none;
    border-radius: 8px;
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
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
      <img src="/assets/logo.png" class="nav-logo" alt="" width="20" height="20" onerror="this.style.display='none'">
      <h1 style="font-size:18px;margin:0;letter-spacing:-0.02em;">Přihlášení</h1>
    </div>
    <p style="margin:0 0 20px;font-size:13px;color:var(--dim);">Zadejte uživatelské jméno a heslo pro přístup do Invoiceru.</p>
    ${errorBanner}
    <form method="POST" action="/login">
      ${nextInput}
      <div style="margin-bottom:14px;">
        <label for="username" style="display:block;font-size:13px;font-weight:500;color:var(--fg);margin-bottom:6px;">Uživatelské jméno</label>
        <input type="text" id="username" name="username" value="${h(usernameVal)}" required autocomplete="username" autocapitalize="none" spellcheck="false" autofocus style="width:100%;height:38px;padding:8px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <div style="margin-bottom:14px;">
        <label for="password" style="display:block;font-size:13px;font-weight:500;color:var(--fg);margin-bottom:6px;">Heslo</label>
        <input type="password" id="password" name="password" required autocomplete="current-password" style="width:100%;height:38px;padding:8px 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:14px;outline:none;box-sizing:border-box;">
      </div>
      <button type="submit" class="login-btn">Přihlásit se</button>
    </form>
    ${opts.allowSetup ? `<p style="margin:14px 0 0;text-align:center;font-size:12.5px;color:var(--dim);">Nový uživatel? <a href="/setup">Vytvořit místní účet</a></p>` : ''}
  </div>
</body>
</html>`;
}

function aresLookupScript(opts: {
  btnId: string;
  icoId: string;
  msgId: string;
  nameIds: string[];
  dicId?: string;
  countryId?: string;
  addrId: string;
}): string {
  return `<script>
(function() {
  var btn = document.getElementById(${JSON.stringify(opts.btnId)});
  var icoEl = document.getElementById(${JSON.stringify(opts.icoId)});
  var msgEl = document.getElementById(${JSON.stringify(opts.msgId)});
  if (!btn || !icoEl || !msgEl) return;
  function show(text, cls) {
    msgEl.textContent = text;
    msgEl.className = 'ares-msg ' + cls;
    msgEl.hidden = false;
  }
  function load() {
    var ico = icoEl.value.replace(/\\s+/g, '');
    if (!/^\\d{8}$/.test(ico)) return show('Zadejte platné 8místné IČO.', 'err');
    var orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Načítám…';
    msgEl.hidden = true;
    fetch('/api/ares/' + encodeURIComponent(ico))
      .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, d: d }; }); })
      .then(function(x) {
        if (!x.ok) return show(x.d.error || 'Subjekt nebyl v ARES nalezen.', 'err');
        icoEl.value = x.d.ico || ico;
        ${JSON.stringify(opts.nameIds)}.forEach(function(id) {
          var el = document.getElementById(id);
          if (el && x.d.name) el.value = x.d.name;
        });
        ${opts.dicId ? `var dicEl = document.getElementById(${JSON.stringify(opts.dicId)}); if (dicEl) dicEl.value = x.d.dic || '';` : ''}
        ${opts.countryId ? `var cEl = document.getElementById(${JSON.stringify(opts.countryId)}); if (cEl && x.d.country) cEl.value = x.d.country;` : ''}
        var addrEl = document.getElementById(${JSON.stringify(opts.addrId)});
        if (addrEl && Array.isArray(x.d.address)) addrEl.value = x.d.address.join('\\n');
        icoEl.dispatchEvent(new Event('change', { bubbles: true }));
        show('Načteno z ARES: ' + x.d.name, 'ok');
      })
      .catch(function() { show('Nepodařilo se spojit s registrem ARES.', 'err'); })
      .finally(function() { btn.disabled = false; btn.textContent = orig; });
  }
  btn.addEventListener('click', load);
  icoEl.addEventListener('keydown', function(e) { if (e.key === 'Enter') { e.preventDefault(); load(); } });
})();
</script>`;
}

export interface ImportView {
  mark: string;
  root: string;
  defaultCurrency: string;
  writable?: boolean;
  authenticated?: boolean;
  username?: string;
  topbarActions?: string;
}

export function importPage(view: ImportView): string {
  const body = `
<h1>Importovat PDF faktury</h1>
<p class="sub">Nahrajte jednu nebo více digitálních PDF faktur. Datum, částka, číslo a odběratel se automaticky načtou ke kontrole.</p>

<section class="panel">
  <div id="dropzone" class="dropzone" tabindex="0" role="button" aria-label="Vybrat PDF soubory">
    <input id="pdfFiles" type="file" accept=".pdf,application/pdf" multiple hidden>
    <p style="margin:0 0 6px;font-weight:500;color:var(--fg);">Přetáhněte PDF faktury sem nebo klikněte pro výběr</p>
    <p style="margin:0;font-size:12.5px;color:var(--dim);">Podporuje jednotlivé faktury i hromadný import (digitální PDF s textem).</p>
  </div>
  <div id="parseStatus" class="ares-msg" style="margin-top:10px;" hidden></div>
</section>

<section id="reviewPanel" class="panel" style="margin-top:16px;" hidden>
  <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;flex-wrap:wrap;">
    <div>
      <h2 style="margin:0;">Kontrola před importem</h2>
      <p id="reviewCount" class="hint" style="margin:4px 0 0;"></p>
    </div>
    <div style="display:flex;gap:8px;align-items:center;">
      <button type="button" id="commitBtn" class="primary">Importovat do přehledu</button>
      <a class="button" href="/invoices">Zrušit</a>
    </div>
  </div>
  <div id="importError" class="errors" hidden></div>
  <div class="table-wrap">
    <table class="data-table import-table">
      <thead>
        <tr>
          <th>Soubor</th>
          <th>Datum vystavení</th>
          <th>Odběratel</th>
          <th>Číslo / VS</th>
          <th>Částka</th>
          <th>Měna</th>
          <th>Stav</th>
          <th></th>
        </tr>
      </thead>
      <tbody id="importRows"></tbody>
    </table>
  </div>
</section>

<script>
(function() {
  var dropzone = document.getElementById('dropzone');
  var fileInput = document.getElementById('pdfFiles');
  var parseStatus = document.getElementById('parseStatus');
  var reviewPanel = document.getElementById('reviewPanel');
  var reviewCount = document.getElementById('reviewCount');
  var importRows = document.getElementById('importRows');
  var commitBtn = document.getElementById('commitBtn');
  var importError = document.getElementById('importError');
  var rows = [];

  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function readAsBase64(file) {
    return new Promise(function(resolve, reject) {
      var reader = new FileReader();
      reader.onload = function() {
        var res = String(reader.result || '');
        var idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : '');
      };
      reader.onerror = function() { reject(new Error('Chyba čtení souboru')); };
      reader.readAsDataURL(file);
    });
  }

  function renderRows() {
    if (!importRows || !reviewPanel || !reviewCount) return;
    if (rows.length === 0) {
      reviewPanel.hidden = true;
      return;
    }
    reviewPanel.hidden = false;
    reviewCount.textContent = rows.length + ' připraveno k importu';
    importRows.innerHTML = rows.map(function(r, idx) {
      var warn = r.warnings && r.warnings.length ? '<div style="font-size:11px;color:var(--warn);margin-top:3px;">' + esc(r.warnings.join(' ')) + '</div>' : '';
      return '<tr data-idx="' + idx + '">' +
        '<td><div class="mono" style="font-size:12px;max-width:160px;overflow:hidden;text-overflow:ellipsis;">' + esc(r.filename) + '</div>' + warn + '</td>' +
        '<td><input type="date" data-field="issued" value="' + esc(r.issued) + '" required></td>' +
        '<td><input type="text" data-field="clientName" value="' + esc(r.clientName) + '" placeholder="Název odběratele" required></td>' +
        '<td><input type="text" data-field="originalNumber" value="' + esc(r.originalNumber || r.variableSymbol) + '" placeholder="auto" style="width:110px;"></td>' +
        '<td><input type="text" data-field="amount" value="' + esc(r.amount) + '" placeholder="0.00" style="width:100px;text-align:right;" required></td>' +
        '<td><select data-field="currency" style="width:78px;">' +
          '<option value="CZK"' + (r.currency === 'CZK' ? ' selected' : '') + '>CZK</option>' +
          '<option value="EUR"' + (r.currency === 'EUR' ? ' selected' : '') + '>EUR</option>' +
          '<option value="USD"' + (r.currency === 'USD' ? ' selected' : '') + '>USD</option>' +
        '</select></td>' +
        '<td><select data-field="status" style="width:110px;">' +
          '<option value="paid"' + (r.status === 'paid' ? ' selected' : '') + '>zaplaceno</option>' +
          '<option value="sent"' + (r.status === 'sent' ? ' selected' : '') + '>vystaveno</option>' +
          '<option value="draft"' + (r.status === 'draft' ? ' selected' : '') + '>návrh</option>' +
        '</select></td>' +
        '<td><button type="button" class="button" data-remove="' + idx + '" title="Odebrat">×</button></td>' +
      '</tr>';
    }).join('');
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []).filter(function(f) {
      return f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf';
    });
    if (files.length === 0) return;
    if (importError) importError.hidden = true;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (parseStatus) {
        parseStatus.textContent = 'Načítám PDF ' + (i + 1) + ' / ' + files.length + ': ' + f.name + '…';
        parseStatus.className = 'ares-msg';
        parseStatus.hidden = false;
      }
      try {
        var b64 = await readAsBase64(f);
        var res = await fetch('/api/import/parse', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filename: f.name, contentBase64: b64 })
        });
        var data = await res.json();
        if (!res.ok) {
          rows.push({
            filename: f.name,
            issued: '',
            due: '',
            originalNumber: '',
            variableSymbol: '',
            clientName: '',
            clientIco: '',
            amount: '',
            currency: '${h(view.defaultCurrency)}',
            description: 'Importováno z ' + f.name,
            status: 'paid',
            warnings: [data.error || 'Nepodařilo se přečíst PDF.']
          });
        } else {
          var list = Array.isArray(data.items) ? data.items : [data];
          list.forEach(function(item) {
            item.status = 'paid';
            rows.push(item);
          });
        }
      } catch (e) {
        rows.push({
          filename: f.name,
          issued: '',
          due: '',
          originalNumber: '',
          variableSymbol: '',
          clientName: '',
          clientIco: '',
          amount: '',
          currency: '${h(view.defaultCurrency)}',
          description: 'Importováno z ' + f.name,
          status: 'paid',
          warnings: ['Chyba při zpracování souboru.']
        });
      }
    }
    if (parseStatus) {
      parseStatus.textContent = 'Zpracováno ' + files.length + ' PDF.';
      parseStatus.className = 'ares-msg ok';
    }
    renderRows();
  }

  if (dropzone && fileInput) {
    dropzone.addEventListener('click', function() { fileInput.click(); });
    dropzone.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
    });
    dropzone.addEventListener('dragover', function(e) {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', function() {
      dropzone.classList.remove('dragover');
    });
    dropzone.addEventListener('drop', function(e) {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener('change', function() {
      if (fileInput.files) handleFiles(fileInput.files);
      fileInput.value = '';
    });
  }

  if (importRows) {
    importRows.addEventListener('input', function(e) {
      var target = e.target;
      var tr = target && target.closest ? target.closest('tr') : null;
      if (!tr) return;
      var idx = Number(tr.getAttribute('data-idx'));
      var field = target.getAttribute('data-field');
      if (rows[idx] && field) rows[idx][field] = target.value;
    });
    importRows.addEventListener('change', function(e) {
      var target = e.target;
      var tr = target && target.closest ? target.closest('tr') : null;
      if (!tr) return;
      var idx = Number(tr.getAttribute('data-idx'));
      var field = target.getAttribute('data-field');
      if (rows[idx] && field) rows[idx][field] = target.value;
    });
    importRows.addEventListener('click', function(e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-remove]') : null;
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-remove'));
      rows.splice(idx, 1);
      renderRows();
    });
  }

  if (commitBtn) {
    commitBtn.addEventListener('click', async function() {
      if (rows.length === 0) return;
      if (importError) importError.hidden = true;
      var origText = commitBtn.textContent;
      commitBtn.disabled = true;
      commitBtn.textContent = 'Importuji…';
      try {
        var res = await fetch('/api/import/commit', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ items: rows })
        });
        var data = await res.json();
        if (!res.ok) {
          if (importError) {
            importError.textContent = data.error || 'Import selhal.';
            importError.hidden = false;
          }
          return;
        }
        if (data.errors && data.errors.length > 0) {
          var failedByIdx = {};
          data.errors.forEach(function(err) { failedByIdx[err.index] = err.error; });
          rows = rows.filter(function(_, idx) { return Boolean(failedByIdx[idx]); });
          var nextIdx = 0;
          Object.keys(failedByIdx).sort(function(a, b) { return Number(a) - Number(b); }).forEach(function(k) {
            if (rows[nextIdx]) rows[nextIdx].warnings = [failedByIdx[k]];
            nextIdx++;
          });
          renderRows();
          if (importError) {
            importError.textContent = 'Importováno ' + (data.imported ? data.imported.length : 0) + ', chyby u ' + data.errors.length + ' položek.';
            importError.hidden = false;
          }
          return;
        }
        window.location.href = '/';
      } catch (e) {
        if (importError) {
          importError.textContent = 'Import selhal.';
          importError.hidden = false;
        }
      } finally {
        commitBtn.disabled = false;
        commitBtn.textContent = origText;
      }
    });
  }
})();
</script>`;

  return layout({
    title: `${view.mark} · Importovat PDF`,
    active: 'invoices',
    mark: view.mark,
    body,
    footer: `<span>${h(view.root)}</span><span>import PDF</span>`,
    ...(view.writable === true ? { writable: true } : {}),
    ...(view.authenticated === true ? { authenticated: true } : {}),
    ...(view.username ? { username: view.username } : {}),
  });
}
