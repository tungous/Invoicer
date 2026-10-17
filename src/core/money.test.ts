import { describe, expect, it } from 'vitest';
import {
  cellWidth,
  dec,
  decAdd,
  decMul,
  decRescale,
  decToFixed,
  decToMinor,
  formatMinor,
  fromMinor,
  localeFor,
  normalizeSpaces,
} from './money';

describe('dec parsing', () => {
  it('parses decimals exactly', () => {
    expect(dec('0.1')).toEqual({ n: 1n, s: 1 });
    expect(dec('-4.25')).toEqual({ n: -425n, s: 2 });
    expect(dec('380')).toEqual({ n: 380n, s: 0 });
    expect(dec(380)).toEqual({ n: 380n, s: 0 });
    expect(dec('+7')).toEqual({ n: 7n, s: 0 });
  });

  it('rejects exponential notation rather than guessing', () => {
    expect(() => dec(1e21)).toThrow(/exponential/);
  });

  it('rejects garbage', () => {
    expect(() => dec('1,5')).toThrow(/not a decimal/);
    expect(() => dec('')).toThrow(/not a decimal/);
  });
});

describe('exact arithmetic', () => {
  it('adds without binary drift', () => {
    expect(decAdd(dec('0.1'), dec('0.2'))).toEqual({ n: 3n, s: 1 });
    expect(decToFixed(decAdd(dec('0.1'), dec('0.2')), 2)).toBe('0.30');
  });

  it('multiplies quantity by unit price', () => {
    expect(decToMinor(decMul(dec('112'), dec('380')))).toBe(4_256_000n);
    expect(decToMinor(decMul(dec('48.2'), dec('3.50')))).toBe(16_870n);
  });
});

describe('rounding is half away from zero', () => {
  it('rounds up at exactly half', () => {
    expect(decRescale(dec('2.345'), 2).n).toBe(235n);
    expect(decRescale(dec('-2.345'), 2).n).toBe(-235n);
  });

  it('rounds down below half', () => {
    expect(decRescale(dec('2.344'), 2).n).toBe(234n);
  });

  it('rounds a line total of 0.015 up to 0.02', () => {
    expect(decToMinor(decMul(dec('3'), dec('0.005')))).toBe(2n);
  });
});

describe('decToFixed', () => {
  it('pads to the requested scale', () => {
    expect(decToFixed(dec('48400'), 2)).toBe('48400.00');
    expect(decToFixed(dec('0.5'), 2)).toBe('0.50');
    expect(decToFixed(dec('-3'), 2)).toBe('-3.00');
    expect(decToFixed(dec('7'), 0)).toBe('7');
  });
});

describe('currency formatting', () => {
  it('formats CZK the Czech way, with the symbol after the amount', () => {
    expect(formatMinor(4_840_000n, 'CZK', { locale: 'cs-CZ' })).toBe('48 400,00 Kč');
  });

  it('refuses a Dec where integer minor units are expected', () => {
    // @ts-expect-error deliberately wrong argument type
    expect(() => formatMinor(fromMinor(4_840_000n), 'CZK')).toThrow(/minor units as a bigint/);
  });

  it('formats EUR the English way, with the symbol before the amount', () => {
    expect(formatMinor(477_022n, 'EUR', { locale: 'en-IE' })).toBe('€4,770.22');
  });

  it('maps language + currency to a sensible locale', () => {
    expect(localeFor('cs', 'CZK')).toBe('cs-CZ');
    expect(localeFor('en', 'EUR')).toBe('en-IE');
    expect(localeFor('en', 'CZK')).toBe('en-GB');
  });

  it('normalises non-breaking spaces so grid math and snapshots are stable', () => {
    expect(normalizeSpaces('48\u00a0400,00\u202fKč')).toBe('48 400,00 Kč');
  });
});

describe('cellWidth guards the frame', () => {
  it('counts Czech diacritics as one cell', () => {
    expect(cellWidth('Příjemce ěščřžýáíé')).toBe(18);
  });

  it('rejects ambiguous-width symbols like the diamond', () => {
    expect(() => cellWidth('◆ TUNG')).toThrow(/non-monospace/);
  });

  it('rejects genuinely wide glyphs', () => {
    expect(() => cellWidth('日本語')).toThrow(/non-monospace|grid/);
  });
});
