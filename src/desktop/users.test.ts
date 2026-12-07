import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import { DEMO_PROFILE } from '../core/demo';
import { openStore } from '../invoice/store';
import { buildApp } from '../server/app';
import { DesktopUserRegistry } from './users';

describe('desktop onboarding and settings', () => {
  it('redirects to /setup on first launch, creates isolated user account, and saves settings/templates', async () => {
    const home = mkdtempSync(join(tmpdir(), 'invoicer-desktop-'));
    const fallback = join(home, '.default');
    try {
      const fs = await import('node:fs');
      fs.mkdirSync(fallback, { recursive: true });
      writeFileSync(join(fallback, 'profile.yaml'), toYaml(DEMO_PROFILE), 'utf8');
      const fallbackStore = openStore({ root: fallback });

      const registry = new DesktopUserRegistry(home);
      expect(registry.hasUsers()).toBe(false);

      const app = buildApp({
        store: fallbackStore,
        writable: true,
        users: registry.listAccounts(),
        allowSetup: true,
        onCreateUser: (u) => registry.createUser(u),
      });

      try {
        const first = await app.inject({ method: 'GET', url: '/' });
        expect(first.statusCode).toBe(302);
        expect(first.headers.location).toBe('/setup');

        const setupPageRes = await app.inject({ method: 'GET', url: '/setup' });
        expect(setupPageRes.statusCode).toBe(200);
        expect(setupPageRes.body).toContain('Vítejte v Invoiceru');

        const mismatch = await app.inject({
          method: 'POST',
          url: '/setup',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: new URLSearchParams({
            username: 'karel',
            password: 'secret-password',
            confirmPassword: 'other-password',
          }).toString(),
        });
        expect(mismatch.statusCode).toBe(400);
        expect(mismatch.body).toContain('Hesla se neshodují');

        const created = await app.inject({
          method: 'POST',
          url: '/setup',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: new URLSearchParams({
            username: 'karel',
            issuerName: 'Karel Studio',
            password: 'secret-password',
            confirmPassword: 'secret-password',
          }).toString(),
        });
        expect(created.statusCode).toBe(302);
        expect(created.headers.location).toBe('/');
        expect(created.headers['set-cookie']).toContain('invoicer_session=');
        expect(registry.hasUsers()).toBe(true);

        const usersJson = readFileSync(join(home, 'users.json'), 'utf8');
        expect(usersJson).toContain('scrypt$');
        expect(usersJson).not.toContain('secret-password');

        const cookie = created.headers['set-cookie'] as string;
        const dash = await app.inject({ method: 'GET', url: '/', headers: { cookie } });
        expect(dash.statusCode).toBe(200);
        expect(dash.body).toContain('Odhlásit (karel)');

        const upload = await app.inject({
          method: 'POST',
          url: '/settings/template',
          headers: { cookie, 'content-type': 'application/json' },
          payload: JSON.stringify({
            filename: 'my design.svg',
            contentBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64'),
          }),
        });
        expect(upload.statusCode).toBe(200);
        expect(JSON.parse(upload.body).path).toBe('templates/my-design.svg');
        expect(existsSync(join(home, 'users', 'karel', 'templates', 'my-design.svg'))).toBe(true);

        const saveSettings = await app.inject({
          method: 'POST',
          url: '/settings',
          headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
          payload: new URLSearchParams({
            issuerName: 'Karel Novák',
            legalName: 'Karel Novák',
            issuerAddress: 'Ulice 1\n110 00 Praha 1',
            beneficiary: 'Karel Novák',
            iban: 'CZ6508000000192000145399',
            template: 'illustrator',
            templateFile: 'templates/my-design.svg',
            templateAccent: '#2563eb',
            offsetTop: '42',
            offsetRight: '15',
            offsetBottom: '22',
            offsetLeft: '15',
          }).toString(),
        });
        expect(saveSettings.statusCode).toBe(303);
        expect(saveSettings.headers.location).toBe('/settings?saved=1');

        const settingsView = await app.inject({
          method: 'GET',
          url: '/settings?saved=1',
          headers: { cookie },
        });
        expect(settingsView.statusCode).toBe(200);
        expect(settingsView.body).toContain('Nastavení bylo uloženo');
        expect(settingsView.body).toContain('templates/my-design.svg');
      } finally {
        await app.close();
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
