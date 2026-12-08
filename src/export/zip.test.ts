import { describe, expect, it } from 'vitest';
import { buildZip } from './zip';

describe('buildZip', () => {
  it('writes valid PKZIP headers and UTF-8 entry names', () => {
    const zip = buildZip([
      { name: 'faktury-prehled.csv', data: '\uFEFFA;B\r\n1;2\r\n' },
      { name: 'pdf/2026-0001 — Klient.pdf', data: Buffer.from('%PDF-1.4\n') },
    ]);

    expect(zip.readUInt32LE(0)).toBe(0x04034b50); // Local file header signature
    expect(zip.includes(Buffer.from('faktury-prehled.csv', 'utf8'))).toBe(true);
    expect(zip.includes(Buffer.from('pdf/2026-0001 — Klient.pdf', 'utf8'))).toBe(true);

    // End of central directory signature sits 22 bytes from the end when comment is empty
    const eocdOffset = zip.length - 22;
    expect(zip.readUInt32LE(eocdOffset)).toBe(0x06054b50);
    expect(zip.readUInt16LE(eocdOffset + 8)).toBe(2);
    expect(zip.readUInt16LE(eocdOffset + 10)).toBe(2);
  });
});
