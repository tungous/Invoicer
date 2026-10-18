/**
 * The sheet engine: a resolved view model in, exact text rows out.
 *
 * Two layouts share one set of row builders:
 *
 *  - a single page with weighted flex gaps, so a short invoice breathes the way
 *    the reference does;
 *  - a dense multi-page pagination, because long invoices must not overflow.
 *
 * Rendering is pure and deterministic: same model + same metrics always produce
 * byte-identical rows.
 */

import {
  blankRow,
  compose,
  dashesRow,
  frameRule,
  glyphs,
  placeCells,
  rowText,
  titleRule,
  wrapText,
  type Row,
} from './box';
import type { Metrics } from './metrics';

export interface SheetParty {
  header: string;
  lines: string[];
}

export interface SheetItem {
  description: string;
  detail: string[];
  qty: string;
  price: string;
  amount: string;
}

export interface SheetLogo {
  /** inlined data URI, so the HTML renderer needs no filesystem access */
  dataUri: string;
  heightMm: number;
}

export interface SheetQrPayment {
  dataUri: string;
  widthMm?: number;
}

export interface SheetModel {
  title: string;
  wordmark: string;
  /** when set, the logo is drawn over the header and the wordmark is blank */
  logo?: SheetLogo;
  /** when set, the payment QR code is drawn on the right side of the payment section */
  qrPayment?: SheetQrPayment;
  meta: { label: string; value: string }[];
  left: SheetParty;
  right: SheetParty;
  columns: { desc: string; qty: string; price: string; amount: string };
  items: SheetItem[];
  totals: { label: string; value: string }[];
  payment: { header: string; rows: [string, string][] };
  footer: string[];
  /** true when the invoice carries extra notes; when absent/false, bottom gap is omitted */
  hasNotes?: boolean;
  /** rendered bottom-right when the document runs to more than one page */
  pageLabel: (n: number, total: number) => string;
}

export interface GapWeights {
  afterMeta: number;
  afterParties: number;
  afterItems: number;
  beforePayment: number;
  bottom: number;
}

export const DEFAULT_GAP_WEIGHTS: GapWeights = {
  afterMeta: 2,
  afterParties: 6,
  afterItems: 2,
  beforePayment: 9,
  bottom: 2,
};

export class SheetOverflowError extends Error {
  constructor(
    readonly fixedRows: number,
    readonly height: number,
  ) {
    super(
      `sheet needs ${fixedRows} rows but the page holds ${height}; ` +
        `the header alone will not fit`,
    );
    this.name = 'SheetOverflowError';
  }
}

export interface SheetPage {
  rows: Row[];
  number: number;
  total: number;
}

/* ------------------------------------------------------------------ builders */

function metaRows(model: SheetModel, m: Metrics): Row[] {
  const { W, pad, CW } = m;
  return model.meta.map((entry, i) =>
    compose(
      placeCells(
        [
          { text: i === 0 ? model.wordmark : '', col: 1, bold: true },
          { text: entry.label, col: m.metaLabel, muted: true },
          { text: entry.value, col: m.metaValue, align: 'right' },
        ],
        CW,
      ),
      W,
      pad,
    ),
  );
}

function partyRows(model: SheetModel, m: Metrics): Row[] {
  const { W, pad, CW } = m;
  const lines = Math.max(model.left.lines.length, model.right.lines.length);
  const out: Row[] = [
    compose(
      placeCells(
        [
          { text: model.left.header, col: 1, muted: true },
          { text: model.right.header, col: m.partyRight + 1, muted: true },
        ],
        CW,
      ),
      W,
      pad,
    ),
  ];
  for (let i = 0; i < lines; i += 1) {
    out.push(
      compose(
        placeCells(
          [
            { text: model.left.lines[i] ?? '', col: 1, bold: i === 0 },
            { text: model.right.lines[i] ?? '', col: m.partyRight + 1, bold: i === 0 },
          ],
          CW,
        ),
        W,
        pad,
      ),
    );
  }
  return out;
}

function tableHeaderRows(model: SheetModel, m: Metrics): Row[] {
  const { W, pad, CW } = m;
  return [
    compose(
      placeCells(
        [
          { text: model.columns.desc, col: 1, muted: true },
          { text: model.columns.qty, col: m.qtyRight, align: 'right', muted: true },
          { text: model.columns.price, col: m.priceRight, align: 'right', muted: true },
          { text: model.columns.amount, col: m.amountRight, align: 'right', muted: true },
        ],
        CW,
      ),
      W,
      pad,
    ),
    dashesRow(W, pad),
  ];
}

/**
 * Each item is one ATOMIC chunk: its description, any wrapped continuation,
 * its detail lines and the rule beneath it. An item is never split across a
 * page boundary unless it alone is taller than a whole page.
 */
