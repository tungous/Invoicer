/**
 * Line amounts and invoice totals.
 *
 * Each line is rounded to minor units independently and then summed, which is
 * what an accountant expects to see: the printed line amounts always add up to
 * the printed subtotal. VAT is deliberately absent — the issuer is a Czech OSVČ
 * who is not a VAT payer — but the shape stays ready for it.
 */

import { dec, decMul, decToMinor, fromMinor } from './money';

export interface LineInput {
  description: string;
  detail?: string;
  qty?: string | number;
  unit?: string;
  unit_price: string | number;
  vat_rate?: number;
}

export interface ComputedLine extends LineInput {
  qty: string;
  unitPriceMinor: bigint;
  amountMinor: bigint;
}

export interface Totals {
  lines: ComputedLine[];
  subtotalMinor: bigint;
  totalDueMinor: bigint;
}

export function computeLineAmount(qty: string | number, unitPrice: string | number, decimals = 2): bigint {
  return decToMinor(decMul(dec(qty), dec(unitPrice)), decimals);
}

export function computeTotals(items: readonly LineInput[], decimals = 2): Totals {
  if (items.length === 0) throw new Error('an invoice needs at least one line item');
  const lines: ComputedLine[] = items.map((it) => {
    const qty = String(it.qty ?? '1');
    const unitPriceMinor = decToMinor(dec(it.unit_price), decimals);
    return {
      ...it,
      qty,
      unitPriceMinor,
      amountMinor: computeLineAmount(qty, it.unit_price, decimals),
    };
  });
  const subtotalMinor = lines.reduce((sum, l) => sum + l.amountMinor, 0n);
  return { lines, subtotalMinor, totalDueMinor: subtotalMinor };
}

export function decFromMinor(minor: bigint, decimals = 2) {
  return fromMinor(minor, decimals);
}
