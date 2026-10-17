/**
 * The dashboard: a read-only window on the data repo.
 *
 * Strictly read-only by design. Drafting and rendering are the MCP tools' job;
 * this process only ever reads, so it can be pointed at the live data folder on
 * the home server without any risk of it writing something the user did not ask
 * for. The one exception is deliberate: viewing a PDF renders it in memory if it
 * is not on disk yet, and writes nothing.
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { dec, decToMinor } from '../core/money';
import { computeTotals } from '../core/totals';
import { isdocXml } from '../export/isdoc';
import { dashboard as buildDashboard } from '../invoice/summary';
import {
  findDocument,
  isdocPathFor,
  pdfPathFor,
  recordSummaries,
  type Store,
} from '../invoice/store';
import { fontFaceCss } from '../render/fonts';
import { checkDocument, extractSheet, parseInvoiceDocument } from '../render/markdown';
import { invoicePdf } from '../render/pdf';
import {
  STYLE,
  dashboardPage,
  detailPage,
  formatterFor,
  listPage,
  notFoundPage,
} from './views';

export interface AppOptions {
  store: Store;
  /** reference date for the series and the ageing; default today */
  now?: string;
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const { store } = opts;
  const mark = store.profile.issuer.wordmark?.trim() || 'invoicer';
  const app = Fastify({ logger: false });

  const html = (reply: FastifyReply, body: string) =>
    reply.type('text/html; charset=utf-8').send(body);

  app.get('/assets/app.css', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=60').type('text/css; charset=utf-8').send(STYLE);
  });

  app.get('/assets/fonts.css', async (_req, reply) => {
    reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .type('text/css; charset=utf-8')
      .send(fontFaceCss());
  });

  app.get('/health', async (_req, reply) => {
    reply.send({
      ok: true,
      root: store.root,
      profile: store.profilePath,
      invoices: recordSummaries(store.root).records.length,
    });
  });

  app.get('/', async (_req, reply) => {
    const data = buildDashboard(store.root, opts.now ? { now: opts.now } : {});
    return html(reply, dashboardPage({ dashboard: data, mark, root: store.root }));
  });

  app.get('/invoices', async (req, reply) => {
    const query = req.query as { year?: string; status?: string };
    const year = query.year ? Number(query.year) : undefined;
    const status = query.status;
    const { records, issues } = recordSummaries(store.root);
    const filtered = records
      .filter(
        (r) =>
          (year === undefined || r.year === year) && (status === undefined || r.status === status),
      )
      .reverse();
    return html(
      reply,
      listPage({
        records: filtered,
        issues,
        mark,
        root: store.root,
        years: [...new Set(records.map((r) => r.year))].sort(),
        ...(year !== undefined ? { year } : {}),
        ...(status ? { status } : {}),
      }),
    );
  });

  app.get('/invoices/:number', async (req, reply) => {
    const { number } = req.params as { number: string };
    const found = findDocument(store.root, number);
    if (!found) {
      const known = recordSummaries(store.root).records.map((r) => r.number);
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(notFoundPage(number, known, mark));
    }

    const text = readFileSync(found.path, 'utf8');
    const document = parseInvoiceDocument(text, {
      vatRegistered: store.profile.issuer.vat_registered,
    });
    const invoice = document.invoice;
    const format = formatterFor(invoice.currency);
    const totals = computeTotals(invoice.items, store.profile.defaults.decimals);

    return html(
      reply,
      detailPage({
        number: invoice.number,
        client: invoice.client.name,
        status: invoice.status,
        type: invoice.type,
        issued: invoice.issued,
        due: invoice.due,
        duzp: invoice.duzp ?? invoice.issued,
        currency: invoice.currency,
        total: format(totals.totalDueMinor),
        variableSymbol: invoice.variable_symbol ?? '',
        paid: invoice.paid?.date
          ? {
              date: invoice.paid.date,
              amount:
                invoice.paid.amount === null || invoice.paid.amount === undefined
                  ? null
                  : format(
                      decToMinor(dec(String(invoice.paid.amount)), store.profile.defaults.decimals),
                    ),
              method: invoice.paid.method ?? null,
            }
          : null,
        items: totals.lines.map((line) => ({
          description: line.description + (line.detail ? ` — ${line.detail}` : ''),
          qty: line.qty,
          unit: line.unit ?? '',
          unitPrice: format(line.unitPriceMinor),
          total: format(line.amountMinor),
        })),
        sheet: extractSheet(document.body),
        drifted: checkDocument(text, store.profile).length > 0,
        hasPdf: existsSync(pdfPathFor(found.path)),
        hasIsdoc: existsSync(isdocPathFor(found.path)),
        mark,
        path: found.path,
        fileName: basename(found.path),
      }),
    );
  });

  app.get('/invoices/:number/sheet', async (req, reply) => {
    const { number } = req.params as { number: string };
    const found = findDocument(store.root, number);
    if (!found) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
    const document = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
      vatRegistered: store.profile.issuer.vat_registered,
    });
    return reply
      .type('text/plain; charset=utf-8')
      .send(`${extractSheet(document.body).replace(/\n+$/, '')}\n`);
  });

  app.get('/invoices/:number/pdf', async (req, reply) => {
    const { number } = req.params as { number: string };
    const found = findDocument(store.root, number);
    if (!found) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');

    const cached = pdfPathFor(found.path);
    let bytes: Buffer;
    if (existsSync(cached)) {
      bytes = readFileSync(cached);
    } else {
      const document = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
        vatRegistered: store.profile.issuer.vat_registered,
      });
      const rendered = await invoicePdf(document.invoice, store.profile);
      bytes = Buffer.from(rendered.bytes);
    }

    const name = basename(found.path).replace(/\.md$/, '.pdf');
    return reply
      .type('application/pdf')
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(bytes);
  });

  app.get('/invoices/:number/isdoc', async (req, reply) => {
    const { number } = req.params as { number: string };
    const found = findDocument(store.root, number);
    if (!found) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');

    // Like the PDF route, this writes nothing: an export that is not on disk is
    // generated in memory, so viewing one can never change the books.
    const cached = isdocPathFor(found.path);
    let xml: string;
    if (existsSync(cached)) {
      xml = readFileSync(cached, 'utf8');
    } else {
      const document = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
        vatRegistered: store.profile.issuer.vat_registered,
      });
      xml = isdocXml(document.invoice, store.profile, store.profile.defaults.decimals).xml;
    }

    const name = basename(found.path).replace(/\.md$/, '.isdoc');
    return reply
      .type('application/xml; charset=utf-8')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(xml);
  });

  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/invoices/')) {
      const number = decodeURIComponent(req.url.split('/')[2] ?? '');
      const known = recordSummaries(store.root).records.map((r) => r.number);
      return reply.code(404).type('text/html; charset=utf-8').send(notFoundPage(number, known, mark));
    }
    return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
  });

  return app;
}
