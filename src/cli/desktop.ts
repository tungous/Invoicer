#!/usr/bin/env tsx
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { DEMO_PROFILE } from '../core/demo';
import { DesktopUserRegistry } from '../desktop/users';
import { openStore } from '../invoice/store';
import { buildApp } from '../server/app';

const defaultHome =
  process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'Invoicer')
    : join(homedir(), '.invoicer');

const homeDir = process.env.INVOICER_HOME || defaultHome;
const registry = new DesktopUserRegistry(homeDir);

// Placeholder store used only if no user is logged in yet (e.g., /health before /setup completes)
const fallbackRoot = join(homeDir, '.default');
mkdirSync(fallbackRoot, { recursive: true });
const fallbackProfile = join(fallbackRoot, 'profile.yaml');
if (!existsSync(fallbackProfile)) {
  writeFileSync(fallbackProfile, toYaml(DEMO_PROFILE), 'utf8');
}
const fallbackStore = openStore({ root: fallbackRoot });

const port = Number(process.env.INVOICER_PORT ?? 0);
const app = buildApp({
  store: fallbackStore,
  writable: true,
  users: registry.listAccounts(),
  allowSetup: true,
  onCreateUser: (u) => registry.createUser(u),
});

const address = await app.listen({ port, host: '127.0.0.1' });
process.stdout.write(`INVOICER_READY ${address}\n`);

const shutdown = async () => {
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
