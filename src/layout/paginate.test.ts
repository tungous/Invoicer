import { describe, expect, it } from 'vitest';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { toSheetModel } from '../render/model';
import { rowText, titleRule } from './box';
import { metrics } from './metrics';
import { checkPages, pagesText, renderPages, renderSheet, sheetText } from './sheet';

const profile = parseProfile(DEMO_PROFILE);
const m = metrics({ W: profile.print.cols, H: profile.print.rows, pad: profile.print.pad });

const isBlankLine = (line: string): boolean => line.replace(/[| ]/g, '') === '';

function longInvoice(count: number) {
  const baseItems = [...DEMO_INVOICE.items] as Record<string, unknown>[];
  const items = Array.from({ length: count }, (_, i) => {
    const base = baseItems[i % baseItems.length];
    // a padded marker keeps every needle unique and non-overlapping
    return { ...base, description: `${base.description} #${String(i + 1).padStart(2, '0')}` };
  });
  return parseInvoice({ ...DEMO_INVOICE, items }, { vatRegistered: profile.issuer.vat_registered });
}

function pagesFor(count: number) {
  const invoice = longInvoice(count);
  return { invoice, pages: renderPages(toSheetModel(invoice, profile, m), m) };
}

describe('single page is preserved', () => {
  it('keeps a short invoice on the reference single page', () => {
    const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });
    const model = toSheetModel(invoice, profile, m);
    const pages = renderPages(model, m);
    expect(pages).toHaveLength(1);
    expect(pages[0].total).toBe(1);
    // byte-identical to the weighted single-page layout
    expect(sheetText(pages[0].rows)).toBe(sheetText(renderSheet(model, m)));
    // and no page furniture leaks in
    expect(sheetText(pages[0].rows)).not.toContain('Strana');
  });
});

describe('pagination', () => {
  it('splits a long invoice across pages', () => {
    expect(pagesFor(40).pages.length).toBeGreaterThan(1);
  });

  it('is structurally exact on every page', () => {
    const { pages } = pagesFor(40);
    expect(checkPages(pages, m)).toEqual([]);
    for (const page of pages) expect(page.rows).toHaveLength(72);
  });

  it('repeats the frame and the column header, but never the parties', () => {
    const { pages } = pagesFor(40);
    for (const page of pages) {
      const text = sheetText(page.rows);
      expect(text).toContain('[ Faktura ]');
      expect(text).toContain('Popis');
    }
    for (const page of pages.slice(1)) {
      const text = sheetText(page.rows);
      expect(text).not.toContain('[ Dodavatel ]');
      expect(text).not.toContain('[ Odběratel ]');
      expect(text).not.toContain('Č. faktury');
    }
  });

  it('prints every item exactly once, losing and duplicating nothing', () => {
    const { invoice, pages } = pagesFor(40);
    const all = pagesText(pages);
    for (const item of invoice.items) {
      expect(all.split(item.description).length - 1, item.description).toBe(1);
    }
  });

  it('puts the total and the payment block only on the last page', () => {
    const { pages } = pagesFor(40);
    const last = sheetText(pages[pages.length - 1].rows);
    expect(last).toContain('Celkem');
    expect(last).toContain('[ Platba ]');
    for (const page of pages.slice(0, -1)) {
      expect(sheetText(page.rows)).not.toContain('Celkem');
      expect(sheetText(page.rows)).not.toContain('[ Platba ]');
    }
  });

  it('numbers the pages in the footer, keeping the title constant and symmetric', () => {
    const { pages } = pagesFor(40);
    const total = pages.length;
    pages.forEach((page, i) => {
      const text = sheetText(page.rows);
      expect(text).toContain(`Strana ${i + 1}/${total}`);
      const first = text.split('\n')[0];
      expect(first).toBe(rowText(titleRule('Faktura', m.W)));
      expect(first).toHaveLength(m.W);
    });
  });

  it('never splits an item across a page boundary', () => {
    const { pages } = pagesFor(40);
    for (const page of pages) {
      const lines = sheetText(page.rows).split('\n');
      const headerRule = lines.findIndex((l) => l.includes('Popis'));
      expect(headerRule).toBeGreaterThanOrEqual(0);
      let last = -1;
      for (let i = headerRule + 2; i < lines.length; i += 1) {
        if (isBlankLine(lines[i])) break;
        last = i;
      }
      // the item run ends on a rule, so no item was cut in half
      expect(last, `page ${page.number}`).toBeGreaterThan(headerRule + 1);
      expect(lines[last]).toContain('- - -');
    }
  });

  it('splits a single absurdly tall item rather than dropping it', () => {
    const invoice = parseInvoice(
      {
        ...DEMO_INVOICE,
        items: [
          {
            description: 'Velká položka',
            detail: Array.from({ length: 400 }, (_, i) => `položka-${i + 1}`).join(' '),
            qty: '1',
            unit_price: '100',
          },
        ],
      },
      { vatRegistered: false },
    );
    const pages = renderPages(toSheetModel(invoice, profile, m), m);
    expect(pages.length).toBeGreaterThan(1);
    expect(checkPages(pages, m)).toEqual([]);
    const all = pagesText(pages);
    expect(all).toContain('položka-1');
    expect(all).toContain('položka-400');
    expect(all).toContain('Celkem');
  });
});
