import { basename } from 'node:path';
import { addDays } from '../core/dates';

export interface ParsedImportedInvoice {
  filename: string;
  issued: string;
  due: string;
  originalNumber: string;
  variableSymbol: string;
  clientName: string;
  clientIco: string;
  amount: string;
  currency: string;
  description: string;
  warnings: string[];
}

interface TextItemLike {
  str?: string;
  width?: number;
  transform?: number[];
}

/**
 * Extract readable text lines per page from a digital PDF using lazy-loaded pdfjs-dist.
 * Uses x-position + glyph width to avoid splitting accented characters into separate words,
 * and marks wide column gaps with triple spaces so two-column layouts stay distinguishable.
 */
export async function extractPdfPages(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    verbosity: 0,
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const rows = new Map<number, Array<{ x: number; w: number; fs: number; str: string }>>();
      for (const raw of content.items as TextItemLike[]) {
        const str = raw.str ?? '';
        if (!str.trim()) continue;
        const t = raw.transform ?? [1, 0, 0, 1, 0, 0];
        const x = Number(t[4] ?? 0);
        const fs = Math.max(6, Math.hypot(Number(t[0] ?? 10), Number(t[1] ?? 0)));
        const w = Number(raw.width ?? 0);
        const y = Math.round(Number(t[5] ?? 0) / 3) * 3;
        const list = rows.get(y) ?? [];
        list.push({ x, w, fs, str });
        rows.set(y, list);
      }
      const sortedYs = [...rows.keys()].sort((a, b) => b - a);
      const lines = sortedYs.map((y) => {
        const items = rows.get(y)!.sort((a, b) => a.x - b.x);
        let line = '';
        let prevEnd = 0;
        let hasPrev = false;
        for (const item of items) {
          if (hasPrev) {
            const gap = item.x - prevEnd;
            if (gap >= item.fs * 2.2) {
              line += '   ';
            } else if (gap >= item.fs * 0.22) {
              line += ' ';
            }
          }
          line += item.str;
          prevEnd = item.x + item.w;
          hasPrev = true;
        }
        return line.trim();
      });
      pages.push(lines.join('\n'));
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const pages = await extractPdfPages(bytes);
  return pages.join('\n\n');
}

