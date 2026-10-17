/**
 * The plain-text reports: what a chat turn or a terminal shows.
 *
 * These take structural types rather than the MCP tool schemas, so the same
 * wording is used by the MCP server and by the CLIs — one voice, no `mcp` import
 * from the domain side.
 */

import { dec, decToMinor, formatMinor, localeFor } from '../core/money';
import type { Overview } from './store';

export function moneyText(value: string, currency: string, lang: string): string {
  return formatMinor(decToMinor(dec(value), 2), currency, {
    locale: localeFor(lang, currency),
    decimals: 2,
  });
}

export interface DraftReport {
  number: string;
  client: string;
  type: string;
  currency: string;
  lang: string;
  total: string;
  subtotal: string;
  issued: string;
  due: string;
  duzp: string;
  variable_symbol: string;
  written: boolean;
  path: string;
  numberAssigned: boolean;
  sheet: string;
}

export function draftText(report: DraftReport): string {
  const what =
    report.type === 'invoice' ? 'Faktura' : report.type === 'proforma' ? 'Proforma' : 'Dobropis';
  return [
    `${what} ${report.number} — ${report.client}`,
    `  celkem     ${moneyText(report.total, report.currency, report.lang)}` +
      `  (bez DPH ${moneyText(report.subtotal, report.currency, report.lang)})`,
    `  vystaveno  ${report.issued}   splatnost ${report.due}   DUZP ${report.duzp}`,
    `  VS         ${report.variable_symbol}`,
    `  ${report.written ? 'uloženo   ' : 'náhled    '} ${report.path}`,
    report.numberAssigned ? `  číslo ${report.number} bylo volné a bylo přiděleno` : '',
    '',
    report.sheet,
  ]
    .filter((line) => line !== '')
    .join('\n');
}

export interface RenderReport {
  number: string;
  pdfPath: string;
  sourcePath: string;
  pages: number;
  widthPt: number;
  heightPt: number;
  bytes: number;
  problems: string[];
}

export function renderText(report: RenderReport): string {
  return [
    `PDF ${report.number}`,
    `  pdf    ${report.pdfPath}`,
    `  zdroj  ${report.sourcePath}`,
    `  ${report.pages} stran, ${report.widthPt.toFixed(3)} x ${report.heightPt.toFixed(3)} pt (A4),` +
      ` ${Math.round(report.bytes / 1024)} kB`,
    report.problems.length === 0
      ? '  kontrola  v pořádku'
      : report.problems.map((p) => `  problém   ${p}`).join('\n'),
  ].join('\n');
}

export interface IsdocReport {
  number: string;
  isdocPath: string;
  sourcePath: string;
  documentType: number;
  uuid: string;
  bytes: number;
  problems: string[];
}

const ISDOC_TYPE: Record<number, string> = {
  1: 'faktura',
  2: 'dobropis',
  4: 'proforma',
};

export function isdocText(report: IsdocReport): string {
  return [
    `ISDOC ${report.number}`,
    `  soubor ${report.isdocPath}`,
    `  zdroj  ${report.sourcePath}`,
    `  typ    ${report.documentType} (${ISDOC_TYPE[report.documentType] ?? 'jiný'})`,
    `  uuid   ${report.uuid}`,
    `  ${Math.round(report.bytes / 1024)} kB`,
    report.problems.length === 0
      ? '  kontrola  v pořádku'
      : report.problems.map((p) => `  problém   ${p}`).join('\n'),
  ].join('\n');
}

export function listText(report: Overview): string {
  if (report.count === 0) {
    return `Zatím žádné faktury.${report.issues.length ? `\n${report.issues.length} poškozený soubor.` : ''}`;
  }
  const totals = Object.entries(report.totals)
    .map(([currency, amount]) => `${currency} ${amount}`)
    .join(', ');
  const lines = [`${report.count} faktur, ${report.years.join(', ')}`, `celkem ${totals}`, ''];
  for (const invoice of report.invoices) {
    // the report is Czech (as are its headings), so format every amount the same
    // way the aggregate is formatted rather than showing a bare decimal
    const amount = moneyText(invoice.total, invoice.currency, 'cs');
    lines.push(
      `  ${invoice.number}  ${invoice.issued}  ${invoice.client.padEnd(24).slice(0, 24)}` +
        `  ${amount.padStart(14)}  ${invoice.status}`,
    );
  }
  for (const issue of report.issues) lines.push(`  ! ${issue.path}: ${issue.message}`);
  return lines.join('\n');
}

export interface StatusReport {
  number: string;
  path: string;
  status: string;
  previous: string;
  currency: string;
  lang: string;
  paid: { date: string | null; amount: string | null; method: string | null };
  changed: string[];
  pages: number;
  sheet: string;
}

export function statusText(report: StatusReport): string {
  const paid =
    report.status === 'paid'
      ? `  zaplaceno  ${report.paid.date ?? '—'}` +
        (report.paid.amount ? `   ${moneyText(report.paid.amount, report.currency, report.lang)}` : '') +
        (report.paid.method ? `   ${report.paid.method}` : '')
      : '';
  return [
    `Faktura ${report.number}: ${report.previous} → ${report.status}`,
    paid,
    `  zapsáno    ${report.path}`,
    report.changed.length === 0 ? '  beze změny' : `  změny      ${report.changed.join(', ')}`,
    '',
    report.sheet,
  ]
    .filter((line) => line !== '')
    .join('\n');
}
