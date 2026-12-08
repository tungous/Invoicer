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

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parse as parseQuery } from 'node:querystring';
import { parse as parseYaml, stringify as toYaml } from 'yaml';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { AresLookupError, lookupAres } from '../core/ares';
import { addDays, isoToday, parseIsoDate } from '../core/dates';
import { dec, decToFixed, decToMinor, fromMinor } from '../core/money';
import { variableSymbol } from '../core/numbering';
import { parseProfile, paymentOf } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { computeTotals } from '../core/totals';
import { isdocXml } from '../export/isdoc';
import { buildAccountantPack, type ExportFilter, type ExportPeriod } from '../export/pack';
import { buildSpaydString, generateQrDataUri } from '../export/spayd';
import { clientDirectory, findClient } from '../invoice/clients';
import { buildChartSeries, dashboard as buildDashboard } from '../invoice/summary';
import {
  findDocument,
  invoiceTotals,
  isdocPathFor,
  nextNumberFor,
  pdfPathFor,
  recordSummaries,
  type Store,
} from '../invoice/store';
import { draftInvoice } from '../invoice/draft';
import { extractPdfPages, parseInvoicePdfPages } from '../invoice/pdf-import';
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
import { renderInvoicePreviewHtml, renderInvoiceTemplateHtml } from '../render/template';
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
  LoginRateLimiter,
  clearSessionCookieHeader,
  createSessionToken,
  parseCookies,
  sessionCookieHeader,
  verifyPassword,
  verifySessionToken,
} from './auth';
import {
  STYLE,
  clientsPage,
  dashboardPage,
  detailPage,
  formatterFor,
  importPage,
  listPage,
  loginPage,
  newInvoicePage,
  notFoundPage,
  settingsPage,
  setupPage,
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
  /** default username when `password` is set; defaults to 'tung'. */
  username?: string;
  /** per-user accounts (`user = their data`). Overrides `username`/`password` when non-empty. */
  users?: readonly UserAccount[];
  /** enable local first-run account setup (/setup) for standalone desktop mode */
  allowSetup?: boolean;
  /** callback to persist a newly created local user account */
  onCreateUser?: (opts: { username: string; password: string; issuerName?: string }) => UserAccount;
}

export interface UserAccount {
  username: string;
  password: string;
  store: Store;
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const { store } = opts;
  const writable = opts.writable === true;
  const usersByName = new Map<string, UserAccount>();
  if (opts.users && opts.users.length > 0) {
    for (const u of opts.users) {
      const name = u.username.trim().toLowerCase();
      if (name && u.password) {
        usersByName.set(name, { username: name, password: u.password, store: u.store });
      }
    }
  } else {
    const password = (opts.password ?? store.profile.auth?.password)?.trim();
    if (password) {
      const username = (opts.username ?? 'tung').trim().toLowerCase() || 'tung';
      usersByName.set(username, { username, password, store });
    }
  }
  const allowSetup = opts.allowSetup === true && typeof opts.onCreateUser === 'function';
  let hasAuth = usersByName.size > 0 || allowSetup;
  const app = Fastify({ logger: false, bodyLimit: 12 * 1024 * 1024 });
  const requestUsers = new WeakMap<FastifyRequest, UserAccount>();
  const loginLimiter = new LoginRateLimiter(10, 5 * 60 * 1000);