export function itemChunks(model: SheetModel, m: Metrics): Row[][] {
  const { W, pad, CW } = m;
  return model.items.map((item) => {
    const rows: Row[] = [];
    const descLines = wrapText(item.description, m.textWrap);
    rows.push(
      compose(
        placeCells(
          [
            { text: descLines[0] ?? '', col: 1, bold: true },
            { text: item.qty, col: m.qtyRight, align: 'right' },
            { text: item.price, col: m.priceRight, align: 'right' },
            { text: item.amount, col: m.amountRight, align: 'right', bold: true },
          ],
          CW,
        ),
        W,
        pad,
      ),
    );
    for (const extra of descLines.slice(1)) {
      rows.push(compose(placeCells([{ text: extra, col: 1, bold: true }], CW), W, pad));
    }
    for (const line of item.detail) {
      rows.push(compose(placeCells([{ text: line, col: 1, muted: true }], CW), W, pad));
    }
    rows.push(dashesRow(W, pad));
    return rows;
  });
}

function totalsRows(model: SheetModel, m: Metrics): Row[] {
  const { W, pad, CW } = m;
  return model.totals.map((t) =>
    compose(
      placeCells([{ text: `${t.label}  ${t.value}`, col: CW, align: 'right', bold: true }], CW),
      W,
      pad,
    ),
  );
}

function paymentRows(model: SheetModel, m: Metrics): Row[] {
  const { W, pad, CW } = m;
  const valueCol = Math.min(20, Math.max(12, Math.round(CW * 0.22)));
  const rows: Row[] = [
    compose(placeCells([{ text: model.payment.header, col: 1, muted: true }], CW), W, pad),
  ];
  for (const [label, value] of model.payment.rows) {
    rows.push(
      compose(
        placeCells(
          [
            { text: label, col: 1, muted: true },
            { text: value, col: valueCol },
          ],
          CW,
        ),
        W,
        pad,
      ),
    );
  }
  if (model.footer.length > 0) {
    rows.push(blankRow(W, pad));
    for (const line of model.footer) {
      rows.push(compose(placeCells([{ text: line, col: 1, muted: true }], CW), W, pad));
    }
  }
  return rows;
}

function pageIndicatorRow(model: SheetModel, n: number, total: number, m: Metrics): Row {
  const { W, pad, CW } = m;
  return compose(
    placeCells([{ text: model.pageLabel(n, total), col: CW, align: 'right', muted: true }], CW),
    W,
    pad,
  );
}

function blankRows(count: number, m: Metrics): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < count; i += 1) out.push(blankRow(m.W, m.pad));
  return out;
}

/* ------------------------------------------------- single page, weighted gaps */

type Block = { kind: 'rows'; rows: Row[] } | { kind: 'gap'; weight: number };

/** Largest-remainder distribution: sums to exactly `slack`, no drift. */
export function distribute(slack: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) throw new Error('gap weights must sum to a positive number');
  if (slack <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (slack * w) / total);
  const base = exact.map((v) => Math.floor(v));
  let remainder = slack - base.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && remainder > 0; k += 1) {
    base[order[k].i] += 1;
    remainder -= 1;
  }
  return base;
}

export function buildBlocks(
  model: SheetModel,
  m: Metrics,
  weights: GapWeights = DEFAULT_GAP_WEIGHTS,
): Block[] {
  const { W, pad } = m;
  const blocks: Block[] = [];
  const rows = (rs: Row[]) => blocks.push({ kind: 'rows', rows: rs });

  rows([titleRule(model.title, W), blankRow(W, pad)]);
  rows(metaRows(model, m));
  blocks.push({ kind: 'gap', weight: weights.afterMeta });
  rows([dashesRow(W, pad), blankRow(W, pad)]);
  rows(partyRows(model, m));
  blocks.push({ kind: 'gap', weight: weights.afterParties });
  rows([dashesRow(W, pad)]);
  rows(tableHeaderRows(model, m));
  rows(itemChunks(model, m).flat());
  blocks.push({ kind: 'gap', weight: weights.afterItems });
  rows(totalsRows(model, m));
  blocks.push({ kind: 'gap', weight: weights.beforePayment });
  rows(paymentRows(model, m));
  const bottomWeight = model.hasNotes ? weights.bottom : 0;
  blocks.push({ kind: 'gap', weight: bottomWeight });
  rows([frameRule(W)]);
  return blocks;
}

export function layoutBlocks(blocks: readonly Block[], m: Metrics): Row[] {
  const fixed = blocks.reduce((n, b) => n + (b.kind === 'rows' ? b.rows.length : 0), 0);
  const gaps = blocks.filter((b): b is { kind: 'gap'; weight: number } => b.kind === 'gap');
  const slack = m.H - fixed;
  if (slack < 0) throw new SheetOverflowError(fixed, m.H);
  const sizes = distribute(slack, gaps.map((g) => g.weight));
  const out: Row[] = [];
  let gi = 0;
  for (const block of blocks) {
    if (block.kind === 'rows') {
      out.push(...block.rows);
      continue;
    }
    const n = sizes[gi];
    gi += 1;
    out.push(...blankRows(n, m));
  }
  return out;
}

/** The single-page reference layout. Throws if the invoice does not fit. */
export function renderSheet(
  model: SheetModel,
  m: Metrics,
  weights: GapWeights = DEFAULT_GAP_WEIGHTS,
): Row[] {
  return layoutBlocks(buildBlocks(model, m, weights), m);
}

