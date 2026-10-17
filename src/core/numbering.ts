/**
 * Invoice numbering: sequential per calendar year, e.g. 2026-0007.
 * Credit notes and proformas get a suffix letter (2026-0007C / 2026-0007P).
 *
 * The counter is derived from the files on disk rather than stored in a mutable
 * registry, so a failed draft can never silently burn a number: a number only
 * becomes real when a document is written.
 */

export const SEQUENCE_RE = /^(\d{4})-(\d{4,})([CP])?$/;

export interface ParsedNumber {
  year: number;
  sequence: number;
  suffix: 'C' | 'P' | null;
  raw: string;
}

export function parseNumber(raw: string): ParsedNumber | null {
  const m = SEQUENCE_RE.exec(raw.trim());
  if (!m) return null;
  return {
    year: Number(m[1]),
    sequence: Number(m[2]),
    suffix: (m[3] as 'C' | 'P' | undefined) ?? null,
    raw: raw.trim(),
  };
}

export function formatNumber(
  year: number,
  sequence: number,
  opts: { pad?: number; suffix?: 'C' | 'P' | null } = {},
): string {
  const pad = opts.pad ?? 4;
  const suffix = opts.suffix ?? '';
  return `${year}-${String(sequence).padStart(pad, '0')}${suffix}`;
}

/**
 * Next number for `year`, based on the numbers already in use.
 * Suffixed variants (credit notes) share and advance the same sequence so the
 * documents stay in a single chronological run.
 */
export function nextNumber(existing: readonly string[], year: number, opts: { pad?: number } = {}): string {
  const used = existing
    .map(parseNumber)
    .filter((p): p is ParsedNumber => p !== null && p.year === year)
    .map((p) => p.sequence);
  const next = (used.length ? Math.max(...used) : 0) + 1;
  return formatNumber(year, next, opts);
}

/** One historical gap-free sequence check, used by tests and the CLI. */
export function findGaps(existing: readonly string[], year: number): number[] {
  const used = new Set(
    existing
      .map(parseNumber)
      .filter((p): p is ParsedNumber => p !== null && p.year === year)
      .map((p) => p.sequence),
  );
  if (used.size === 0) return [];
  const max = Math.max(...used);
  const gaps: number[] = [];
  for (let i = 1; i <= max; i += 1) if (!used.has(i)) gaps.push(i);
  return gaps;
}

/** Czech variabilní symbol: digits only, derived from the invoice number. */
export function variableSymbol(number: string): string {
  return number.replace(/\D/g, '');
}
