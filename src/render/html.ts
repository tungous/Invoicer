/**
 * The glyph grid becomes HTML, never a picture of a grid.
 *
 * Each sheet row is one `.line` rendered with `white-space: pre` in an embedded
 * monospace font, so the frame is real text in the PDF text layer and can be
 * selected, searched and indexed. Runs of same-style glyphs are merged into one
 * <span>, which keeps the markup small without changing the metrics.
 *
 * Print output is pure black. Muting is a screen-only affordance: in print the
 * hierarchy comes from weight, case and the rules, never from grey.
 */

import { rowText, type Glyph, type Row } from '../layout/box';
import { A4, type Metrics } from '../layout/metrics';
import type { SheetLogo, SheetPage, SheetQrPayment } from '../layout/sheet';
import type { PrintSettings } from '../core/profile';
import { ADVANCE_EM, FONT_FAMILY, LINE_HEIGHT_EM, fontFaceCss } from './fonts';

/** Slice of the printable area held back so sub-pixel rounding can never
 *  push a line past the page margin. */
const SAFETY_MM = 0.6;

export interface GridMetrics {
  fontMm: number;
  lineMm: number;
  cellMm: number;
  printableWidthMm: number;
  printableHeightMm: number;
  usedWidthMm: number;
  usedHeightMm: number;
}

/** Font size (mm) that makes W x H cells fit A4, and what that yields. */
export function gridMetrics(m: Metrics, print: PrintSettings): GridMetrics {
  const printableWidthMm = A4.width - 2 * print.margin_mm.x;
  const printableHeightMm = A4.height - 2 * print.margin_mm.y;
  const fontMm = Math.min(
    (printableWidthMm - SAFETY_MM) / (m.W * ADVANCE_EM),
    (printableHeightMm - SAFETY_MM) / (m.H * LINE_HEIGHT_EM),
  );
  const lineMm = fontMm * LINE_HEIGHT_EM;
  const cellMm = fontMm * ADVANCE_EM;
  return {
    fontMm,
    lineMm,
    cellMm,
    printableWidthMm,
    printableHeightMm,
    usedWidthMm: cellMm * m.W,
    usedHeightMm: lineMm * m.H,
  };
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => ESCAPES[ch]);
}

function classOf(glyph: Glyph): string {
  if (glyph.bold || glyph.accent) return 'b';
  if (glyph.muted) return 'm';
  return '';
}

/** One row as HTML, merging same-style glyph runs. */
export function rowHtml(row: readonly Glyph[]): string {
  const parts: string[] = [];
  let buffer = '';
  let cls = '';
  const flush = (): void => {
    if (buffer === '') return;
    parts.push(cls === '' ? escapeHtml(buffer) : `<span class="${cls}">${escapeHtml(buffer)}</span>`);
    buffer = '';
  };
  for (const glyph of row) {
    const next = classOf(glyph);
    if (next !== cls) {
      flush();
      cls = next;
    }
    buffer += glyph.ch;
  }
  flush();
  return parts.join('');
}

export interface SheetHtmlOptions {
  print: PrintSettings;
  lang?: string;
  docTitle?: string;
  /** drawn over the header band of the first page only, without touching the grid */
  logo?: SheetLogo;
  /** issuer name rendered beside the brand logo */
  issuerName?: string;
  /** payment QR code rendered on the right side of the payment section */
  qrPayment?: SheetQrPayment;
  /** header text of the payment section to align with */
  paymentHeader?: string;
}