/* ------------------------------------------------------------- pagination */

/** Rows reserved at the foot of every multi-page sheet: blank, page number, rule. */
const PAGE_FOOTER_ROWS = 3;

function pageOneHead(model: SheetModel, m: Metrics): Row[] {
  const { W, pad } = m;
  return [
    titleRule(model.title, W),
    blankRow(W, pad),
    ...metaRows(model, m),
    blankRow(W, pad),
    dashesRow(W, pad),
    blankRow(W, pad),
    ...partyRows(model, m),
    blankRow(W, pad),
    dashesRow(W, pad),
    ...tableHeaderRows(model, m),
  ];
}

/** Recurrent page: repeat the frame and the column header, never the parties. */
function continuationHead(model: SheetModel, m: Metrics): Row[] {
  const { W, pad } = m;
  return [titleRule(model.title, W), blankRow(W, pad), ...tableHeaderRows(model, m)];
}

function tailRows(model: SheetModel, m: Metrics): Row[] {
  const { W, pad } = m;
  return [blankRow(W, pad), ...totalsRows(model, m), blankRow(W, pad), ...paymentRows(model, m)];
}

/**
 * Dense multi-page layout. Used only when the weighted single page cannot hold
 * the invoice, so the reference layout is never traded away for pagination.
 */
export function paginate(model: SheetModel, m: Metrics): SheetPage[] {
  const chunks = itemChunks(model, m).map((c) => c.slice());
  const head1 = pageOneHead(model, m);
  const headN = continuationHead(model, m);
  const tail = tailRows(model, m);
  const contents: Row[][] = [];

  let index = 0;
  let tailPlaced = false;
  while (index < chunks.length || !tailPlaced) {
    const head = contents.length === 0 ? head1 : headN;
    const budget = m.H - PAGE_FOOTER_ROWS - head.length;
    if (budget <= 0) throw new SheetOverflowError(head.length + PAGE_FOOTER_ROWS, m.H);

    const remainingChunks = chunks.slice(index).reduce((n, c) => n + c.length, 0);

    // Everything left, plus the totals and payment block, fits on this page.
    if (remainingChunks + tail.length <= budget) {
      contents.push([...head, ...chunks.slice(index).flat(), ...tail]);
      index = chunks.length;
      tailPlaced = true;
      break;
    }

    const items: Row[] = [];
    while (index < chunks.length && items.length + chunks[index].length <= budget) {
      items.push(...chunks[index]);
      index += 1;
    }

    if (items.length === 0) {
      // a single item taller than a page: split it, keeping the columns aligned
      const chunk = chunks[index];
      items.push(...chunk.slice(0, budget));
      const rest = chunk.slice(budget);
      if (rest.length === 0) index += 1;
      else chunks[index] = rest;
    }

    contents.push([...head, ...items]);
  }

  const total = contents.length;
  return contents.map((rows, i) => {
    const padding = m.H - PAGE_FOOTER_ROWS - rows.length;
    if (padding < 0) throw new SheetOverflowError(rows.length + PAGE_FOOTER_ROWS, m.H);
    return {
      rows: [
        ...rows,
        ...blankRows(padding, m),
        blankRow(m.W, m.pad),
        pageIndicatorRow(model, i + 1, total, m),
        frameRule(m.W),
      ],
      number: i + 1,
      total,
    };
  });
}

/** One page when the invoice fits, several when it does not. */
export function renderPages(
  model: SheetModel,
  m: Metrics,
  weights: GapWeights = DEFAULT_GAP_WEIGHTS,
): SheetPage[] {
  try {
    return [{ rows: layoutBlocks(buildBlocks(model, m, weights), m), number: 1, total: 1 }];
  } catch (err) {
    if (!(err instanceof SheetOverflowError)) throw err;
  }
  return paginate(model, m);
}

export function sheetText(rows: readonly Row[]): string {
  return rows.map(rowText).join('\n');
}

export function pagesText(pages: readonly SheetPage[]): string {
  return pages.map((p) => sheetText(p.rows)).join('\n\n');
}

export interface SheetIssue {
  page: number;
  row: number;
  message: string;
}

/** Structural self-check, used by tests and the CLI. */
export function checkSheet(rows: readonly Row[], m: Metrics): SheetIssue[] {
  const issues: SheetIssue[] = [];
  if (rows.length !== m.H) {
    issues.push({ page: 1, row: 0, message: `expected ${m.H} rows, got ${rows.length}` });
  }
  rows.forEach((row, i) => {
    if (row.length !== m.W) {
      issues.push({ page: 1, row: i + 1, message: `row is ${row.length} cells, expected ${m.W}` });
    }
    if (rowText(row).length !== m.W) {
      issues.push({ page: 1, row: i + 1, message: 'row has multi-cell glyphs' });
    }
  });
  return issues;
}

export function checkPages(pages: readonly SheetPage[], m: Metrics): SheetIssue[] {
  return pages.flatMap((p) => checkSheet(p.rows, m).map((i) => ({ ...i, page: p.number })));
}
