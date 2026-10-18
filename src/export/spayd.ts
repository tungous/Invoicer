/**
 * Czech QR Payment standard (SPAYD - Short Payment Descriptor).
 * Managed by the Czech Banking Association (ČBA).
 */

import QRCode from 'qrcode';

export interface SpaydOptions {
  iban: string;
  amount: string | number;
  currency: string;
  variableSymbol?: string;
  recipientName?: string;
  message?: string;
}

/** Sanitize values for SPAYD by stripping asterisk delimiters and excessive whitespace. */
function clean(val: string): string {
  return val.replace(/\*/g, ' ').trim();
}

/** Format monetary amount with standard period separator and 2 decimal places. */
function formatSpaydAmount(amount: string | number): string {
  const num = typeof amount === 'number' ? amount : parseFloat(String(amount).replace(/\s+/g, '').replace(',', '.'));
  if (isNaN(num)) return '0.00';
  return num.toFixed(2);
}

/**
 * Builds a standard SPAYD string.
 * Example: `SPD*1.0*ACC:CZ5508000000001234567890*AM:1500.00*CC:CZK*RN:Thanh Tung Mai*X-VS:20260002*MSG:Faktura 2026-0002*`
 */
export function buildSpaydString(opts: SpaydOptions): string {
  const iban = opts.iban.replace(/\s+/g, '').toUpperCase();
  const amount = formatSpaydAmount(opts.amount);
  const currency = opts.currency.trim().toUpperCase();

  const parts: string[] = ['SPD', '1.0', `ACC:${iban}`, `AM:${amount}`, `CC:${currency}`];

  if (opts.recipientName) {
    const rn = clean(opts.recipientName).slice(0, 35);
    if (rn) parts.push(`RN:${rn}`);
  }

  if (opts.variableSymbol) {
    const vs = opts.variableSymbol.replace(/\D/g, '').slice(0, 10);
    if (vs) parts.push(`X-VS:${vs}`);
  }

  if (opts.message) {
    const msg = clean(opts.message).slice(0, 60);
    if (msg) parts.push(`MSG:${msg}`);
  }

  return parts.join('*') + '*';
}

/**
 * Generates an SVG string synchronously from a SPAYD string.
 */
export function generateQrSvg(spaydText: string): string {
  const qr = QRCode.create(spaydText, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const margin = 2; // quiet zone around the QR
  const viewBoxSize = size + 2 * margin;
  let rects = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (qr.modules.get(r, c)) {
        rects += `<rect x="${c + margin}" y="${r + margin}" width="1" height="1" fill="#000"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/>${rects}</svg>`;
}

/**
 * Generates an SVG data URI synchronously, suitable for both print (PDF) and HTML.
 */
export function generateQrDataUri(spaydText: string): string {
  const svg = generateQrSvg(spaydText);
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
