/**
 * The create-invoice form: the wire between an HTML form and `draftInvoice`.
 *
 * This is the one place where a browser can put bytes into the books, so the
 * parsing lives here rather than in the router. It is where a human's typing is
 * turned into the record's shape — Czech decimal commas, thousands separated by
 * spaces, an address typed one line per line — and where the awkward cases become
 * a sentence rather than a Zod dump.
 *
 * `draftInvoice` stays the authority on what a valid invoice is. This module only
 * refuses, in Czech, what it can explain better than the schema can; everything
 * it lets through is still checked there, so no rule lives in two places.
 */

import type { Profile } from '../core/profile';
import type { Invoice } from '../core/schema';
import type { DraftInput } from '../invoice/draft';

/** Blank rows are legal and skipped; this is just how many the form shows. */
export const ITEM_ROWS = 6;

/**
 * A guard against a submission that names a million rows. A real invoice is far
 * shorter, and the sheet paginates long ones; this is only about not looping
 * over a number a browser never sent.
 */
export const MAX_ITEM_ROWS = 200;

export type FormValues = Record<string, string>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const QTY_AMOUNT = /^\d+(\.\d+)?$/;
const PRICE_AMOUNT = /^-?\d+(\.\d+)?$/;

/** Flatten a parsed form body: every field trimmed, first value wins. */
export function readFormBody(body: Record<string, unknown>): FormValues {
  const out: FormValues = Object.create(null) as FormValues;
  for (const [name, value] of Object.entries(body)) {
    const one = Array.isArray(value) ? value[0] : value;
    out[name] = one === undefined || one === null ? '' : String(one).trim();
  }
  return out;
}

/**
 * What a human types, as the record wants it. Czech writes decimals with a comma
 * and often separates thousands with a space, so "1 500,50" is fifteen hundred
 * and fifty — not one and a half.
 *
 * A dot is taken as the decimal point, as it is everywhere else in the record.
 * That means a hand-typed "1.500" means one and a half here. The sheet is shown
 * straight after saving, which is where a misread amount is meant to be caught.
 */
export function normalizeAmount(raw: string): string {
  const stripped = raw.replace(/[\s\u00a0]/g, '').replace(',', '.');
  return stripped.endsWith('.') ? stripped.slice(0, -1) : stripped;
}

/**
 * Normalise human-entered dates (DD/MM/YYYY or DD.MM.YYYY or YYYY-MM-DD) into ISO YYYY-MM-DD.
 */
export function normalizeDate(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (ISO_DATE.test(s)) return s;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const d = m[1].padStart(2, '0');
    const mo = m[2].padStart(2, '0');
    const y = m[3];
    return `${y}-${mo}-${d}`;
  }
  return s;
}

/** What the form is filled with before anyone types: the profile's defaults. */
export function formDefaults(profile: Pick<Profile, 'defaults'>, today: string): FormValues {
  return {
    issued: today,
    due: '',
    duzp: '',
    currency: profile.defaults.currency,
    lang: profile.defaults.lang,
    status: 'draft',
    client_name: '',
    client_ico: '',
    client_dic: '',
    client_address: '',
    // Most invoices from here go to a Czech client, and the field is one word to
    // overwrite when they do not.
    client_country: 'Česko',
    client_email: '',
    notes: '',
  };
}

export type DraftBuild =
  | { ok: true; input: DraftInput }
  | { ok: false; errors: string[] };

