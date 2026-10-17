/**
 * ISDOC export.
 *
 * The important test here is the last one: every generated document is validated
 * against the official ISDOC 6.0.2 XSD that ships beside the exporter. ISDOC's
 * schema is a sequence, so a misplaced element is not a style problem — the file
 * is simply not ISDOC and an accounting system will reject it. Asserting a few
 * strings would not have caught the mistakes this test did.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice, type InvoiceInput } from '../core/schema';
import { isdocUuid, isdocXml, ISDOC_NAMESPACE } from './isdoc';

const HERE = dirname(fileURLToPath(import.meta.url));
const XSD = resolve(HERE, 'xsd', 'isdoc-invoice-6.0.2.xsd');
const profile = parseProfile(DEMO_PROFILE);

const hasXmllint = ((): boolean => {
  try {
    execFileSync('xmllint', ['--version'], { stdio: 'ignore' });
    return existsSync(XSD);
  } catch {
    return false;
  }
})();

function build(overrides: Partial<InvoiceInput> = {}) {
  return parseInvoice(
    { ...DEMO_INVOICE, ...overrides } as InvoiceInput,
    { vatRegistered: false },
  );
}

/** Validate against the official schema; throws with xmllint's message if not. */
function validate(xml: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'invoicer-isdoc-'));
  const file = join(dir, 'doc.isdoc');
  writeFileSync(file, xml, 'utf8');
  execFileSync('xmllint', ['--noout', '--schema', XSD, file], { stdio: 'pipe' });
}

describe('isdocXml', () => {
  it('names the document, its parties and its total', () => {
    const { xml, documentType } = isdocXml(build(), profile);

    expect(documentType).toBe(1);
    expect(xml).toContain(`xmlns="${ISDOC_NAMESPACE}"`);
    expect(xml).toContain('<ID>2026-0007</ID>');
    expect(xml).toContain('<IssueDate>2026-06-12</IssueDate>');
    expect(xml).toContain('<TaxPointDate>2026-06-30</TaxPointDate>');
    expect(xml).toContain('<PayableAmount>56800.00</PayableAmount>');
  });

  it('is not a VAT document: one 0 % category and no tax', () => {
    const { xml } = isdocXml(build(), profile);
    expect(xml).toContain('<VATApplicable>false</VATApplicable>');
    expect(xml).toContain('<TaxAmount>0.00</TaxAmount>');
    expect(xml).not.toContain('<TaxAmount>56800.00</TaxAmount>');
    // the payment block is a bank transfer, not cash
    expect(xml).toContain('<PaymentMeansCode>42</PaymentMeansCode>');
  });

  it('carries the account, the due date and the variable symbol', () => {
    const { xml } = isdocXml(build(), profile);
    expect(xml).toContain('<PaymentDueDate>2026-06-26</PaymentDueDate>');
    expect(xml).toContain('<ID>1234567890</ID>');
    expect(xml).toContain('<BankCode>0300</BankCode>');
    expect(xml).toContain('<VariableSymbol>20260007</VariableSymbol>');
    // the IBAN goes in without the spaces it is printed with
    expect(xml).toContain('<IBAN>CZ6508000000192001234567</IBAN>');
  });

  it('maps the document type: invoice, credit note, proforma', () => {
    expect(isdocXml(build({ type: 'credit_note' }), profile).documentType).toBe(2);
    expect(isdocXml(build({ type: 'proforma' }), profile).documentType).toBe(4);
  });

  it('splits a Czech address into the parts ISDOC demands', () => {
    const { xml } = isdocXml(build(), profile);
    expect(xml).toContain('<StreetName>Ulice</StreetName>');
    expect(xml).toContain('<BuildingNumber>123</BuildingNumber>');
    expect(xml).toContain('<PostalZone>110 00</PostalZone>');
    expect(xml).toContain('<CityName>Praha 1</CityName>');
    expect(xml).toContain('<IdentificationCode>CZ</IdentificationCode>');
    expect(xml).toContain('<Name>Česko</Name>');
  });

  it('prefers an explicit address_parts over guessing', () => {
    const invoice = build({
      client: {
        name: 'Acme s.r.o.',
        address: [],
        address_parts: {
          street: 'Vodičkova',
          building_number: '30/710',
          city: 'Praha 1',
          postal_code: '110 00',
          country: 'CZ',
        },
      },
    });
    const { xml } = isdocXml(invoice, profile);
    expect(xml).toContain('<StreetName>Vodičkova</StreetName>');
    expect(xml).toContain('<BuildingNumber>30/710</BuildingNumber>');
    expect(xml).toContain('<PostalZone>110 00</PostalZone>');
  });

  it('leaves out the account rather than writing half of one', () => {
    const bare = parseProfile({
      ...DEMO_PROFILE,
      bank: { beneficiary: 'Thanh Tung Mai', iban: 'CZ6508000000192001234567' },
    });
    const { xml } = isdocXml(build(), bare);
    expect(xml).not.toContain('<Details>');
    expect(xml).not.toContain('<BIC>');
    // the payment itself is still declared
    expect(xml).toContain('<PaidAmount>56800.00</PaidAmount>');
  });

  it('escapes markup instead of emitting broken XML', () => {
    const invoice = build({
      client: { name: 'A & B <script>', address: ['Ulice 1', '110 00 Praha 1'] },
      items: [{ description: 'Práce <1> & "2"', qty: '1', unit_price: '100' }],
    });
    const { xml } = isdocXml(invoice, profile);
    expect(xml).toContain('A &amp; B &lt;script&gt;');
    expect(xml).toContain('Práce &lt;1&gt; &amp; &quot;2&quot;');
    expect(xml).not.toContain('<script>');
  });

  it('keeps the document identifier stable across exports', () => {
    const invoice = build();
    expect(isdocUuid(invoice, profile)).toBe(isdocUuid(invoice, profile));
    expect(isdocXml(invoice, profile).uuid).toBe(isdocXml(invoice, profile).uuid);
    // and distinct for a different invoice
    const other = build({ number: '2026-0008' });
    expect(isdocUuid(other, profile)).not.toBe(isdocUuid(invoice, profile));
  });

  it('writes a fractional quantity as a dotted decimal, with its unit code', () => {
    const invoice = build({
      items: [{ description: 'Práce', qty: '1.5', unit: 'hod', unit_price: '1000' }],
    });
    const { xml } = isdocXml(invoice, profile);
    expect(xml).toContain('<InvoicedQuantity unitCode="HUR">1.5</InvoicedQuantity>');
    expect(xml).toContain('<LineExtensionAmount>1500.00</LineExtensionAmount>');
  });

  it('keeps an unicode unit rather than inventing a code', () => {
    const invoice = build({ items: [{ description: 'Práce', qty: '2', unit: 'balík', unit_price: '10' }] });
    expect(isdocXml(invoice, profile).xml).toContain('<InvoicedQuantity>2</InvoicedQuantity>');
  });
});

