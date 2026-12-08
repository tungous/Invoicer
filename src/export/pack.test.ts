import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify as toYaml } from 'yaml';
import { DEMO_PROFILE } from '../core/demo';
import { draftInvoice } from '../invoice/draft';
import { openStore } from '../invoice/store';
import { buildAccountantPack, filterRecordsForExport } from './pack';
import type { RecordSummary } from '../invoice/store';

describe('filterRecordsForExport', () => {
  const sample: RecordSummary[] = [
    {
      number: '2026-0001',
      path: '/tmp/2026-0001.md',
      year: 2026,
      sequence: 1,
      issued: '2026-01-15',
      due: '2026-01-29',
      status: 'paid',
      type: 'invoice',
      client: 'A s.r.o.',
      currency: 'CZK',
      minor: 10000n,
      total: '100.00',
    },
    {
      number: '2026-0002',
      path: '/tmp/2026-0002.md',
      year: 2026,
      sequence: 2,
      issued: '2026-05-10',
      due: '2026-05-24',
      status: 'sent',
      type: 'invoice',
      client: 'B s.r.o.',
      currency: 'CZK',
      minor: 20000n,
      total: '200.00',
    },
  ];

  it('filters by quarter, month, custom date range, and status', () => {
    expect(filterRecordsForExport(sample, { year: 2026, period: 'quarter', quarter: 1 }).map((r) => r.number)).toEqual([
      '2026-0001',
    ]);
    expect(filterRecordsForExport(sample, { year: 2026, period: 'month', month: 5 }).map((r) => r.number)).toEqual([
      '2026-0002',
    ]);
    expect(
      filterRecordsForExport(sample, { period: 'custom', from: '2026-02-01', to: '2026-06-01' }).map((r) => r.number),
    ).toEqual(['2026-0002']);
    expect(filterRecordsForExport(sample, { year: 2026, status: 'paid' }).map((r) => r.number)).toEqual(['2026-0001']);
  });
});

describe('buildAccountantPack', () => {
  it('builds BOM CSV and ZIP archive with cached PDF and ISDOC files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'invoicer-pack-'));
    try {
      const profilePath = join(root, 'profile.yaml');
      writeFileSync(profilePath, toYaml(DEMO_PROFILE), 'utf8');
      const store = openStore({ root, profilePath });
      const created = await draftInvoice(store, {
        issued: '2026-11-05',
        client: { name: 'Klient Čech s.r.o.', ico: '12345678', address: [] },
        items: [{ description: 'Konzultace', qty: '2', unit_price: '1500' }],
        status: 'paid',
        write: true,
      });

      writeFileSync(created.path.replace(/\.md$/, '.pdf'), '%PDF-1.4\n');

      const pack = await buildAccountantPack(store, { year: 2026, period: 'month', month: 11 });
      expect(pack.count).toBe(1);
      expect(pack.filenameBase).toBe('faktury-export-2026-m11');
      expect(pack.csv.startsWith('\uFEFF')).toBe(true);
      expect(pack.csv).toContain('2026-0001;Faktura;zaplaceno;2026-11-05');
      expect(pack.csv).toContain('Klient Čech s.r.o.;12345678');
      expect(pack.csv).toContain(';CZK;3000.00;0.00;3000.00');
      expect(pack.zip.includes(Buffer.from('faktury-prehled.csv'))).toBe(true);
      expect(pack.zip.includes(Buffer.from('pdf/'))).toBe(true);
      expect(pack.zip.includes(Buffer.from('isdoc/'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
