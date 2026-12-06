/**
 * PDF rendering: HTML in, print-ready A4 out, via headless Chrome.
 *
 * `render_invoice` renders from the canonical object rather than going through
 * a generic markdown-to-PDF tool, so the PDF cannot disagree with the record.
 * The result is verified (page count and MediaBox) before it is handed back.
 */

import { chromium, type Browser, type LaunchOptions } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import type { Profile } from '../core/profile';
import type { Invoice } from '../core/schema';
import { metrics } from '../layout/metrics';
import { renderPages } from '../layout/sheet';
import { fileBaseName } from './markdown';
import { toSheetModel } from './model';
import { sheetHtml } from './html';

/** A4 in PostScript points: 210 x 297 mm. */
export const A4_PT = { width: 595.2755905511812, height: 841.8897637795277 } as const;

export interface PdfOptions {
  /** explicit browser binary; otherwise Chrome, then any Playwright browser */
  chromePath?: string;
  timeoutMs?: number;
}

export interface PdfResult {
  bytes: Uint8Array;
  pageCount: number;
  widthPt: number;
  heightPt: number;
  /** embedded font names found in the PDF, for verification */
  fontNames: string[];
}

export interface PdfIssue {
  message: string;
}

/**
 * Extra Chromium flags.
 *
 * In a container the process is usually root, where the Chromium sandbox cannot
 * work, so `--no-sandbox` is added automatically; `INVOICER_CHROME_ARGS` covers
 * anything else a given host needs (a small `/dev/shm`, for instance).
 */
export function chromeArgs(env: NodeJS.ProcessEnv = process.env, uid = process.getuid?.()): string[] {
  const args = (env.INVOICER_CHROME_ARGS ?? '').split(/\s+/).filter(Boolean);
  if (uid === 0 && !args.includes('--no-sandbox')) args.push('--no-sandbox');
  return args;
}

async function launchBrowser(opts: PdfOptions): Promise<Browser> {
  const explicit = opts.chromePath ?? process.env.INVOICER_CHROME_PATH;
  const args = chromeArgs();
  const candidates: LaunchOptions[] = [];
  if (explicit) candidates.push({ executablePath: explicit });
  candidates.push({ channel: 'chrome' });
  candidates.push({});

  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      return await chromium.launch({ ...candidate, headless: true, args });
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `could not launch a browser for PDF rendering. Set INVOICER_CHROME_PATH. Last error: ${String(lastError)}`,
  );
}

/** Extract every base-14/subset font name the PDF declares. */
function fontNamesOf(bytes: Uint8Array): string[] {
  const text = Buffer.from(bytes).toString('latin1');
  const names = new Set<string>();
  for (const match of text.matchAll(/\/BaseFont\s*\/([A-Za-z0-9+\-,_]+)/g)) names.add(match[1]);
  return [...names].sort();
}

let sharedBrowser: Promise<Browser> | null = null;
let sharedKey = '';
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const BROWSER_IDLE_MS = 30_000;

function scheduleBrowserClose(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    const pending = sharedBrowser;
    sharedBrowser = null;
    if (pending) {
      pending.then((b) => b.close().catch(() => {})).catch(() => {});
    }
  }, BROWSER_IDLE_MS);
  idleTimer.unref();
}

async function acquireBrowser(opts: PdfOptions): Promise<Browser> {
  const key = opts.chromePath ?? process.env.INVOICER_CHROME_PATH ?? '';
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (sharedBrowser && sharedKey === key) {
    try {
      const browser = await sharedBrowser;
      if (browser.isConnected()) return browser;
    } catch {
      // relaunch below
    }
  } else if (sharedBrowser) {
    const old = sharedBrowser;
    sharedBrowser = null;
    old.then((b) => b.close().catch(() => {})).catch(() => {});
  }
  sharedKey = key;
  sharedBrowser = launchBrowser(opts).catch((err) => {
    sharedBrowser = null;
    throw err;
  });
  return sharedBrowser;
}

export async function htmlToPdf(html: string, opts: PdfOptions = {}): Promise<PdfResult> {
  const browser = await acquireBrowser(opts);
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(opts.timeoutMs ?? 30_000);
    await page.setContent(html, { waitUntil: 'load' });
    // the embedded font must be parsed before layout is frozen into a PDF
    // (string form: this module is typed against node, not the DOM)
    await page.evaluate('document.fonts.ready');
    const buffer = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      scale: 1,
    });

    const bytes = new Uint8Array(buffer);
    const doc = await PDFDocument.load(bytes);
    const { width, height } = doc.getPage(0).getSize();
    return {
      bytes,
      pageCount: doc.getPageCount(),
      widthPt: width,
      heightPt: height,
      fontNames: fontNamesOf(bytes),
    };
  } finally {
    await page.close().catch(() => {});
    scheduleBrowserClose();
  }
}

export interface InvoicePdfOptions extends PdfOptions {
  /** also return the HTML that produced the PDF, for debugging */
  includeHtml?: boolean;
}

export interface InvoicePdfResult extends PdfResult {
  html?: string;
  fileBaseName: string;
}

export async function invoicePdf(
  invoice: Invoice,
  profile: Profile,
  opts: InvoicePdfOptions = {},
): Promise<InvoicePdfResult> {
  const m = metrics({
    W: profile.print.cols,
    H: profile.print.rows,
    pad: profile.print.pad,
    textWrap: profile.print.text_wrap,
  });
  const model = toSheetModel(invoice, profile, m);
  const pages = renderPages(model, m);
  const html = sheetHtml(pages, m, {
    print: profile.print,
    lang: invoice.lang,
    docTitle: invoice.number,
    issuerName: profile.issuer.name || profile.issuer.legal_name,
    ...(model.logo ? { logo: model.logo } : {}),
    ...(model.qrPayment ? { qrPayment: model.qrPayment } : {}),
    paymentHeader: model.payment.header,
  });
  const result = await htmlToPdf(html, opts);
  return {
    ...result,
    ...(opts.includeHtml ? { html } : {}),
    fileBaseName: fileBaseName(invoice),
  };
}

/** Guard the print contract: exactly A4, exactly the expected page count. */
export function checkPdf(result: PdfResult, expectedPages?: number): PdfIssue[] {
  const issues: PdfIssue[] = [];
  const tolerance = 0.5;
  if (Math.abs(result.widthPt - A4_PT.width) > tolerance) {
    issues.push({ message: `page width is ${result.widthPt}pt, expected ${A4_PT.width}pt (A4)` });
  }
  if (Math.abs(result.heightPt - A4_PT.height) > tolerance) {
    issues.push({ message: `page height is ${result.heightPt}pt, expected ${A4_PT.height}pt (A4)` });
  }
  if (expectedPages !== undefined && result.pageCount !== expectedPages) {
    issues.push({ message: `pdf has ${result.pageCount} page(s), expected ${expectedPages}` });
  }
  if (result.fontNames.length === 0) {
    issues.push({ message: 'the pdf embeds no fonts; the grid would reflow on another machine' });
  }
  return issues;
}
