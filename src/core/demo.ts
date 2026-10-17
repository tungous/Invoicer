/** Sample profile + invoice, shared by the CLI and the test suite. */

export const DEMO_PROFILE = {
  issuer: {
    name: 'TUNG STUDIO',
    legal_name: 'TUNG STUDIO',
    address: ['Ulice 123', '110 00 Praha 1'],
    country: 'Česko',
    ico: '12345678',
    vat_registered: false,
    wordmark: '* TUNG STUDIO',
  },
  bank: {
    beneficiary: 'TUNG STUDIO',
    account: '1234567890/0300',
    iban: 'CZ65 0800 0000 1920 0123 4567',
    bic: 'GIBACZPX',
    bank: 'Česká spořitelna',
  },
  numbering: { scheme: 'YYYY-NNNN', start: 1, reset: 'yearly', pad: 4 },
  defaults: { lang: 'cs', currency: 'CZK', due_days: 14, decimals: 2 },
  print: { cols: 95, rows: 72, pad: 2, frame: 'dashed', page: 'A4', font: 'JetBrains Mono' },
} as const;

export const DEMO_INVOICE = {
  type: 'invoice',
  number: '2026-0007',
  lang: 'cs',
  currency: 'CZK',
  issued: '2026-06-12',
  due: '2026-06-26',
  duzp: '2026-06-30',
  client: {
    id: 'acme',
    name: 'Acme s.r.o.',
    ico: '87654321',
    address: ['Nádražní 45', '602 00 Brno'],
    country: 'Česko',
  },
  items: [
    {
      description: 'Platforma - tým',
      detail: '112 licencí, 1. 6. 2026 až 30. 6. 2026',
      qty: '112',
      unit_price: '380',
    },
    {
      description: 'Onboarding a migrace dat',
      detail: 'Jednorázová implementace, dodáno 4. 6. 2026',
      qty: '1',
      unit_price: '5840',
    },
    {
      description: 'Konzultace a úpravy šablony',
      detail: 'Úpravy šablony faktury a exportu pro účetnictví, červen 2026',
      qty: '6',
      unit_price: '1400',
    },
  ],
  status: 'draft',
} as const;
