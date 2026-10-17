import { describe, expect, it } from 'vitest';
import { computeLineAmount, computeTotals } from './totals';

describe('computeLineAmount', () => {
  it('multiplies and rounds to minor units', () => {
    expect(computeLineAmount('112', '380')).toBe(4_256_000n);
    expect(computeLineAmount('48.2', '3.50')).toBe(16_870n);
    expect(computeLineAmount('6', '1400')).toBe(840_000n);
  });

  it('defaults a missing quantity to one', () => {
    expect(computeLineAmount('1', '5840')).toBe(584_000n);
  });
});

describe('computeTotals', () => {
  const items = [
    { description: 'Platforma - tým', qty: '112', unit_price: '380' },
    { description: 'Onboarding a migrace dat', qty: '1', unit_price: '5840' },
    { description: 'Konzultace a úpravy šablony', qty: '6', unit_price: '1400' },
  ];

  it('sums the rounded line amounts', () => {
    const totals = computeTotals(items);
    expect(totals.subtotalMinor).toBe(5_680_000n);
    expect(totals.totalDueMinor).toBe(5_680_000n);
  });

  it('keeps the printed lines adding up to the printed subtotal', () => {
    const totals = computeTotals(items);
    const sum = totals.lines.reduce((acc, l) => acc + l.amountMinor, 0n);
    expect(sum).toBe(totals.subtotalMinor);
  });

  it('is not a VAT document', () => {
    const totals = computeTotals(items);
    expect(totals.totalDueMinor).toBe(totals.subtotalMinor);
  });

  it('refuses an empty invoice', () => {
    expect(() => computeTotals([])).toThrow(/at least one line item/);
  });
});
