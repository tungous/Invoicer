/**
 * ISDOC export — the Czech national e-invoicing format (6.0.2).
 *
 * This is the document an accountant or an accounting system consumes, so it is
 * built from the same canonical object as the PDF and the sheet: there is one
 * record, and the print copy and the data copy cannot disagree about a figure.
 *
 * The element order below is not cosmetic. ISDOC's schema is a sequence, so the
 * order *is* the format, and the test validates every generated document against
 * the official XSD that sits beside this file.
 *
 * The issuer is not a VAT payer, so there is no tax anywhere: one 0 % category
 * carries the whole document, which is how ISDOC represents a non-payer's invoice.
 */

import { splitAddress } from '../core/address';
import { labelsFor } from '../core/labels';
import { decToFixed, fromMinor } from '../core/money';
import { variableSymbol } from '../core/numbering';
import { paymentOf, type Profile } from '../core/profile';
import type { Invoice, Party } from '../core/schema';
import { computeTotals } from '../core/totals';
import { uuidV5 } from '../core/uuid';

/** ISDOC's own element namespace. */
export const ISDOC_NAMESPACE = 'http://isdoc.cz/namespace/2013';
/** The version this file implements, as ISDOC requires it be declared. */
export const ISDOC_VERSION = '6.0.2';

const DOCUMENT_TYPE: Record<Invoice['type'], number> = {
  invoice: 1,
  credit_note: 2,
  proforma: 4,
};

/** 42 = "Money transfer to an account": these invoices are paid by bank. */
const PAYMENT_BANK_TRANSFER = 42;

/** UN/ECE Rec 20 codes for the units we actually write; anything else is omitted. */
const UNIT_CODES: Record<string, string> = {
  hod: 'HUR', hodina: 'HUR', hodiny: 'HUR', hour: 'HUR', hours: 'HUR',
  ks: 'C62', kus: 'C62', kusy: 'C62', piece: 'C62', pieces: 'C62', pcs: 'C62',
  den: 'DAY', dny: 'DAY', day: 'DAY', days: 'DAY',
  'měsíc': 'MON', mesic: 'MON', month: 'MON', months: 'MON',
  kg: 'KGM',
  km: 'KMT',
};

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A leaf element. An empty value is an empty element, which the schema allows. */
function el(indent: number, name: string, value: string | number, attrs = ''): string {
  return `${'  '.repeat(indent)}<${name}${attrs}>${esc(String(value))}</${name}>`;
}

function open(indent: number, name: string): string {
  return `${'  '.repeat(indent)}<${name}>`;
}

function close(indent: number, name: string): string {
  return `${'  '.repeat(indent)}</${name}>`;
}

/** `1949896012/3030` -> the account number and the bank code ISDOC wants apart. */
function splitAccount(account: string | undefined): { id: string; bankCode: string } {
  if (!account) return { id: '', bankCode: '' };
  const slash = account.indexOf('/');
  if (slash < 0) return { id: account.trim(), bankCode: '' };
  return {
    id: account.slice(0, slash).trim(),
    bankCode: account.slice(slash + 1).trim(),
  };
}

function partyXml(indent: number, party: Party, tag: string): string[] {
  const address = splitAddress(party.address, party.country, party.address_parts);
  const out: string[] = [];

  out.push(open(indent, tag));

  out.push(open(indent + 1, 'PartyIdentification'));
  if (party.id) out.push(el(indent + 2, 'UserID', party.id));
  out.push(el(indent + 2, 'ID', party.ico ?? ''));
  out.push(close(indent + 1, 'PartyIdentification'));

  out.push(open(indent + 1, 'PartyName'));
  out.push(el(indent + 2, 'Name', party.name));
  out.push(close(indent + 1, 'PartyName'));

  out.push(open(indent + 1, 'PostalAddress'));
  out.push(el(indent + 2, 'StreetName', address.street));
  out.push(el(indent + 2, 'BuildingNumber', address.buildingNumber));
  out.push(el(indent + 2, 'CityName', address.city));
  out.push(el(indent + 2, 'PostalZone', address.postalZone));
  out.push(open(indent + 2, 'Country'));
  out.push(el(indent + 3, 'IdentificationCode', address.countryCode));
  out.push(el(indent + 3, 'Name', address.countryName));
  out.push(close(indent + 2, 'Country'));
  out.push(close(indent + 1, 'PostalAddress'));

  // a VAT number belongs here and nowhere else; the issuer has none
  if (party.dic) {
    out.push(open(indent + 1, 'PartyTaxScheme'));
    out.push(el(indent + 2, 'CompanyID', party.dic));
    out.push(el(indent + 2, 'TaxScheme', 'VAT'));
    out.push(close(indent + 1, 'PartyTaxScheme'));
  }

  if (party.email) {
    out.push(open(indent + 1, 'Contact'));
    out.push(el(indent + 2, 'ElectronicMail', party.email));
    out.push(close(indent + 1, 'Contact'));
  }

  out.push(close(indent, tag));
  return out;
}

