/**
 * The dashboard: a window on the data repo that is read-only unless it was asked
 * not to be.
 *
 * Read-only is the default, and the HTTP surface has no way around it: the routes
 * that write exist only when the process was started writable
 * (`AppOptions.writable`). That is what lets the NAS run a form while a laptop
 * runs the same code as a viewer — the difference is a flag at startup, not a
 * different build.
 *
 * The write routes call `draftInvoice` / `updateInvoice`, the same functions the
 * chat tool and the CLI use, so the next number is chosen, an existing document is
 * refused rather than overwritten and the sheet is rendered in exactly one place.
 * Viewing a PDF or an ISDOC still writes nothing, writable or not.
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parse as parseQuery } from 'node:querystring';
import { timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { isoToday, parseIsoDate } from '../core/dates';
import { dec, decToFixed, decToMinor, fromMinor } from '../core/money';
import { variableSymbol } from '../core/numbering';
import { paymentOf } from '../core/profile';
import { computeTotals } from '../core/totals';
import { isdocXml } from '../export/isdoc';
import { buildSpaydString, generateQrDataUri } from '../export/spayd';
import { clientDirectory, findClient } from '../invoice/clients';
import { dashboard as buildDashboard } from '../invoice/summary';
import {
  findDocument,
  isdocPathFor,
  nextNumberFor,
  pdfPathFor,
  recordSummaries,
  type Store,
} from '../invoice/store';
import { draftInvoice } from '../mcp/tools';
import {
  deleteInvoice,
  setInvoiceStatus,
  STATUSES,
  updateInvoice,
  type Status,
} from '../invoice/update';
import { fontFaceCss } from '../render/fonts';
import { checkParsedDocument, extractSheet, parseInvoiceDocument } from '../render/markdown';
import { invoicePdf } from '../render/pdf';
import { APP_ROOT, assetRoots, loadAsset } from '../render/logo';
import {
  buildDraft,
  clientFormValues,
  explainWriteFailure,
  formDefaults,
  formValuesFromInvoice,
  itemRowsUsed,
  normalizeDate,
  readFormBody,
  type FormValues,
} from './form';
import {
  COOKIE_NAME,
  clearSessionCookieHeader,
  createSessionToken,
  parseCookies,
  sessionCookieHeader,
  verifySessionToken,
} from './auth';
import {
  STYLE,
  clientsPage,
  dashboardPage,
  detailPage,
  formatterFor,
  listPage,
  loginPage,
  newInvoicePage,
  notFoundPage,
} from './views';

export interface AppOptions {
  store: Store;
  /** reference date for the series and the ageing; default today */
  now?: string;
  /**
   * Serve the write routes (new, edit, status, delete). Off by default: a process
   * reading the live folder on a laptop should not be one request away from
   * writing to it, and the read-only surface is what makes pointing the dashboard
   * at the books unremarkable.
   */
  writable?: boolean;
  /** master password for authentication. If empty or undefined, auth is disabled. */
  password?: string;
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const { store } = opts;
  const writable = opts.writable === true;
  const password = (opts.password ?? store.profile.auth?.password)?.trim();
  const hasAuth = Boolean(password);
  const mark = store.profile.issuer.wordmark?.trim() || 'invoicer';
  const app = Fastify({ logger: false });

  if (hasAuth) {
    app.addHook('onRequest', async (req, reply) => {
      const path = req.url.split('?')[0];
      if (
        path === '/health' ||
        path === '/login' ||
        path === '/logout' ||
        path === '/favicon.ico' ||
        path.startsWith('/assets/')
      ) {
        return;
      }
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[COOKIE_NAME];
      if (verifySessionToken(token, password!)) {
        return;
      }
      const next = req.url === '/' ? '' : `?next=${encodeURIComponent(req.url)}`;
      return reply.redirect(`/login${next}`, 302);
    });
  }

  /**
   * A form posts urlencoded, the way browsers have always done it, and Fastify
   * ships no parser for that. One line of stdlib beats a plugin here, and it is
   * the transport the create form actually uses — worth having a test for, since
   * `inject` with an object payload quietly goes in as JSON instead.
   */
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => done(null, parseQuery(String(body))),
  );

  /**
   * Writes are serialised through this chain. There is one process serving every
   * request, so a promise chain is a complete lock: two submissions cannot both
   * read the same "next free number" and then both write it.
   */
  let writing: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => T): Promise<T> => {
    const next = writing.then(work, work);
    writing = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  /**
   * The number the next write will take, for the form to show. A date the form
   * cannot make sense of falls back to today's year rather than 500ing: the form
   * is about to reject that date anyway, in words.
   */
  const nextNumber = (issued: string) => {
    let year: number;
    try {
      year = parseIsoDate(normalizeDate(issued)).y;
    } catch {
      year = parseIsoDate(isoToday()).y;
    }
    return nextNumberFor(store.root, year, store.profile.numbering.pad);
  };

  /** The form as it should open: profile defaults for everything not asked. */
  const blankForm = () => formDefaults(store.profile, opts.now ?? isoToday());

  /**
   * A create form already filled from the client directory. `repeat` copies the
   * last invoice's items and notes but not its dates: a new month means a new
   * issue date, and the form's normal due/DUZP defaults still apply.
   */
  const prefilledForm = (clientName?: string, repeat = false): FormValues => {
    const values = blankForm();
    if (!clientName) return values;

    const client = findClient(clientDirectory(store.root).clients, clientName);
    if (!client) return values;

    if (repeat) {
      try {
        const last = parseInvoiceDocument(readFileSync(client.lastPath, 'utf8'), {
          vatRegistered: store.profile.issuer.vat_registered,
        }).invoice;
        return {
          ...formValuesFromInvoice(last),
          ...clientFormValues(client),
          issued: opts.now ?? isoToday(),
          due: '',
          duzp: '',
          status: 'draft',
        };
      } catch {
        // The record is unreadable; the client's details are still useful.
      }
    }

    return { ...values, ...clientFormValues(client) };
  };

  /** A dashboard without the write routes, answering as if they did not exist. */
  const readonly = (reply: FastifyReply) =>
    reply
      .code(404)
      .type('text/plain; charset=utf-8')
      .send('tento dashboard je pouze pro čtení — spusťte ho s --writable, aby šlo zapisovat\n');

  const html = (reply: FastifyReply, body: string) =>
    reply.type('text/html; charset=utf-8').send(body);

  /** The edit form, with the record's own number already fixed. */
  const editFormPage = (number: string, values: FormValues, errors?: readonly string[]) =>
    newInvoicePage({
      mark,
      root: store.root,
      mode: 'edit',
      number,
      nextNumber: number,
      dueDays: store.profile.defaults.due_days,
      values,
      ...(errors && errors.length > 0 ? { errors } : {}),
      writable: true,
      ...(hasAuth ? { authenticated: true } : {}),
    });

  app.get('/assets/app.css', async (_req, reply) => {    reply.header('cache-control', 'public, max-age=60').type('text/css; charset=utf-8').send(STYLE);
  });

  app.get('/assets/fonts.css', async (_req, reply) => {
    reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .type('text/css; charset=utf-8')
      .send(fontFaceCss());
  });

  const logoSpec = store.profile.issuer.logo ?? 'tung-logo-256px-black.png';
  let logoBuffer: Buffer | null = null;
  let logoMime = 'image/png';
  try {
    const resolved = loadAsset(logoSpec, assetRoots(store.profile));
    logoBuffer = readFileSync(resolved.path);
    logoMime = resolved.mime;
  } catch {
    try {
      const fallback = loadAsset('tung-logo-256px-black.png', [APP_ROOT, process.cwd()]);
      logoBuffer = readFileSync(fallback.path);
      logoMime = fallback.mime;
    } catch {
      // no logo found
    }
  }

  app.get('/assets/logo.png', async (_req, reply) => {
    if (!logoBuffer) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
    return reply
      .header('cache-control', 'public, max-age=3600')
      .type(logoMime)
      .send(logoBuffer);
  });

  // Browsers ask for /favicon.ico even when a <link rel="icon"> is present.
  // Serve the same raw logo there, so the tab icon is the black original rather
  // than the inverted one the dark navigation uses.
  app.get('/favicon.ico', async (_req, reply) => {
    if (!logoBuffer) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
    return reply
      .header('cache-control', 'public, max-age=86400')
      .type(logoMime)
      .send(logoBuffer);
  });

  app.get('/health', async (_req, reply) => {
    reply.send({
      ok: true,
      root: store.root,
      profile: store.profilePath,
      invoices: recordSummaries(store.root).records.length,
    });
  });

  app.get('/login', async (req, reply) => {
    if (!hasAuth) return reply.redirect('/', 302);
    const query = req.query as Record<string, string | undefined>;
    return html(reply, loginPage({ next: query?.next }));
  });

  app.post('/login', async (req, reply) => {
    if (!hasAuth) return reply.redirect('/', 302);
    const body = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const submittedPassword = body.password ?? '';
    const nextUrl =
      body.next &&
      body.next.startsWith('/') &&
      !body.next.startsWith('//') &&
      !body.next.startsWith('/\\')
        ? body.next
        : '/';

    const a = Buffer.from(submittedPassword);
    const b = Buffer.from(password!);
    const match = a.length === b.length && timingSafeEqual(a, b);

    if (!match) {
      reply.code(401);
      return html(reply, loginPage({ error: 'Nesprávné heslo', next: body.next }));
    }

    const token = createSessionToken(password!);
    reply.header('set-cookie', sessionCookieHeader(token));
    return reply.redirect(nextUrl, 302);
  });

  app.get('/logout', async (_req, reply) => {
    reply.header('set-cookie', clearSessionCookieHeader());
    return reply.redirect('/login', 302);
  });

  app.post('/logout', async (_req, reply) => {
    reply.header('set-cookie', clearSessionCookieHeader());
    return reply.redirect('/login', 302);
  });

  app.get('/', async (_req, reply) => {
    const data = buildDashboard(store.root, opts.now ? { now: opts.now } : {});
    return html(
      reply,
      dashboardPage({
        dashboard: data,
        mark,
        root: store.root,
        ...(writable ? { writable: true } : {}),
        ...(hasAuth ? { authenticated: true } : {}),
      }),
    );
  });

  app.get('/invoices', async (req, reply) => {
    const query = req.query as { year?: string; status?: string };
    const parsedYear = query.year ? Number(query.year) : undefined;
    const year = parsedYear !== undefined && Number.isInteger(parsedYear) ? parsedYear : undefined;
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
        ...(writable ? { writable: true } : {}),
        ...(hasAuth ? { authenticated: true } : {}),
      }),
    );
  });

  app.get('/clients', async (_req, reply) => {
    const { clients, issues } = clientDirectory(store.root);
    return html(
      reply,
      clientsPage({
        clients,
        issues,
        mark,
        root: store.root,
        ...(writable ? { writable: true } : {}),
        ...(hasAuth ? { authenticated: true } : {}),
      }),
    );
  });

  /* ------------------------------------------------------------------ writing */

  app.get('/invoices/new', async (req, reply) => {
    if (!writable) return readonly(reply);
    const query = req.query as { client?: string; repeat?: string };
    const values = prefilledForm(query.client?.trim(), query.repeat === '1');
    return html(
      reply,
      newInvoicePage({
        mark,
        root: store.root,
        nextNumber: nextNumber(values.issued ?? ''),
        dueDays: store.profile.defaults.due_days,
        values,
        writable: true,
        ...(hasAuth ? { authenticated: true } : {}),
      }),
    );
  });

  app.post('/invoices', async (req, reply) => {
    if (!writable) return readonly(reply);

    const values = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const again = (errors: readonly string[]) =>
      reply.code(400).type('text/html; charset=utf-8').send(
        newInvoicePage({
          mark,
          root: store.root,
          nextNumber: nextNumber(values.issued ?? ''),
          dueDays: store.profile.defaults.due_days,
          values,
          errors,
          writable: true,
          ...(hasAuth ? { authenticated: true } : {}),
        }),
      );

    const built = buildDraft(values);
    if (!built.ok) return again(built.errors);

    try {
      const written = await serial(() => draftInvoice(store, built.input));
      return reply
        .code(303)
        .header('location', `/invoices/${encodeURIComponent(written.number)}`)
        .send();
    } catch (err) {
      // Reached the store and failed there: a number taken while the form was
      // open, or something the schema minds that the form does not.
      return again([explainWriteFailure(err)]);
    }
  });

  app.get('/invoices/:number/edit', async (req, reply) => {
    if (!writable) return readonly(reply);
    const { number } = req.params as { number: string };
    const found = findDocument(store.root, number);
    if (!found) {
      const known = recordSummaries(store.root).records.map((r) => r.number);
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(notFoundPage(number, known, mark, writable));
    }

    const { invoice } = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
      vatRegistered: store.profile.issuer.vat_registered,
    });
    return html(reply, editFormPage(invoice.number, formValuesFromInvoice(invoice)));
  });

  app.post('/invoices/:number/edit', async (req, reply) => {
    if (!writable) return readonly(reply);
    const { number } = req.params as { number: string };
    const found = findDocument(store.root, number);
    if (!found) {
      return reply.code(404).type('text/plain; charset=utf-8').send('faktura nenalezena\n');
    }

    const values = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const again = (errors: readonly string[]) =>
      reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send(editFormPage(found.number, values, errors));

    const built = buildDraft(values, itemRowsUsed(values));
    if (!built.ok) return again(built.errors);

    try {
      const updated = await serial(() => updateInvoice(store, found.number, built.input));
      return reply
        .code(303)
        .header('location', `/invoices/${encodeURIComponent(updated.number)}`)
        .send();
    } catch (err) {
      return again([explainWriteFailure(err)]);
    }
  });

  app.post('/invoices/:number/status', async (req, reply) => {
    if (!writable) return readonly(reply);
    const { number } = req.params as { number: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    const status = String(body.status ?? '').trim() as Status;
    if (!STATUSES.includes(status)) {
      return reply.code(400).send('Neplatný stav dokladu\n');
    }
    try {
      await serial(() => setInvoiceStatus(store, { number, status }));
      return reply
        .code(303)
        .header('location', `/invoices/${encodeURIComponent(number)}`)
        .send();
    } catch (err) {
      return reply.code(400).send((err as Error).message);
    }
  });

  app.post('/invoices/:number/delete', async (req, reply) => {
    if (!writable) return readonly(reply);
    const { number } = req.params as { number: string };
    try {
      await serial(() => deleteInvoice(store, number));
      return reply
        .code(303)
        .header('location', '/invoices')
        .send();
    } catch (err) {
      return reply.code(400).send((err as Error).message);
    }
  });

  app.get('/invoices/:number', async (req, reply) => {
    const { number } = req.params as { number: string };
    const found = findDocument(store.root, number);
    if (!found) {
      const known = recordSummaries(store.root).records.map((r) => r.number);
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(notFoundPage(number, known, mark, writable));
    }

    const text = readFileSync(found.path, 'utf8');
    const document = parseInvoiceDocument(text, {
      vatRegistered: store.profile.issuer.vat_registered,
    });
    const invoice = document.invoice;
    const format = formatterFor(invoice.currency);
    const totals = computeTotals(invoice.items, store.profile.defaults.decimals);
    const payment = paymentOf(invoice, store.profile);
    const vs = payment.variable_symbol ?? invoice.variable_symbol ?? variableSymbol(invoice.number);

    let qrDataUri: string | null = null;
    if (payment.iban && totals.totalDueMinor > 0n) {
      const decimals = store.profile.defaults.decimals;
      const amountStr = decToFixed(fromMinor(totals.totalDueMinor, decimals), decimals);
      const spayd = buildSpaydString({
        iban: payment.iban,
        amount: amountStr,
        currency: invoice.currency ?? store.profile.defaults.currency,
        variableSymbol: vs,
        recipientName: payment.beneficiary,
        message: `Faktura ${invoice.number}`,
      });
      qrDataUri = generateQrDataUri(spayd);
    }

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
        variableSymbol: vs,
        payment: {
          beneficiary: payment.beneficiary,
          account: payment.account ?? null,
          iban: payment.iban,
          bic: payment.bic ?? null,
          bank: payment.bank ?? null,
          variableSymbol: vs,
          qrDataUri,
        },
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
        drifted: checkParsedDocument(document, store.profile).length > 0,
        hasPdf: existsSync(pdfPathFor(found.path)),
        hasIsdoc: existsSync(isdocPathFor(found.path)),
        mark,
        path: found.path,
        fileName: basename(found.path),
        ...(writable ? { writable: true } : {}),
        ...(hasAuth ? { authenticated: true } : {}),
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
    const pathOnly = req.url.split('?')[0] ?? '';
    if (pathOnly.startsWith('/invoices/')) {
      const number = decodeURIComponent(pathOnly.split('/')[2] ?? '');
      const known = recordSummaries(store.root).records.map((r) => r.number);
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(notFoundPage(number, known, mark, writable));
    }
    return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
  });

  return app;
}
