/**
 * Grid metrics for an A4 sheet.
 *
 * W and CW are both ODD by design: an odd width is what lets every dashed run
 * terminate in a space at both ends, so no dash can stack against a corner.
 * Column anchors are ratios of the content width so re-tuning W keeps the
 * proportions of the reference layout.
 */

export interface Metrics {
  W: number;
  H: number;
  pad: number;
  CW: number;
  /** right edge (1-based) of the quantity column */
  qtyRight: number;
  priceRight: number;
  amountRight: number;
  /** left edge of the meta labels */
  metaLabel: number;
  metaValue: number;
  /** left edge of the second party column */
  partyRight: number;
  /** wrap width for item descriptions and their sub-lines */
  textWrap: number;
}

export interface MetricsOptions {
  W?: number;
  H?: number;
  pad?: number;
  textWrap?: number;
}

export function metrics(opts: MetricsOptions = {}): Metrics {
  const W = opts.W ?? 95;
  const H = opts.H ?? 72;
  const pad = opts.pad ?? 2;
  const CW = W - 2 - 2 * pad;
  if (CW < 20) throw new Error(`frame too narrow: W=${W} pad=${pad} leaves ${CW} content cells`);
  if (W % 2 === 0) {
    throw new Error(`frame width must be odd so dashes terminate in a space: W=${W}`);
  }
  if (CW % 2 === 0) {
    throw new Error(`content width must be odd so inner rules are symmetric: CW=${CW}`);
  }
  return {
    W,
    H,
    pad,
    CW,
    qtyRight: Math.round(CW * 0.64),
    priceRight: Math.round(CW * 0.82),
    amountRight: CW,
    metaLabel: Math.round(CW * 0.64),
    metaValue: CW,
    partyRight: Math.round(CW * 0.505),
    textWrap: opts.textWrap ?? Math.round(CW * 0.45),
  };
}

/** A4 portrait, in millimetres. */
export const A4 = { width: 210, height: 297 } as const;

export interface FitReport {
  page: 'A4';
  printableWidthMm: number;
  printableHeightMm: number;
  fontPt: number;
  cellWidthMm: number;
  cellHeightMm: number;
  usedHeightMm: number;
  slackMm: number;
}

/**
 * Font size that makes the grid fit A4 exactly, and the resulting fit.
 * Monospace advance is 0.6em, grid line-height 1.18em.
 */
export function fitReport(m: Metrics, margin = { x: 10, y: 10.5 }, advance = 0.6, lineHeight = 1.18): FitReport {
  const printableWidthMm = A4.width - 2 * margin.x;
  const printableHeightMm = A4.height - 2 * margin.y;
  const mmPerPt = 25.4 / 72;
  const fontMm = Math.min(printableWidthMm / (m.W * advance), printableHeightMm / (m.H * lineHeight));
  const fontPt = fontMm / mmPerPt;
  const usedHeightMm = m.H * fontMm * lineHeight;
  return {
    page: 'A4',
    printableWidthMm,
    printableHeightMm,
    fontPt: Math.round(fontPt * 100) / 100,
    cellWidthMm: Math.round(fontMm * advance * 1000) / 1000,
    cellHeightMm: Math.round(fontMm * lineHeight * 1000) / 1000,
    usedHeightMm: Math.round(usedHeightMm * 10) / 10,
    slackMm: Math.round((printableHeightMm - usedHeightMm) * 10) / 10,
  };
}
