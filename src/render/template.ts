import { existsSync, readFileSync } from 'node:fs';
import { extname, isAbsolute, resolve, relative } from 'node:path';
import { formatDate } from '../core/dates';
import { labelsFor } from '../core/labels';
import { dec, decToFixed, decToMinor, formatMinor, fromMinor, localeFor } from '../core/money';
import { variableSymbol } from '../core/numbering';
import { paymentOf, type LoadedProfile, type Profile } from '../core/profile';
import type { Invoice } from '../core/schema';
import { computeTotals } from '../core/totals';
import { buildSpaydString, generateQrDataUri } from '../export/spayd';
import { escapeHtml } from './html';
import { assetRoots, loadAsset } from './logo';

export interface TemplateLineItem {
  description: string;
  detail: string;
  qty: string;
  unit: string;
  unitPrice: string;
  total: string;
}

export interface InvoiceTemplateContext {
  lang: 'cs' | 'en';
  typeLabel: string;
  number: string;
  issued: string;
  due: string;
  duzp: string;
  currency: string;
  variableSymbol: string;
  subtotal: string;
  total: string;
  notes: string[];
  qrDataUri: string | null;
  logoDataUri: string | null;
  issuer: {
    name: string;
    legalName: string;
    address: string[];
    ico: string;
    email: string;
    phone: string;
    web: string;
    vatNote: string;
  };
  client: {
    name: string;
    address: string[];
    ico: string;
    email: string;
  };
  payment: {
    beneficiary: string;
    account: string;
    iban: string;
    bic: string;
    bank: string;
  };
  items: TemplateLineItem[];
}

