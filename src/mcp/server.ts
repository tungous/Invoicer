/**
 * The MCP server: a chat turn becomes a real record, then a print-ready PDF.
 *
 * Three tools, deliberately small:
 *
 *   draft_invoice   writes the structured record and returns the rendered sheet
 *   render_invoice  renders the PDF from that record and verifies both
 *   list_invoices   the raw material for the monthly overview
 *
 * Nothing is written to stdout except the protocol: stdout is the wire. Any
 * diagnostics go to stderr.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { dec, decToMinor, formatMinor, localeFor } from '../core/money';
import { openStore, type OpenStoreOptions } from '../invoice/store';
import {
  DraftInputSchema,
  DraftOutputSchema,
  ListInputSchema,
  ListOutputSchema,
  RenderInputSchema,
  RenderOutputSchema,
  draftInvoice,
  listInvoices,
  renderInvoice,
  type DraftResult,
  type ListResult,
  type RenderResult,
} from './tools';

export const SERVER_INFO = { name: 'invoicer', version: '0.1.0' } as const;

function money(value: string, currency: string, lang: string): string {
  return formatMinor(decToMinor(dec(value), 2), currency, {
    locale: localeFor(lang, currency),
    decimals: 2,
  });
}

function result(text: string, structured?: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text }],
    ...(structured ? { structuredContent: structured } : {}),
  };
}

export function draftText(r: DraftResult): string {
  const what = r.type === 'invoice' ? 'Faktura' : r.type === 'proforma' ? 'Proforma' : 'Dobropis';
  return [
    `${what} ${r.number} — ${r.client}`,
    `  celkem     ${money(r.total, r.currency, r.lang)}  (bez DPH ${money(r.subtotal, r.currency, r.lang)})`,
    `  vystaveno  ${r.issued}   splatnost ${r.due}   DUZP ${r.duzp}`,
    `  VS         ${r.variable_symbol}`,
    `  ${r.written ? 'uloženo   ' : 'náhled    '} ${r.path}`,
    r.numberAssigned ? `  číslo ${r.number} bylo volné a bylo přiděleno` : '',
    '',
    r.sheet,
  ]
    .filter((line) => line !== '')
    .join('\n');
}

export function renderText(r: RenderResult): string {
  return [
    `PDF ${r.number}`,
    `  pdf    ${r.pdfPath}`,
    `  zdroj  ${r.sourcePath}`,
    `  ${r.pages} stran, ${r.widthPt.toFixed(3)} x ${r.heightPt.toFixed(3)} pt (A4), ${Math.round(r.bytes / 1024)} kB`,
    r.problems.length === 0
      ? '  kontrola  v pořádku'
      : r.problems.map((p) => `  problém   ${p}`).join('\n'),
  ].join('\n');
}

export function listText(r: ListResult): string {
  if (r.count === 0) {
    return `Zatím žádné faktury.${r.issues.length ? `\n${r.issues.length} poškozený soubor.` : ''}`;
  }
  const totals = Object.entries(r.totals)
    .map(([currency, amount]) => `${currency} ${amount}`)
    .join(', ');
  const lines = [`${r.count} faktur, ${r.years.join(', ')}`, `celkem ${totals}`, ''];
  for (const invoice of r.invoices) {
    lines.push(
      `  ${invoice.number}  ${invoice.issued}  ${invoice.client.padEnd(24).slice(0, 24)}` +
        `  ${invoice.total} ${invoice.currency}  ${invoice.status}`,
    );
  }
  for (const issue of r.issues) lines.push(`  ! ${issue.path}: ${issue.message}`);
  return lines.join('\n');
}

export interface CreateServerOptions extends OpenStoreOptions {
  /** resolved from the environment when omitted */
  quiet?: boolean;
}

export function createServer(opts: CreateServerOptions = {}): McpServer {
  const store = openStore(opts);
  if (!opts.quiet) {
    process.stderr.write(`invoicer: data ${store.root}\ninvoicer: profile ${store.profilePath}\n`);
  }
  const server = new McpServer(SERVER_INFO);

  server.registerTool(
    'draft_invoice',
    {
      title: 'Draft an invoice',
      description:
        'Write an invoice record for the Czech OSVČ issuer and return the rendered terminal sheet. ' +
        'Omitting `number` takes the next free number for the issued year. ' +
        'Set `write: false` to preview without touching the data repo. ' +
        'This writes the real structured record; render_invoice then produces the PDF.',
      inputSchema: DraftInputSchema.shape,
      outputSchema: DraftOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      const draft = draftInvoice(store, args);
      return result(draftText(draft), { ...draft });
    },
  );

  server.registerTool(
    'render_invoice',
    {
      title: 'Render an invoice to PDF',
      description:
        'Render a print-ready A4 PDF from a stored invoice record and verify it: the record must ' +
        'still match its front matter, and the PDF must be exactly A4. Returns the PDF path.',
      inputSchema: RenderInputSchema.shape,
      outputSchema: RenderOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const rendered = await renderInvoice(store, args);
      return result(renderText(rendered), { ...rendered });
    },
  );

  server.registerTool(
    'list_invoices',
    {
      title: 'List invoices',
      description:
        'List stored invoices with exact per-currency totals, for the monthly overview. ' +
        'Optionally filter by year or status.',
      inputSchema: ListInputSchema.shape,
      outputSchema: ListOutputSchema.shape,
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async (args) => {
      const list = listInvoices(store, args);
      return result(listText(list), { ...list });
    },
  );

  return server;
}
