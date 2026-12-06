import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import { addDays } from '../core/dates';
import { DEMO_PROFILE } from '../core/demo';
import { parseInvoice } from '../core/schema';
import { openStore, writeDocument, type Store } from './store';
import { clientDirectory, findClient } from './clients';

function seed(
  store: Store,
  spec: {
    number: string;
    issued: string;
    client: { name: string; ico?: string; address?: string[]; email?: string };
    price: string;
    status?: string;
  },
): void {
  writeDocument(
    store,
    parseInvoice(
      {
        type: 'invoice',
        number: spec.number,
        issued: spec.issued,
        due: addDays(spec.issued, 14),
        client: {
          name: spec.client.name,
          ...(spec.client.ico ? { ico: spec.client.ico } : {}),
          ...(spec.client.email ? { email: spec.client.email } : {}),
          address: spec.client.address ?? [],
        },
        items: [{ description: 'Práce', qty: '1', unit_price: spec.price }],
        status: spec.status ?? 'sent',
      },
      { vatRegistered: false },
    ),
  );
}

function repo(): Store {
  const root = mkdtempSync(join(tmpdir(), 'invoicer-clients-'));
  writeFileSync(join(root, 'profile.yaml'), toYaml({ ...DEMO_PROFILE }), 'utf8');
  const store = openStore({ root });
  seed(store, {
    number: '2026-0001',
    issued: '2026-05-05',
    client: { name: 'Acme s.r.o.', ico: '11111111', address: ['Stará 1', '110 00 Praha 1'] },
    price: '100',
  });
  seed(store, {
    number: '2026-0002',
    issued: '2026-06-05',
    client: { name: 'Beta a.s.', ico: '22222222', address: ['Nová 2', '602 00 Brno'] },
    price: '250',
  });
  seed(store, {
    number: '2026-0003',
    issued: '2026-07-05',
    client: {
      name: 'ACME s.r.o.',
      ico: '99999999',
      address: ['Nová 3', '602 00 Brno'],
      email: 'ucetni@acme.test',
    },
    price: '300',
  });
  return store;
}

describe('clientDirectory', () => {
  it('groups names case-insensitively and counts invoices', () => {
    const { clients } = clientDirectory(repo().root);
    expect(clients.map((c) => c.name)).toEqual(['ACME s.r.o.', 'Beta a.s.']);
    expect(clients[0]?.count).toBe(2);
    expect(clients[1]?.count).toBe(1);
  });

  it('takes the freshest details and the last invoice', () => {
    const { clients } = clientDirectory(repo().root);
    const acme = clients[0];
    expect(acme).toMatchObject({
      name: 'ACME s.r.o.',
      ico: '99999999',
      email: 'ucetni@acme.test',
      lastNumber: '2026-0003',
      lastIssued: '2026-07-05',
      lastCurrency: 'CZK',
      lastTotal: '300.00',
      lastStatus: 'sent',
    });
    expect(acme?.address).toEqual(['Nová 3', '602 00 Brno']);
  });

  it('finds a client by name without caring about case', () => {
    const { clients } = clientDirectory(repo().root);
    expect(findClient(clients, '  acme s.r.o. ')?.lastNumber).toBe('2026-0003');
    expect(findClient(clients, 'Nikdo')).toBeUndefined();
  });

  it('does not leak cleared optional fields from older invoices', () => {
    const store = repo();
    seed(store, {
      number: '2026-0004',
      issued: '2026-08-05',
      client: { name: 'ACME s.r.o.', address: ['Nová 4'] },
      price: '400',
    });
    const { clients } = clientDirectory(store.root);
    const acme = findClient(clients, 'ACME s.r.o.');
    expect(acme?.ico).toBeUndefined();
    expect(acme?.email).toBeUndefined();
  });
});