/** How many item rows are present in a set of form values (1-based). */
export function itemRowsUsed(values: FormValues): number {
  let highest = 0;
  for (const name of Object.keys(values)) {
    const match = /^item_(\d+)_/.exec(name);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

export interface ClientFields {
  name: string;
  ico?: string;
  dic?: string;
  address: readonly string[];
  country?: string;
  email?: string;
}

/** A known client's stored details, as the client panel of a form. */
export function clientFormValues(client: ClientFields): FormValues {
  return {
    client_name: client.name,
    client_ico: client.ico ?? '',
    client_dic: client.dic ?? '',
    client_country: client.country ?? '',
    client_email: client.email ?? '',
    client_address: client.address.join('\n'),
  };
}

/**
 * An existing record as form values, so editing opens on what is actually on
 * disk rather than on the profile's defaults. Dates stay ISO here; the template
 * turns them into the DD/MM/RRRR the inputs show.
 */
export function formValuesFromInvoice(invoice: Invoice): FormValues {
  const values: FormValues = {
    ...clientFormValues(invoice.client),
    issued: invoice.issued,
    due: invoice.due,
    duzp: invoice.duzp ?? '',
    currency: invoice.currency,
    lang: invoice.lang,
    status: invoice.status,
    notes: invoice.notes.join('\n'),
  };

  invoice.items.forEach((item, index) => {
    const row = index + 1;
    values[`item_${row}_description`] = item.description;
    values[`item_${row}_detail`] = item.detail ?? '';
    values[`item_${row}_qty`] = String(item.qty);
    values[`item_${row}_unit`] = item.unit ?? '';
    values[`item_${row}_price`] = String(item.unit_price);
  });

  return values;
}

/**
 * The submitted fields as a `draftInvoice` input, or the reasons they are not.
 * `rows` lets an edit form carry more line items than the blank form shows.
 */
export function buildDraft(values: FormValues, rows = ITEM_ROWS): DraftBuild {
  const errors: string[] = [];
  const get = (name: string) => values[name] ?? '';

  if (rows > MAX_ITEM_ROWS) {
    errors.push(`Doklad může mít nejvýše ${MAX_ITEM_ROWS} položek.`);
  }

  const name = get('client_name');
  if (!name) errors.push('Chybí název odběratele.');

  const issued = normalizeDate(get('issued'));
  if (!ISO_DATE.test(issued)) errors.push('Datum vystavení musí být ve tvaru DD/MM/RRRR (nebo RRRR-MM-DD).');

  const due = normalizeDate(get('due'));
  if (due && !ISO_DATE.test(due)) {
    errors.push('Splatnost musí být ve tvaru DD/MM/RRRR, nebo prázdné.');
  }

  const duzp = normalizeDate(get('duzp'));
  if (duzp && !ISO_DATE.test(duzp)) {
    errors.push('DUZP musí být ve tvaru DD/MM/RRRR, nebo prázdné.');
  }

  const items: DraftInput['items'] = [];
  let touched = false;
  for (let row = 1; row <= Math.min(Math.max(rows, ITEM_ROWS), MAX_ITEM_ROWS); row += 1) {
    const description = get(`item_${row}_description`);
    const typedQty = get(`item_${row}_qty`);
    const price = normalizeAmount(get(`item_${row}_price`));
    const detail = get(`item_${row}_detail`);
    const unit = get(`item_${row}_unit`);

    // A row nobody touched is not an error, it is a row nobody touched.
    if (!description && !typedQty && !price && !detail && !unit) continue;
    touched = true;

    if (!description) {
      errors.push(`Položka ${row}: chybí popis.`);
      continue;
    }
    if (!price) {
      errors.push(`Položka ${row}: chybí cena za jednotku.`);
      continue;
    }
    if (!PRICE_AMOUNT.test(price)) {
      errors.push(`Položka ${row}: cena musí být číslo, například 1500 nebo 1500,50.`);
      continue;
    }
    const qty = typedQty ? normalizeAmount(typedQty) : '1';
    if (!QTY_AMOUNT.test(qty)) {
      errors.push(`Položka ${row}: množství musí být číslo.`);
      continue;
    }

    items.push({
      description,
      ...(detail ? { detail } : {}),
      qty,
      ...(unit ? { unit } : {}),
      unit_price: price,
    });
  }

  // A row that was filled in and refused already says why; only a form with no
  // rows at all needs to be told what an invoice is made of.
  if (items.length === 0 && !touched) {
    errors.push('Přidejte alespoň jednu položku s popisem a cenou.');
  }
  if (errors.length > 0) return { ok: false, errors };

  const lines = (raw: string) =>
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

  const ico = get('client_ico');
  const dic = get('client_dic');
  const country = get('client_country');
  const email = get('client_email');
  const currency = get('currency');
  const lang = get('lang');
  const status = get('status');

  return {
    ok: true,
    input: {
      issued,
      ...(due ? { due } : {}),
      ...(duzp ? { duzp } : {}),
      ...(currency ? { currency } : {}),
      ...(lang === 'cs' || lang === 'en' ? { lang } : {}),
      ...(status ? { status: status as NonNullable<DraftInput['status']> } : {}),
      client: {
        name,
        ...(ico ? { ico } : {}),
        ...(dic ? { dic } : {}),
        address: lines(get('client_address')),
        ...(country ? { country } : {}),
        ...(email ? { email } : {}),
      },
      items,
      notes: lines(get('notes')),
    },
  };
}

const PATH_CS: Record<string, string> = {
  client: 'odběratel',
  items: 'položka',
  issued: 'vystaveno',
  due: 'splatnost',
  duzp: 'DUZP',
  currency: 'měna',
  lang: 'jazyk',
  status: 'stav',
  notes: 'poznámka',
  number: 'číslo',
};

/**
 * A write that reached the store and failed there, in words. The form catches
 * what it can, so this is for what it cannot: a number taken in the seconds the
 * form was open, or a field the schema knows better than the form does.
 */
export function explainWriteFailure(err: unknown): string {
  if (err instanceof Error && /refusing to overwrite/.test(err.message)) {
    return 'Doklad s tímto číslem už existuje — nikdo nic nepřepsal, zkuste to znovu.';
  }
  if (err && typeof err === 'object' && 'issues' in err) {
    const issues = (err as { issues: { path: (string | number)[]; message: string }[] }).issues;
    if (Array.isArray(issues)) {
      return issues
        .map((issue) => {
          const head = PATH_CS[String(issue.path[0] ?? '')] ?? String(issue.path[0] ?? 'doklad');
          const rest = issue.path.slice(1).join('.');
          return rest ? `${head} ${rest}: ${issue.message}` : `${head}: ${issue.message}`;
        })
        .join(' · ');
    }
  }
  return err instanceof Error ? err.message : String(err);
}
