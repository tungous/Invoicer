import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Invoice } from '../core/schema';
import {
  invoiceTotals,
  isdocPathFor,
  pdfPathFor,
  readDocumentAt,
  recordSummaries,
  type RecordSummary,
  type Store,
} from '../invoice/store';
import { invoicePdf } from '../render/pdf';
import { isdocXml } from './isdoc';
import { buildZip, type ZipEntryInput } from './zip';

export type ExportPeriod = 'all' | 'month' | 'quarter' | 'custom';

export interface ExportFilter {
  year?: number;
  period?: ExportPeriod;
  month?: number;
  quarter?: number;
  from?: string;
  to?: string;
  status?: string;
}

const TYPE_CS: Record<string, string> = {
  invoice: 'Faktura',
  proforma: 'Zálohová faktura',
  credit_note: 'Dobropis',
};

const STATUS_CS: Record<string, string> = {
  draft: 'návrh',
  sent: 'vystaveno',
  paid: 'zaplaceno',
  overdue: 'po splatnosti',
  void: 'storno',
};

function csvCell(value: string): string {
  if (/[;"\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function csvRow(cells: readonly string[]): string {
  return cells.map(csvCell).join(';');
}

export function filterRecordsForExport(
  records: readonly RecordSummary[],
  filter: ExportFilter,
): RecordSummary[] {
  const period = filter.period ?? 'all';
  return records.filter((r) => {
    if (filter.status && r.status !== filter.status) return false;

    if (period === 'custom') {
      if (filter.from && r.issued < filter.from) return false;
      if (filter.to && r.issued > filter.to) return false;
      return true;
    }

    if (filter.year !== undefined && r.year !== filter.year) return false;

    if (period === 'month' && filter.month !== undefined) {
      const m = Number(r.issued.slice(5, 7));
      if (m !== filter.month) return false;
    }

    if (period === 'quarter' && filter.quarter !== undefined) {
      const m = Number(r.issued.slice(5, 7));
      const q = Math.ceil(m / 3);
      if (q !== filter.quarter) return false;
    }

    return true;
  });
}

export function exportFilenameBase(filter: ExportFilter): string {
  const parts = ['faktury-export'];
  if (filter.period === 'custom') {
    if (filter.from) parts.push(filter.from);
    if (filter.to) parts.push(filter.to);
  } else {
    if (filter.year !== undefined) parts.push(String(filter.year));
    if (filter.period === 'month' && filter.month !== undefined) {
      parts.push(`m${String(filter.month).padStart(2, '0')}`);
    } else if (filter.period === 'quarter' && filter.quarter !== undefined) {
      parts.push(`Q${filter.quarter}`);
    }
  }
  if (filter.status) parts.push(filter.status);
  return parts.join('-');
}

export function buildAccountingCsv(
  items: readonly { invoice: Invoice; totals: { subtotal: string; total: string } }[],
): string {
  const header = csvRow([
    'Číslo dokladu',
    'Typ',
    'Stav',
    'Vystaveno',
    'DUZP',
    'Splatnost',
    'Odběratel',
    'IČO',
    'DIČ',
    'Variabilní symbol',
    'Měna',
    'Základ',
    'DPH',
    'Celkem',
  ]);

  const rows = items.map(({ invoice, totals }) =>
    csvRow([
      invoice.number,
      TYPE_CS[invoice.type] ?? invoice.type,
      STATUS_CS[invoice.status] ?? invoice.status,
      invoice.issued,
      invoice.duzp ?? invoice.issued,
      invoice.due,
      invoice.client.name,
      invoice.client.ico ?? '',
      invoice.client.dic ?? '',
      invoice.variable_symbol ?? '',
      invoice.currency,
      totals.subtotal,
      '0.00',
      totals.total,
    ]),
  );

  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;
}

export interface AccountantPackResult {
  zip: Buffer;
  csv: string;
  count: number;
  filenameBase: string;
}

export async function buildAccountantPack(
  store: Store,
  filter: ExportFilter,
  opts: { includePdf?: boolean; includeIsdoc?: boolean } = {},
): Promise<AccountantPackResult> {
  const includePdf = opts.includePdf ?? true;
  const includeIsdoc = opts.includeIsdoc ?? true;

  const { records } = recordSummaries(store.root);
  const matching = filterRecordsForExport(records, filter);

  const loaded = matching.map((record) => {
    const doc = readDocumentAt(record.path, store.profile);
    return {
      record,
      invoice: doc.invoice,
      totals: invoiceTotals(doc.invoice),
    };
  });

  const csv = buildAccountingCsv(loaded);
  const entries: ZipEntryInput[] = [{ name: 'faktury-prehled.csv', data: csv }];

  for (const { record, invoice } of loaded) {
    const docBase = basename(record.path).replace(/\.md$/, '');
    if (includePdf) {
      const cachedPdf = pdfPathFor(record.path);
      const pdfBytes = existsSync(cachedPdf)
        ? readFileSync(cachedPdf)
        : Buffer.from((await invoicePdf(invoice, store.profile)).bytes);
      entries.push({ name: `pdf/${docBase}.pdf`, data: pdfBytes });
    }
    if (includeIsdoc) {
      const cachedIsdoc = isdocPathFor(record.path);
      const xml = existsSync(cachedIsdoc)
        ? readFileSync(cachedIsdoc, 'utf8')
        : isdocXml(invoice, store.profile).xml;
      entries.push({ name: `isdoc/${docBase}.isdoc`, data: xml });
    }
  }

  return {
    zip: buildZip(entries),
    csv,
    count: loaded.length,
    filenameBase: exportFilenameBase(filter),
  };
}