export function resolveTemplatePath(templateFile: string, profile: LoadedProfile): string {
  const baseDir = profile.sourceDir;
  if (isAbsolute(templateFile)) {
    return templateFile;
  }
  const root = baseDir ?? process.cwd();
  const resolved = resolve(root, templateFile);
  const rel = relative(root, resolved);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Template path escapes data directory: ${templateFile}`);
  }
  return resolved;
}

export function buildTemplateContext(invoice: Invoice, profile: LoadedProfile): InvoiceTemplateContext {
  const labels = labelsFor(invoice.lang);
  const decimals = profile.defaults.decimals;
  const format = (minor: bigint) =>
    formatMinor(minor, invoice.currency, { locale: localeFor(invoice.lang, invoice.currency), decimals });
  const totals = computeTotals(invoice.items, decimals);
  const payment = paymentOf(invoice, profile);
  const vs = payment.variable_symbol ?? invoice.variable_symbol ?? variableSymbol(invoice.number);

  let qrDataUri: string | null = null;
  if (payment.iban && totals.totalDueMinor > 0n) {
    const amountStr = decToFixed(fromMinor(totals.totalDueMinor, decimals), decimals);
    const spayd = buildSpaydString({
      iban: payment.iban,
      amount: amountStr,
      currency: invoice.currency ?? profile.defaults.currency,
      variableSymbol: vs,
      recipientName: payment.beneficiary,
      message: `Faktura ${invoice.number}`,
    });
    qrDataUri = generateQrDataUri(spayd);
  }

  let logoDataUri: string | null = null;
  if (profile.issuer.logo) {
    try {
      const asset = loadAsset(profile.issuer.logo, assetRoots(profile));
      const b64 = readFileSync(asset.path).toString('base64');
      logoDataUri = `data:${asset.mime};base64,${b64}`;
    } catch {
      logoDataUri = null;
    }
  }

  const paidMinor =
    invoice.paid?.amount !== undefined && invoice.paid?.amount !== null
      ? decToMinor(dec(String(invoice.paid.amount)), decimals)
      : 0n;
  const totalDue = totals.totalDueMinor - paidMinor > 0n ? totals.totalDueMinor - paidMinor : totals.totalDueMinor;

  return {
    lang: invoice.lang,
    typeLabel: labels.title[invoice.type],
    number: invoice.number,
    issued: formatDate(invoice.issued, invoice.lang),
    due: formatDate(invoice.due, invoice.lang),
    duzp: formatDate(invoice.duzp ?? invoice.issued, invoice.lang),
    currency: invoice.currency,
    variableSymbol: vs,
    subtotal: format(totals.subtotalMinor),
    total: format(totalDue),
    notes: [...invoice.notes],
    qrDataUri,
    logoDataUri,
    issuer: {
      name: profile.issuer.name,
      legalName: profile.issuer.legal_name ?? profile.issuer.name,
      address: [...profile.issuer.address],
      ico: profile.issuer.ico ?? '',
      email: profile.issuer.email ?? '',
      phone: profile.issuer.phone ?? '',
      web: profile.issuer.web ?? '',
      vatNote: profile.issuer.vat_registered ? '' : labels.notVatPayer,
    },
    client: {
      name: invoice.client.name,
      address: [...invoice.client.address],
      ico: invoice.client.ico ?? '',
      email: invoice.client.email ?? '',
    },
    payment: {
      beneficiary: payment.beneficiary,
      account: payment.account ?? '',
      iban: payment.iban,
      bic: payment.bic ?? '',
      bank: payment.bank ?? '',
    },
    items: totals.lines.map((line) => ({
      description: line.description,
      detail: line.detail ?? '',
      qty: line.qty,
      unit: line.unit ?? '',
      unitPrice: format(line.unitPriceMinor),
      total: format(line.amountMinor),
    })),
  };
}

export interface ModernHtmlOptions {
  accent?: string;
  transparent?: boolean;
  backgroundDataUri?: string;
  offsetMm?: { top: number; right: number; bottom: number; left: number };
  hideHeader?: boolean;
}

export function modernInvoiceHtml(ctx: InvoiceTemplateContext, opts: ModernHtmlOptions = {}): string {
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(opts.accent ?? '') ? opts.accent! : '#18181b';
  const offset = opts.offsetMm ?? { top: 16, right: 16, bottom: 16, left: 16 };
  const cs = ctx.lang === 'cs';
  const bgStyle = opts.transparent ? 'background: transparent;' : 'background: #ffffff;';

  const itemRows = ctx.items
    .map(
      (it) => `<tr>
        <td>
          <div class="item-desc">${escapeHtml(it.description)}</div>
          ${it.detail ? `<div class="item-detail">${escapeHtml(it.detail)}</div>` : ''}
        </td>
        <td class="num">${escapeHtml(it.qty)}${it.unit ? ` ${escapeHtml(it.unit)}` : ''}</td>
        <td class="num">${escapeHtml(it.unitPrice)}</td>
        <td class="num strong">${escapeHtml(it.total)}</td>
      </tr>`,
    )
    .join('');

  const notesHtml =
    ctx.notes.length > 0
      ? `<div class="notes">${ctx.notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}</div>`
      : '';

  const bgLayer = opts.backgroundDataUri
    ? `<img class="bg-artwork" src="${opts.backgroundDataUri}" alt="">`
    : '';

  const logoHtml =
    !opts.hideHeader && ctx.logoDataUri
      ? `<img class="logo" src="${ctx.logoDataUri}" alt="">`
      : '';

  return `<!doctype html>
<html lang="${ctx.lang}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(ctx.typeLabel)} ${escapeHtml(ctx.number)}</title>
<style>
  @page { size: A4; margin: ${offset.top}mm ${offset.right}mm ${offset.bottom}mm ${offset.left}mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    ${bgStyle}
    color: #111827;
    font: 10pt/1.45 -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .bg-artwork {
    position: fixed;
    inset: 0;
    width: 210mm;
    height: 297mm;
    object-fit: fill;
    z-index: -1;
    pointer-events: none;
  }
  .doc-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    padding-bottom: 14px;
    border-bottom: 2px solid ${accent};
    margin-bottom: 18px;
  }
  .doc-title { font-size: 20pt; font-weight: 700; letter-spacing: -0.02em; color: ${accent}; margin: 0; }
  .doc-num { font-size: 11pt; font-weight: 600; color: #374151; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .logo { max-height: 11mm; max-width: 48mm; object-fit: contain; }
  .parties {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
    margin-bottom: 18px;
  }
  .party-label { font-size: 8pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7280; margin-bottom: 4px; }
  .party-name { font-size: 11pt; font-weight: 600; margin-bottom: 2px; }
  .party-lines { font-size: 9.5pt; color: #374151; }
  .meta-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
    padding: 10px 12px;
    background: ${opts.transparent ? 'rgba(249, 250, 251, 0.85)' : '#f9fafb'};
    border: 1px solid #e5e7eb;
    border-radius: 6px;
    margin-bottom: 18px;
  }
  .meta-k { font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
  .meta-v { font-size: 9.5pt; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: 2px; }
  table.items { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  table.items th {
    text-align: left;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
    padding: 7px 8px;
    border-bottom: 1px solid #d1d5db;
  }
  table.items td {
    padding: 9px 8px;
    border-bottom: 1px solid #f3f4f6;
    vertical-align: top;
    font-size: 9.5pt;
  }
  table.items th.num, table.items td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .item-desc { font-weight: 500; }
  .item-detail { font-size: 8.5pt; color: #6b7280; margin-top: 2px; }
  .strong { font-weight: 600; }
  .bottom {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 20px;
    margin-top: 12px;
    page-break-inside: avoid;
  }
  .pay-box { font-size: 9pt; color: #374151; line-height: 1.55; }
  .pay-box strong { color: #111827; }
  .total-qr { display: flex; align-items: flex-end; gap: 16px; }
  .total-box { text-align: right; }
  .total-label { font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
  .total-amount { font-size: 18pt; font-weight: 700; color: ${accent}; font-variant-numeric: tabular-nums; }
  .qr { width: 24mm; height: 24mm; border: 1px solid #e5e7eb; border-radius: 4px; padding: 1.5mm; background: #ffffff; }
  .notes { margin-top: 14px; font-size: 8.5pt; color: #6b7280; }
  .notes p { margin: 2px 0; }
  .vat-note { margin-top: 10px; font-size: 8pt; color: #6b7280; }
</style>
</head>
<body>
${bgLayer}
<div class="doc-head">
  <div>
    <h1 class="doc-title">${escapeHtml(ctx.typeLabel)}</h1>
    <div class="doc-num">${escapeHtml(ctx.number)}</div>
  </div>
  ${logoHtml}
</div>

<div class="parties">
  <div>
    <div class="party-label">${cs ? 'Dodavatel' : 'Supplier'}</div>
    <div class="party-name">${escapeHtml(ctx.issuer.legalName)}</div>
    <div class="party-lines">
      ${ctx.issuer.address.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
      ${ctx.issuer.ico ? `<div>IČO: ${escapeHtml(ctx.issuer.ico)}</div>` : ''}
      ${ctx.issuer.email ? `<div>${escapeHtml(ctx.issuer.email)}</div>` : ''}
    </div>
  </div>
  <div>
    <div class="party-label">${cs ? 'Odběratel' : 'Client'}</div>
    <div class="party-name">${escapeHtml(ctx.client.name)}</div>
    <div class="party-lines">
      ${ctx.client.address.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
      ${ctx.client.ico ? `<div>IČO: ${escapeHtml(ctx.client.ico)}</div>` : ''}
      ${ctx.client.email ? `<div>${escapeHtml(ctx.client.email)}</div>` : ''}
    </div>
  </div>
</div>

<div class="meta-grid">
  <div><div class="meta-k">${cs ? 'Datum vystavení' : 'Issued'}</div><div class="meta-v">${escapeHtml(ctx.issued)}</div></div>
  <div><div class="meta-k">${cs ? 'Datum splatnosti' : 'Due Date'}</div><div class="meta-v">${escapeHtml(ctx.due)}</div></div>
  <div><div class="meta-k">${cs ? 'DUZP' : 'Tax Date'}</div><div class="meta-v">${escapeHtml(ctx.duzp)}</div></div>
  <div><div class="meta-k">${cs ? 'Variabilní symbol' : 'Variable Symbol'}</div><div class="meta-v">${escapeHtml(ctx.variableSymbol)}</div></div>
</div>

<table class="items">
  <thead>
    <tr>
      <th>${cs ? 'Položka' : 'Description'}</th>
      <th class="num">${cs ? 'Množství' : 'Qty'}</th>
      <th class="num">${cs ? 'Cena / j.' : 'Unit Price'}</th>
      <th class="num">${cs ? 'Celkem' : 'Amount'}</th>
    </tr>
  </thead>
  <tbody>${itemRows}</tbody>
</table>

<div class="bottom">
  <div class="pay-box">
    <div class="party-label">${cs ? 'Platební údaje' : 'Payment Details'}</div>
    <div><strong>${escapeHtml(ctx.payment.beneficiary)}</strong></div>
    ${ctx.payment.account ? `<div>${cs ? 'Účet' : 'Account'}: ${escapeHtml(ctx.payment.account)}</div>` : ''}
    <div>IBAN: ${escapeHtml(ctx.payment.iban)}${ctx.payment.bic ? ` · BIC: ${escapeHtml(ctx.payment.bic)}` : ''}</div>
    ${ctx.payment.bank ? `<div>${escapeHtml(ctx.payment.bank)}</div>` : ''}
  </div>
  <div class="total-qr">
    <div class="total-box">
      <div class="total-label">${cs ? 'Celkem k úhradě' : 'Total Due'}</div>
      <div class="total-amount">${escapeHtml(ctx.total)}</div>
    </div>
    ${ctx.qrDataUri ? `<img class="qr" src="${ctx.qrDataUri}" alt="QR">` : ''}
  </div>
</div>

${notesHtml}
${ctx.issuer.vatNote ? `<div class="vat-note">${escapeHtml(ctx.issuer.vatNote)}</div>` : ''}
</body>
</html>`;
}

function lookupPath(obj: unknown, path: string): string {
  const parts = path.trim().split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return '';
    }
  }
  if (cur === null || cur === undefined) return '';
  if (Array.isArray(cur)) return cur.join(', ');
  return String(cur);
}

/**
 * Simple Mustache-like template interpolation for custom user HTML templates.
 * Supports `{{#items}}...{{/items}}`, `{{#notes}}...{{/notes}}`, and `{{path}}` (HTML-escaped).
 */
export function renderCustomHtmlTemplate(templateHtml: string, ctx: InvoiceTemplateContext): string {
  let out = templateHtml.replace(/\{\{#items\}\}([\s\S]*?)\{\{\/items\}\}/g, (_m, inner: string) =>
    ctx.items
      .map((item) =>
        inner.replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (_m2, key: string) =>
          escapeHtml(lookupPath(item, key)),
        ),
      )
      .join(''),
  );

  out = out.replace(/\{\{#notes\}\}([\s\S]*?)\{\{\/notes\}\}/g, (_m, inner: string) =>
    ctx.notes
      .map((note) => inner.replace(/\{\{\.\}\}/g, escapeHtml(note)))
      .join(''),
  );

  out = out.replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (_m, key: string) => {
    const raw = lookupPath(ctx, key);
    if (key === 'qrDataUri' || key === 'logoDataUri') return raw;
    return escapeHtml(raw);
  });

  return out;
}

export function loadBackgroundDataUri(filePath: string): string {
  if (!existsSync(filePath)) {
    throw new Error(`Template file not found: ${filePath}`);
  }
  const ext = extname(filePath).toLowerCase();
  const mime =
    ext === '.svg'
      ? 'image/svg+xml'
      : ext === '.png'
        ? 'image/png'
        : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : ext === '.webp'
            ? 'image/webp'
            : 'application/octet-stream';
  const b64 = readFileSync(filePath).toString('base64');
  return `data:${mime};base64,${b64}`;
}
