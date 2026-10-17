/** Bilingual label sets. Czech is the default; English is per-invoice. */

export interface Labels {
  title: { invoice: string; proforma: string; credit_note: string };
  meta: { number: string; issued: string; due: string; duzp: string };
  netTerm: (days: number) => string;
  from: string;
  to: string;
  ico: string;
  dic: string;
  columns: { desc: string; qty: string; price: string; amount: string };
  total: string;
  payment: string;
  payLabel: {
    beneficiary: string;
    account: string;
    iban: string;
    bic: string;
    bank: string;
    vs: string;
  };
  notVatPayer: string;
  page: (n: number, total: number) => string;
}

export const cs: Labels = {
  title: { invoice: 'Faktura', proforma: 'Proforma', credit_note: 'Dobropis' },
  meta: { number: 'Č. faktury', issued: 'Vystaveno', due: 'Splatnost', duzp: 'DUZP' },
  netTerm: (days) => `${days} dní`,
  from: '[ Dodavatel ]',
  to: '[ Odběratel ]',
  ico: 'IČO',
  dic: 'DIČ',
  columns: { desc: 'POPIS', qty: 'MNOŽSTVÍ', price: 'CENA', amount: 'ČÁSTKA' },
  total: 'Celkem',
  payment: '[ Platba ]',
  payLabel: {
    beneficiary: 'Příjemce',
    account: 'Číslo účtu',
    iban: 'IBAN',
    bic: 'BIC',
    bank: 'Banka',
    vs: 'VS',
  },
  notVatPayer: 'Nejsem plátce DPH.',
  page: (n, total) => `Strana ${n}/${total}`,
};

export const en: Labels = {
  title: { invoice: 'Invoice', proforma: 'Proforma', credit_note: 'Credit note' },
  meta: { number: 'Invoice no.', issued: 'Issued', due: 'Due', duzp: 'Supply date' },
  netTerm: (days) => `Net ${days}`,
  from: '[ From ]',
  to: '[ Bill to ]',
  ico: 'Reg. no.',
  dic: 'VAT no.',
  columns: { desc: 'DESCRIPTION', qty: 'QTY', price: 'UNIT PRICE', amount: 'AMOUNT' },
  total: 'Total due',
  payment: '[ Payment ]',
  payLabel: {
    beneficiary: 'Beneficiary',
    account: 'Account no.',
    iban: 'IBAN',
    bic: 'BIC',
    bank: 'Bank',
    vs: 'Ref.',
  },
  notVatPayer: 'Not registered for VAT.',
  page: (n, total) => `Page ${n}/${total}`,
};

export const LABELS: Record<'cs' | 'en', Labels> = { cs, en };

export function labelsFor(lang: string): Labels {
  return LABELS[lang === 'en' ? 'en' : 'cs'];
}
