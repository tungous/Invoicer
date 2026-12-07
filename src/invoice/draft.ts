import { z } from 'zod';
import { addDays, parseIsoDate } from '../core/dates';
import { variableSymbol } from '../core/numbering';
import { ItemSchema, PartySchema, PaymentSchema, parseInvoice } from '../core/schema';
import { renderSheetPages } from '../render/markdown';
import {
  DocumentExistsError,
  documentPath,
  invoiceTotals,
  nextNumberFor,
  writeDocument,
  type Store,
} from './store';

export const DraftInputSchema = z.object({
  /** omit to take the next free number for the issued year */
  number: z.string().optional(),
  type: z.enum(['invoice', 'proforma', 'credit_note']).optional(),
  lang: z.enum(['cs', 'en']).optional(),
  currency: z.string().length(3).optional(),
  issued: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD'),
  /** omit to use issued + the profile's due_days */
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD').optional(),
  duzp: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD').optional(),
  client: PartySchema,
  items: z.array(ItemSchema).min(1, 'an invoice needs at least one line item'),
  notes: z.array(z.string()).optional(),
  variable_symbol: z.string().optional(),
  payment: PaymentSchema.optional(),
  status: z.enum(['draft', 'sent', 'paid', 'overdue', 'void']).optional(),
  /** write the document; false renders a preview and writes nothing */
  write: z.boolean().optional(),
  /** replace an existing document with the same number */
  force: z.boolean().optional(),
});

export type DraftInput = z.infer<typeof DraftInputSchema>;

export const DraftOutputSchema = z.object({
  number: z.string(),
  path: z.string(),
  written: z.boolean(),
  issued: z.string(),
  due: z.string(),
  duzp: z.string(),
  currency: z.string(),
  lang: z.string(),
  type: z.string(),
  client: z.string(),
  items: z.number().int(),
  subtotal: z.string(),
  total: z.string(),
  variable_symbol: z.string(),
  pages: z.number().int(),
  sheet: z.string(),
  /** true when the number was chosen rather than supplied */
  numberAssigned: z.boolean(),
});

export type DraftResult = z.infer<typeof DraftOutputSchema>;

export function draftInvoice(store: Store, input: DraftInput): DraftResult {
  const profile = store.profile;
  const issued = input.issued;
  const due = input.due ?? addDays(issued, profile.defaults.due_days);
  const year = parseIsoDate(issued).y;
  const number = input.number ?? nextNumberFor(store.root, year, profile.numbering.pad);

  const status = input.status ?? 'draft';
  const draft = parseInvoice(
    {
      type: input.type ?? 'invoice',
      number,
      lang: input.lang ?? profile.defaults.lang,
      currency: input.currency ?? profile.defaults.currency,
      issued,
      due,
      ...(input.duzp ? { duzp: input.duzp } : {}),
      ...(input.variable_symbol ? { variable_symbol: input.variable_symbol } : {}),
      client: input.client,
      items: input.items,
      ...(input.payment ? { payment: input.payment } : {}),
      status,
      notes: input.notes ?? [],
    },
    { vatRegistered: profile.issuer.vat_registered },
  );

  const totals = invoiceTotals(draft);
  const invoice =
    status === 'paid'
      ? parseInvoice(
          {
            ...draft,
            paid: { date: issued, amount: totals.total, method: null },
          },
          { vatRegistered: profile.issuer.vat_registered },
        )
      : draft;
  const pages = renderSheetPages(invoice, profile);
  const shouldWrite = input.write !== false;

  let path = documentPath(store.root, invoice);
  if (shouldWrite) {
    try {
      path = writeDocument(store, invoice, { force: input.force }).path;
    } catch (err) {
      if (err instanceof DocumentExistsError) {
        throw new Error(
          `${err.message}\nPass force: true to replace it, or choose another number.`,
        );
      }
      throw err;
    }
  }

  return {
    number: invoice.number,
    path,
    written: shouldWrite,
    issued: invoice.issued,
    due: invoice.due,
    duzp: invoice.duzp ?? invoice.issued,
    currency: invoice.currency,
    lang: invoice.lang,
    type: invoice.type,
    client: invoice.client.name,
    items: invoice.items.length,
    subtotal: totals.subtotal,
    total: totals.total,
    variable_symbol: invoice.variable_symbol ?? variableSymbol(invoice.number),
    pages: pages.length,
    sheet: pages.join('\n\n'),
    numberAssigned: input.number === undefined,
  };
}
