/**
 * Exact decimal arithmetic for money.
 *
 * Invoices must never touch binary floating point for totals: 0.1 + 0.2 !== 0.3
 * would show up as a one-haléř drift on a real invoice. Everything is carried as
 * a bigint scaled by a power of ten, and converted to integer minor units
 * (haléře / cents) at the boundary.
 */

/** value = n / 10^s */
export interface Dec {
  n: bigint;
  s: number;
}

const DEC_RE = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function toPlainString(input: number): string {
  if (!Number.isFinite(input)) throw new Error(`not a finite number: ${input}`);
  const s = String(input);
  if (s.includes('e') || s.includes('E')) {
    throw new Error(`exponential notation is not supported for money, pass a string: ${input}`);
  }
  return s;
}

/** Parse a decimal string or safe number into an exact Dec. */
export function dec(input: string | number): Dec {
  const str = (typeof input === 'number' ? toPlainString(input) : input).trim();
  const m = DEC_RE.exec(str);
  if (!m) throw new Error(`not a decimal: ${JSON.stringify(input)}`);
  const sign = m[1] === '-' ? -1n : 1n;
  const frac = m[3] ?? '';
  return { n: sign * BigInt(m[2] + frac), s: frac.length };
}

export function decIsZero(d: Dec): boolean {
  return d.n === 0n;
}

export function decMul(a: Dec, b: Dec): Dec {
  return { n: a.n * b.n, s: a.s + b.s };
}

export function decAdd(a: Dec, b: Dec): Dec {
  const s = Math.max(a.s, b.s);
  return { n: a.n * 10n ** BigInt(s - a.s) + b.n * 10n ** BigInt(s - b.s), s };
}

/**
 * Rescale to `target` decimal places, rounding half away from zero.
 * bigint division truncates toward zero, so the sign is handled explicitly.
 */
export function decRescale(d: Dec, target: number): Dec {
  if (target < 0) throw new Error('target scale must be >= 0');
  if (d.s === target) return d;
  if (d.s < target) return { n: d.n * 10n ** BigInt(target - d.s), s: target };
  const pow = 10n ** BigInt(d.s - target);
  const quotient = d.n / pow;
  const remainder = d.n % pow;
  const absRemainder = remainder < 0n ? -remainder : remainder;
  const sign = d.n < 0n ? -1n : 1n;
  const rounded = absRemainder * 2n >= pow ? quotient + sign : quotient;
  return { n: rounded, s: target };
}

/** Convert to integer minor units (haléře for CZK, cents for EUR). */
export function decToMinor(d: Dec, decimals = 2): bigint {
  return decRescale(d, decimals).n;
}

export function fromMinor(minor: bigint, decimals = 2): Dec {
  return { n: minor, s: decimals };
}

/** Plain decimal string, always with `decimals` places, no grouping. */
export function decToFixed(d: Dec, decimals = 2): string {
  const r = decRescale(d, decimals);
  const neg = r.n < 0n;
  const digits = (neg ? -r.n : r.n).toString().padStart(decimals + 1, '0');
  const head = digits.slice(0, digits.length - decimals);
  const tail = decimals > 0 ? '.' + digits.slice(digits.length - decimals) : '';
  return (neg ? '-' : '') + head + tail;
}

/** U+00A0 / U+202F (Intl's group + narrow separators) become plain spaces, so
 *  grid math and golden snapshots stay deterministic. */
export function normalizeSpaces(s: string): string {
  return s.replace(/[\u00a0\u202f]/g, ' ');
}

const LOCALE_FOR: Record<string, string> = {
  'cs:CZK': 'cs-CZ',
  'cs:EUR': 'cs-CZ',
  'cs:USD': 'cs-CZ',
  'en:CZK': 'en-GB',
  'en:EUR': 'en-IE',
  'en:USD': 'en-US',
};

export function localeFor(lang: string, currency: string): string {
  return LOCALE_FOR[`${lang}:${currency}`] ?? (lang === 'en' ? 'en-GB' : 'cs-CZ');
}

/**
 * Format integer minor units as a currency string, e.g. `48 400,00 Kč`
 * (cs-CZ/CZK) or `€4,770.22` (en/EUR).
 */
export function formatMinor(
  minor: bigint,
  currency: string,
  opts: { locale?: string; decimals?: number; symbol?: boolean } = {},
): string {
  if (typeof minor !== 'bigint') {
    throw new TypeError(
      `formatMinor expects integer minor units as a bigint (use fromMinor), got ${typeof minor}`,
    );
  }
  const decimals = opts.decimals ?? 2;
  const value = Number(minor) / 10 ** decimals;
  const out = new Intl.NumberFormat(opts.locale ?? 'cs-CZ', {
    style: opts.symbol === false ? 'decimal' : 'currency',
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return normalizeSpaces(out);
}

/**
 * Display width of a string in monospace cells. Every character the sheet emits
 * must be exactly one cell; this asserts that assumption.
 *
 * Two distinct hazards are rejected:
 *  - genuinely wide glyphs (CJK, emoji) that occupy two cells
 *  - dingbats and geometric shapes (U+25A0–U+27BF, e.g. `◆`), which are
 *    ambiguous-width and frequently fall back to a non-monospace font, shearing
 *    the frame. The wordmark is ASCII for exactly this reason.
 */
export function cellWidth(s: string): number {
  let width = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x25a0 && cp <= 0x27bf) {
      throw new Error(
        `symbol U+${cp.toString(16)} (${JSON.stringify(ch)}) may fall back to a non-monospace font ` +
          `and break the grid; use an ASCII mark or an image logo`,
      );
    }
    // East Asian Wide/Fullwidth ranges would break the grid.
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff);
    if (wide) throw new Error(`wide glyph breaks the monospace grid: ${JSON.stringify(ch)} (U+${cp.toString(16)})`);
    width += 1;
  }
  return width;
}
