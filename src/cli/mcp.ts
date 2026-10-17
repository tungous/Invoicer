#!/usr/bin/env tsx
/**
 * `npm run mcp [-- --data DIR] [--profile PATH]` — the stdio MCP server.
 *
 * stdout is the protocol and nothing else may touch it, so every diagnostic
 * goes to stderr.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from '../mcp/server';

function flag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (!value) throw new Error(`${name} needs a value`);
  return value;
}

const args = process.argv.slice(2);
const root = flag(args, '--data') ?? process.env.INVOICER_DATA;
const profilePath = flag(args, '--profile') ?? process.env.INVOICER_PROFILE;

const server = createServer({
  ...(root ? { root } : {}),
  ...(profilePath ? { profilePath } : {}),
});

await server.connect(new StdioServerTransport());
process.stderr.write('invoicer: ready on stdio\n');
