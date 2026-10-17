/**
 * End-to-end over the real wire: the test speaks MCP to a child process running
 * `src/cli/mcp.ts`, so the tool schemas, the transport and the handlers are all
 * exercised exactly as a chat client would exercise them.
 */

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify as toYaml } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import type { DraftResult } from './tools';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TIMEOUT = 60_000;

let client: Client;
let dataRoot: string;

function textOf(result: CallToolResult): string {
  return result.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n');
}

async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  // callTool can also return a task handle; these tools never create tasks
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

async function callOk<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const result = await call(name, args);
  if (result.isError) throw new Error(`${name} failed: ${textOf(result)}`);
  return result.structuredContent as T;
}

const DRAFT = {
  issued: '2026-06-12',
  client: DEMO_INVOICE.client,
  items: DEMO_INVOICE.items,
};

beforeAll(async () => {
  dataRoot = mkdtempSync(join(tmpdir(), 'invoicer-mcp-'));
  writeFileSync(join(dataRoot, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/cli/mcp.ts'],
    cwd: APP_ROOT,
    env: { ...process.env, INVOICER_DATA: dataRoot } as Record<string, string>,
  });
  client = new Client({ name: 'invoicer-test', version: '0.0.0' });
  await client.connect(transport);
}, TIMEOUT);

afterAll(async () => {
  await client?.close();
});

