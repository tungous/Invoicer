/**
 * The two calls the chat flow is built on:
 *
 *   1. draft_invoice  — writes the real structured record (the .md) and hands
 *                       back the rendered sheet, so the user sees what was saved;
 *   2. render_invoice — renders the print-ready PDF *from that record*, and
 *                       verifies the stored sheet has not drifted from it.
 *
 * These are plain functions over a Store: the MCP server is a thin wrapper, so
 * the behaviour can be tested without a transport, and the CLIs can reuse it.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { addDays, parseIsoDate } from '../core/dates';
import { variableSymbol } from '../core/numbering';
import { ItemSchema, PartySchema, PaymentSchema, parseInvoice } from '../core/schema';
import { checkDocument, parseInvoiceDocument, renderSheetPages } from '../render/markdown';
import { checkPdf, invoicePdf } from '../render/pdf';
import { isdocXml } from '../export/isdoc';
import { recordPayment, setInvoiceStatus } from '../invoice/update';
import {
  DocumentExistsError,
  documentPath,
  findDocument,
  invoiceTotals,
  isdocPathFor,
  nextNumberFor,
  overview,
  pdfPathFor,
  unknownNumberMessage,
  writeDocument,
  type Store,
} from '../invoice/store';

/* ------------------------------------------------------------------ drafting */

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

/* ----------------------------------------------------------------- rendering */

export const RenderInputSchema = z.object({
  /** the invoice number, e.g. 2026-0007 */
  number: z.string().optional(),
  /** or an explicit path to a .md record */
  path: z.string().optional(),
  /** where to write the PDF; defaults to beside the record */
  out: z.string().optional(),
});

export type RenderInput = z.infer<typeof RenderInputSchema>;

export const RenderOutputSchema = z.object({
  number: z.string(),
  sourcePath: z.string(),
  pdfPath: z.string(),
  bytes: z.number().int(),
  pages: z.number().int(),
  widthPt: z.number(),
  heightPt: z.number(),
  /** non-empty means the print contract or the record is wrong */
  problems: z.array(z.string()),
  /** the stored sheet no longer matches the front matter */
  drifted: z.boolean(),
});

export type RenderResult = z.infer<typeof RenderOutputSchema>;

function locate(
  store: Store,
  input: { number?: string; path?: string },
  tool = 'render_invoice',
): string {
  if (input.path) return resolve(input.path);
  if (input.number) {
    const found = findDocument(store.root, input.number);
    if (!found) throw new Error(unknownNumberMessage(store.root, input.number));
    return found.path;
  }
  throw new Error(`${tool} needs either number or path`);
}

export async function renderInvoice(store: Store, input: RenderInput): Promise<RenderResult> {
  const sourcePath = locate(store, input);
  const text = readFileSync(sourcePath, 'utf8');
  const { invoice } = parseInvoiceDocument(text, {
    vatRegistered: store.profile.issuer.vat_registered,
  });

  const drift = checkDocument(text, store.profile);
  const pdf = await invoicePdf(invoice, store.profile);
  const pdfPath = input.out ? resolve(input.out) : pdfPathFor(sourcePath);
  writeFileSync(pdfPath, pdf.bytes);

  const problems = [
    ...drift.map((d) => `record: ${d}`),
    ...checkPdf(pdf, pdf.pageCount).map((c) => `pdf: ${c.message}`),
  ];

  return {
    number: invoice.number,
    sourcePath,
    pdfPath,
    bytes: pdf.bytes.length,
    pages: pdf.pageCount,
    widthPt: pdf.widthPt,
    heightPt: pdf.heightPt,
    problems,
    drifted: drift.length > 0,
  };
}

/* -------------------------------------------------------------------- listing */

export const ListInputSchema = z.object({
  year: z.number().int().min(2000).max(2100).optional(),
  status: z.enum(['draft', 'sent', 'paid', 'overdue', 'void']).optional(),
});

export type ListInput = z.infer<typeof ListInputSchema>;

export const ListOutputSchema = z.object({
  count: z.number().int(),
  years: z.array(z.number().int()),
  /** exact totals per currency, already formatted */
  totals: z.record(z.string()),
  invoices: z.array(
    z.object({
      number: z.string(),
      path: z.string(),
      issued: z.string(),
      due: z.string(),
      status: z.string(),
      client: z.string(),
      currency: z.string(),
      total: z.string(),
      type: z.string(),
    }),
  ),
  issues: z.array(z.object({ path: z.string(), message: z.string() })),
});

export type ListResult = z.infer<typeof ListOutputSchema>;

export function listInvoices(store: Store, input: ListInput): ListResult {
  return overview(store.root, input);
}

/* ---------------------------------------------------------------- lifecycle */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const StatusEnum = z.enum(['draft', 'sent', 'paid', 'overdue', 'void']);

