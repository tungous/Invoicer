/**
 * Low-level text-shape primitives for the terminal sheet.
 *
 * The frame is TEXT, never CSS borders. Everything the sheet prints is built
 * from these helpers, and every line is exactly W cells wide.
 *
 * The one rule that matters more than it looks: a dashed run is always
 * space-terminated at both ends. A run of even length cannot be, so the spare
 * space is pushed to the caller-chosen end (beside a bracket) rather than being
 * allowed to stack up against a `+` corner.
 */

export interface Glyph {
  ch: string;
  bold?: boolean;
  muted?: boolean;
  accent?: boolean;
}

export type Row = Glyph[];

export interface Style {
  bold?: boolean;
  muted?: boolean;
  accent?: boolean;
}

export function glyphs(text: string, style: Style = {}): Row {
  const out: Row = [];
  for (const ch of text) {
    const g: Glyph = { ch };
    if (style.bold) g.bold = true;
    if (style.muted) g.muted = true;
    if (style.accent) g.accent = true;
    out.push(g);
  }
  return out;
}

/**
 * A dashed run of exactly `n` cells: ` - - - - `.
 * n odd  -> single space at both ends.
 * n even -> one end carries a second space; `extraAtStart` picks which.
 */
export function dashRun(n: number, extraAtStart = false): string {
  if (n <= 0) return '';
  if (n === 1) return ' ';
  if (n % 2 === 1) return ' ' + '- '.repeat((n - 1) / 2);
  const dashes = '- '.repeat((n - 2) / 2);
  return extraAtStart ? '  ' + dashes : ' ' + dashes + ' ';
}

/** The outer frame rule: `+ - - - +`. */
export function frameRule(W: number): Row {
  if (W < 4) throw new Error(`frame width too small: ${W}`);
  return glyphs('+' + dashRun(W - 2) + '+', { muted: true });
}

/**
 * Split the fill into two runs that are each space-terminated at both ends,
 * so a spare space can never stack up against a `+` corner.
 *
 * - Even fill: split evenly and the title is exactly centred. If each half is
 *   odd, each run carries one space beside its bracket; if each half is even,
 *   two. Either way the space before `[` is exactly one when the halves are odd.
 * - Odd fill: the halves cannot both be odd, so the left run takes the odd
 *   length — one space before `[` — and the title sits half a cell off centre,
 *   which is the minimum an integer grid allows.
 */
function splitFill(fill: number): { left: number; right: number } {
  if (fill % 2 === 0) return { left: fill / 2, right: fill / 2 };
  const down = Math.floor(fill / 2);
  const left = down % 2 === 1 ? down : down + 1;
  return { left, right: fill - left };
}

/** The top rule with the title embedded and centred: `+ - - [ Faktura ] - - +`. */
export function titleRule(title: string, W: number): Row {
  const s = `[ ${title} ]`;
  const fill = W - 2 - s.length;
  if (fill < 2) {
    throw new Error(`title ${JSON.stringify(s)} (${s.length}) does not fit a ${W}-cell frame`);
  }
  const { left, right } = splitFill(fill);
  return [
    ...glyphs('+', { muted: true }),
    ...glyphs(dashRun(left), { muted: true }),
    ...glyphs(s, { accent: true }),
    ...glyphs(dashRun(right, true), { muted: true }),
    ...glyphs('+', { muted: true }),
  ];
}

export interface Cell {
  text: string;
  /** 1-based column; the start for `left`, the end for `right` */
  col: number;
  align?: 'left' | 'right';
  bold?: boolean;
  muted?: boolean;
  accent?: boolean;
}

/** Place cells onto a content-row grid of exactly `CW` cells. */
export function placeCells(cells: readonly Cell[], CW: number): Row {
  const grid: Row = Array.from({ length: CW }, () => ({ ch: ' ' }));
  for (const c of cells) {
    const text = c.text;
    if (text === '') continue;
    const start = c.align === 'right' ? c.col - text.length : c.col - 1;
    let i = 0;
    for (const ch of text) {
      const k = start + i;
      if (k >= 0 && k < CW) {
        const g: Glyph = { ch };
        if (c.bold) g.bold = true;
        if (c.muted) g.muted = true;
        if (c.accent) g.accent = true;
        grid[k] = g;
      }
      i += 1;
    }
  }
  return grid;
}

/** Wrap a content row (or plain text) in the side rails and padding to W cells. */
export function compose(content: Row | string, W: number, pad: number): Row {
  const CW = W - 2 - 2 * pad;
  if (CW < 1) throw new Error(`frame too narrow for padding: W=${W} pad=${pad}`);
  const inner: Row = typeof content === 'string' ? glyphs(content) : content.slice();
  while (inner.length < CW) inner.push({ ch: ' ' });
  const rail: Glyph = { ch: '|', muted: true };
  const padding: Row = Array.from({ length: pad }, () => ({ ch: ' ' }));
  return [rail, ...padding, ...inner.slice(0, CW), ...padding, rail];
}

export function blankRow(W: number, pad: number): Row {
  return compose('', W, pad);
}

export function dashesRow(W: number, pad: number): Row {
  const CW = W - 2 - 2 * pad;
  return compose(glyphs(dashRun(CW), { muted: true }), W, pad);
}

export function rowText(row: Row): string {
  let out = '';
  for (const g of row) out += g.ch;
  return out;
}

const DATE_PART = /^\d{1,2}\.$/;
const YEAR_PART = /^\d{4}[.,;]?$/;

/**
 * Glue `4. 6. 2026` into a single unbreakable atom. Breaking a date across two
 * lines is the one wrap artefact that actually looks like a mistake on an
 * invoice, so it is prevented rather than merely discouraged.
 */
function atomize(words: readonly string[]): string[] {
  const atoms: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const a = words[i];
    const b = words[i + 1];
    const c = words[i + 2];
    if (b !== undefined && c !== undefined && DATE_PART.test(a) && DATE_PART.test(b) && YEAR_PART.test(c)) {
      atoms.push(`${a} ${b} ${c}`);
      i += 2;
    } else {
      atoms.push(a);
    }
  }
  return atoms;
}

/** Greedy word wrap; a single over-long word is hard-broken. */
export function wrapText(text: string, width: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean === '') return [];
  const lines: string[] = [];
  let current = '';
  for (const atom of atomize(clean.split(' '))) {
    if (current === '') {
      current = atom;
    } else if (current.length + 1 + atom.length <= width) {
      current += ' ' + atom;
    } else {
      lines.push(current);
      current = atom;
    }
    while (current.length > width) {
      lines.push(current.slice(0, width));
      current = current.slice(width);
    }
  }
  if (current !== '') lines.push(current);

  // Orphan guard: never strand a single word on the final line.
  if (lines.length > 1) {
    const last = lines[lines.length - 1];
    if (!last.includes(' ')) {
      const prevWords = lines[lines.length - 2].split(' ');
      if (prevWords.length > 1) {
        const moved = prevWords[prevWords.length - 1];
        const candidate = `${moved} ${last}`;
        if (candidate.length <= width) {
          lines[lines.length - 2] = prevWords.slice(0, -1).join(' ');
          lines[lines.length - 1] = candidate;
        }
      }
    }
  }
  return lines;
}
