/**
 * The form's own rules: what a human types, and what they get told when it is
 * not something the books can hold.
 */

import { describe, expect, it } from 'vitest';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseInvoice } from '../core/schema';
import {
  buildDraft,
  explainWriteFailure,
  formDefaults,
  formValuesFromInvoice,
  itemRowsUsed,
  normalizeAmount,
  readFormBody,
} from './form';

const base = {
  issued: '2026-10-18',
  client_name: 'Acme s.r.o.',
  item_1_description: 'Konzultace',
  item_1_qty: '6',
  item_1_price: '1500',
};

describe('readFormBody', () => {
  it('trims every field and takes the first of a repeated one', () => {
    expect(readFormBody({ client_name: '  Acme  ', item_1_price: ['100', '200'] })).toEqual({
      client_name: 'Acme',
      item_1_price: '100',
    });
  });

  it('reads a missing field as empty rather than undefined', () => {
    expect(readFormBody({})).toEqual({});
    expect(readFormBody({})['client_name']).toBeUndefined();
    expect(readFormBody({ client_name: null })['client_name']).toBe('');
  });
});

describe('normalizeAmount', () => {
  it('reads a Czech decimal comma', () => {
    expect(normalizeAmount('1500,50')).toBe('1500.50');
  });

  it('reads thousands separated by spaces, dotted or narrow', () => {
    expect(normalizeAmount('1 500,50')).toBe('1500.50');
    expect(normalizeAmount('1\u00a0500,50')).toBe('1500.50');
    expect(normalizeAmount('12 345')).toBe('12345');
  });

  it('leaves a dot alone, because it is the decimal point everywhere else', () => {
    expect(normalizeAmount('1500.50')).toBe('1500.50');
  });

  it('drops a trailing separator rather than rejecting the number', () => {
    expect(normalizeAmount('1500,')).toBe('1500');
  });
});

describe('formDefaults', () => {
  it('opens with the profile currency and language, today, and a blank client', () => {
    const values = formDefaults(DEMO_PROFILE, '2026-10-18');
    expect(values.issued).toBe('2026-10-18');
    expect(values.currency).toBe(DEMO_PROFILE.defaults.currency);
    expect(values.lang).toBe(DEMO_PROFILE.defaults.lang);
    expect(values.status).toBe('draft');
    expect(values.client_name).toBe('');
    expect(values.due).toBe('');
  });
});