describe.skipIf(!hasXmllint)('the official schema', () => {
  it('accepts a plain invoice', () => {
    expect(() => validate(isdocXml(build(), profile).xml)).not.toThrow();
  });

  it('accepts a credit note and a proforma', () => {
    expect(() => validate(isdocXml(build({ type: 'credit_note' }), profile).xml)).not.toThrow();
    expect(() => validate(isdocXml(build({ type: 'proforma' }), profile).xml)).not.toThrow();
  });

  it('accepts an invoice with no account, no VAT id and no notes', () => {
    const bare = parseProfile({
      ...DEMO_PROFILE,
      bank: { beneficiary: 'X', iban: 'CZ6508000000192001234567' },
    });
    const invoice = build({
      client: { name: 'Someone', address: ['Nádražní 45', '602 00 Brno'] },
      notes: [],
      items: [{ description: 'Práce', qty: '1', unit_price: '1' }],
    });
    expect(() => validate(isdocXml(invoice, bare).xml)).not.toThrow();
  });

  it('accepts an invoice whose client is a VAT payer', () => {
    const invoice = build({
      client: { name: 'Acme s.r.o.', ico: '87654321', dic: 'CZ87654321', address: [] },
    });
    const { xml } = isdocXml(invoice, profile);
    expect(xml).toContain('<CompanyID>CZ87654321</CompanyID>');
    expect(() => validate(xml)).not.toThrow();
  });

  it('accepts an invoice with an address it could not split', () => {
    const invoice = build({ client: { name: 'Someone', address: ['Někde'] } });
    expect(() => validate(isdocXml(invoice, profile).xml)).not.toThrow();
  });

  it('accepts an EUR invoice, and a many-line one', () => {
    const eur = build({ currency: 'EUR' });
    expect(() => validate(isdocXml(eur, profile).xml)).not.toThrow();

    const many = build({
      items: Array.from({ length: 60 }, (_, i) => ({
        description: `Položka ${i + 1} — popis s diakritikou: ěščřžýáíé`,
        qty: String((i % 4) + 1),
        unit: 'hod',
        unit_price: String(100 + i),
      })),
    });
    expect(() => validate(isdocXml(many, profile).xml)).not.toThrow();
  });
});
