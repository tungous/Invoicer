import { describe, expect, it } from 'vitest';
import { findGaps, formatNumber, nextNumber, parseNumber, variableSymbol } from './numbering';

describe('parseNumber', () => {
  it('accepts the canonical shape', () => {
    expect(parseNumber('2026-0007')).toMatchObject({ year: 2026, sequence: 7, suffix: null });
    expect(parseNumber('2026-0007C')).toMatchObject({ year: 2026, sequence: 7, suffix: 'C' });
  });

  it('rejects anything else', () => {
    expect(parseNumber('2026-7')).toBeNull();
    expect(parseNumber('26-0007')).toBeNull();
    expect(parseNumber('hello')).toBeNull();
  });
});

describe('nextNumber', () => {
  it('starts a fresh year at one', () => {
    expect(nextNumber([], 2026)).toBe('2026-0001');
  });

  it('continues past the highest used number', () => {
    expect(nextNumber(['2026-0001', '2026-0003'], 2026)).toBe('2026-0004');
  });

  it('keeps a single run across suffixed documents', () => {
    expect(nextNumber(['2026-0007', '2026-0007C'], 2026)).toBe('2026-0008');
  });

  it('resets per year', () => {
    expect(nextNumber(['2026-0007'], 2027)).toBe('2027-0001');
  });

  it('honours the configured padding', () => {
    expect(nextNumber([], 2026, { pad: 2 })).toBe('2026-01');
    expect(formatNumber(2026, 7, { pad: 6 })).toBe('2026-000007');
  });
});

describe('findGaps', () => {
  it('reports missing sequence numbers', () => {
    expect(findGaps(['2026-0001', '2026-0003'], 2026)).toEqual([2]);
    expect(findGaps(['2026-0001', '2026-0002'], 2026)).toEqual([]);
    expect(findGaps([], 2026)).toEqual([]);
  });
});

describe('variableSymbol', () => {
  it('derives a digits-only VS from the invoice number', () => {
    expect(variableSymbol('2026-0007')).toBe('20260007');
    expect(variableSymbol('2026-0007C')).toBe('20260007');
  });
});
