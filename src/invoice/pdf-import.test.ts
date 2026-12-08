import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { invoicePdf } from '../render/pdf';
import { extractPdfText, parseInvoicePdfPages, parseInvoiceText } from './pdf-import';

describe('parseInvoiceText', () => {
  it('extracts date, total, currency, invoice number, and client from Czech invoice text', () => {
    const sample = `
Faktura [30.10.2026]
Číslo faktury: 20261030
Dodavatel
Jméno Thanh Long Pham
IČO 22480153
Odběratel
Jméno Duc Trung Pham
IČO 24868973
Bankovní údaje
Variabilní symbol 20261030
Datum vystavení 30.10.2026
Datum splatnosti 13.11.2026
Popis práce
Poster 2 500 Kč
Celkem k úhradě 2 500,00 Kč
Neplátce DPH
    `;

    const parsed = parseInvoiceText(sample, '2026-10-30-poster.pdf', { issuerIco: '22480153' });
    expect(parsed.issued).toBe('2026-10-30');
    expect(parsed.due).toBe('2026-11-13');
    expect(parsed.originalNumber).toBe('20261030');
    expect(parsed.variableSymbol).toBe('20261030');
    expect(parsed.amount).toBe('2500.00');
    expect(parsed.currency).toBe('CZK');
    expect(parsed.clientName).toBe('Duc Trung Pham');
    expect(parsed.clientIco).toBe('24868973');
    expect(parsed.warnings).toEqual([]);
  });

  it('supports EUR totals and ISO dates', () => {
    const sample = `
Invoice No. 2026-0042
Date: 2026-05-10
Customer
Acme GmbH
Total 1 250,50 EUR
    `;
    const parsed = parseInvoiceText(sample, 'acme.pdf');
    expect(parsed.issued).toBe('2026-05-10');
    expect(parsed.due).toBe('2026-05-24');
    expect(parsed.originalNumber).toBe('2026-0042');
    expect(parsed.amount).toBe('1250.50');
    expect(parsed.currency).toBe('EUR');
    expect(parsed.clientName).toBe('Acme GmbH');
  });

  it('reports warnings when required fields are missing', () => {
    const parsed = parseInvoiceText('empty document', 'scan.pdf');
    expect(parsed.warnings).toHaveLength(3);
  });
});

describe('extractPdfText', () => {
  it('extracts embedded text from a digital PDF via pdfjs-dist', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText('Faktura 2026-0009', { x: 40, y: 780, size: 18, font });
    page.drawText('Datum vystaveni: 15.04.2026', { x: 40, y: 750, size: 12, font });
    page.drawText('Odberatel: Studio Nord s.r.o.', { x: 40, y: 720, size: 12, font });
    page.drawText('Celkem: 18 500,00 CZK', { x: 40, y: 690, size: 12, font });

    const bytes = await doc.save();
    const text = await extractPdfText(bytes);
    expect(text).toContain('Faktura 2026-0009');
    expect(text).toContain('15.04.2026');
    expect(text).toContain('18 500,00 CZK');

    const parsed = parseInvoiceText(text, '2026-0009.pdf');
    expect(parsed.issued).toBe('2026-04-15');
    expect(parsed.amount).toBe('18500.00');
    expect(parsed.currency).toBe('CZK');
  });

  it('extracts two-column Odběratel and Czech Kč total from Invoicer sheet PDF', async () => {
    const profile = parseProfile(DEMO_PROFILE);
    const inv = parseInvoice({
      number: '2026-0002',
      issued: '2026-10-30',
      due: '2026-11-13',
      client: { name: 'STINK CZ s.r.o.', ico: '04285565', address: ['Voršilská 130/10', '110 00 Praha 1'] },
      items: [{ description: '1AC na Slavíček MV', qty: '1', unit_price: '3000' }],
    });
    const pdf = await invoicePdf(inv, profile);
    const text = await extractPdfText(pdf.bytes);
    const parsed = parseInvoiceText(text, '2026-0002 - STINK CZ s.r.o..pdf', { issuerIco: profile.issuer.ico });

    expect(parsed.issued).toBe('2026-10-30');
    expect(parsed.due).toBe('2026-11-13');
    expect(parsed.originalNumber).toBe('2026-0002');
    expect(parsed.clientName).toBe('STINK CZ s.r.o.');
    expect(parsed.clientIco).toBe('04285565');
    expect(parsed.amount).toBe('3000.00');
    expect(parsed.currency).toBe('CZK');
    expect(parsed.warnings).toEqual([]);
  });

  it('splits multi-page Vyfakturuj.cz PDFs into separate invoices and parses right-column consumers', () => {
    const page1 = [
      'Faktura č. 20260001',
      'Dodavatel   Odběratel',
      'Thanh Tung Mai   Phan Anh Pham',
      'IČO: 19279906',
      'Datum vystavení: 21.10.2026',
      'Variabilní symbol: 420260001',
      'Celkem k úhradě: 547,00 Kč',
    ].join('\n');
    const page2 = [
      'Faktura č. 20260002',
      'Dodavatel   Odběratel',
      'Thanh Tung Mai   Karel Novák',
      'IČO: 19279906',
      'Datum vystavení: 22.10.2026',
      'Variabilní symbol: 420260002',
      'Celkem k úhradě: 1\u202f094,00 Kč',
    ].join('\n');

    const items = parseInvoicePdfPages([page1, page2], 'Vyfakturuj.cz_export.pdf', {
      issuerIco: '19279906',
    });

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      originalNumber: '20260001',
      variableSymbol: '420260001',
      issued: '2026-10-21',
      clientName: 'Phan Anh Pham',
      clientIco: '',
      amount: '547.00',
      currency: 'CZK',
      warnings: [],
    });
    expect(items[1]).toMatchObject({
      originalNumber: '20260002',
      variableSymbol: '420260002',
      issued: '2026-10-22',
      clientName: 'Karel Novák',
      clientIco: '',
      amount: '1094.00',
      currency: 'CZK',
      warnings: [],
    });
  });
});
