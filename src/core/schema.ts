/**
 * Validation for the invoice record (YAML front matter) and the business profile.
 *
 * The issuer is a Czech OSVČ who is NOT a VAT payer, so VAT is not modelled on
 * the document: `vat_rate` exists only as a reserved field and is rejected
 * outright while `vat_registered` is false, which prevents a half-migrated
 * record from rendering a misleading sheet.
 */

import { z } from 'zod';

export const MoneyInput = z.union([z.string(), z.number()]);

export const PartySchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  ico: z.string().optional(),
  dic: z.string().optional(),
  vat_id: z.string().optional(),
  address: z.array(z.string()).default([]),
  country: z.string().optional(),
  email: z.string().optional(),
  /**
   * ISDOC wants a street, a building number, a city, a postal zone and a country
   * as separate fields, which free-form address lines cannot guarantee. Give them
   * here to be exact; otherwise they are split out of `address` on a best-effort
   * basis. `address` stays what is printed on the sheet.
   */
  address_parts: z
    .object({
      street: z.string().optional(),
      building_number: z.string().optional(),
      city: z.string().optional(),
      postal_code: z.string().optional(),
      country: z.string().optional(),
    })
    .optional(),
});

export const ItemSchema = z.object({
  description: z.string().min(1),
  detail: z.string().optional(),
  qty: MoneyInput.default('1'),
  unit: z.string().optional(),
  unit_price: MoneyInput,
  /** reserved: unused while the issuer is not a VAT payer */
  vat_rate: z.number().min(0).max(100).optional(),
});

export const PaymentSchema = z.object({
  beneficiary: z.string().min(1),
  /** Czech domestic account: account number / bank code, e.g. 1949896012/3030 */
  account: z.string().optional(),
  iban: z.string().min(1),
  bic: z.string().optional(),
  bank: z.string().optional(),
  variable_symbol: z.string().optional(),
});

export const InvoiceSchema = z.object({
  type: z.enum(['invoice', 'proforma', 'credit_note']).default('invoice'),
  number: z
    .string()
    .regex(/^\d{4}-\d{4,}[CP]?$/, 'expected a number like 2026-0007 (optionally suffixed C or P)'),
  lang: z.enum(['cs', 'en']).default('cs'),
  currency: z.string().length(3).default('CZK'),
  issued: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD'),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD'),
  duzp: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD').optional(),
  variable_symbol: z.string().optional(),
  client: PartySchema,
  items: z.array(ItemSchema).min(1, 'an invoice needs at least one line item'),
  payment: PaymentSchema.optional(),
  status: z.enum(['draft', 'sent', 'paid', 'overdue', 'void']).default('draft'),
  paid: z
    .object({
      date: z.string().nullable().default(null),
      amount: MoneyInput.nullable().default(null),
      method: z.string().nullable().default(null),
    })
    .optional(),
  notes: z.array(z.string()).default([]),
  /** written by the renderer; recomputed and verified on every render */
  totals: z
    .object({ subtotal: MoneyInput, total_due: MoneyInput })
    .optional(),
});

export type Invoice = z.infer<typeof InvoiceSchema>;
export type InvoiceInput = z.input<typeof InvoiceSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type Party = z.infer<typeof PartySchema>;
export type Payment = z.infer<typeof PaymentSchema>;

export interface ParseOptions {
  /** issuer VAT status; when false, a vat_rate on any line is an error */
  vatRegistered?: boolean;
}

export function parseInvoice(input: unknown, opts: ParseOptions = {}): Invoice {
  const invoice = InvoiceSchema.parse(input);
  if (!opts.vatRegistered) {
    const offending = invoice.items
      .map((it, i) => (it.vat_rate === undefined ? null : i + 1))
      .filter((i): i is number => i !== null);
    if (offending.length > 0) {
      throw new Error(
        `the issuer is not registered for VAT, but vat_rate is set on item ${offending.join(', ')}`,
      );
    }
  }
  return invoice;
}
