import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEMO_PROFILE } from '../core/demo';
import { parseProfile, type LoadedProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { invoicePdf, checkPdf } from './pdf';
import { buildTemplateContext, inlineTemplateAssets, modernInvoiceHtml, renderCustomHtmlTemplate, studioInvoiceHtml } from './template';

function sampleInvoice() {
  return parseInvoice(
    {
      type: 'invoice',
      number: '2026-0042',
      currency: 'CZK',
      issued: '2026-12-01',
      due: '2026-12-15',
      duzp: '2026-12-01',
      client: {
        name: 'Studio Sever s.r.o.',
        address: ['Dlouhá 14', '602 00 Brno'],
        ico: '24681357',
      },
      items: [{ description: 'Design systému', qty: '10', unit: 'hod', unit_price: '1500' }],
      notes: ['Děkujeme za spolupráci.'],
      status: 'sent',
    },
    { vatRegistered: false },
  );
}

describe('customizable PDF templates', () => {
  it('renders modern vector HTML template and produces an A4 PDF', async () => {
    const profile = parseProfile({
      ...DEMO_PROFILE,
      print: { template: 'modern', template_accent: '#2563eb' },
    });
    const inv = sampleInvoice();
    const ctx = buildTemplateContext(inv, profile);
    const html = modernInvoiceHtml(ctx, { accent: '#2563eb' });
    expect(html).toContain('Studio Sever s.r.o.');
    expect(html).toContain('2026-0042');
    expect(html).toContain('#2563eb');

    const pdf = await invoicePdf(inv, profile);
    expect(pdf.pageCount).toBe(1);
    expect(checkPdf(pdf, 1).filter((i) => !i.message.includes('fonts'))).toEqual([]);
  }, 15_000);

  it('interpolates custom HTML templates safely', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'invoicer-tpl-'));
    try {
      const tplFile = 'templates/custom.html';
      const fs = await import('node:fs');
      fs.mkdirSync(join(dir, 'templates'), { recursive: true });
      writeFileSync(
        join(dir, tplFile),
        `<!doctype html><html><body><h1>{{number}} - {{client.name}}</h1><ul>{{#items}}<li>{{description}}: {{total}}</li>{{/items}}</ul><p>Total: {{total}}</p></body></html>`,
        'utf8',
      );
      const profile: LoadedProfile = Object.assign(
        parseProfile({
          ...DEMO_PROFILE,
          print: { template: 'custom_html', template_file: tplFile },
        }),
        { sourceDir: dir },
      );
      const inv = sampleInvoice();
      const ctx = buildTemplateContext(inv, profile);
      const rendered = renderCustomHtmlTemplate(fs.readFileSync(join(dir, tplFile), 'utf8'), ctx);
      expect(rendered).toContain('2026-0042 - Studio Sever s.r.o.');
      expect(rendered).toContain('Design systému:');

      const pdf = await invoicePdf(inv, profile);
      expect(pdf.pageCount).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it('overlays dynamic invoice fields onto an Illustrator A4 PDF template', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'invoicer-ai-pdf-'));
    try {
      const fs = await import('node:fs');
      fs.mkdirSync(join(dir, 'templates'), { recursive: true });
      const bgDoc = await PDFDocument.create();
      bgDoc.addPage([595.28, 841.89]);
      writeFileSync(join(dir, 'templates/letterhead.pdf'), await bgDoc.save());

      const profile: LoadedProfile = Object.assign(
        parseProfile({
          ...DEMO_PROFILE,
          print: {
            template: 'illustrator',
            template_file: 'templates/letterhead.pdf',
            template_offset_mm: { top: 45, right: 16, bottom: 25, left: 16 },
          },
        }),
        { sourceDir: dir },
      );

      const pdf = await invoicePdf(sampleInvoice(), profile);
      expect(pdf.pageCount).toBe(1);
      expect(Math.abs(pdf.widthPt - 595.28)).toBeLessThan(1);
      expect(Math.abs(pdf.heightPt - 841.89)).toBeLessThan(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it('renders the Studio Swiss layout with bottom logo and inlines custom font/asset URLs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'invoicer-studio-'));
    try {
      const fs = await import('node:fs');
      fs.mkdirSync(join(dir, 'templates'), { recursive: true });
      writeFileSync(join(dir, 'templates/footer-logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');
      writeFileSync(join(dir, 'templates/custom.woff2'), 'dummy-woff2-bytes', 'utf8');

      const profile: LoadedProfile = Object.assign(
        parseProfile({
          ...DEMO_PROFILE,
          print: {
            template: 'studio',
            template_logo_file: 'templates/footer-logo.svg',
            template_font_file: 'templates/custom.woff2',
          },
        }),
        { sourceDir: dir },
      );

      const inv = sampleInvoice();
      const ctx = buildTemplateContext(inv, profile);
      const html = studioInvoiceHtml(ctx, profile);
      expect(html).toContain('Popis práce');
      expect(html).toContain('[Cena]');
      expect(html).toContain('Číslo faktury: 2026-0042');
      expect(html).toContain('InvoicerCustomFont');
      expect(html).toContain('data:image/svg+xml;base64,');

      const inlined = inlineTemplateAssets(
        `<style>@font-face{src:url('templates/custom.woff2');}</style><img src="templates/footer-logo.svg">`,
        profile,
      );
      expect(inlined).toContain('data:font/woff2;base64,');
      expect(inlined).toContain('data:image/svg+xml;base64,');

      const pdf = await invoicePdf(inv, profile);
      expect(pdf.pageCount).toBe(1);
      expect(checkPdf(pdf, 1).filter((i) => !i.message.includes('fonts'))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
