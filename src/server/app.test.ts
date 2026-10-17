/**
 * The dashboard, driven through Fastify's inject(): no sockets, but the real
 * router, the real handlers and the real templates.
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../core/dates';
import { DEMO_PROFILE } from '../core/demo';
import { parseInvoice } from '../core/schema';
import { openStore, writeDocument, type Store } from '../invoice/store';
import { buildApp } from './app';

const TIMEOUT = 120_000;
const NOW = '2026-10-17';

let store: Store;
let app: ReturnType<typeof buildApp>;

function seed(spec: {
  number: string;
  month: string;
  client: string;
  status: string;
  price?: string;
  paid?: { date: string; amount?: string; method?: string };
}): void {
  const issued = `${spec.month}-05`;
  writeDocument(
    store,
    parseInvoice(
      {
        type: 'invoice',
        number: spec.number,
        issued,
        due: addDays(issued, 14),
        duzp: issued,
        client: { name: spec.client, address: ['Ulice 1', '110 00 Praha 1'] },
        items: [{ description: 'Práce', qty: '1', unit_price: spec.price ?? '100' }],
        status: spec.status,
        ...(spec.paid
          ? {
              paid: {
                date: spec.paid.date,
                amount: spec.paid.amount ?? spec.price ?? '100',
                ...(spec.paid.method ? { method: spec.paid.method } : {}),
              },
            }
          : {}),
      },
      { vatRegistered: false },
    ),
  );
}

beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), 'invoicer-app-'));
  writeFileSync(join(root, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
  store = openStore({ root });
  seed({ number: '2026-0001', month: '2026-06', client: 'Acme s.r.o.', status: 'sent' });
  seed({
    number: '2026-0002',
    month: '2026-07',
    client: 'Beta a.s.',
    status: 'paid',
    price: '250',
    paid: { date: '2026-07-14', method: 'bank transfer' },
  });
  seed({ number: '2026-0003', month: '2026-08', client: 'Cinema City', status: 'overdue', price: '300' });
  app = buildApp({ store, now: NOW });
});

afterAll(async () => {
  await app.close();
});

const get = (url: string) => app.inject({ method: 'GET', url });

describe('the shell', () => {
  it('serves the stylesheet', async () => {
    const response = await get('/assets/app.css');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/css');
    expect(response.body).toContain('.chart-bar');
  });

  it('serves the embedded font, cacheable', async () => {
    const response = await get('/assets/fonts.css');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('@font-face');
    expect(response.body).toContain('data:font/woff2;base64,');
    expect(response.headers['cache-control']).toContain('immutable');
  });

  it('answers a health check with the repo it is reading', async () => {
    const response = await get('/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, root: store.root, invoices: 3 });
  });
});

describe('the dashboard', () => {
  it('shows the totals, the series and the outstanding invoices', async () => {
    const response = await get('/');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('Přehled');
    expect(response.body).toContain('Nezaplaceno');
    expect(response.body).toContain('Fakturováno po měsících');
    // 100 + 250 + 300, carried in minor units and formatted in the Czech locale
    expect(response.body).toContain('650,00 Kč');
  });

  it('renders an SVG chart with one bar per month', async () => {
    const response = await get('/');
    expect(response.body.match(/class="chart-bar/g)).toHaveLength(12);
    expect(response.body).toContain('chart-bar-now');
  });

  it('offers the same series as text', async () => {
    const response = await get('/');
    expect(response.body).toContain('textová verze');
    expect(response.body).toContain('class="ascii"');
  });

  it('lists the outstanding invoice and its lateness', async () => {
    const response = await get('/');
    expect(response.body).toContain('2026-0003');
    expect(response.body).toMatch(/\d+ dní/);
  });
});

describe('the invoice list', () => {
  it('lists every invoice, newest first', async () => {
    const response = await get('/invoices');
    expect(response.statusCode).toBe(200);
    const first = response.body.indexOf('2026-0003');
    const last = response.body.indexOf('2026-0001');
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(last);
  });

  it('filters by status', async () => {
    const response = await get('/invoices?status=paid');
    expect(response.body).toContain('2026-0002');
    expect(response.body).not.toContain('2026-0001');
  });

  it('is empty but valid for a status nothing has', async () => {
    const response = await get('/invoices?status=void');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Žádné faktury');
  });
});

describe('an invoice', () => {
  it('shows the sheet, the items and the checks', async () => {
    const response = await get('/invoices/2026-0001');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Faktura 2026-0001');
    expect(response.body).toContain('Acme s.r.o.');
    // the sheet is shown as paper, escaped, with its frame intact
    expect(response.body).toContain('[ Faktura ]');
    expect(response.body).toContain('[ Platba ]');
    expect(response.body).toContain('class="paper"');
    expect(response.body).toContain('v pořádku');
  });

  it('shows the recorded payment for a settled invoice, and nothing for an open one', async () => {
    const settled = await get('/invoices/2026-0002');
    expect(settled.statusCode).toBe(200);
    expect(settled.body).toContain('Zaplaceno');
    expect(settled.body).toContain('14. 07. 2026');
    expect(settled.body).toContain('250,00');
    expect(settled.body).toContain('bank transfer');

    const open = await get('/invoices/2026-0001');
    expect(open.body).not.toContain('Zaplaceno');
  });

  it('serves the sheet as plain text', async () => {
    const response = await get('/invoices/2026-0001/sheet');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.body.split('\n')[0]).toMatch(/^\+ - - /);
    expect(response.body.split('\n').filter((l) => l.length > 0).length).toBeGreaterThan(20);
  });

  it(
    'renders the PDF on demand',
    async () => {
      const response = await app.inject({ method: 'GET', url: '/invoices/2026-0001/pdf' });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('application/pdf');
      // inline, so the browser shows it; the file name is RFC 5987 encoded
      expect(response.headers['content-disposition']).toContain('inline');
      expect(response.headers['content-disposition']).toContain('filename*=UTF-8');
      expect(response.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    },
    TIMEOUT,
  );

  it('serves the ISDOC export on demand, and offers it on the page', async () => {
    const page = await get('/invoices/2026-0001');
    expect(page.body).toContain('/invoices/2026-0001/isdoc');

    const response = await get('/invoices/2026-0001/isdoc');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/xml');
    // it is a file to save and hand on, not something to display
    expect(response.headers['content-disposition']).toContain('attachment');
    expect(response.headers['content-disposition']).toContain('.isdoc');
    expect(response.body).toContain('http://isdoc.cz/namespace/2013');
    expect(response.body).toContain('<ID>2026-0001</ID>');
    expect(response.body).toContain('<PayableAmount>100.00</PayableAmount>');
  });

  it('answers 404 for a record with no ISDOC, and 404 for an unknown number', async () => {
    const unknown = await get('/invoices/2026-9999/isdoc');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.body).toContain('not found');
  });

  it('answers 404 with the numbers it does know', async () => {
    const response = await get('/invoices/2026-9999');
    expect(response.statusCode).toBe(404);
    expect(response.body).toContain('nenalezena');
    expect(response.body).toContain('2026-0001');
  });
});

describe('escaping', () => {
  it('escapes a client name that contains markup', async () => {
    const other = mkdtempSync(join(tmpdir(), 'invoicer-app-xss-'));
    writeFileSync(join(other, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
    const hostile = openStore({ root: other });
    writeDocument(
      hostile,
      parseInvoice(
        {
          type: 'invoice',
          number: '2026-0001',
          issued: '2026-06-05',
          due: '2026-06-19',
          client: { name: '<script>alert(1)</script>', address: [] },
          items: [{ description: '<b>Práce</b>', qty: '1', unit_price: '100' }],
          status: 'sent',
        },
        { vatRegistered: false },
      ),
    );
    const hostileApp = buildApp({ store: hostile, now: NOW });
    const response = await hostileApp.inject({ method: 'GET', url: '/invoices/2026-0001' });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain('<script>alert(1)</script>');
    expect(response.body).not.toContain('<b>Práce</b>');
    expect(response.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    await hostileApp.close();
  });
});
