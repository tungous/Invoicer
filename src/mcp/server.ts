/**
 * The MCP server: a chat turn becomes a real record, then a print-ready PDF, then
 * the ISDOC an accountant reads.
 *
 * Six tools, deliberately small:
 *
 *   draft_invoice    writes the structured record and returns the rendered sheet
 *   render_invoice   renders the PDF from that record and verifies both
 *   export_isdoc     writes the Czech e-invoice form of the same record
 *   list_invoices    the raw material for the monthly overview
 *   update_status    moves an invoice through its lifecycle
 *   record_payment   marks one paid, with the details of the payment
 *
 * Nothing is written to stdout except the protocol: stdout is the wire. Any
 * diagnostics go to stderr.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { draftText, isdocText, listText, renderText, statusText } from '../invoice/report';
import { openStore, type OpenStoreOptions } from '../invoice/store';
import {
  DraftInputSchema,
  DraftOutputSchema,
  ExportIsdocInputSchema,
  ExportIsdocOutputSchema,
  ListInputSchema,
  ListOutputSchema,
  RecordPaymentInputSchema,
  RenderInputSchema,
  RenderOutputSchema,
  StatusOutputSchema,
  UpdateStatusInputSchema,
  draftInvoice,
  exportIsdoc,
  listInvoices,
  recordPaymentAsPaid,
  renderInvoice,
  updateStatus,
} from './tools';

export const SERVER_INFO = { name: 'invoicer', version: '0.3.0' } as const;

function result(text: string, structured: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text }],
    structuredContent: structured,
  };
}

export interface CreateServerOptions extends OpenStoreOptions {
  /** suppress the startup line on stderr */
  quiet?: boolean;
}

export function createServer(opts: CreateServerOptions = {}): McpServer {
  const store = openStore(opts);
  if (!opts.quiet) {
    process.stderr.write(
      `invoicer: data ${store.root}\ninvoicer: profile ${store.profilePath}\n`,
    );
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
    'export_isdoc',
    {
      title: 'Export an invoice as ISDOC',
      description:
        'Write the Czech national e-invoice format (ISDOC 6.0.2) beside a stored record, for an ' +
        'accountant or an accounting system. Built from the same record as the PDF, so the printed ' +
        'and the data copy cannot disagree. Set `inline: true` to get the XML in the result.',
      inputSchema: ExportIsdocInputSchema.shape,
      outputSchema: ExportIsdocOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const exported = exportIsdoc(store, args);
      return result(isdocText(exported), { ...exported });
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

  server.registerTool(
    'update_status',
    {
      title: 'Change an invoice status',
      description:
        'Move an invoice between draft, sent, paid, overdue and void, and rewrite its record in ' +
        'place. Moving away from `paid` clears the recorded payment, so a record can never claim ' +
        'to be both. Use record_payment to mark one paid.',
      inputSchema: UpdateStatusInputSchema.shape,
      outputSchema: StatusOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async (args) => {
      const updated = updateStatus(store, args);
      return result(statusText(updated), { ...updated });
    },
  );

  server.registerTool(
    'record_payment',
    {
      title: 'Record a payment',
      description:
        'Mark an invoice paid, recording when the money arrived, how much and by what method. ' +
        'The amount defaults to the invoice total. The printed sheet does not change: a document ' +
        'does not become different when it is settled.',
      inputSchema: RecordPaymentInputSchema.shape,
      outputSchema: StatusOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const recorded = recordPaymentAsPaid(store, args);
      return result(statusText(recorded), { ...recorded });
    },
  );

  return server;
}
