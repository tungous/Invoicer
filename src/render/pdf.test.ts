import { describe, expect, it } from 'vitest';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { A4_PT, checkPdf, chromeArgs, invoicePdf } from './pdf';

const profile = parseProfile(DEMO_PROFILE);
const TIMEOUT = 120_000;

describe('invoicePdf', () => {
  it(
    'renders a one-page A4 pdf with the font embedded',
    async () => {
      const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });
      const result = await invoicePdf(invoice, profile);

      expect(checkPdf(result, 1)).toEqual([]);
      expect(result.pageCount).toBe(1);
      expect(Math.abs(result.widthPt - A4_PT.width)).toBeLessThan(0.5);
      expect(Math.abs(result.heightPt - A4_PT.height)).toBeLessThan(0.5);
      expect(result.fontNames.join(' ')).toMatch(/JetBrainsMono/i);

      // a real PDF, not an empty stream
      expect(result.bytes.length).toBeGreaterThan(10_000);
      expect(Buffer.from(result.bytes).subarray(0, 5).toString()).toBe('%PDF-');
    },
    TIMEOUT,
  );

  it(
    'renders a multi-page invoice at A4',
    async () => {
      const baseItems = [...DEMO_INVOICE.items] as Record<string, unknown>[];
      const items = Array.from({ length: 30 }, (_, i) => ({
        ...baseItems[i % baseItems.length],
        description: `${baseItems[i % baseItems.length].description} #${i + 1}`,
      }));
      const invoice = parseInvoice({ ...DEMO_INVOICE, items }, { vatRegistered: false });
      const result = await invoicePdf(invoice, profile);

      expect(result.pageCount).toBeGreaterThan(1);
      expect(checkPdf(result, result.pageCount)).toEqual([]);
      expect(Math.abs(result.widthPt - A4_PT.width)).toBeLessThan(0.5);
    },
    TIMEOUT,
  );

  it(
    'exposes the html that produced the pdf',
    async () => {
      const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });
      const result = await invoicePdf(invoice, profile, { includeHtml: true });
      expect(result.html).toContain('[ Faktura ]');
      expect(result.html).toContain('@page');
    },
    TIMEOUT,
  );

  it(
    'embeds the brand mark as a real image without disturbing the grid',
    async () => {
      const logoProfile = parseProfile({
        ...DEMO_PROFILE,
        issuer: { ...DEMO_PROFILE.issuer, logo: 'tung-logo-256px-black.png' },
      });
      const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });
      const result = await invoicePdf(invoice, logoProfile, { includeHtml: true });

      expect(checkPdf(result, 1)).toEqual([]);
      const raw = Buffer.from(result.bytes).toString('latin1');
      expect(raw).toMatch(/\/Subtype\s*\/Image/);
      expect(result.html).toContain('TUNG STUDIO'); // the brand name is rendered beside the logo
    },
    TIMEOUT,
  );
});

describe('checkPdf', () => {
  it('reports a wrong page size', () => {
    const issues = checkPdf(
      { bytes: new Uint8Array(), pageCount: 1, widthPt: 612, heightPt: 792, fontNames: ['X'] },
      1,
    );
    expect(issues.map((i) => i.message).join(' ')).toMatch(/page width/);
  });

  it('reports a wrong page count', () => {
    const issues = checkPdf(
      { bytes: new Uint8Array(), pageCount: 2, widthPt: A4_PT.width, heightPt: A4_PT.height, fontNames: ['X'] },
      1,
    );
    expect(issues.map((i) => i.message).join(' ')).toMatch(/2 page/);
  });

  it('reports a pdf with no embedded font', () => {
    const issues = checkPdf(
      { bytes: new Uint8Array(), pageCount: 1, widthPt: A4_PT.width, heightPt: A4_PT.height, fontNames: [] },
    );
    expect(issues.map((i) => i.message).join(' ')).toMatch(/no fonts/);
  });
});

describe('chromeArgs', () => {
  it('adds nothing on an ordinary desktop session', () => {
    expect(chromeArgs({}, 501)).toEqual([]);
  });

  it('drops the sandbox when running as root, as a container does', () => {
    expect(chromeArgs({}, 0)).toEqual(['--no-sandbox']);
  });

  it('passes extra flags from the environment, without duplicating --no-sandbox', () => {
    const args = chromeArgs({ INVOICER_CHROME_ARGS: '--disable-dev-shm-usage  --no-sandbox' }, 0);
    expect(args).toEqual(['--disable-dev-shm-usage', '--no-sandbox']);
  });
});