export const UpdateStatusInputSchema = z.object({
  number: z.string(),
  status: StatusEnum,
  /** the date the money arrived; only meaningful for `paid` */
  paid_on: z.string().regex(ISO_DATE, 'expected YYYY-MM-DD').optional(),
  /** defaults to the invoice total */
  amount: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  note: z.string().optional(),
});

export type UpdateStatusInput = z.infer<typeof UpdateStatusInputSchema>;

export const StatusOutputSchema = z.object({
  number: z.string(),
  path: z.string(),
  status: z.string(),
  previous: z.string(),
  currency: z.string(),
  lang: z.string(),
  paid: z.object({
    date: z.string().nullable(),
    amount: z.string().nullable(),
    method: z.string().nullable(),
  }),
  /** what actually changed, so a no-op is visible as one */
  changed: z.array(z.string()),
  pages: z.number().int(),
  sheet: z.string(),
});

export type UpdateStatusResult = z.infer<typeof StatusOutputSchema>;

export function updateStatus(store: Store, input: UpdateStatusInput): UpdateStatusResult {
  return setInvoiceStatus(store, {
    number: input.number,
    status: input.status,
    ...(input.paid_on ? { paidOn: input.paid_on } : {}),
    ...(input.amount !== undefined ? { amount: input.amount } : {}),
    ...(input.method ? { method: input.method } : {}),
    ...(input.note ? { note: input.note } : {}),
  });
}

export const RecordPaymentInputSchema = z.object({
  number: z.string(),
  /** the date the money arrived; defaults to today */
  date: z.string().regex(ISO_DATE, 'expected YYYY-MM-DD').optional(),
  /** defaults to the invoice total */
  amount: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  note: z.string().optional(),
});

export type RecordPaymentInput = z.infer<typeof RecordPaymentInputSchema>;

export function recordPaymentAsPaid(
  store: Store,
  input: RecordPaymentInput,
): UpdateStatusResult {
  return recordPayment(store, {
    number: input.number,
    ...(input.date ? { date: input.date } : {}),
    ...(input.amount !== undefined ? { amount: input.amount } : {}),
    ...(input.method ? { method: input.method } : {}),
    ...(input.note ? { note: input.note } : {}),
  });
}

/* -------------------------------------------------------------------- isdoc */

export const ExportIsdocInputSchema = z.object({
  number: z.string().optional(),
  path: z.string().optional(),
  /** write somewhere other than beside the record */
  out: z.string().optional(),
  /** put the XML itself in the result, for a client that cannot read files */
  inline: z.boolean().optional(),
});

export type ExportIsdocInput = z.infer<typeof ExportIsdocInputSchema>;

export const ExportIsdocOutputSchema = z.object({
  number: z.string(),
  sourcePath: z.string(),
  isdocPath: z.string(),
  /** ISDOC's numeric document type: 1 invoice, 2 credit note, 4 proforma */
  documentType: z.number().int(),
  uuid: z.string(),
  bytes: z.number().int(),
  drifted: z.boolean(),
  problems: z.array(z.string()),
  xml: z.string().optional(),
});

export type ExportIsdocResult = z.infer<typeof ExportIsdocOutputSchema>;

export function exportIsdoc(store: Store, input: ExportIsdocInput): ExportIsdocResult {
  const sourcePath = locate(store, input, 'export_isdoc');
  const text = readFileSync(sourcePath, 'utf8');
  const { invoice } = parseInvoiceDocument(text, {
    vatRegistered: store.profile.issuer.vat_registered,
  });

  const drift = checkDocument(text, store.profile);
  const { xml, uuid, documentType } = isdocXml(
    invoice,
    store.profile,
    store.profile.defaults.decimals,
  );
  const isdocPath = input.out ? resolve(input.out) : isdocPathFor(sourcePath);
  writeFileSync(isdocPath, xml, 'utf8');

  return {
    number: invoice.number,
    sourcePath,
    isdocPath,
    documentType,
    uuid,
    bytes: Buffer.byteLength(xml, 'utf8'),
    drifted: drift.length > 0,
    problems: drift.map((d) => `record: ${d}`),
    ...(input.inline ? { xml } : {}),
  };
}

/* The store's hand-written types must describe exactly what the schemas
 * advertise: if either side drifts, one of these stops compiling. */
type Matches<Shape, Declared extends Shape> = Declared;
type _Draft = Matches<z.infer<typeof DraftOutputSchema>, DraftResult>;
type _Render = Matches<z.infer<typeof RenderOutputSchema>, RenderResult>;
type _List = Matches<z.infer<typeof ListOutputSchema>, ListResult>;
type _Status = Matches<z.infer<typeof StatusOutputSchema>, UpdateStatusResult>;
type _Isdoc = Matches<z.infer<typeof ExportIsdocOutputSchema>, ExportIsdocResult>;