export function sheetHtml(
  pages: readonly SheetPage[],
  m: Metrics,
  opts: SheetHtmlOptions,
): string {
  const grid = gridMetrics(m, opts.print);
  const logoCss = opts.logo
    ? [
        '.brand {',
        `  position: absolute; left: ${(opts.print.pad + 1) * grid.cellMm}mm;`,
        `  top: ${2 * grid.lineMm}mm; height: ${grid.lineMm}mm;`,
        `  display: flex; align-items: center; gap: ${(grid.cellMm * 0.9).toFixed(2)}mm;`,
        '  background: #fff; z-index: 10;',
        '}',
        `.brand .logo { height: ${opts.logo.heightMm}mm; width: auto; max-width: 45mm;`,
        '  object-fit: contain; object-position: left center; }',
        `.brand .brand-name { font-family: '${FONT_FAMILY}', 'DejaVu Sans Mono', ui-monospace, monospace;`,
        `  font-size: ${grid.fontMm}mm; font-weight: 700; color: #000; white-space: nowrap; line-height: 1; }`,
      ]
    : [];
  const pageMarginY = Math.max(
    opts.print.margin_mm.y,
    Math.floor(((A4.height - grid.usedHeightMm) / 2 - 0.3) * 100) / 100,
  );
  const css = [
    fontFaceCss(),
    `@page { size: A4 portrait; margin: ${pageMarginY}mm 0; }`,
    '*, *::before, *::after { box-sizing: border-box; }',
    'html, body { margin: 0; padding: 0; background: #fff; width: 100%; }',
    'body { color: #000; font-kerning: none; font-variant-ligatures: none;',
    '  -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
    '.sheet {',
    `  font-family: '${FONT_FAMILY}', 'DejaVu Sans Mono', ui-monospace, monospace;`,
    `  font-size: ${grid.fontMm}mm;`,
    `  line-height: ${grid.lineMm}mm;`,
    '  font-kerning: none;',
    '  font-variant-ligatures: none;',
    '  width: 100%;',
    '}',
    // `pre` lives on the line, never on the container: on the container it would
    // make the newlines between the line elements significant and double every page.
    `.line { height: ${grid.lineMm}mm; white-space: pre; }`,
    '.b { font-weight: 700; }',
    '.m { color: #000; }',
    '.page {',
    '  position: relative; break-after: page; break-inside: avoid;',
    '  display: flex; flex-direction: column; align-items: center; width: 100%;',
    '}',
    '.page:last-child { break-after: auto; }',
    '.frame { position: relative; width: fit-content; margin: 0 auto; }',
    ...logoCss,
    '@media screen {',
    '  body { background: #f2f2f2; }',
    '  .sheet { background: #fff; }',
    '  .m { color: #6b6b6b; }',
    '}',
  ].join('\n');

  const body = pages
    .map((page, index) => {
      const lines = page.rows.map((row) => `<div class="line">${rowHtml(row)}</div>`).join('\n');
      // the mark goes on the first page only; continuation pages repeat the
      // title rule and the column header, and artwork there would collide
      const brand =
        index === 0 && opts.logo
          ? `<div class="brand"><img class="logo" src="${opts.logo.dataUri}" alt=""><span class="brand-name">${escapeHtml(opts.issuerName ?? '')}</span></div>`
          : '';

      let qrHtml = '';
      if (opts.qrPayment) {
        const payHeaders = opts.paymentHeader ? [opts.paymentHeader] : ['PLATEBNÍ ÚDAJE', 'PAYMENT DETAILS', '[ Platba ]'];
        const pRow = page.rows.findIndex((r) => {
          const t = rowText(r);
          return payHeaders.some((h) => t.includes(h));
        });
        if (pRow >= 0) {
          const lastRow = page.rows.length - 1;
          const labelHeightMm = grid.fontMm * 0.75 + 1.2;
          const maxTotalHeightMm = Math.max(16, (lastRow - 1.2 - pRow) * grid.lineMm);
          const widthMm = opts.qrPayment.widthMm
            ? Math.min(opts.qrPayment.widthMm, Math.floor(maxTotalHeightMm - labelHeightMm))
            : Math.min(22, Math.max(14, Math.floor(maxTotalHeightMm - labelHeightMm)));
          const topMm = (pRow * grid.lineMm).toFixed(2);
          const rightMm = ((opts.print.pad + 1) * grid.cellMm).toFixed(2);
          qrHtml =
            `<div class="qr-payment" style="position: absolute; right: ${rightMm}mm; top: ${topMm}mm; ` +
            `display: flex; flex-direction: column; align-items: center; background: #fff; z-index: 10;">` +
            `<img src="${opts.qrPayment.dataUri}" style="width: ${widthMm}mm; height: ${widthMm}mm; ` +
            `object-fit: contain; display: block;" alt="Qr platba">` +
            `<span style="font-family: '${FONT_FAMILY}', monospace; font-size: ${(grid.fontMm * 0.75).toFixed(2)}mm; ` +
            `line-height: 1; font-weight: 700; letter-spacing: 0.04em; margin-top: 1mm; color: #000; text-transform: none;">Qr platba</span>` +
            `</div>`;
        }
      }

      return `<section class="page">\n<div class="frame">\n${brand}\n${qrHtml}\n${lines}\n</div>\n</section>`;
    })
    .join('\n');

  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(opts.lang ?? 'cs')}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(opts.docTitle ?? 'Invoice')}</title>`,
    `<style>\n${css}\n</style>`,
    '</head>',
    `<body>\n<div class="sheet">\n${body}\n</div>\n</body>`,
    '</html>',
    '',
  ].join('\n');
}
