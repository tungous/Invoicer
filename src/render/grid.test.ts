import { describe, expect, it } from 'vitest';
import { chromium } from 'playwright-core';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { metrics } from '../layout/metrics';
import { renderPages } from '../layout/sheet';
import { toSheetModel } from '../render/model';
import { gridMetrics, sheetHtml } from './html';

const TIMEOUT = 120_000;

/**
 * The measurement runs inside the page, so it is written as a string: this
 * module is typed against node, and pulling the DOM lib into the project would
 * let browser globals leak into the engine unnoticed.
 */
const MEASURE = `
(() => {
  const pxPerMm = 96 / 25.4;
  const lines = Array.from(document.querySelectorAll('.line'));
  const textNodes = (el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let n = walker.nextNode();
    while (n) { nodes.push(n); n = walker.nextNode(); }
    return nodes;
  };
  const span = (node, from, to) => {
    const r = document.createRange();
    r.setStart(node, from);
    r.setEnd(node, to);
    return r.getBoundingClientRect();
  };
  // the union of every glyph in the row: the true text extent, ignoring the
  // block box, and split across as many spans as the styling produced
  const extent = (el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r.getBoundingClientRect();
  };
  const measure = (el) => {
    const rect = extent(el);
    const nodes = textNodes(el);
    const broad = nodes.find((n) => n.length >= 2);
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      height: el.getBoundingClientRect().height,
      advance: broad ? span(broad, 1, 2).left - span(broad, 0, 1).left : NaN,
      overflow: el.scrollWidth,
    };
  };
  return {
    pxPerMm,
    lineCount: lines.length,
    first: measure(lines[0]),
    content: measure(lines[2]),
    lineHeights: [measure(lines[0]).height, measure(lines[5]).height],
    tops: [measure(lines[0]).top, measure(lines[1]).top, measure(lines[5]).top],
    frame: document.querySelector('.frame')?.getBoundingClientRect(),
    sheetWidth: document.querySelector('.sheet').getBoundingClientRect().width,
    sheetHeight: document.querySelector('.sheet').getBoundingClientRect().height,
    sectionHeight: document.querySelector('.page').getBoundingClientRect().height,
  };
})()
`;

interface Measured {
  pxPerMm: number;
  lineCount: number;
  first: RowBox;
  content: RowBox;
  lineHeights: number[];
  tops: number[];
  frame?: { left: number; right: number; width: number; height: number };
  sheetWidth: number;
  sheetHeight: number;
  sectionHeight: number;
}

interface RowBox {
  left: number;
  right: number;
  top: number;
  height: number;
  advance: number;
  overflow: number;
}

describe('the printed grid is pixel-exact', () => {
  it(
    'places every glyph on an exact cell and fits the printable area',
    async () => {
      const profile = parseProfile(DEMO_PROFILE);
      const m = metrics({ W: profile.print.cols, H: profile.print.rows, pad: profile.print.pad });
      const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });
      const pages = renderPages(toSheetModel(invoice, profile, m), m);
      const html = sheetHtml(pages, m, { print: profile.print, lang: 'cs' });
      const grid = gridMetrics(m, profile.print);

      const browser = await chromium.launch({ channel: 'chrome', headless: true });
      try {
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'load' });
        await page.evaluate('document.fonts.ready');
        const measured = await page.evaluate<Measured>(MEASURE);

        const cellPx = grid.cellMm * measured.pxPerMm;
        const linePx = grid.lineMm * measured.pxPerMm;

        // the font's advance is exactly one cell — this is the assumption the
        // whole layout rests on, so it is measured, not trusted
        expect(measured.first.advance).toBeCloseTo(cellPx, 1);
        expect(measured.content.advance).toBeCloseTo(cellPx, 1);

        // a full 95-cell line spans exactly 95 cells
        const widthPx = measured.first.right - measured.first.left;
        expect(widthPx).toBeCloseTo(m.W * cellPx, 0);
        expect(measured.content.right - measured.content.left).toBeCloseTo(m.W * cellPx, 0);

        // it starts at the very left of the content box: no stray offset
        const frameLeft = measured.frame ? measured.frame.left : 0;
        expect(Math.abs(measured.first.left - frameLeft)).toBeLessThan(0.5);

        // and it stays inside the printable area, so nothing spills past the margin
        const widthMm = widthPx / measured.pxPerMm;
        expect(widthMm).toBeLessThanOrEqual(grid.printableWidthMm);
        // Chrome rounds glyph positions to sub-pixel accuracy, so 95 cells drift
        // by ~0.1mm over 182mm. That is far below anything a printer resolves,
        // and the safety slice keeps the line well inside the margin regardless.
        expect(Math.abs(widthMm - grid.usedWidthMm)).toBeLessThan(0.3);

        // the grid is exactly W x H cells tall, with no stray whitespace
        expect(measured.lineCount).toBe(m.H);
        for (const h of measured.lineHeights) expect(h).toBeCloseTo(linePx, 1);
        expect(measured.sheetHeight).toBeCloseTo(m.H * linePx, 0);
        expect(measured.sectionHeight).toBeCloseTo(m.H * linePx, 0);
        expect(m.H * linePx / measured.pxPerMm).toBeLessThanOrEqual(grid.printableHeightMm);

        // consecutive rows are spaced by exactly one line
        expect(measured.tops[1] - measured.tops[0]).toBeCloseTo(linePx, 1);
        expect(measured.tops[2] - measured.tops[0]).toBeCloseTo(5 * linePx, 1);

        // no line overflows its own box
        expect(measured.first.overflow).toBeLessThanOrEqual(measured.sheetWidth);
      } finally {
        await browser.close();
      }
    },
    TIMEOUT,
  );
});
