/**
 * Lifecycle: moving an invoice between draft / sent / paid / overdue / void, and
 * recording the payment that made one paid.
 *
 * The record is rewritten in place — same path, same file name — with its front
 * matter updated and its sheet regenerated, so the two can never drift. The
 * sheet itself carries no status, so marking an invoice paid changes the record
 * and not the printed page, which is exactly right: a piece of paper does not
 * become different when the money arrives.
 */

import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { isoToday } from '../core/dates';
import { dec, decToFixed, fromMinor } from '../core/money';
import { computeTotals } from '../core/totals';
import { parseInvoice } from '../core/schema';
import { invoiceMarkdown, parseInvoiceDocument, renderSheetPages } from '../render/markdown';
import { findDocument, isdocPathFor, pdfPathFor, unknownNumberMessage, type Store } from './store';

export const STATUSES = ['draft', 'sent', 'paid', 'overdue', 'void'] as const;
export type Status = (typeof STATUSES)[number];

export interface Payment {
  date: string | null;
  amount: string | null;
  method: string | null;
}

export interface StatusInput {
  number: string;
  status: Status;
  /** ISO date the money arrived; only meaningful for `paid` */
  paidOn?: string;
  amount?: string | number;
  method?: string;
  note?: string;
  /** reference date for a defaulted paid-on; injectable so tests are stable */
  now?: string;
}

export interface StatusResult {
  number: string;
  path: string;
  status: Status;
  previous: string;
  currency: string;
  lang: string;
  paid: Payment;
  /** what actually changed, for the report */
  changed: string[];
  pages: number;
  sheet: string;
}

const EMPTY_PAYMENT: Payment = { date: null, amount: null, method: null };

export function setInvoiceStatus(store: Store, input: StatusInput): StatusResult {
  const found = findDocument(store.root, input.number);
  if (!found) throw new Error(unknownNumberMessage(store.root, input.number));

  const vatRegistered = store.profile.issuer.vat_registered;
  const parsed = parseInvoiceDocument(readFileSync(found.path, 'utf8'), { vatRegistered });
  const invoice = parsed.invoice;
  const previous = invoice.status;
  const decimals = store.profile.defaults.decimals;
  const changed: string[] = [];

  // normalise what is on disk to a decimal string, so the record reads the same
  // however it was written
  let paid: Payment = {
    date: invoice.paid?.date ?? null,
    amount:
      invoice.paid?.amount === null || invoice.paid?.amount === undefined
        ? null
        : decToFixed(dec(String(invoice.paid.amount)), decimals),
    method: invoice.paid?.method ?? null,
  };
  if (input.status === 'paid') {
    const date = input.paidOn ?? paid.date ?? isoToday(input.now);
    if (paid.date !== date) changed.push(`datum platby ${paid.date ?? '—'} → ${date}`);
    paid.date = date;

    // a payment record is only complete if it says how much: default to the total
    const totalDue = decToFixed(
      fromMinor(computeTotals(invoice.items, decimals).totalDueMinor, decimals),
      decimals,
    );
    const amount =
      input.amount !== undefined ? decToFixed(dec(String(input.amount)), decimals) : (paid.amount ?? totalDue);
    if (paid.amount !== amount) changed.push(`částka ${paid.amount ?? '—'} → ${amount}`);
    paid.amount = amount;

    if (input.method && paid.method !== input.method) {
      changed.push(`způsob ${paid.method ?? '—'} → ${input.method}`);
      paid.method = input.method;
    }
  } else if (paid.date !== null || paid.amount !== null || paid.method !== null) {
    // moving off `paid` clears it: a record must not claim to be unpaid and paid
    changed.push('zrušena evidence platby');
    paid = { ...EMPTY_PAYMENT };
  }

  if (previous !== input.status) changed.push(`stav ${previous} → ${input.status}`);

  const notes = input.note
    ? [...invoice.notes, `${isoToday(input.now)}: ${input.note}`]
    : invoice.notes;

  const next = parseInvoice(
    { ...invoice, status: input.status, paid, notes },
    { vatRegistered },
  );
  writeFileSync(found.path, invoiceMarkdown(next, store.profile), 'utf8');

  const cachedPdf = pdfPathFor(found.path);
  if (existsSync(cachedPdf)) unlinkSync(cachedPdf);
  const cachedIsdoc = isdocPathFor(found.path);
  if (existsSync(cachedIsdoc)) unlinkSync(cachedIsdoc);

  const pages = renderSheetPages(next, store.profile);
  return {
    number: next.number,
    path: found.path,
    status: next.status,
    previous,
    currency: next.currency,
    lang: next.lang,
    paid,
    changed,
    pages: pages.length,
    sheet: pages.join('\n\n'),
  };
}

export interface PaymentInput {
  number: string;
  date?: string;
  amount?: string | number;
  method?: string;
  note?: string;
  now?: string;
}

/** Mark an invoice paid, with the details of the payment that settled it. */
export function recordPayment(store: Store, input: PaymentInput): StatusResult {
  return setInvoiceStatus(store, {
    number: input.number,
    status: 'paid',
    ...(input.date ? { paidOn: input.date } : {}),
    ...(input.amount !== undefined ? { amount: input.amount } : {}),
    ...(input.method ? { method: input.method } : {}),
    ...(input.note ? { note: input.note } : {}),
    ...(input.now ? { now: input.now } : {}),
  });
}

/** Delete an invoice and any rendered artifacts (PDF, ISDOC). */
export function deleteInvoice(store: Store, number: string): boolean {
  const found = findDocument(store.root, number);
  if (!found) return false;
  if (existsSync(found.path)) unlinkSync(found.path);
  const pdf = pdfPathFor(found.path);
  if (existsSync(pdf)) unlinkSync(pdf);
  const isdoc = isdocPathFor(found.path);
  if (existsSync(isdoc)) unlinkSync(isdoc);
  return true;
}
