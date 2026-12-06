/**
 * The client directory: the people and companies already in the books, derived
 * from the invoices themselves rather than kept in a second list that can drift.
 *
 * The latest invoice wins for contact details, so correcting an address on the
 * next invoice is enough — there is no separate client record to update. The
 * count and the last invoice are what make "the organisation I invoice every
 * month" one click away from the create form.
 */

import { dec, decToFixed } from '../core/money';
import { listing, type StoreIssue } from './store';

export interface ClientRecord {
  name: string;
  ico?: string;
  dic?: string;
  address: string[];
  country?: string;
  email?: string;
  /** how many invoices this client has in the books */
  count: number;
  lastNumber: string;
  lastPath: string;
  lastIssued: string;
  lastCurrency: string;
  lastTotal: string;
  lastStatus: string;
}

const NAME_KEY = (name: string) => name.trim().toLocaleLowerCase('cs');

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function addressOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((line): line is string => typeof line === 'string') : [];
}

/**
 * Every client, most frequently invoiced first. Invoices are read from the
 * front matter, so this is one directory scan, not one parse per document.
 */
export function clientDirectory(root: string): {
  clients: ClientRecord[];
  issues: StoreIssue[];
} {
  const { documents, issues } = listing(root);
  const byName = new Map<string, ClientRecord>();

  for (const doc of documents) {
    const front = doc.frontMatter;
    const client = front.client as Record<string, unknown> | undefined;
    const name = text(client?.name);
    if (!name) continue;

    let lastTotal = '0.00';
    try {
      const raw = (front.totals as { total_due?: unknown } | undefined)?.total_due ?? '0';
      lastTotal = decToFixed(dec(String(raw)), 2);
    } catch {
      // An unreadable total is not a client's fault; list the client anyway.
    }

    const ico = text(client?.ico);
    const dic = text(client?.dic);
    const country = text(client?.country);
    const email = text(client?.email);
    const key = NAME_KEY(name);
    const fresh: ClientRecord = {
      name,
      ...(ico ? { ico } : {}),
      ...(dic ? { dic } : {}),
      address: addressOf(client?.address),
      ...(country ? { country } : {}),
      ...(email ? { email } : {}),
      count: 1,
      lastNumber: doc.number,
      lastPath: doc.path,
      lastIssued: String(front.issued ?? ''),
      lastCurrency: String(front.currency ?? 'CZK'),
      lastTotal,
      lastStatus: String(front.status ?? 'draft'),
    };

    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, fresh);
      continue;
    }

    // Documents are listed oldest first, so the freshest details are the ones
    // that should win — replace rather than merge so removed optional fields
    // (e.g. a cleared IČO or email) do not leak from an older invoice.
    byName.set(key, { ...fresh, count: existing.count + 1 });
  }

  const clients = [...byName.values()].sort(
    (a, b) =>
      b.count - a.count ||
      b.lastIssued.localeCompare(a.lastIssued) ||
      a.name.localeCompare(b.name, 'cs'),
  );

  return { clients, issues };
}

/** Find a client by name, ignoring case and surrounding whitespace. */
export function findClient(
  clients: readonly ClientRecord[],
  name: string,
): ClientRecord | undefined {
  const key = NAME_KEY(name);
  return clients.find((client) => NAME_KEY(client.name) === key);
}