function toIsoDate(raw: string): string | null {
  const iso = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const cz = raw.match(/\b(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\b/);
  if (cz) {
    const d = cz[1]!.padStart(2, '0');
    const m = cz[2]!.padStart(2, '0');
    const y = cz[3]!;
    const month = Number(m);
    const day = Number(d);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${m}-${d}`;
    }
  }
  return null;
}

function normalizeAmount(raw: string): string | null {
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num.toFixed(2);
}

function extractAmountAndCurrency(text: string): { amount: string; currency: string } {
  const lines = text.split(/\r?\n/);
  const priorityPattern = /(celkem\s*k\s*úhradě|celkem|k\s*úhradě|total\s*due|total|cena)/i;
  const moneyPattern = /(\d{1,3}(?:[\s\u00a0]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(K\s*č|CZK|EUR|€|USD|\$)/gi;

  const candidates: Array<{ amount: string; value: number; currency: string; priority: number }> = [];
  for (const line of lines) {
    const isPriority = priorityPattern.test(line);
    for (const match of line.matchAll(moneyPattern)) {
      const amount = normalizeAmount(match[1]!);
      if (!amount) continue;
      const curRaw = match[2]!.replace(/\s+/g, '').toUpperCase();
      const currency = curRaw === 'KČ' ? 'CZK' : curRaw === '€' ? 'EUR' : curRaw === '$' ? 'USD' : curRaw;
      candidates.push({
        amount,
        value: Number(amount),
        currency,
        priority: isPriority ? 2 : 1,
      });
    }
  }

  if (candidates.length === 0) return { amount: '', currency: 'CZK' };
  candidates.sort((a, b) => b.priority - a.priority || b.value - a.value);
  return { amount: candidates[0]!.amount, currency: candidates[0]!.currency };
}

function extractDates(text: string): { issued: string; due: string } {
  const lines = text.split(/\r?\n/);
  let issued = '';
  let due = '';

  for (const line of lines) {
    if (!issued && /(datum\s*vystavení|vystaveno|issued|date)/i.test(line)) {
      issued = toIsoDate(line) ?? '';
    }
    if (!due && /(datum\s*splatnosti|splatnost|due\s*date|due)/i.test(line)) {
      due = toIsoDate(line) ?? '';
    }
  }

  if (!issued) {
    for (const line of lines) {
      const found = toIsoDate(line);
      if (found) {
        issued = found;
        break;
      }
    }
  }

  if (issued && !due) {
    due = addDays(issued, 14);
  }

  return { issued, due };
}

function extractNumberAndVs(text: string): { originalNumber: string; variableSymbol: string } {
  const numMatch =
    text.match(/(?:číslo\s*faktury|faktura\s*č\.?|invoice\s*no\.?)\s*[:#]?\s*([A-Z0-9-]{4,24})/i) ??
    text.match(/\b(\d{4}-\d{4,}[CP]?)\b/);
  const vsMatch = text.match(/(?:variabilní\s*symbol|vs)\s*[:]?\s*(\d{4,12})/i);
  const originalNumber = numMatch?.[1]?.trim() ?? '';
  const digitsOnly = originalNumber.replace(/\D+/g, '');
  const variableSymbol = vsMatch?.[1]?.trim() ?? (digitsOnly.length >= 4 && digitsOnly.length <= 10 ? digitsOnly : '');
  return { originalNumber, variableSymbol };
}

function stripFrameChars(line: string): string {
  return line.replace(/^[|+\s-]+|[|+\s-]+$/g, '').trim();
}

function splitColumns(line: string): string[] {
  return stripFrameChars(line)
    .split(/\s{3,}/)
    .map((c) => stripFrameChars(c))
    .filter(Boolean);
}

function extractClient(text: string, filename: string, issuerIco?: string): { clientName: string; clientIco: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let clientName = '';
  let clientIco = '';

  const buyerIdx = lines.findIndex((l) => /\b(odběratel|customer|client|bill\s*to)\b/i.test(l));
  if (buyerIdx >= 0) {
    const headerCols = splitColumns(lines[buyerIdx]!);
    const buyerColIdx = headerCols.findIndex((c) => /\b(odběratel|customer|client|bill\s*to)\b/i.test(c));
    const isRightColumn = headerCols.length >= 2 && buyerColIdx === headerCols.length - 1;

    const window = lines.slice(buyerIdx, buyerIdx + 8);
    for (const rawLine of window) {
      const cols = splitColumns(rawLine);
      if (isRightColumn && cols.length < 2) continue;
      const cell =
        isRightColumn && cols.length >= 2
          ? cols[cols.length - 1]!
          : cols.length > 0
            ? cols.join(' ')
            : stripFrameChars(rawLine);
      if (!cell) continue;

      if (!clientName) {
        const nameMatch = cell.match(/(?:jméno|název|firma|name)\s*[:]?\s*(.+)$/i);
        if (nameMatch?.[1]?.trim()) {
          clientName = nameMatch[1].trim();
        } else if (!/\b(odběratel|dodavatel|customer|client|ičo|dič|adresa|address)\b/i.test(cell) && cell.length >= 2) {
          clientName = cell;
        }
      }
      if (!clientIco) {
        const icoMatch = cell.match(/\b(\d{8})\b/);
        if (icoMatch && icoMatch[1] !== issuerIco) {
          clientIco = icoMatch[1]!;
        }
      }
    }
  }

  if (!clientIco && !lines.some((l) => /\bdodavatel\b/i.test(l) && /\bodběratel\b/i.test(l))) {
    for (const m of text.matchAll(/\bičo\s*[:]?\s*(\d{8})\b/gi)) {
      if (m[1] !== issuerIco) {
        clientIco = m[1]!;
        break;
      }
    }
  }

  if (!clientName) {
    const base = basename(filename).replace(/\.pdf$/i, '').trim();
    const fileMatch = base.match(/^\d{4}-\d{4,}[CP]?\s*-\s*(.+)$/);
    if (fileMatch?.[1]?.trim()) {
      clientName = fileMatch[1].trim();
    }
  }

  return { clientName, clientIco };
}

/**
 * Parse extracted invoice PDF text into structured fields for review/import.
 */
export function parseInvoiceText(
  text: string,
  filename = 'faktura.pdf',
  opts: { issuerIco?: string } = {},
): ParsedImportedInvoice {
  const { issued, due } = extractDates(text);
  const { amount, currency } = extractAmountAndCurrency(text);
  const { originalNumber, variableSymbol } = extractNumberAndVs(text);
  const { clientName, clientIco } = extractClient(text, filename, opts.issuerIco);

  const base = basename(filename).replace(/\.pdf$/i, '').trim() || 'faktura';
  const warnings: string[] = [];
  if (!issued) warnings.push('Datum vystavení nebylo rozpoznáno.');
  if (!amount) warnings.push('Celková částka nebyla rozpoznána.');
  if (!clientName) warnings.push('Název odběratele nebyl rozpoznán.');

  return {
    filename: basename(filename),
    issued,
    due,
    originalNumber,
    variableSymbol,
    clientName,
    clientIco,
    amount,
    currency,
    description: `Importováno z ${base}`,
    warnings,
  };
}

/**
 * Parse a multi-page PDF into 1 invoice if it's a single multi-page document,
 * or N invoices if multiple pages each contain their own invoice (e.g. Vyfakturuj batch exports).
 */
export function parseInvoicePdfPages(
  pages: readonly string[],
  filename = 'faktura.pdf',
  opts: { issuerIco?: string } = {},
): ParsedImportedInvoice[] {
  if (pages.length <= 1) {
    return [parseInvoiceText(pages[0] ?? '', filename, opts)];
  }
  const perPage = pages.map((p, idx) =>
    parseInvoiceText(p, `${basename(filename)} (str. ${idx + 1})`, opts),
  );
  const distinctNumbers = new Set(perPage.map((p) => p.originalNumber).filter(Boolean));
  const pagesWithTotals = perPage.filter((p) => Boolean(p.amount) && Boolean(p.issued)).length;
  if (distinctNumbers.size >= 2 || pagesWithTotals >= 2) {
    return perPage.filter((p) => Boolean(p.issued) || Boolean(p.amount) || Boolean(p.clientName));
  }
  return [parseInvoiceText(pages.join('\n\n'), filename, opts)];
}
