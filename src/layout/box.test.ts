import { describe, expect, it } from 'vitest';
import { compose, dashRun, frameRule, placeCells, rowText, titleRule, wrapText } from './box';
import { metrics } from './metrics';

const m = metrics({ W: 95, H: 72, pad: 2 });

describe('dashRun', () => {
  it('is exactly n cells for every width', () => {
    for (let n = 2; n <= 60; n += 1) expect(dashRun(n)).toHaveLength(n);
  });

  it('is space-terminated at both ends, always', () => {
    for (let n = 2; n <= 60; n += 1) {
      const run = dashRun(n);
      expect(run.startsWith(' ')).toBe(true);
      expect(run.endsWith(' ')).toBe(true);
    }
  });

  it('puts the spare space at the requested end when even', () => {
    expect(dashRun(4)).toBe(' -  ');
    expect(dashRun(4, true)).toBe('  - ');
    expect(dashRun(5)).toBe(' - - ');
  });
});

describe('titleRule', () => {
  it('produces exactly W cells', () => {
    expect(titleRule('Faktura', 95)).toHaveLength(95);
    expect(titleRule('Invoice', 95)).toHaveLength(95);
  });

  it('is perfectly symmetric for the canonical titles', () => {
    for (const title of ['Faktura', 'Invoice']) {
      const text = rowText(titleRule(title, 95));
      const left = text.slice(1, text.indexOf('[')).length;
      const right = text.slice(text.lastIndexOf(']') + 1, 95 - 1).length;
      expect(left).toBe(right);
      expect(text[text.indexOf('[') - 1]).toBe(' ');
      expect(text[text.lastIndexOf(']') + 1]).toBe(' ');
    }
  });

  it('centres the title exactly', () => {
    const text = rowText(titleRule('Faktura', 95));
    const centre = (text.indexOf('[') + 1 + text.lastIndexOf(']') + 1) / 2;
    expect(centre).toBe((95 + 1) / 2);
  });

  it('refuses a title that cannot fit', () => {
    expect(() => titleRule('x'.repeat(200), 95)).toThrow(/does not fit/);
  });

  it('centres the title and never lets a dash touch a bracket, for any title length', () => {
    // covers [ Dobropis ] and every other document title, odd and even
    for (let len = 5; len <= 40; len += 1) {
      const title = 'x'.repeat(len);
      const row = titleRule(title, 95);
      const text = rowText(row);
      const label = `len ${len}`;

      expect(row, label).toHaveLength(95);
      const open = text.indexOf('[');
      const close = text.indexOf(']', open);
      const sLen = len + 4; // '[ ' + title + ' ]'
      const left = open - 1;
      const right = 95 - 2 - left - sLen;

      // at most one cell of asymmetry — the integer grid's floor
      expect(Math.abs(left - right), label).toBeLessThanOrEqual(1);
      // each run is space-terminated, so no dash ever touches a bracket...
      expect(text[open - 1], label).toBe(' ');
      expect(text[close + 1], label).toBe(' ');
      // ...and no dash touches a corner either
      expect(text[1], label).toBe(' ');
      expect(text[93], label).toBe(' ');

      // the bracketed title is within half a cell of the frame centre
      const centre = (open + 1 + close + 1) / 2;
      expect(Math.abs(centre - 48), label).toBeLessThanOrEqual(0.5);
    }
  });
});

describe('frameRule', () => {
  it('is exactly W cells and space-terminated at the corners', () => {
    const text = rowText(frameRule(95));
    expect(text).toHaveLength(95);
    expect(text[1]).toBe(' ');
    expect(text[93]).toBe(' ');
  });
});

describe('placeCells + compose', () => {
  it('right-aligns to the given column and left-aligns from it', () => {
    const grid = placeCells([{ text: '112', col: 10, align: 'right' }], 20);
    expect(rowText(grid)).toBe(' '.repeat(7) + '112' + ' '.repeat(10));
  });

  it('produces a row of exactly W cells', () => {
    const row = compose(placeCells([{ text: 'hi', col: 1 }], m.CW), m.W, m.pad);
    expect(row).toHaveLength(95);
  });

  it('truncates content that would overflow the content width', () => {
    const row = compose('x'.repeat(500), 95, 2);
    expect(row).toHaveLength(95);
  });
});

describe('metrics', () => {
  it('rejects an even frame width, which would shear the dashes', () => {
    expect(() => metrics({ W: 96 })).toThrow(/must be odd/);
  });

  it('rejects a frame too narrow to hold content', () => {
    expect(() => metrics({ W: 21, pad: 8 })).toThrow(/narrow/);
  });

  it('derives column anchors as ratios of the content width', () => {
    expect(m).toMatchObject({ W: 95, CW: 89, qtyRight: 57, priceRight: 73, amountRight: 89, partyRight: 45 });
  });
});

describe('wrapText', () => {
  it('wraps on word boundaries', () => {
    expect(wrapText('one two three four', 9)).toEqual(['one two', 'three', 'four']);
  });

  it('hard-breaks a word longer than the width', () => {
    expect(wrapText('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('collapses whitespace and drops empties', () => {
    expect(wrapText('  a   b  ', 10)).toEqual(['a b']);
    expect(wrapText('   ', 10)).toEqual([]);
  });

  it('never strands a single word on the last line', () => {
    expect(wrapText('Jednorázová implementace, dodáno 4. 6. 2026', 40)).toEqual([
      'Jednorázová implementace, dodáno',
      '4. 6. 2026',
    ]);
  });

  it('never breaks a date across two lines', () => {
    // width 40 cannot hold the whole detail, but the date is one atom
    const wrapped = wrapText('Onboarding, dodáno 4. 6. 2026, fakturováno', 40);
    expect(wrapped.every((line) => !/^\d{1,2}\.$/.test(line))).toBe(true);
    expect(wrapped.join(' ')).toContain('4. 6. 2026');
    expect(wrapText('x 1. 6. 2026', 10)[1]).toBe('1. 6. 2026');
  });

  it('leaves a genuine one-word wrap alone', () => {
    expect(wrapText('one two three four', 9)).toEqual(['one two', 'three', 'four']);
  });
});
