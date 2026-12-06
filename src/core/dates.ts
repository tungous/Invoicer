/** Date handling: invoices are dated, not timed. ISO in the record, localised on the sheet. */

const EN_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDate(iso: string): { y: number; m: number; d: number } {
  const match = ISO_RE.exec(iso.trim());
  if (!match) throw new Error(`expected an ISO date (YYYY-MM-DD), got ${JSON.stringify(iso)}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) throw new Error(`impossible date: ${iso}`);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new Error(`impossible date: ${iso}`);
  }
  return { y, m, d };
}

/** `2026-06-12` -> `12. 06. 2026` (cs) or `12 Jun 2026` (en). */
export function formatDate(iso: string, lang: string): string {
  const { y, m, d } = parseIsoDate(iso);
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  if (lang === 'en') return `${dd} ${EN_MONTHS[m - 1]} ${y}`;
  return `${dd}. ${mm}. ${y}`;
}

/** Whole days between two ISO dates, e.g. issue date and due date. */
export function daysBetween(fromIso: string, toIso: string): number {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  const ms = Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d);
  return Math.round(ms / 86_400_000);
}

/**
 * Today, or the caller's idea of it. Everything that needs a date takes one as an
 * argument so that tests read as themselves rather than "some day in 2026", so
 * this is a convenience for the places that genuinely mean now.
 */
export function isoToday(now?: string): string {
  if (now) return now;
  const dt = new Date();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(iso: string, days: number): string {
  const { y, m, d } = parseIsoDate(iso);
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