describe('the mcp server', () => {
  it(
    'advertises exactly six tools with descriptions',
    async () => {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([
        'draft_invoice',
        'export_isdoc',
        'list_invoices',
        'record_payment',
        'render_invoice',
        'update_status',
      ]);
      for (const tool of tools) {
        expect(tool.description ?? '', tool.name).not.toBe('');
        expect(tool.inputSchema, tool.name).toBeTruthy();
        expect(tool.outputSchema, tool.name).toBeTruthy();
      }
    },
    TIMEOUT,
  );

  it(
    'previews without touching the data repo',
    async () => {
      const preview = await callOk<DraftResult>('draft_invoice', { ...DRAFT, write: false });
      expect(preview.written).toBe(false);
      expect(preview.number).toBe('2026-0001');
      expect(preview.numberAssigned).toBe(true);
      expect(preview.sheet).toContain('[ Faktura ]');
      expect(preview.sheet.split('\n')).toHaveLength(72);
      expect(existsSync(preview.path)).toBe(false);
    },
    TIMEOUT,
  );

  it(
    'writes a real record and returns the rendered sheet',
    async () => {
      const result = await call('draft_invoice', { ...DRAFT });
      const draft = result.structuredContent as unknown as DraftResult;
      expect(draft.written).toBe(true);
      expect(draft.path).toBe(join(dataRoot, '2026', '2026-0001 - Acme s.r.o..md'));
      expect(existsSync(draft.path)).toBe(true);

      const stored = readFileSync(draft.path, 'utf8');
      expect(stored).toContain('number: 2026-0001');
      expect(stored).toContain('variable_symbol: "20260001"');
      expect(stored).toContain('total_due: "56800.00"');
      expect(stored).toContain('[ Faktura ]');

      // the text block shows the same sheet the record stores
      expect(textOf(result)).toContain('[ Faktura ]');
      expect(textOf(result)).toContain('uloženo');
    },
    TIMEOUT,
  );

  it(
    'assigns the next free number on the second draft',
    async () => {
      const draft = await callOk<DraftResult>('draft_invoice', { ...DRAFT });
      expect(draft.number).toBe('2026-0002');
      expect(draft.numberAssigned).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'renders a print-ready PDF from the stored record',
    async () => {
      const rendered = await callOk<{
        pdfPath: string;
        pages: number;
        problems: string[];
        drifted: boolean;
        bytes: number;
      }>('render_invoice', { number: '2026-0001' });

      expect(rendered.problems).toEqual([]);
      expect(rendered.drifted).toBe(false);
      expect(rendered.pages).toBe(1);
      expect(existsSync(rendered.pdfPath)).toBe(true);
      expect(rendered.pdfPath).toBe(join(dataRoot, '2026', '2026-0001 - Acme s.r.o..pdf'));
      expect(readFileSync(rendered.pdfPath).subarray(0, 5).toString()).toBe('%PDF-');
      expect(rendered.bytes).toBeGreaterThan(10_000);
    },
    TIMEOUT,
  );

  it(
    'exports the same record as ISDOC',
    async () => {
      const exported = await callOk<{
        isdocPath: string;
        documentType: number;
        uuid: string;
        bytes: number;
        drifted: boolean;
        problems: string[];
        xml?: string;
      }>('export_isdoc', { number: '2026-0001', inline: true });

      expect(exported.problems).toEqual([]);
      expect(exported.drifted).toBe(false);
      expect(exported.documentType).toBe(1);
      expect(exported.isdocPath).toBe(join(dataRoot, '2026', '2026-0001 - Acme s.r.o..isdoc'));
      expect(existsSync(exported.isdocPath)).toBe(true);

      const xml = readFileSync(exported.isdocPath, 'utf8');
      expect(xml).toContain('http://isdoc.cz/namespace/2013');
      expect(xml).toContain('<ID>2026-0001</ID>');
      expect(xml).toContain('<PayableAmount>56800.00</PayableAmount>');
      // the inline copy is the document that was written, and names the same id
      expect(exported.xml).toBe(xml);
      expect(xml).toContain(`<UUID>${exported.uuid}</UUID>`);
    },
    TIMEOUT,
  );

  it(
    'reports the totals for the monthly overview',
    async () => {
      const list = await callOk<{ count: number; totals: Record<string, string>; invoices: unknown[] }>(
        'list_invoices',
        {},
      );
      expect(list.count).toBe(2);
      expect(list.invoices).toHaveLength(2);
      expect(Object.keys(list.totals)).toEqual(['CZK']);
      expect(list.totals.CZK).toMatch(/113/);
    },
    TIMEOUT,
  );

  it(
    'fails helpfully on an unknown number',
    async () => {
      const result = await call('render_invoice', { number: '2026-9999' });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/no invoice numbered 2026-9999/);
      expect(textOf(result)).toMatch(/2026-0001/);
    },
    TIMEOUT,
  );

  it(
    'moves an invoice through its lifecycle without changing the sheet',
    async () => {
      const before = readFileSync(join(dataRoot, '2026', '2026-0002 - Acme s.r.o..md'), 'utf8');
      const updated = await callOk<{
        status: string;
        previous: string;
        changed: string[];
        sheet: string;
      }>('update_status', { number: '2026-0002', status: 'sent' });

      expect(updated.previous).toBe('draft');
      expect(updated.status).toBe('sent');
      expect(updated.changed).toEqual(['stav draft → sent']);
      expect(updated.sheet).toContain('[ Faktura ]');

      const after = readFileSync(join(dataRoot, '2026', '2026-0002 - Acme s.r.o..md'), 'utf8');
      expect(after).toContain('status: sent');
      // the sheet is generated, so the body is byte-identical across the change
      const bodyOf = (text: string): string => text.slice(text.indexOf('```'));
      expect(bodyOf(after)).toBe(bodyOf(before));
    },
    TIMEOUT,
  );

  it(
    'records a payment and shows it in the overview',
    async () => {
      const paid = await callOk<{
        status: string;
        paid: { date: string; amount: string; method: string | null };
      }>('record_payment', { number: '2026-0002', date: '2026-06-30', method: 'bank transfer' });

      expect(paid.status).toBe('paid');
      expect(paid.paid).toEqual({ date: '2026-06-30', amount: '56800.00', method: 'bank transfer' });

      const settled = await callOk<{ count: number; invoices: { number: string; status: string }[] }>(
        'list_invoices',
        { status: 'paid' },
      );
      expect(settled.count).toBe(1);
      expect(settled.invoices).toHaveLength(1);
      expect(settled.invoices[0]).toMatchObject({ number: '2026-0002', status: 'paid' });
    },
    TIMEOUT,
  );
});