  const reqStore = (req: FastifyRequest): Store => requestUsers.get(req)?.store ?? store;
  const markOf = (s: Store): string => s.profile.issuer.wordmark?.trim() || 'invoicer';
  const authView = (req: FastifyRequest) =>
    hasAuth ? { authenticated: true as const, username: requestUsers.get(req)?.username } : {};
  const isHttps = (req: FastifyRequest): boolean =>
    req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'SAMEORIGIN');
  });

  if (hasAuth) {
    app.addHook('onRequest', async (req, reply) => {
      const path = req.url.split('?')[0];
      if (
        path === '/health' ||
        path === '/login' ||
        path === '/logout' ||
        (allowSetup && path === '/setup') ||
        path === '/favicon.ico' ||
        path.startsWith('/assets/')
      ) {
        return;
      }
      if (allowSetup && usersByName.size === 0) {
        return reply.redirect('/setup', 302);
      }
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[COOKIE_NAME];
      const authedName = verifySessionToken(token, (u) => usersByName.get(u)?.password);
      const account = authedName ? usersByName.get(authedName) : undefined;
      if (account) {
        requestUsers.set(req, account);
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
  const nextNumber = (activeStore: Store, issued: string) => {
    let year: number;
    try {
      year = parseIsoDate(normalizeDate(issued)).y;
    } catch {
      year = parseIsoDate(isoToday()).y;
    }
    return nextNumberFor(activeStore.root, year, activeStore.profile.numbering.pad);
  };

  /** The form as it should open: profile defaults for everything not asked. */
  const blankForm = (activeStore: Store) => formDefaults(activeStore.profile, opts.now ?? isoToday());

  /**
   * A create form already filled from the client directory. `repeat` copies the
   * last invoice's items and notes but not its dates: a new month means a new
   * issue date, and the form's normal due/DUZP defaults still apply.
   */
  const prefilledForm = (activeStore: Store, clientName?: string, repeat = false): FormValues => {
    const values = blankForm(activeStore);
    if (!clientName) return values;

    const client = findClient(clientDirectory(activeStore.root).clients, clientName);
    if (!client) return values;

    if (repeat) {
      try {
        const last = parseInvoiceDocument(readFileSync(client.lastPath, 'utf8'), {
          vatRegistered: activeStore.profile.issuer.vat_registered,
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

  const html = (reply: FastifyReply, body: string) => {
    if (hasAuth) reply.header('cache-control', 'no-store');
    return reply.type('text/html; charset=utf-8').send(body);
  };

  /** The edit form, with the record's own number already fixed. */
  const editFormPage = (
    req: FastifyRequest,
    activeStore: Store,
    number: string,
    values: FormValues,
    errors?: readonly string[],
  ) =>
    newInvoicePage({
      mark: markOf(activeStore),
      root: activeStore.root,
      mode: 'edit',
      number,
      nextNumber: number,
      dueDays: activeStore.profile.defaults.due_days,
      values,
      ...(errors && errors.length > 0 ? { errors } : {}),
      writable: true,
      ...authView(req),
    });

  app.get('/assets/app.css', async (_req, reply) => {    reply.header('cache-control', 'public, max-age=60').type('text/css; charset=utf-8').send(STYLE);
  });

  app.get('/assets/fonts.css', async (_req, reply) => {
    reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .type('text/css; charset=utf-8')
      .send(fontFaceCss());
  });

  let logoBuffer: Buffer | null = null;
  let logoMime = 'image/png';
  try {
    const appLogo = loadAsset('invoicer-logo.png', [APP_ROOT, process.cwd()]);
    logoBuffer = readFileSync(appLogo.path);
    logoMime = appLogo.mime;
  } catch {
    const logoSpec = store.profile.issuer.logo ?? 'tung-logo-256px-black.png';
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

  app.get('/setup', async (_req, reply) => {
    if (!allowSetup) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
    return html(reply, setupPage({ hasExistingUsers: usersByName.size > 0 }));
  });

  app.post('/setup', async (req, reply) => {
    if (!allowSetup || !opts.onCreateUser) {
      return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
    }
    const body = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const username = (body.username ?? '').trim().toLowerCase();
    const issuerName = (body.issuerName ?? '').trim();
    const password = body.password ?? '';
    const confirmPassword = body.confirmPassword ?? '';

    if (password !== confirmPassword) {
      reply.code(400);
      return html(
        reply,
        setupPage({
          error: 'Hesla se neshodují.',
          username,
          issuerName,
          hasExistingUsers: usersByName.size > 0,
        }),
      );
    }

    try {
      const account = opts.onCreateUser({ username, password, ...(issuerName ? { issuerName } : {}) });
      usersByName.set(account.username, account);
      hasAuth = true;
      const token = createSessionToken(account.username, account.password);
      reply
        .header('cache-control', 'no-store')
        .header('set-cookie', sessionCookieHeader(token, { secure: isHttps(req) }));
      return reply.redirect('/', 302);
    } catch (err) {
      reply.code(400);
      return html(
        reply,
        setupPage({
          error: (err as Error).message,
          username,
          issuerName,
          hasExistingUsers: usersByName.size > 0,
        }),
      );
    }
  });

  app.get('/login', async (req, reply) => {
    if (!hasAuth) return reply.redirect('/', 302);
    if (allowSetup && usersByName.size === 0) return reply.redirect('/setup', 302);
    const query = req.query as Record<string, string | undefined>;
    return html(reply, loginPage({ next: query?.next, allowSetup }));
  });

  app.post('/login', async (req, reply) => {
    if (!hasAuth) return reply.redirect('/', 302);
    const body = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const rawUsername = (body.username ?? '').trim();
    const submittedUsername = rawUsername.toLowerCase();
    const submittedPassword = body.password ?? '';
    const nextUrl =
      body.next &&
      body.next.startsWith('/') &&
      !body.next.startsWith('//') &&
      !body.next.startsWith('/\\') &&
      !/[\x00-\x1f]/.test(body.next)
        ? body.next
        : '/';

    const clientIp = req.ip || 'unknown';
    if (loginLimiter.isBlocked(clientIp)) {
      reply.code(429);
      return html(
        reply,
        loginPage({
          error: 'Příliš mnoho neúspěšných pokusů. Zkuste to za chvíli.',
          next: body.next,
          username: rawUsername,
          allowSetup,
        }),
      );
    }

    const account = usersByName.get(submittedUsername);
    const passwordOk = verifyPassword(submittedPassword, account?.password ?? '');
    if (!account || !passwordOk) {
      loginLimiter.recordFailure(clientIp);
      reply.code(401);
      return html(
        reply,
        loginPage({
          error: 'Nesprávné uživatelské jméno nebo heslo',
          next: body.next,
          username: rawUsername,
          allowSetup,
        }),
      );
    }

    loginLimiter.reset(clientIp);
    const token = createSessionToken(account.username, account.password);
    reply
      .header('cache-control', 'no-store')
      .header('set-cookie', sessionCookieHeader(token, { secure: isHttps(req) }));
    return reply.redirect(nextUrl, 302);
  });

  app.get('/logout', async (req, reply) => {
    reply
      .header('cache-control', 'no-store')
      .header('set-cookie', clearSessionCookieHeader({ secure: isHttps(req) }));
    return reply.redirect('/login', 302);
  });

  app.post('/logout', async (req, reply) => {
    reply
      .header('cache-control', 'no-store')
      .header('set-cookie', clearSessionCookieHeader({ secure: isHttps(req) }));
    return reply.redirect('/login', 302);
  });

  app.get('/', async (req, reply) => {
    const activeStore = reqStore(req);
    const query = req.query as { range?: string; from?: string; to?: string };
    const data = buildDashboard(activeStore.root, opts.now ? { now: opts.now } : {});
    const chartSeries = buildChartSeries(activeStore.root, {
      ...(opts.now ? { now: opts.now } : {}),
      ...(query.range ? { range: query.range } : {}),
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
    });
    return html(
      reply,
      dashboardPage({
        dashboard: data,
        chartSeries,
        mark: markOf(activeStore),
        root: activeStore.root,
        ...(writable ? { writable: true } : {}),
        ...authView(req),
      }),
    );
  });

  app.get('/invoices', async (req, reply) => {
    const activeStore = reqStore(req);
    const query = req.query as { year?: string; status?: string };
    const parsedYear = query.year ? Number(query.year) : undefined;
    const year = parsedYear !== undefined && Number.isInteger(parsedYear) ? parsedYear : undefined;
    const status = query.status;
    const { records, issues } = recordSummaries(activeStore.root);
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
        mark: markOf(activeStore),
        root: activeStore.root,
        years: [...new Set(records.map((r) => r.year))].sort(),
        ...(year !== undefined ? { year } : {}),
        ...(status ? { status } : {}),
        ...(writable ? { writable: true } : {}),
        ...authView(req),
      }),
    );
  });

  function parseExportFilter(query: Record<string, string | undefined>): ExportFilter {
    const rawPeriod = query.period;
    const period: ExportPeriod =
      rawPeriod === 'month' || rawPeriod === 'quarter' || rawPeriod === 'custom' ? rawPeriod : 'all';
    const year = query.year && /^\d{4}$/.test(query.year) ? Number(query.year) : undefined;
    const month = query.month && /^\d{1,2}$/.test(query.month) ? Number(query.month) : undefined;
    const quarter = query.quarter && /^[1-4]$/.test(query.quarter) ? Number(query.quarter) : undefined;
    const from = query.from && /^\d{4}-\d{2}-\d{2}$/.test(query.from) ? query.from : undefined;
    const to = query.to && /^\d{4}-\d{2}-\d{2}$/.test(query.to) ? query.to : undefined;
    const status = query.status && (STATUSES as readonly string[]).includes(query.status) ? query.status : undefined;
    return {
      period,
      ...(year !== undefined ? { year } : {}),
      ...(month !== undefined ? { month } : {}),
      ...(quarter !== undefined ? { quarter } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(status ? { status } : {}),
    };
  }

  app.get('/invoices/export.csv', async (req, reply) => {
    const activeStore = reqStore(req);
    const filter = parseExportFilter((req.query ?? {}) as Record<string, string | undefined>);
    const pack = await buildAccountantPack(activeStore, filter, {
      includePdf: false,
      includeIsdoc: false,
    });
    return reply
      .type('text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${pack.filenameBase}.csv`)}`)
      .send(pack.csv);
  });

  app.get('/invoices/export.zip', async (req, reply) => {
    const activeStore = reqStore(req);
    const filter = parseExportFilter((req.query ?? {}) as Record<string, string | undefined>);
    const pack = await buildAccountantPack(activeStore, filter, {
      includePdf: true,
      includeIsdoc: true,
    });
    return reply
      .type('application/zip')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${pack.filenameBase}.zip`)}`)
      .send(pack.zip);
  });

  app.get('/clients', async (req, reply) => {
    const activeStore = reqStore(req);
    const { clients, issues } = clientDirectory(activeStore.root);
    return html(
      reply,
      clientsPage({
        clients,
        issues,
        mark: markOf(activeStore),
        root: activeStore.root,
        ...(writable ? { writable: true } : {}),
        ...authView(req),
      }),
    );
  });

  app.get('/settings', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const query = req.query as { saved?: string };
    return html(
      reply,
      settingsPage({
        profile: activeStore.profile,
        mark: markOf(activeStore),
        root: activeStore.root,
        saved: query.saved === '1',
        writable: true,
        ...authView(req),
      }),
    );
  });

  app.post('/settings', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const body = readFormBody((req.body ?? {}) as Record<string, unknown>);
    try {
      const existing = parseYaml(readFileSync(activeStore.profilePath, 'utf8')) as Record<string, unknown>;
      const existingIssuer = (existing.issuer ?? {}) as Record<string, unknown>;
      const existingBank = (existing.bank ?? {}) as Record<string, unknown>;
      const existingPrint = (existing.print ?? {}) as Record<string, unknown>;

      const issuerName = (body.issuerName ?? '').trim();
      const legalName = (body.legalName ?? '').trim();
      const address = (body.issuerAddress ?? '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const template = (body.template ?? 'sheet').trim();
      const templateFile = (body.templateFile ?? '').trim();
      const templateFontFile = (body.templateFontFile ?? '').trim();
      const templateLogoFile = (body.templateLogoFile ?? '').trim();
      const templateAccent = (body.templateAccent ?? '#18181b').trim() || '#18181b';

      const nextRaw = {
        ...existing,
        issuer: {
          ...existingIssuer,
          name: issuerName || String(existingIssuer.name ?? ''),
          legal_name: legalName || issuerName || String(existingIssuer.name ?? ''),
          ico: (body.ico ?? '').trim() || undefined,
          email: (body.email ?? body.issuerEmail ?? '').trim() || undefined,
          address,
        },
        bank: {
          ...existingBank,
          beneficiary: (body.beneficiary ?? '').trim() || String(existingBank.beneficiary ?? ''),
          account: (body.account ?? '').trim() || undefined,
          iban: (body.iban ?? '').trim() || String(existingBank.iban ?? ''),
          bic: (body.bic ?? '').trim() || undefined,
        },
        print: {
          ...existingPrint,
          template,
          template_file: templateFile || null,
          template_font_file: templateFontFile || null,
          template_logo_file: templateLogoFile || null,
          template_accent: templateAccent,
          template_offset_mm: {
            top: Number(body.offsetTop ?? 44) || 0,
            right: Number(body.offsetRight ?? 16) || 0,
            bottom: Number(body.offsetBottom ?? 24) || 0,
            left: Number(body.offsetLeft ?? 16) || 0,
          },
        },
      };

      const validated = parseProfile(nextRaw);
      Object.defineProperty(validated, 'sourceDir', { value: activeStore.root, enumerable: false });
      await serial(() => {
        writeFileSync(activeStore.profilePath, toYaml(nextRaw), 'utf8');
        activeStore.profile = validated;
      });
      return reply.code(303).header('location', '/settings?saved=1').send();
    } catch (err) {
      reply.code(400);
      return html(
        reply,
        settingsPage({
          profile: activeStore.profile,
          mark: markOf(activeStore),
          root: activeStore.root,
          error: (err as Error).message,
          writable: true,
          ...authView(req),
        }),
      );
    }
  });

  app.post('/settings/template', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const payload = (req.body ?? {}) as { filename?: string; contentBase64?: string };
    const rawName = basename(String(payload.filename ?? 'template'));
    const ext = extname(rawName).toLowerCase();
    const allowed = new Set([
      '.pdf',
      '.svg',
      '.png',
      '.jpg',
      '.jpeg',
      '.webp',
      '.html',
      '.woff2',
      '.woff',
      '.ttf',
      '.otf',
    ]);
    if (!allowed.has(ext)) {
      return reply
        .code(400)
        .send({ error: 'Nepodporovaný formát. Použijte PDF, SVG, PNG, JPG, HTML nebo font (.woff2/.ttf/.otf).' });
    }
    const base = rawName.slice(0, rawName.length - ext.length).replace(/[^a-zA-Z0-9._-]+/g, '-') || 'template';
    const safeName = `${base}${ext}`;
    const bytes = Buffer.from(String(payload.contentBase64 ?? ''), 'base64');
    if (bytes.length === 0) {
      return reply.code(400).send({ error: 'Soubor je prázdný.' });
    }
    const templatesDir = join(activeStore.root, 'templates');
    mkdirSync(templatesDir, { recursive: true });
    writeFileSync(join(templatesDir, safeName), bytes);
    return reply.send({ path: `templates/${safeName}` });
  });

  /* ------------------------------------------------------------------ writing */

  app.get('/api/ares/:ico', async (req, reply) => {
    if (!writable) return readonly(reply);
    const { ico } = req.params as { ico: string };
    try {
      const subject = await lookupAres(ico);
      return reply.send(subject);
    } catch (err) {
      if (err instanceof AresLookupError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      return reply.code(502).send({ error: 'Nepodařilo se načíst údaje z ARES.' });
    }
  });

  app.get('/invoices/import', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    return html(
      reply,
      importPage({
        mark: markOf(activeStore),
        root: activeStore.root,
        defaultCurrency: activeStore.profile.defaults.currency,
        writable: true,
        ...authView(req),
      }),
    );
  });

  app.post('/api/import/parse', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const payload = (req.body ?? {}) as { filename?: string; contentBase64?: string };
    const filename = String(payload.filename ?? 'faktura.pdf').trim() || 'faktura.pdf';
    const b64 = String(payload.contentBase64 ?? '').trim();
    if (!b64) {
      return reply.code(400).send({ error: 'Soubor PDF je prázdný.' });
    }
    try {
      const bytes = Buffer.from(b64, 'base64');
      const pages = await extractPdfPages(new Uint8Array(bytes));
      const items = parseInvoicePdfPages(pages, filename, {
        ...(activeStore.profile.issuer.ico ? { issuerIco: activeStore.profile.issuer.ico } : {}),
      });
      return reply.send({ items });
    } catch (err) {
      return reply.code(400).send({
        error: `Nepodařilo se přečíst PDF (${filename}): ${(err as Error).message}`,
      });
    }
  });

  app.post('/api/import/commit', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const payload = (req.body ?? {}) as {
      items?: Array<{
        filename?: string;
        issued?: string;
        due?: string;
        originalNumber?: string;
        variableSymbol?: string;
        clientName?: string;
        clientIco?: string;
        amount?: string;
        currency?: string;
        description?: string;
        status?: string;
      }>;
    };
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (items.length === 0) {
      return reply.code(400).send({ error: 'Nejsou vybrány žádné faktury k importu.' });
    }

    const imported: Array<{ number: string; client: string; total: string }> = [];
    const errors: Array<{ index: number; filename: string; error: string }> = [];

    await serial(async () => {
      for (let index = 0; index < items.length; index++) {
        const row = items[index]!;
        const filename = String(row.filename ?? 'faktura.pdf');
        try {
          const issued = String(row.issued ?? '').trim();
          const clientName = String(row.clientName ?? '').trim();
          const amount = String(row.amount ?? '').trim().replace(/[\s\u00a0]+/g, '').replace(',', '.');
          const currency = (String(row.currency ?? activeStore.profile.defaults.currency).trim() || 'CZK').toUpperCase();
          const description = String(row.description ?? '').trim() || `Importováno z ${filename}`;
          const status = row.status === 'sent' || row.status === 'draft' || row.status === 'overdue' ? row.status : 'paid';
          const origNum = String(row.originalNumber ?? '').trim();
          const vs = String(row.variableSymbol ?? '').trim();
          const ico = String(row.clientIco ?? '').trim();
          const due = String(row.due ?? '').trim();

          const validSchemaNumber = /^\d{4}-\d{4,}[CP]?$/.test(origNum) && !findDocument(activeStore.root, origNum);
          const notes: string[] = [];
          if (origNum && !validSchemaNumber) {
            notes.push(`Importováno z PDF (původní č. ${origNum})`);
          }

          const res = draftInvoice(activeStore, {
            ...(validSchemaNumber ? { number: origNum } : {}),
            issued,
            ...(due ? { due } : {}),
            currency,
            ...(vs ? { variable_symbol: vs } : {}),
            client: {
              name: clientName,
              ...(ico ? { ico } : {}),
              address: [],
            },
            items: [
              {
                description,
                qty: '1',
                unit_price: amount,
              },
            ],
            ...(notes.length > 0 ? { notes } : {}),
            status,
            write: true,
          });
          imported.push({ number: res.number, client: clientName, total: res.total });
        } catch (err) {
          errors.push({ index, filename, error: (err as Error).message });
        }
      }
    });

    return reply.send({ imported, errors });
  });

  app.post('/api/invoices/preview', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const raw = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const previewNumber = raw._preview_number?.trim() ?? '';
    const values: FormValues = { ...raw };
    delete values._preview_number;

    const normalizedIssued = normalizeDate(values.issued ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedIssued)) {
      values.issued = isoToday();
    }
    if (!values.client_name?.trim()) {
      values.client_name = 'Název odběratele';
    }
    const usedRows = itemRowsUsed(values);
    let hasAnyItem = false;
    for (let r = 1; r <= usedRows; r++) {
      const desc = values[`item_${r}_description`]?.trim() ?? '';
      const detail = values[`item_${r}_detail`]?.trim() ?? '';
      const qty = values[`item_${r}_qty`]?.trim() ?? '';
      const unit = values[`item_${r}_unit`]?.trim() ?? '';
      const price = values[`item_${r}_price`]?.trim() ?? '';
      if (desc || detail || qty || unit || price) {
        hasAnyItem = true;
        if (!desc) values[`item_${r}_description`] = 'Položka';
        if (!qty) values[`item_${r}_qty`] = '1';
        if (!price) values[`item_${r}_price`] = '0';
      }
    }
    if (!hasAnyItem) {
      values.item_1_description = 'Položka faktury';
      values.item_1_qty = '1';
      values.item_1_price = '0';
    }

    const built = buildDraft(values);
    if (!built.ok) {
      return reply.code(400).send({ error: built.errors.join(' ') });
    }

    const input = built.input;
    const number = previewNumber || nextNumber(activeStore, input.issued);
    const due = input.due ?? addDays(input.issued, activeStore.profile.defaults.due_days);
    const duzp = input.duzp ?? input.issued;
    const lang = input.lang ?? activeStore.profile.defaults.lang;
    const currency = input.currency ?? activeStore.profile.defaults.currency;
    const type = input.type ?? 'invoice';
    const status = input.status ?? 'draft';

    try {
      const base = parseInvoice({
        number,
        type,
        status,
        lang,
        currency,
        issued: input.issued,
        due,
        duzp,
        variable_symbol: input.variable_symbol ?? variableSymbol(number),
        client: input.client,
        items: input.items,
        ...(input.payment ? { payment: input.payment } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
      });
      const invoice = parseInvoice({
        ...base,
        payment: paymentOf(base, activeStore.profile),
      });
      const totals = invoiceTotals(invoice);
      const totalDisplay = formatterFor(invoice.currency)(decToMinor(dec(totals.total), 2));
      const previewHtml = renderInvoicePreviewHtml(invoice, activeStore.profile);
      return reply.send({ html: previewHtml, totalDisplay, number: invoice.number });
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  app.get('/invoices/new', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const query = req.query as { client?: string; repeat?: string };
    const values = prefilledForm(activeStore, query.client?.trim(), query.repeat === '1');
    return html(
      reply,
      newInvoicePage({
        mark: markOf(activeStore),
        root: activeStore.root,
        nextNumber: nextNumber(activeStore, values.issued ?? ''),
        dueDays: activeStore.profile.defaults.due_days,
        values,
        writable: true,
        ...authView(req),
      }),
    );
  });

  app.post('/invoices', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);

    const values = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const again = (errors: readonly string[]) =>
      reply.code(400).type('text/html; charset=utf-8').send(
        newInvoicePage({
          mark: markOf(activeStore),
          root: activeStore.root,
          nextNumber: nextNumber(activeStore, values.issued ?? ''),
          dueDays: activeStore.profile.defaults.due_days,
          values,
          errors,
          writable: true,
          ...authView(req),
        }),
      );

    const built = buildDraft(values);
    if (!built.ok) return again(built.errors);

    try {
      const written = await serial(() => draftInvoice(activeStore, built.input));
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
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    const found = findDocument(activeStore.root, number);
    if (!found) {
      const known = recordSummaries(activeStore.root).records.map((r) => r.number);
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(notFoundPage(number, known, markOf(activeStore), writable));
    }

    const { invoice } = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
      vatRegistered: activeStore.profile.issuer.vat_registered,
    });
    return html(reply, editFormPage(req, activeStore, invoice.number, formValuesFromInvoice(invoice)));
  });

  app.post('/invoices/:number/edit', async (req, reply) => {
    if (!writable) return readonly(reply);
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    const found = findDocument(activeStore.root, number);
    if (!found) {
      return reply.code(404).type('text/plain; charset=utf-8').send('faktura nenalezena\n');
    }

    const values = readFormBody((req.body ?? {}) as Record<string, unknown>);
    const again = (errors: readonly string[]) =>
      reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send(editFormPage(req, activeStore, found.number, values, errors));

    const built = buildDraft(values, itemRowsUsed(values));
    if (!built.ok) return again(built.errors);

    try {
      const updated = await serial(() => updateInvoice(activeStore, found.number, built.input));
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
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    const status = String(body.status ?? '').trim() as Status;
    if (!STATUSES.includes(status)) {
      return reply.code(400).send('Neplatný stav dokladu\n');
    }
    try {
      await serial(() => setInvoiceStatus(activeStore, { number, status }));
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
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    try {
      await serial(() => deleteInvoice(activeStore, number));
      return reply
        .code(303)
        .header('location', '/invoices')
        .send();
    } catch (err) {
      return reply.code(400).send((err as Error).message);
    }
  });

  app.get('/invoices/:number', async (req, reply) => {
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    const found = findDocument(activeStore.root, number);
    if (!found) {
      const known = recordSummaries(activeStore.root).records.map((r) => r.number);
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(notFoundPage(number, known, markOf(activeStore), writable));
    }

    const text = readFileSync(found.path, 'utf8');
    const document = parseInvoiceDocument(text, {
      vatRegistered: activeStore.profile.issuer.vat_registered,
    });
    const invoice = document.invoice;
    const format = formatterFor(invoice.currency);
    const totals = computeTotals(invoice.items, activeStore.profile.defaults.decimals);
    const payment = paymentOf(invoice, activeStore.profile);
    const vs = payment.variable_symbol ?? invoice.variable_symbol ?? variableSymbol(invoice.number);

    let qrDataUri: string | null = null;
    if (payment.iban && totals.totalDueMinor > 0n) {
      const decimals = activeStore.profile.defaults.decimals;
      const amountStr = decToFixed(fromMinor(totals.totalDueMinor, decimals), decimals);
      const spayd = buildSpaydString({
        iban: payment.iban,
        amount: amountStr,
        currency: invoice.currency ?? activeStore.profile.defaults.currency,
        variableSymbol: vs,
        recipientName: payment.beneficiary,
        message: `Faktura ${invoice.number}`,
      });
      qrDataUri = generateQrDataUri(spayd);
    }

    const previewHtml = renderInvoiceTemplateHtml(invoice, activeStore.profile);
    const previewPdfUrl =
      !previewHtml && activeStore.profile.print.template === 'illustrator'
        ? `/invoices/${encodeURIComponent(invoice.number)}/pdf`
        : undefined;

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
                      decToMinor(dec(String(invoice.paid.amount)), activeStore.profile.defaults.decimals),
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
        ...(previewHtml ? { previewHtml } : {}),
        ...(previewPdfUrl ? { previewPdfUrl } : {}),
        drifted: checkParsedDocument(document, activeStore.profile).length > 0,
        hasPdf: existsSync(pdfPathFor(found.path)),
        hasIsdoc: existsSync(isdocPathFor(found.path)),
        mark: markOf(activeStore),
        path: found.path,
        fileName: basename(found.path),
        ...(writable ? { writable: true } : {}),
        ...authView(req),
      }),
    );
  });

  app.get('/invoices/:number/sheet', async (req, reply) => {
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    const found = findDocument(activeStore.root, number);
    if (!found) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
    const document = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
      vatRegistered: activeStore.profile.issuer.vat_registered,
    });
    return reply
      .type('text/plain; charset=utf-8')
      .send(`${extractSheet(document.body).replace(/\n+$/, '')}\n`);
  });

  app.get('/invoices/:number/pdf', async (req, reply) => {
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    const found = findDocument(activeStore.root, number);
    if (!found) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');

    const cached = pdfPathFor(found.path);
    let bytes: Buffer;
    if (existsSync(cached)) {
      bytes = readFileSync(cached);
    } else {
      const document = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
        vatRegistered: activeStore.profile.issuer.vat_registered,
      });
      const rendered = await invoicePdf(document.invoice, activeStore.profile);
      bytes = Buffer.from(rendered.bytes);
    }

    const name = basename(found.path).replace(/\.md$/, '.pdf');
    return reply
      .type('application/pdf')
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(bytes);
  });

  app.get('/invoices/:number/isdoc', async (req, reply) => {
    const activeStore = reqStore(req);
    const { number } = req.params as { number: string };
    const found = findDocument(activeStore.root, number);
    if (!found) return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');

    // Like the PDF route, this writes nothing: an export that is not on disk is
    // generated in memory, so viewing one can never change the books.
    const cached = isdocPathFor(found.path);
    let xml: string;
    if (existsSync(cached)) {
      xml = readFileSync(cached, 'utf8');
    } else {
      const document = parseInvoiceDocument(readFileSync(found.path, 'utf8'), {
        vatRegistered: activeStore.profile.issuer.vat_registered,
      });
      xml = isdocXml(document.invoice, activeStore.profile, activeStore.profile.defaults.decimals).xml;
    }

    const name = basename(found.path).replace(/\.md$/, '.isdoc');
    return reply
      .type('application/xml; charset=utf-8')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(xml);
  });

  app.setNotFoundHandler(async (req, reply) => {
    const activeStore = reqStore(req);
    const pathOnly = req.url.split('?')[0] ?? '';
    if (pathOnly.startsWith('/invoices/')) {
      const number = decodeURIComponent(pathOnly.split('/')[2] ?? '');
      const known = recordSummaries(activeStore.root).records.map((r) => r.number);
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(notFoundPage(number, known, markOf(activeStore), writable));
    }
    return reply.code(404).type('text/plain; charset=utf-8').send('not found\n');
  });

  return app;
}