describe('buildDraft', () => {
  it('accepts a filled-in form and builds the record input', () => {
    const built = buildDraft({ ...base, client_address: 'Ulice 45\n602 00 Brno', notes: 'Díky' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.issued).toBe('2026-10-18');
    expect(built.input.client).toMatchObject({
      name: 'Acme s.r.o.',
      address: ['Ulice 45', '602 00 Brno'],
    });
    expect(built.input.items).toEqual([
      { description: 'Konzultace', qty: '6', unit_price: '1500' },
    ]);
    expect(built.input.notes).toEqual(['Díky']);
    // left out so the profile decides, and `draftInvoice` fills the due date in
    expect(built.input.due).toBeUndefined();
    expect(built.input.duzp).toBeUndefined();
  });

  it('takes the comma decimal out of a price, and quantity too', () => {
    const built = buildDraft({
      ...base,
      item_1_price: '1 500,50',
      item_1_qty: '2,5',
      item_1_unit: 'hod',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.items[0]).toEqual({
      description: 'Konzultace',
      qty: '2.5',
      unit: 'hod',
      unit_price: '1500.50',
    });
  });

  it('defaults the quantity to one', () => {
    const built = buildDraft({ ...base, item_1_qty: '' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.items[0]?.qty).toBe('1');
  });

  it('skips rows nobody touched, and keeps the ones they did', () => {
    const built = buildDraft({
      ...base,
      item_2_description: '',
      item_2_price: '',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.items).toHaveLength(1);
  });

  it('refuses a row with a description and no price, by number', () => {
    const built = buildDraft({ ...base, item_3_description: 'Onboarding' });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.errors).toEqual(['Položka 3: chybí cena za jednotku.']);
  });

  it('does not also ask for an item when the item it got was the problem', () => {
    const built = buildDraft({ ...base, item_1_description: 'Konzultace', item_1_price: '' });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.errors).toEqual(['Položka 1: chybí cena za jednotku.']);
  });

  it('refuses something that is not a number at all', () => {
    const built = buildDraft({ ...base, item_1_price: 'za hodinu' });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.errors[0]).toContain('Položka 1: cena musí být číslo');
  });

  it('refuses a nameless client and an empty document', () => {
    const built = buildDraft({ issued: '2026-10-18' });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.errors).toContain('Chybí název odběratele.');
    expect(built.errors).toContain('Přidejte alespoň jednu položku s popisem a cenou.');
  });

  it('refuses a date it cannot read, rather than guessing one', () => {
    const built = buildDraft({ ...base, issued: '18.10.2026' });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.errors).toContain('Datum vystavení musí být ve tvaru DD/MM/RRRR (nebo RRRR-MM-DD).');
  });

  it('accepts DD/MM/YYYY formatted dates', () => {
    const built = buildDraft({ ...base, issued: '18/10/2026', due: '01/11/2026' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.issued).toBe('2026-10-18');
    expect(built.input.due).toBe('2026-11-01');
  });

  it('refuses a second date it cannot read, and lets an empty one mean "from the profile"', () => {
    const bad = buildDraft({ ...base, due: 'next week' });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.errors).toContain('Splatnost musí být ve tvaru DD/MM/RRRR, nebo prázdné.');

    const empty = buildDraft({ ...base, due: '', duzp: '' });
    expect(empty.ok).toBe(true);
  });

  it('carries an explicit currency, language and status through', () => {
    const built = buildDraft({ ...base, currency: 'EUR', lang: 'en', status: 'sent' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input).toMatchObject({ currency: 'EUR', lang: 'en', status: 'sent' });
  });

  it('ignores a language that is not one of the two the documents come in', () => {
    const built = buildDraft({ ...base, lang: 'de' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.lang).toBeUndefined();
  });
});

describe('editing values', () => {
  it('counts the item rows present in a submission', () => {
    expect(itemRowsUsed({})).toBe(0);
    expect(itemRowsUsed({ item_1_price: '1', item_8_price: '2' })).toBe(8);
  });

  it('reads a long invoice beyond the blank form rows', () => {
    const built = buildDraft(
      {
        ...base,
        item_8_description: 'Poslední řádek',
        item_8_price: '10',
      },
      8,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.items).toHaveLength(2);
    expect(built.input.items[1]?.description).toBe('Poslední řádek');
  });

  it('refuses an absurd row count instead of looping over it', () => {
    const built = buildDraft({ ...base, item_999999_description: 'x' }, 999999);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.errors[0]).toContain('nejvýše 200 položek');
  });

  it('turns a record back into form values without losing anything', () => {
    const invoice = parseInvoice({ ...DEMO_INVOICE });
    const values = formValuesFromInvoice(invoice);

    expect(values.issued).toBe(invoice.issued);
    expect(values.client_name).toBe('Acme s.r.o.');
    expect(values.client_address).toBe('Nádražní 45\n602 00 Brno');
    expect(values.item_1_description).toBe('Platforma - tým');
    expect(values.item_1_detail).toContain('112 licencí');
    expect(values.item_1_qty).toBe('112');
    expect(values.item_1_price).toBe('380');
    expect(itemRowsUsed(values)).toBe(invoice.items.length);
  });
});

describe('explainWriteFailure', () => {
  it('says in Czech that a number was already taken', () => {
    const err = new Error('refusing to overwrite an existing document: /x/2026-0001 - A.md');
    expect(explainWriteFailure(err)).toContain('už existuje');
  });

  it('turns schema issues into something with Czech names in it', () => {
    const err = {
      issues: [{ path: ['client', 'name'], message: 'String must contain at least 1 character(s)' }],
    };
    expect(explainWriteFailure(err)).toBe('odběratel name: String must contain at least 1 character(s)');
  });

  it('falls back to the plain message', () => {
    expect(explainWriteFailure(new Error('disk on fire'))).toBe('disk on fire');
  });
});

describe('credit note amounts', () => {
  it('accepts negative unit prices but rejects negative quantities', () => {
    const negPrice = buildDraft({
      issued: '2026-06-12',
      client_name: 'Acme s.r.o.',
      item_1_description: 'Dobropis',
      item_1_qty: '1',
      item_1_price: '-500,50',
    });
    expect(negPrice.ok).toBe(true);
    if (negPrice.ok) expect(negPrice.input.items[0]?.unit_price).toBe('-500.50');

    const negQty = buildDraft({
      issued: '2026-06-12',
      client_name: 'Acme s.r.o.',
      item_1_description: 'Dobropis',
      item_1_qty: '-1',
      item_1_price: '500',
    });
    expect(negQty.ok).toBe(false);
  });
});
