/** Adapter: a validated invoice + profile become a SheetModel. */

import { daysBetween, formatDate } from '../core/dates';
import { labelsFor } from '../core/labels';
import { formatMinor, localeFor } from '../core/money';
import { variableSymbol } from '../core/numbering';
import { computeTotals } from '../core/totals';
import { paymentOf, type Profile } from '../core/profile';
import type { Invoice } from '../core/schema';
import { wrapText } from '../layout/box';
import type { Metrics } from '../layout/metrics';
import type { SheetItem, SheetModel } from '../layout/sheet';
import { logoFor } from './logo';
import { buildSpaydString, generateQrDataUri } from '../export/spayd';

/** Quantities are shown with a Czech decimal comma, never with grouping. */
export function formatQty(qty: string, lang: string): string {
  return lang === 'en' ? qty : qty.replace('.', ',');
}

export function toSheetModel(invoice: Invoice, profile: Profile, m: Metrics): SheetModel {
  const decimals = profile.defaults.decimals;
  const locale = localeFor(invoice.lang, invoice.currency);
  const L = labelsFor(invoice.lang);
  const computed = computeTotals(invoice.items, decimals);
  const money = (minor: bigint): string => formatMinor(minor, invoice.currency, { locale, decimals });

  const netDays = daysBetween(invoice.issued, invoice.due);
  const meta = [
    { label: L.meta.number, value: invoice.number },
    { label: L.meta.issued, value: formatDate(invoice.issued, invoice.lang) },
    { label: L.meta.due, value: `${formatDate(invoice.due, invoice.lang)} · ${L.netTerm(netDays)}` },
    { label: L.meta.duzp, value: formatDate(invoice.duzp ?? invoice.issued, invoice.lang) },
  ];

  const issuer = profile.issuer;
  const leftLines: string[] = [issuer.legal_name ?? issuer.name];
  leftLines.push(...issuer.address);
  if (issuer.country) leftLines.push(issuer.country);
  if (issuer.ico) leftLines.push(`${L.ico} ${issuer.ico}`);
  if (issuer.dic) leftLines.push(`${L.dic} ${issuer.dic}`);

  const client = invoice.client;
  const rightLines: string[] = [client.name];
  rightLines.push(...client.address);
  if (client.country) rightLines.push(client.country);
  if (client.ico) rightLines.push(`${L.ico} ${client.ico}`);
  const clientTaxId = client.dic ?? client.vat_id;
  if (clientTaxId) rightLines.push(`${L.dic} ${clientTaxId}`);

  const items: SheetItem[] = computed.lines.map((line) => ({
    description: line.description,
    detail: line.detail ? wrapText(line.detail, m.textWrap) : [],
    qty: formatQty(line.qty, invoice.lang),
    price: money(line.unitPriceMinor),
    amount: money(line.amountMinor),
  }));

  const resolved = paymentOf(invoice, profile);
  const payment = { ...resolved, variable_symbol: resolved.variable_symbol ?? variableSymbol(invoice.number) };
  const payRows: [string, string][] = [[L.payLabel.beneficiary, payment.beneficiary]];
  // the domestic account first: it is what almost every payment will use
  if (payment.account) payRows.push([L.payLabel.account, payment.account]);
  const isCzk = (invoice.currency ?? profile.defaults.currency).toUpperCase() === 'CZK';
  if (!isCzk || !payment.account) {
    payRows.push([L.payLabel.iban, payment.iban]);
    if (payment.bic) payRows.push([L.payLabel.bic, payment.bic]);
  }
  if (payment.bank) payRows.push([L.payLabel.bank, payment.bank]);
  payRows.push([L.payLabel.vs, payment.variable_symbol ?? variableSymbol(invoice.number)]);

  const footer: string[] = [];
  if (!profile.issuer.vat_registered) footer.push(L.notVatPayer);
  footer.push(...invoice.notes);

  const logo = logoFor(profile);

  let qrPayment: { dataUri: string; widthMm: number } | undefined;
  if (payment.iban && computed.totalDueMinor > 0n) {
    const amountStr = (Number(computed.totalDueMinor) / Math.pow(10, decimals)).toFixed(decimals);
    const spayd = buildSpaydString({
      iban: payment.iban,
      amount: amountStr,
      currency: invoice.currency ?? profile.defaults.currency,
      variableSymbol: payment.variable_symbol ?? variableSymbol(invoice.number),
      recipientName: payment.beneficiary,
      message: `${L.title[invoice.type]} ${invoice.number}`,
    });
    qrPayment = {
      dataUri: generateQrDataUri(spayd),
      widthMm: 26,
    };
  }

  return {
    title: L.title[invoice.type],
    // when a logo is used, the wordmark still carries the issuer name so text and print both have it
    wordmark: logo ? (profile.issuer.name || profile.issuer.wordmark) : profile.issuer.wordmark,
    ...(logo ? { logo } : {}),
    ...(qrPayment ? { qrPayment } : {}),
    meta,
    left: { header: L.from, lines: leftLines },
    right: { header: L.to, lines: rightLines },
    columns: L.columns,
    items,
    totals: [{ label: L.total, value: money(computed.totalDueMinor) }],
    payment: { header: L.payment, rows: payRows },
    footer,
    hasNotes: invoice.notes.length > 0,
    pageLabel: (n, total) => L.page(n, total),
  };
}