export interface IsdocResult {
  xml: string;
  /** the document identifier written into the ISDOC */
  uuid: string;
  /** ISDOC's numeric document type: 1 invoice, 2 credit note, 4 proforma */
  documentType: number;
}

/**
 * The identifier ISDOC carries. Derived from the issuer and the number rather
 * than random, so re-exporting the same invoice yields the same document id and
 * git shows no diff for no change.
 */
export function isdocUuid(invoice: Invoice, profile: Profile): string {
  return uuidV5(`${profile.issuer.ico ?? profile.issuer.name}:${invoice.number}`);
}

export function isdocXml(invoice: Invoice, profile: Profile, decimals = 2): IsdocResult {
  const labels = labelsFor(invoice.lang);
  const totals = computeTotals(invoice.items, decimals);
  const money = (minor: bigint): string => decToFixed(fromMinor(minor, decimals), decimals);

  const subtotal = money(totals.subtotalMinor);
  const total = money(totals.totalDueMinor);
  const zero = money(0n);
  // nothing was claimed on an earlier document, so the cumulative sums are zero
  const claimed = zero;

  const uuid = isdocUuid(invoice, profile);
  const payment = paymentOf(invoice, profile);
  const account = splitAccount(payment.account);
  const iban = payment.iban.replace(/\s+/g, '');
  const vs = payment.variable_symbol ?? variableSymbol(invoice.number);

  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(`<Invoice xmlns="${ISDOC_NAMESPACE}" version="${ISDOC_VERSION}">`);

  // ── document identity ───────────────────────────────────────────────────
  out.push(el(1, 'DocumentType', DOCUMENT_TYPE[invoice.type]));
  out.push(el(1, 'ID', invoice.number));
  out.push(el(1, 'UUID', uuid));
  out.push(el(1, 'IssuingSystem', 'invoicer'));
  out.push(el(1, 'IssueDate', invoice.issued));
  if (invoice.duzp) out.push(el(1, 'TaxPointDate', invoice.duzp));
  out.push(el(1, 'VATApplicable', 'false'));
  // required by the schema; there is no separate agreement to point at
  out.push(el(1, 'ElectronicPossibilityAgreementReference', ''));
  out.push(el(1, 'Note', [...invoice.notes, labels.notVatPayer].filter(Boolean).join('; ')));
  out.push(el(1, 'LocalCurrencyCode', invoice.currency));
  // the document is in its own currency, so the reference rate is 1
  out.push(el(1, 'CurrRate', 1));
  out.push(el(1, 'RefCurrRate', 1));

  // ── parties ─────────────────────────────────────────────────────────────
  out.push(open(1, 'AccountingSupplierParty'));
  out.push(...partyXml(2, profile.issuer, 'Party'));
  out.push(close(1, 'AccountingSupplierParty'));
  out.push(open(1, 'AccountingCustomerParty'));
  out.push(...partyXml(2, invoice.client, 'Party'));
  out.push(close(1, 'AccountingCustomerParty'));

  // ── lines ───────────────────────────────────────────────────────────────
  out.push(open(1, 'InvoiceLines'));
  totals.lines.forEach((line, index) => {
    const unitCode = line.unit ? UNIT_CODES[line.unit.trim().toLowerCase()] : undefined;
    out.push(open(2, 'InvoiceLine'));
    out.push(el(3, 'ID', String(index + 1)));
    // line.qty is already a dotted decimal string: the money layer parses it and
    // rejects a comma, so nothing here needs to normalise it
    out.push(
      el(3, 'InvoicedQuantity', line.qty, unitCode ? ` unitCode="${esc(unitCode)}"` : ''),
    );
    out.push(el(3, 'LineExtensionAmount', money(line.amountMinor)));
    out.push(el(3, 'LineExtensionAmountTaxInclusive', money(line.amountMinor)));
    out.push(el(3, 'LineExtensionTaxAmount', zero));
    out.push(el(3, 'UnitPrice', money(line.unitPriceMinor)));
    out.push(el(3, 'UnitPriceTaxInclusive', money(line.unitPriceMinor)));
    out.push(open(3, 'ClassifiedTaxCategory'));
    out.push(el(4, 'Percent', zero));
    out.push(el(4, 'VATCalculationMethod', 0));
    out.push(el(4, 'VATApplicable', 'false'));
    out.push(close(3, 'ClassifiedTaxCategory'));
    out.push(open(3, 'Item'));
    out.push(el(4, 'Description', line.detail ? `${line.description} — ${line.detail}` : line.description));
    out.push(close(3, 'Item'));
    out.push(close(2, 'InvoiceLine'));
  });
  out.push(close(1, 'InvoiceLines'));

  // ── tax: a single 0 % category carries a non-payer's whole document ──────
  out.push(open(1, 'TaxTotal'));
  out.push(open(2, 'TaxSubTotal'));
  out.push(el(3, 'TaxableAmount', subtotal));
  out.push(el(3, 'TaxAmount', zero));
  out.push(el(3, 'TaxInclusiveAmount', total));
  out.push(el(3, 'AlreadyClaimedTaxableAmount', claimed));
  out.push(el(3, 'AlreadyClaimedTaxAmount', claimed));
  out.push(el(3, 'AlreadyClaimedTaxInclusiveAmount', claimed));
  out.push(el(3, 'DifferenceTaxableAmount', subtotal));
  out.push(el(3, 'DifferenceTaxAmount', zero));
  out.push(el(3, 'DifferenceTaxInclusiveAmount', total));
  out.push(open(3, 'TaxCategory'));
  out.push(el(4, 'Percent', zero));
  out.push(el(4, 'VATApplicable', 'false'));
  out.push(close(3, 'TaxCategory'));
  out.push(close(2, 'TaxSubTotal'));
  out.push(el(2, 'TaxAmount', zero));
  out.push(close(1, 'TaxTotal'));

  // ── totals ──────────────────────────────────────────────────────────────
  out.push(open(1, 'LegalMonetaryTotal'));
  out.push(el(2, 'TaxExclusiveAmount', subtotal));
  out.push(el(2, 'TaxInclusiveAmount', total));
  out.push(el(2, 'AlreadyClaimedTaxExclusiveAmount', claimed));
  out.push(el(2, 'AlreadyClaimedTaxInclusiveAmount', claimed));
  out.push(el(2, 'DifferenceTaxExclusiveAmount', subtotal));
  out.push(el(2, 'DifferenceTaxInclusiveAmount', total));
  out.push(el(2, 'PaidDepositsAmount', zero));
  out.push(el(2, 'PayableAmount', total));
  out.push(close(1, 'LegalMonetaryTotal'));

  // ── how it is paid ──────────────────────────────────────────────────────
  out.push(open(1, 'PaymentMeans'));
  out.push(open(2, 'Payment'));
  out.push(el(3, 'PaidAmount', total));
  out.push(el(3, 'PaymentMeansCode', PAYMENT_BANK_TRANSFER));
  // For a bank transfer ISDOC wants the account here, in the second branch of
  // Details' choice: the due date, the whole BankAccount group, then the symbols.
  // Every one of those account elements is required, so the block is written
  // whole or not at all — half an account is worse than none.
  if (account.id && account.bankCode && payment.bic && iban) {
    out.push(open(3, 'Details'));
    out.push(el(4, 'PaymentDueDate', invoice.due));
    out.push(el(4, 'ID', account.id));
    out.push(el(4, 'BankCode', account.bankCode));
    out.push(el(4, 'Name', payment.beneficiary));
    out.push(el(4, 'IBAN', iban));
    out.push(el(4, 'BIC', payment.bic));
    out.push(el(4, 'VariableSymbol', vs));
    out.push(close(3, 'Details'));
  }
  out.push(close(2, 'Payment'));
  out.push(close(1, 'PaymentMeans'));

  out.push('</Invoice>');
  out.push('');

  return { xml: out.join('\n'), uuid, documentType: DOCUMENT_TYPE[invoice.type] };
}
