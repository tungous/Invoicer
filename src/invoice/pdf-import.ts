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
  transform?: number[];
}

/**
 * Extract readable text lines from a digital PDF using lazy-loaded pdfjs-dist.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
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
      const rows = new Map<number, Array<{ x: number; str: string }>>();
      for (const raw of content.items as TextItemLike[]) {
        const str = raw.str ?? '';
        if (!str.trim()) continue;
        const t = raw.transform ?? [1, 0, 0, 1, 0, 0];
        const x = Number(t[4] ?? 0);
        const y = Math.round(Number(t[5] ?? 0) / 3) * 3;
        const list = rows.get(y) ?? [];
        list.push({ x, str });
        rows.set(y, list);
      }
      const sortedYs = [...rows.keys()].sort((a, b) => b - a);
      const lines = sortedYs.map((y) => {
        const items = rows.get(y)!.sort((a, b) => a.x - b.x);
        return items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
      });
      pages.push(lines.join('\n'));
    }
    return pages.join('\n\n');
  } finally {
    await loadingTask.destroy();
  }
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
  const moneyPattern = /(\d{1,3}(?:[\s\u00a0]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(Kč|CZK|EUR|€|USD|\$)/gi;

  const candidates: Array<{ amount: string; value: number; currency: string; priority: number }> = [];
  for (const line of lines) {
    const isPriority = priorityPattern.test(line);
    for (const match of line.matchAll(moneyPattern)) {
      const amount = normalizeAmount(match[1]!);
      if (!amount) continue;
      const curRaw = match[2]!.toUpperCase();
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

function extractClient(text: string, issuerIco?: string): { clientName: string; clientIco: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let clientName = '';
  let clientIco = '';

  const buyerIdx = lines.findIndex((l) => /\b(odběratel|customer|client|bill\s*to)\b/i.test(l));
  if (buyerIdx >= 0) {
    const window = lines.slice(buyerIdx, buyerIdx + 8);
    for (const l of window) {
      if (!clientName) {
        const nameMatch = l.match(/(?:jméno|název|firma|name)\s*[:]?\s*(.+)$/i);
        if (nameMatch?.[1]?.trim()) {
          clientName = nameMatch[1].trim();
        } else if (!/\b(odběratel|customer|client|ičo|dič|adresa|address)\b/i.test(l) && l.length >= 2) {
          clientName = l;
        }
      }
      if (!clientIco) {
        const icoMatch = l.match(/\b(\d{8})\b/);
        if (icoMatch && icoMatch[1] !== issuerIco) {
          clientIco = icoMatch[1]!;
        }
      }
    }
  }

  if (!clientIco) {
    for (const m of text.matchAll(/\bičo\s*[:]?\s*(\d{8})\b/gi)) {
      if (m[1] !== issuerIco) {
        clientIco = m[1]!;
        break;
      }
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
  const { clientName, clientIco } = extractClient(text, opts.issuerIco);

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
