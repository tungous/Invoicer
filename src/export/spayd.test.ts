import { describe, expect, it } from 'vitest';
import { buildSpaydString, generateQrDataUri, generateQrSvg } from './spayd';

describe('buildSpaydString', () => {
  it('builds a standard Czech SPAYD payment string', () => {
    const spayd = buildSpaydString({
      iban: 'CZ55 0800 0000 0012 3456 7890',
      amount: '1500.00',
      currency: 'CZK',
      variableSymbol: '20260002',
      recipientName: 'Thanh Tung Mai',
      message: 'Faktura 2026-0002',
    });

    expect(spayd).toBe(
      'SPD*1.0*ACC:CZ5508000000001234567890*AM:1500.00*CC:CZK*RN:Thanh Tung Mai*X-VS:20260002*MSG:Faktura 2026-0002*',
    );
  });

  it('normalizes amount with 2 decimal places and cleans delimiter asterisks', () => {
    const spayd = buildSpaydString({
      iban: 'CZ5508000000001234567890',
      amount: '1500',
      currency: 'czk',
      recipientName: 'Thanh * Tung * Mai',
    });

    expect(spayd).toContain('AM:1500.00');
    expect(spayd).toContain('CC:CZK');
    expect(spayd).toContain('RN:Thanh   Tung   Mai');
    expect(spayd.startsWith('SPD*1.0*ACC:CZ5508000000001234567890*')).toBe(true);
    expect(spayd.endsWith('*')).toBe(true);
  });

  it('omits optional fields when not provided', () => {
    const spayd = buildSpaydString({
      iban: 'CZ5508000000001234567890',
      amount: '450.50',
      currency: 'CZK',
    });

    expect(spayd).toBe('SPD*1.0*ACC:CZ5508000000001234567890*AM:450.50*CC:CZK*');
  });
});

describe('generateQrSvg and generateQrDataUri', () => {
  it('generates a valid SVG string from a SPAYD string', () => {
    const spayd = 'SPD*1.0*ACC:CZ5508000000001234567890*AM:1500.00*CC:CZK*';
    const svg = generateQrSvg(spayd);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.includes('<rect')).toBe(true);
  });

  it('generates a valid data URI from a SPAYD string', () => {
    const spayd = 'SPD*1.0*ACC:CZ5508000000001234567890*AM:1500.00*CC:CZK*';
    const uri = generateQrDataUri(spayd);
    expect(uri.startsWith('data:image/svg+xml;utf8,')).toBe(true);
  });
});
