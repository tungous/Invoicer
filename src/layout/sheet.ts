/**
 * The sheet engine: a resolved view model in, exact text rows out.
 *
 * Vertical slack is distributed across weighted gaps rather than dumped at the
 * bottom, which is what makes a short invoice fill the page the way the
 * reference does. Rendering is pure and deterministic: same model + same
 * metrics always produce byte-identical rows.
 */

import {
  blankRow,
  compose,
  dashesRow,
  frameRule,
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

export interface SheetModel {
  title: string;
  wordmark: string;
  meta: { label: string; value: string }[];
  left: SheetParty;
  right: SheetParty;
  columns: { desc: string; qty: string; price: string; amount: string };
  items: SheetItem[];
  totals: { label: string; value: string }[];
  payment: { header: string; rows: [string, string][] };
  footer: string[];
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
        `shorten the invoice or paginate it`,
    );
    this.name = 'SheetOverflowError';
  }
}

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
  const { W, pad, CW } = m;
  const blocks: Block[] = [];
  const rows = (rs: Row[]) => blocks.push({ kind: 'rows', rows: rs });

  // title + spacer
  rows([titleRule(model.title, W), blankRow(W, pad)]);

  // meta block, wordmark on the first line only
  rows(
    model.meta.map((entry, i) =>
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
    ),
  );

  blocks.push({ kind: 'gap', weight: weights.afterMeta });
  rows([dashesRow(W, pad), blankRow(W, pad)]);

  // parties, side by side
  const partyLines = Math.max(model.left.lines.length, model.right.lines.length);
  const partyRows: Row[] = [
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
  for (let i = 0; i < partyLines; i += 1) {
    partyRows.push(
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
  rows(partyRows);

  blocks.push({ kind: 'gap', weight: weights.afterParties });
  rows([dashesRow(W, pad)]);

  // table header
  rows([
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
  ]);

  // items
  const itemRows: Row[] = [];
  model.items.forEach((item, index) => {
    const descLines = wrapText(item.description, m.textWrap);
    itemRows.push(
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
      itemRows.push(compose(placeCells([{ text: extra, col: 1, bold: true }], CW), W, pad));
    }
    for (const line of item.detail) {
      itemRows.push(compose(placeCells([{ text: line, col: 1, muted: true }], CW), W, pad));
    }
    if (index < model.items.length - 1) itemRows.push(dashesRow(W, pad));
  });
  itemRows.push(dashesRow(W, pad));
  rows(itemRows);

  blocks.push({ kind: 'gap', weight: weights.afterItems });
  rows(
    model.totals.map((t) =>
      compose(
        placeCells([{ text: `${t.label}  ${t.value}`, col: CW, align: 'right', bold: true }], CW),
        W,
        pad,
      ),
    ),
  );

  blocks.push({ kind: 'gap', weight: weights.beforePayment });

  // payment + footer
  const payValueCol = Math.min(20, Math.max(12, Math.round(CW * 0.22)));
  const payRows: Row[] = [
    compose(placeCells([{ text: model.payment.header, col: 1, muted: true }], CW), W, pad),
  ];
  for (const [label, value] of model.payment.rows) {
    payRows.push(
      compose(
        placeCells(
          [
            { text: label, col: 1, muted: true },
            { text: value, col: payValueCol },
          ],
          CW,
        ),
        W,
        pad,
      ),
    );
  }
  if (model.footer.length > 0) {
    payRows.push(blankRow(W, pad));
    for (const line of model.footer) {
      payRows.push(compose(placeCells([{ text: line, col: 1, muted: true }], CW), W, pad));
    }
  }
  rows(payRows);

  blocks.push({ kind: 'gap', weight: weights.bottom });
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
  for (const b of blocks) {
    if (b.kind === 'rows') {
      out.push(...b.rows);
      continue;
    }
    const n = sizes[gi];
    gi += 1;
    for (let i = 0; i < n; i += 1) out.push(blankRow(m.W, m.pad));
  }
  return out;
}

export function renderSheet(
  model: SheetModel,
  m: Metrics,
  weights: GapWeights = DEFAULT_GAP_WEIGHTS,
): Row[] {
  return layoutBlocks(buildBlocks(model, m, weights), m);
}

export function sheetText(rows: readonly Row[]): string {
  return rows.map(rowText).join('\n');
}

export interface SheetIssue {
  row: number;
  message: string;
}

/** Structural self-check, used by tests and the CLI. */
export function checkSheet(rows: readonly Row[], m: Metrics): SheetIssue[] {
  const issues: SheetIssue[] = [];
  if (rows.length !== m.H) {
    issues.push({ row: 0, message: `expected ${m.H} rows, got ${rows.length}` });
  }
  rows.forEach((row, i) => {
    if (row.length !== m.W) {
      issues.push({ row: i + 1, message: `row is ${row.length} cells, expected ${m.W}` });
    }
    if (rowText(row).length !== m.W) {
      issues.push({ row: i + 1, message: 'row has multi-cell glyphs' });
    }
  });
  return issues;
}
