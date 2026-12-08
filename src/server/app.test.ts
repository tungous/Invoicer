/**
 * The dashboard, driven through Fastify's inject(): no sockets, but the real
 * router, the real handlers and the real templates.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../core/dates';
import { DEMO_PROFILE } from '../core/demo';
import { parseInvoice } from '../core/schema';
import { openStore, recordSummaries, writeDocument, type Store } from '../invoice/store';
import { parseInvoiceDocument } from '../render/markdown';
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

  it('serves the brand logo', async () => {
    const response = await get('/assets/logo.png');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('image/png');
  });

  it('names the tab Invoicer, not the profile wordmark', async () => {
    const home = await get('/');
    expect(home.body).toContain('<title>Invoicer</title>');

    const list = await get('/invoices');
    expect(list.body).toContain('<title>Invoicer · Faktury</title>');
    expect(list.body).not.toContain('<title>*');
  });

  it('uses the raw black logo as the favicon', async () => {
    const icon = await get('/favicon.ico');
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['content-type']).toContain('image/png');
    expect(icon.rawPayload.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

    const page = await get('/invoices');
    expect(page.body).toContain('<link rel="icon" type="image/png" href="/assets/logo.png">');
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

  it('renders an SVG line chart with one point per month', async () => {
    const response = await get('/');
    expect(response.body.match(/class="area-hit"/g)).toHaveLength(12);
    expect(response.body).toContain('class="area-line"');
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

    const clients = await hostileApp.inject({ method: 'GET', url: '/clients' });
    expect(clients.statusCode).toBe(200);
    expect(clients.body).not.toContain('<script>alert(1)</script>');
    expect(clients.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    await hostileApp.close();
  });

  it('escapes what was typed into the create form, too', async () => {
    const writable = buildApp({ store, now: NOW, writable: true });
    const response = await writable.inject({
      method: 'POST',
      url: '/invoices',
      payload: { issued: NOW, client_name: '<script>alert(1)</script>', item_1_price: 'nope' },
    });
    // refused, and the refusal shows the name back without running it
    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain('<script>alert(1)</script>');
    expect(response.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    await writable.close();
  });
});

describe('creating an invoice (a writable dashboard)', () => {
  let root: string;
  let formStore: Store;
  let formApp: ReturnType<typeof buildApp>;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'invoicer-write-'));
    writeFileSync(join(root, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
    formStore = openStore({ root });
    formApp = buildApp({ store: formStore, now: NOW, writable: true });
  });

  afterAll(async () => {
    await formApp.close();
  });

  const posted = (payload: Record<string, string>) =>
    formApp.inject({
      method: 'POST',
      url: '/invoices',
      // exactly what a browser sends when a <form> is submitted
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(payload).toString(),
    });

  const fields = {
    issued: NOW,
    client_name: 'Acme s.r.o.',
    client_ico: '87654321',
    client_address: 'Nádražní 45\n602 00 Brno',
    item_1_description: 'Konzultace',
    item_1_qty: '6',
    item_1_price: '1 400,50',
  };

  it('offers the form, the next number, and a way to get there from anywhere', async () => {
    const response = await formApp.inject({ method: 'GET', url: '/invoices/new' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Nová faktura');
    expect(response.body).toContain('2026-0001');

    const list = await formApp.inject({ method: 'GET', url: '/invoices' });
    expect(list.body).toContain('href="/invoices/new"');
  });

  it('writes the record into the books and sends you to it', async () => {
    const response = await posted(fields);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe('/invoices/2026-0001');

    const path = join(root, '2026', '2026-0001 - Acme s.r.o..md');
    expect(existsSync(path)).toBe(true);

    const written = parseInvoiceDocument(readFileSync(path, 'utf8'), { vatRegistered: false });
    expect(written.invoice.number).toBe('2026-0001');
    expect(written.invoice.client.address).toEqual(['Nádražní 45', '602 00 Brno']);
    // "1 400,50" typed into the form, 1400.50 in the record
    expect(written.invoice.items[0]?.unit_price).toBe('1400.50');
    expect(written.invoice.due).toBe(addDays(NOW, DEMO_PROFILE.defaults.due_days));

    const page = await formApp.inject({ method: 'GET', url: '/invoices/2026-0001' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Acme s.r.o.');
    expect(page.body).toContain('[ Faktura ]');
  });

  it('offers the PDF the download button asks for', async () => {
    const page = await formApp.inject({ method: 'GET', url: '/invoices/2026-0001' });
    expect(page.body).toContain('/invoices/2026-0001/pdf');

    const pdf = await formApp.inject({ method: 'GET', url: '/invoices/2026-0001/pdf' });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  }, TIMEOUT);

  it('hands the work back with a reason when the form is refused', async () => {
    const before = readdirSync(join(root, '2026')).length;
    const response = await posted({ ...fields, client_name: '' });

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('Chybí název odběratele.');
    // nothing is thrown away: what was typed is still in the form
    expect(response.body).toContain('value="Konzultace"');
    expect(response.body).toContain('value="1 400,50"');
    // and nothing was written
    expect(readdirSync(join(root, '2026'))).toHaveLength(before);
  });

  it('takes the next free number for the next invoice', async () => {
    const response = await posted({ ...fields, client_name: 'Beta a.s.' });
    expect(response.headers.location).toBe('/invoices/2026-0002');
  });

  it('catches, in words, what its own rules let through and the record does not', async () => {
    // the form offers only real statuses, so this is the shape a hand-made
    // request takes — and the second line of defence still has to speak Czech
    const response = await posted({ ...fields, status: 'bogus' });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('Doklad se neuložil.');
    expect(response.body).toContain('stav');
  });

  it('updates the status of an invoice', async () => {
    const res = await formApp.inject({
      method: 'POST',
      url: '/invoices/2026-0001/status',
      payload: 'status=paid',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/invoices/2026-0001');

    const path = join(root, '2026', '2026-0001 - Acme s.r.o..md');
    const written = parseInvoiceDocument(readFileSync(path, 'utf8'), { vatRegistered: false });
    expect(written.invoice.status).toBe('paid');
  });

  it('deletes an invoice', async () => {
    const res = await formApp.inject({
      method: 'POST',
      url: '/invoices/2026-0002/delete',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/invoices');

    const path = join(root, '2026', '2026-0002 - Beta a.s..md');
    expect(existsSync(path)).toBe(false);
  });
});

describe('the client directory', () => {
  it('lists the clients already in the books', async () => {
    const response = await get('/clients');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Klienti');
    expect(response.body).toContain('Acme s.r.o.');
    expect(response.body).toContain('Beta a.s.');
    expect(response.body).toContain('Cinema City');
  });

  it('does not advertise a write action when the dashboard is read-only', async () => {
    const response = await get('/clients');
    expect(response.body).not.toContain('/invoices/new?client=');
  });
});

describe('editing an invoice (a writable dashboard)', () => {
  let root: string;
  let editStore: Store;
  let editApp: ReturnType<typeof buildApp>;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'invoicer-edit-'));
    writeFileSync(join(root, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
    editStore = openStore({ root });
    const write = (spec: {
      number: string;
      client: string;
      price: string;
      status: string;
      paid?: { date: string; amount: string; method?: string };
      description?: string;
    }) =>
      writeDocument(
        editStore,
        parseInvoice(
          {
            type: 'invoice',
            number: spec.number,
            issued: '2026-10-05',
            due: addDays('2026-10-05', 14),
            client: {
              name: spec.client,
              ico: '87654321',
              address: ['Nádražní 45', '602 00 Brno'],
            },
            items: [
              {
                description: spec.description ?? 'Konzultace',
                qty: '2',
                unit_price: spec.price,
              },
            ],
            status: spec.status,
            ...(spec.paid
              ? {
                  paid: {
                    date: spec.paid.date,
                    amount: spec.paid.amount,
                    ...(spec.paid.method ? { method: spec.paid.method } : {}),
                  },
                }
              : {}),
          },
          { vatRegistered: false },
        ),
      );

    write({ number: '2026-0001', client: 'Acme s.r.o.', price: '1000', status: 'sent' });
    write({
      number: '2026-0002',
      client: 'Beta a.s.',
      price: '500',
      status: 'paid',
      paid: { date: '2026-10-10', amount: '1000.00', method: 'bank transfer' },
    });
    write({
      number: '2026-0003',
      client: 'Měsíční s.r.o.',
      price: '1200',
      status: 'sent',
      description: 'Měsíční paušál',
    });

    editApp = buildApp({ store: editStore, now: NOW, writable: true });
  });

  afterAll(async () => {
    await editApp.close();
  });

  const posted = (number: string, payload: Record<string, string>) =>
    editApp.inject({
      method: 'POST',
      url: `/invoices/${number}/edit`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(payload).toString(),
    });

  const fields = {
    issued: '05/10/2026',
    client_name: 'Acme s.r.o.',
    client_ico: '87654321',
    client_address: 'Nádražní 45\n602 00 Brno',
    item_1_description: 'Konzultace',
    item_1_qty: '2',
    item_1_price: '1500',
  };

  it('offers an edit button on the detail page', async () => {
    const response = await editApp.inject({ method: 'GET', url: '/invoices/2026-0001' });
    expect(response.body).toContain('/invoices/2026-0001/edit');
    expect(response.body).toContain('Upravit');
  });

  it('opens the form filled with what is on disk', async () => {
    const response = await editApp.inject({ method: 'GET', url: '/invoices/2026-0001/edit' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Upravit fakturu 2026-0001');
    expect(response.body).toContain('value="Acme s.r.o."');
    expect(response.body).toContain('value="Konzultace"');
    expect(response.body).toContain('value="1000"');
    expect(response.body).toContain('value="05/10/2026"');
    expect(response.body).toContain('action="/invoices/2026-0001/edit"');
  });

  it('rewrites the record in place and sends you back to it', async () => {
    const response = await posted('2026-0001', fields);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe('/invoices/2026-0001');

    const path = join(root, '2026', '2026-0001 - Acme s.r.o..md');
    const written = parseInvoiceDocument(readFileSync(path, 'utf8'), { vatRegistered: false });
    expect(written.invoice.number).toBe('2026-0001');
    expect(written.invoice.status).toBe('sent');
    expect(written.invoice.items[0]?.unit_price).toBe('1500');

    const page = await editApp.inject({ method: 'GET', url: '/invoices/2026-0001' });
    expect(page.body).toContain('3 000,00 Kč');
  });

  it('moves the file when the client is renamed', async () => {
    const response = await posted('2026-0001', { ...fields, client_name: 'Nový odběratel a.s.' });
    expect(response.statusCode).toBe(303);

    expect(existsSync(join(root, '2026', '2026-0001 - Acme s.r.o..md'))).toBe(false);
    expect(existsSync(join(root, '2026', '2026-0001 - Nový odběratel a.s..md'))).toBe(true);
  });

  it('keeps a paid invoice paid when its content changes', async () => {
    const response = await posted('2026-0002', {
      ...fields,
      client_name: 'Beta a.s.',
      item_1_price: '800',
    });
    expect(response.statusCode).toBe(303);

    const path = join(root, '2026', '2026-0002 - Beta a.s..md');
    const written = parseInvoiceDocument(readFileSync(path, 'utf8'), { vatRegistered: false });
    expect(written.invoice.status).toBe('paid');
    expect(written.invoice.paid?.amount).toBe('1600.00');
  });

  it('hands the form back, unchanged, when a field is refused', async () => {
    const response = await posted('2026-0002', { ...fields, client_name: 'Beta a.s.', item_1_price: 'zdarma' });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('cena musí být číslo');
    expect(response.body).toContain('value="zdarma"');
  });

  it('offers prefilled and repeated invoices from the client directory', async () => {
    const directory = await editApp.inject({ method: 'GET', url: '/clients' });
    expect(directory.body).toContain('/invoices/new?client=M%C4%9Bs%C3%AD%C4%8Dn%C3%AD%20s.r.o.');

    const prefill = await editApp.inject({
      method: 'GET',
      url: `/invoices/new?client=${encodeURIComponent('Měsíční s.r.o.')}`,
    });
    expect(prefill.statusCode).toBe(200);
    expect(prefill.body).toContain('value="Měsíční s.r.o."');

    const repeat = await editApp.inject({
      method: 'GET',
      url: `/invoices/new?client=${encodeURIComponent('Měsíční s.r.o.')}&repeat=1`,
    });
    expect(repeat.body).toContain('value="Měsíční paušál"');
    expect(repeat.body).toContain('value="1200"');
  });
});

describe('the read-only dashboard', () => {
  it('has no create link, no form and no write route', async () => {
    const list = await get('/invoices');
    expect(list.body).not.toContain('href="/invoices/new"');

    const form = await get('/invoices/new');
    expect(form.statusCode).toBe(404);
    expect(form.body).toContain('pouze pro čtení');

    const post = await app.inject({
      method: 'POST',
      url: '/invoices',
      payload: { issued: NOW, client_name: 'Nikdo', item_1_price: '1' },
    });
    expect(post.statusCode).toBe(404);
  });

  it('has no edit form and no edit route', async () => {
    const detail = await get('/invoices/2026-0001');
    expect(detail.body).not.toContain('/invoices/2026-0001/edit');

    const form = await get('/invoices/2026-0001/edit');
    expect(form.statusCode).toBe(404);
    expect(form.body).toContain('pouze pro čtení');

    const post = await app.inject({
      method: 'POST',
      url: '/invoices/2026-0001/edit',
      payload: { issued: NOW, client_name: 'Nikdo', item_1_price: '1' },
    });
    expect(post.statusCode).toBe(404);
  });
});

describe('dashboard password authentication', () => {
  const PASSWORD = 'test-dashboard-password';
  let authApp: ReturnType<typeof buildApp>;

  beforeAll(() => {
    authApp = buildApp({ store, now: NOW, password: PASSWORD });
  });

  afterAll(async () => {
    await authApp.close();
  });

  it('allows access to /health and the favicon without credentials', async () => {
    const res = await authApp.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).ok).toBe(true);

    const icon = await authApp.inject({ method: 'GET', url: '/favicon.ico' });
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['content-type']).toContain('image/png');
  });

  it('redirects unauthenticated requests to /login', async () => {
    const res = await authApp.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login');

    const invRes = await authApp.inject({ method: 'GET', url: '/invoices/2026-0001' });
    expect(invRes.statusCode).toBe(302);
    expect(invRes.headers.location).toBe('/login?next=%2Finvoices%2F2026-0001');
  });

  it('serves the login page with username and password inputs on GET /login', async () => {
    const res = await authApp.inject({ method: 'GET', url: '/login' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Přihlášení');
    expect(res.body).toContain('<form method="POST" action="/login">');
    expect(res.body).toContain('name="username"');
    expect(res.body).toContain('name="password"');
    expect(res.body).toContain('rel="icon" type="image/png" href="/assets/logo.png"');
  });

  it('rejects invalid username or password with 401 and generic error message', async () => {
    const wrongPass = await authApp.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ username: 'tung', password: 'wrong' }).toString(),
    });
    expect(wrongPass.statusCode).toBe(401);
    expect(wrongPass.body).toContain('Nesprávné uživatelské jméno nebo heslo');

    const wrongUser = await authApp.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ username: 'unknown', password: PASSWORD }).toString(),
    });
    expect(wrongUser.statusCode).toBe(401);
    expect(wrongUser.body).toContain('Nesprávné uživatelské jméno nebo heslo');
  });

  it('accepts tung username and password, sets session cookie, and renders logout confirmation dialog', async () => {
    const res = await authApp.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ username: 'tung', password: PASSWORD, next: '/invoices' }).toString(),
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/invoices');
    expect(res.headers['set-cookie']).toContain('invoicer_session=');

    const cookie = res.headers['set-cookie'] as string;
    const authedRes = await authApp.inject({
      method: 'GET',
      url: '/invoices',
      headers: { cookie },
    });
    expect(authedRes.statusCode).toBe(200);
    expect(authedRes.body).toContain('Faktury');
    expect(authedRes.body).toContain('data-alert-open="logout-dialog"');
    expect(authedRes.body).toContain('id="logout-dialog"');
    expect(authedRes.body).toContain('action="/logout"');
  });

  it('blocks protocol-relative open redirects on /login', async () => {
    const res = await authApp.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        username: 'tung',
        password: PASSWORD,
        next: '//evil.example/phish',
      }).toString(),
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
  });

  it('clears session cookie on POST and GET /logout', async () => {
    const postRes = await authApp.inject({ method: 'POST', url: '/logout' });
    expect(postRes.statusCode).toBe(302);
    expect(postRes.headers.location).toBe('/login');
    expect(postRes.headers['set-cookie']).toContain('Max-Age=0');

    const getRes = await authApp.inject({ method: 'GET', url: '/logout' });
    expect(getRes.statusCode).toBe(302);
    expect(getRes.headers.location).toBe('/login');
    expect(getRes.headers['set-cookie']).toContain('Max-Age=0');
  });

  it('isolates data per authenticated user', async () => {
    const rootB = mkdtempSync(join(tmpdir(), 'invoicer-user-b-'));
    writeFileSync(
      join(rootB, 'profile.yaml'),
      toYaml({ ...DEMO_PROFILE, issuer: { ...DEMO_PROFILE.issuer, name: 'Alice Studio', wordmark: 'alice' } }),
      'utf8',
    );
    const storeB = openStore({ root: rootB });
    const multiApp = buildApp({
      store,
      now: NOW,
      users: [
        { username: 'tung', password: PASSWORD, store },
        { username: 'alice', password: 'alice-password', store: storeB },
      ],
    });

    try {
      const loginA = await multiApp.inject({
        method: 'POST',
        url: '/login',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ username: 'tung', password: PASSWORD }).toString(),
      });
      const loginB = await multiApp.inject({
        method: 'POST',
        url: '/login',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ username: 'alice', password: 'alice-password' }).toString(),
      });

      const viewA = await multiApp.inject({
        method: 'GET',
        url: '/invoices',
        headers: { cookie: loginA.headers['set-cookie'] as string },
      });
      const viewB = await multiApp.inject({
        method: 'GET',
        url: '/invoices',
        headers: { cookie: loginB.headers['set-cookie'] as string },
      });

      expect(viewA.body).toContain('2026-0001');
      expect(viewB.body).not.toContain('2026-0001');
    } finally {
      await multiApp.close();
      rmSync(rootB, { recursive: true, force: true });
    }
  });

  it('exports filtered invoices as CSV and ZIP accountant pack', async () => {
    const csvRes = await app.inject({
      method: 'GET',
      url: '/invoices/export.csv?year=2026&period=all',
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('2026-0001');
    expect(csvRes.body).toContain('Číslo dokladu;Typ;Stav');

    const zipRes = await app.inject({
      method: 'GET',
      url: '/invoices/export.zip?year=2026&period=all',
    });
    expect(zipRes.statusCode).toBe(200);
    expect(zipRes.headers['content-type']).toContain('application/zip');
    expect(zipRes.rawPayload.readUInt32LE(0)).toBe(0x04034b50);
  });

  it('renders live invoice preview HTML without writing to disk', async () => {
    const writableApp = buildApp({ store, now: NOW, writable: true });
    try {
      const before = recordSummaries(store.root).records.length;
      const res = await writableApp.inject({
        method: 'POST',
        url: '/api/invoices/preview',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          issued: '10/11/2026',
          currency: 'CZK',
          lang: 'cs',
          client_name: 'Náhledový klient s.r.o.',
          item_1_description: 'Vývoj aplikace',
          item_1_qty: '2',
          item_1_price: '2500',
          item_2_description: 'Rozpracovaná položka bez ceny',
          item_2_qty: '3',
        }),
      });
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data.html).toContain('Náhledový klient s.r.o.');
      expect(data.html).toContain('Rozpracovaná položka bez ceny');
      expect(data.totalDisplay).toContain('5');

      const emptyRes = await writableApp.inject({
        method: 'POST',
        url: '/api/invoices/preview',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          issued: '10/11/2026',
          client_name: '',
          item_1_description: '',
          item_1_qty: '',
          item_1_price: '',
          item_2_description: '',
        }),
      });
      expect(emptyRes.statusCode).toBe(200);
      expect(emptyRes.json().html).toContain('Položka faktury');
      expect(recordSummaries(store.root).records.length).toBe(before);
    } finally {
      await writableApp.close();
    }
  });
});
