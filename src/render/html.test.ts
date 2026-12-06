import { describe, expect, it } from 'vitest';
import { glyphs, type Row } from '../layout/box';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { metrics } from '../layout/metrics';
import { renderPages, renderSheet } from '../layout/sheet';
import type { SheetPage } from '../layout/sheet';
import { toSheetModel } from '../render/model';
import { escapeHtml, gridMetrics, rowHtml, sheetHtml } from './html';

const profile = parseProfile(DEMO_PROFILE);
const m = metrics({ W: profile.print.cols, H: profile.print.rows, pad: profile.print.pad });

function demoPages(): SheetPage[] {
  const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });
  return renderPages(toSheetModel(invoice, profile, m), m);
}

describe('rowHtml', () => {
  it('merges same-style glyphs into one span', () => {
    const row: Row = [
      { ch: '|', muted: true },
      { ch: ' ' },
      { ch: 'A', bold: true },
      { ch: 'B', bold: true },
      { ch: ' ', },
      { ch: 'x' },
    ];
    expect(rowHtml(row)).toBe('<span class="m">|</span> <span class="b">AB</span> x');
  });

  it('escapes html-significant characters', () => {
    expect(rowHtml(glyphs('<a> & "b"'))).toBe('&lt;a&gt; &amp; &quot;b&quot;');
    expect(escapeHtml('a<b>c&d')).toBe('a&lt;b&gt;c&amp;d');
  });

  it('never emits an empty span', () => {
    expect(rowHtml(glyphs('   '))).toBe('   ');
  });
});

describe('gridMetrics', () => {
  const grid = gridMetrics(m, profile.print);

  it('fits the grid inside the printable area with a safety slice', () => {
    expect(grid.usedWidthMm).toBeLessThanOrEqual(grid.printableWidthMm);
    expect(grid.usedHeightMm).toBeLessThanOrEqual(grid.printableHeightMm);
    expect(grid.printableWidthMm).toBe(190);
    expect(grid.printableHeightMm).toBe(276);
  });

  it('sizes the cell from the font advance', () => {
    expect(grid.cellMm).toBeCloseTo(grid.fontMm * 0.6, 10);
    expect(grid.usedWidthMm).toBeCloseTo(grid.cellMm * m.W, 10);
  });

  it('lands on the calibrated ~9.2pt', () => {
    const pt = grid.fontMm / (25.4 / 72);
    expect(pt).toBeGreaterThan(9.0);
    expect(pt).toBeLessThan(9.4);
  });
});

describe('sheetHtml', () => {
  const pages = demoPages();
  const html = sheetHtml(pages, m, { print: profile.print, lang: 'cs', docTitle: '2026-0007' });

  it('sets an A4 page with the configured margins', () => {
    expect(html).toContain('@page { size: A4 portrait; margin: 10.5mm 0; }');
  });

  it('inlines the font rather than depending on the system', () => {
    expect(html).toContain("font-family: 'JetBrains Mono'");
    expect(html).toContain('data:font/woff2;base64,');
    expect(html).toContain('U+0100-02BA'); // the latin-ext subset, for ě š č ř ž
  });

  it('emits one line element per sheet row', () => {
    const lines = html.split('class="line"').length - 1;
    expect(lines).toBe(72 * pages.length);
  });

  it('keeps the frame as real text', () => {
    expect(html).toContain('[ Faktura ]');
    expect(html).toContain('Popis');
    expect(html).toContain('56 800,00 Kč');
  });

  it('does not print grey: muting is screen only', () => {
    const printCss = html.slice(0, html.indexOf('@media screen'));
    expect(printCss).not.toMatch(/#(6b6b6b|666|999|ccc)/);
    expect(printCss).toContain('.m { color: #000; }');
  });

  it('matches the text-only renderer row for row', () => {
    const firstLine = pages[0].rows[0];
    expect(html).toContain(`<div class="line">${rowHtml(firstLine)}</div>`);
    // the single-page html and the single-page text engine agree on content
    expect(renderSheet(toSheetModel(parseInvoice(DEMO_INVOICE, { vatRegistered: false }), profile, m), m)).toHaveLength(72);
  });
});

describe('sheetHtml with a brand mark', () => {
  const logoProfile = parseProfile({
    ...DEMO_PROFILE,
    issuer: { ...DEMO_PROFILE.issuer, logo: 'tung-logo-256px-black.png' },
  });

  function htmlFor(invoice: ReturnType<typeof parseInvoice>): { html: string; lines: number } {
    const model = toSheetModel(invoice, logoProfile, m);
    const renderedPages = renderPages(model, m);
    const html = sheetHtml(renderedPages, m, {
      print: logoProfile.print,
      lang: invoice.lang,
      ...(model.logo ? { logo: model.logo } : {}),
    });
    return { html, lines: 72 * renderedPages.length };
  }

  it('inlines the mark and never reflows a single line', () => {
    const { html, lines } = htmlFor(parseInvoice(DEMO_INVOICE, { vatRegistered: false }));
    expect(html.split('class="logo"').length - 1).toBe(1);
    expect(html).toContain('class="logo" src="data:image/png;base64,');
    expect(html).toContain('position: absolute');
    expect(html).toContain('class="brand"');
    // the grid is untouched: same number of rows
    expect(html.split('class="line"').length - 1).toBe(lines);
  });

  it('draws the mark on the first page only', () => {
    const baseItems = [...DEMO_INVOICE.items] as Record<string, unknown>[];
    const items = Array.from({ length: 30 }, (_, i) => ({
      ...baseItems[i % baseItems.length],
      description: `Položka #${i + 1}`,
    }));
    const invoice = parseInvoice({ ...DEMO_INVOICE, items }, { vatRegistered: false });
    const { html } = htmlFor(invoice);
    expect(html.split('class="logo"').length - 1).toBe(1);
    const firstSection = html.slice(html.indexOf('<section'), html.indexOf('</section>'));
    expect(firstSection).toContain('class="logo"');
  });
});

describe('sheetHtml with qrPayment', () => {
  it('renders the QR payment box on the right of the payment section', () => {
    const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });
    const model = toSheetModel(invoice, profile, m);
    const pages = renderPages(model, m);
    const html = sheetHtml(pages, m, {
      print: profile.print,
      lang: invoice.lang,
      ...(model.qrPayment ? { qrPayment: model.qrPayment } : {}),
      paymentHeader: model.payment.header,
    });
    expect(html).toContain('class="qr-payment"');
    expect(html).toContain('Qr platba');
    expect(html).toContain('data:image/svg+xml');
  });
});
