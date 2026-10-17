import { describe, expect, it } from 'vitest';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { computeTotals } from '../core/totals';
import { toSheetModel } from '../render/model';
import { metrics, fitReport } from './metrics';
import { checkSheet, distribute, renderSheet, sheetText, SheetOverflowError } from './sheet';

const profile = parseProfile(DEMO_PROFILE);
const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: profile.issuer.vat_registered });
const m = metrics({ W: profile.print.cols, H: profile.print.rows, pad: profile.print.pad });
const rows = renderSheet(toSheetModel(invoice, profile, m), m);
const text = sheetText(rows);
const lines = text.split('\n');

describe('sheet structure', () => {
  it('fills the page exactly', () => {
    expect(rows).toHaveLength(72);
  });

  it('has no structural issues', () => {
    expect(checkSheet(rows, m)).toEqual([]);
  });

  it('is byte-exact W cells on every line', () => {
    for (const [i, line] of lines.entries()) {
      expect(line, `line ${i + 1}`).toHaveLength(95);
    }
  });

  it('keeps the corners clean on both rules', () => {
    const top = lines[0];
    const bottom = lines[71];
    expect(top[1]).toBe(' ');
    expect(top[93]).toBe(' ');
    expect(bottom[1]).toBe(' ');
    expect(bottom[93]).toBe(' ');
  });

  it('centres the title exactly', () => {
    const top = lines[0];
    const centre = (top.indexOf('[') + 1 + top.lastIndexOf(']') + 1) / 2;
    expect(centre).toBe(48);
  });
});

describe('sheet content', () => {
  it('computes the total rather than trusting typed numbers', () => {
    const totals = computeTotals(invoice.items, 2);
    expect(totals.totalDueMinor).toBe(5_680_000n);
    expect(text).toContain('56 800,00 Kč');
  });

  it('derives the variabilní symbol from the number', () => {
    expect(text).toContain('20260007');
  });

  it('states that the issuer is not a VAT payer', () => {
    expect(text).toContain('Nejsem plátce DPH.');
  });

  it('wraps a long item description instead of colliding with the numbers', () => {
    const itemLine = lines.find((l) => l.includes('šablony faktury a exportu'));
    expect(itemLine).toBeTruthy();
    // the continuation line carries no numbers
    const idx = lines.indexOf(itemLine!);
    expect(lines[idx + 1]).toMatch(/účetnictví, červen 2026/);
  });

  it('matches the golden snapshot', () => {
    expect(text).toMatchSnapshot();
  });
});

describe('page fit', () => {
  it('reports a clean A4 fit', () => {
    const fit = fitReport(m, profile.print.margin_mm);
    expect(fit.page).toBe('A4');
    expect(fit.printableWidthMm).toBe(182);
    expect(fit.printableHeightMm).toBe(273);
    expect(fit.usedHeightMm).toBeLessThanOrEqual(fit.printableHeightMm);
    expect(fit.slackMm).toBeGreaterThanOrEqual(0);
  });
});

describe('gap distribution', () => {
  it('sums to exactly the slack, never more or less', () => {
    for (const slack of [0, 1, 5, 35, 100, 101]) {
      const sizes = distribute(slack, [2, 6, 2, 9, 2]);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(slack);
    }
  });

  it('gives every gap at least one row when there is room', () => {
    expect(distribute(35, [2, 6, 2, 9, 2]).every((n) => n > 0)).toBe(true);
  });
});

describe('overflow', () => {
  it('refuses a page that cannot hold the invoice', () => {
    const tiny = metrics({ W: 95, H: 30, pad: 2 });
    expect(() => renderSheet(toSheetModel(invoice, profile, tiny), tiny)).toThrow(SheetOverflowError);
  });
});
