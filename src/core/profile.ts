/** The business profile: `profile.yaml` in the data repo. */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { PartySchema, type Invoice } from './schema';

export const IssuerSchema = PartySchema.extend({
  legal_name: z.string().optional(),
  /** false = Czech OSVČ not registered for VAT */
  vat_registered: z.boolean().default(false),
  /** the wordmark drawn at the top-left of the sheet (ASCII-safe) */
  wordmark: z.string().default('* TUNG STUDIO'),
  /** optional path to a logo image, absolutely positioned over the header */
  logo: z.string().nullable().default(null),
  web: z.string().optional(),
  phone: z.string().optional(),
});

export const BankSchema = z.object({
  beneficiary: z.string().min(1),
  /**
   * Czech domestic account, `account number / bank code`. This is what nearly
   * every payment will use, so it is shown on the sheet ahead of the IBAN.
   */
  account: z.string().optional(),
  iban: z.string().min(1),
  bic: z.string().optional(),
  bank: z.string().optional(),
});

export const NumberingSchema = z.object({
  scheme: z.string().default('YYYY-NNNN'),
  start: z.number().int().positive().default(1),
  reset: z.enum(['yearly', 'never']).default('yearly'),
  pad: z.number().int().min(1).max(8).default(4),
});

export const DefaultsSchema = z.object({
  lang: z.enum(['cs', 'en']).default('cs'),
  currency: z.string().length(3).default('CZK'),
  due_days: z.number().int().positive().default(14),
  decimals: z.number().int().min(0).max(4).default(2),
});

export const PrintSchema = z.object({
  cols: z.number().int().min(40).max(200).default(95),
  rows: z.number().int().min(20).max(200).default(72),
  pad: z.number().int().min(1).max(8).default(2),
  /** text wrap width; defaults to 45% of the content width */
  text_wrap: z.number().int().min(10).max(200).optional(),
  frame: z.enum(['dashed', 'solid']).default('dashed'),
  font: z.string().default('JetBrains Mono'),
  font_size_pt: z.number().positive().optional(),
  /** CSS length; A4 is the only supported page for now */
  page: z.literal('A4').default('A4'),
  margin_mm: z.object({ x: z.number().default(10), y: z.number().default(10.5) }).default({}),
  /** printed height of the logo in the header, in mm */
  logo_height_mm: z.number().positive().max(60).default(4.5),
  /** PDF template mode: classic ASCII sheet, studio Swiss layout, modern vector HTML, Illustrator background, or custom HTML */
  template: z.enum(['sheet', 'studio', 'modern', 'illustrator', 'custom_html']).default('sheet'),
  /** path to custom PDF/SVG/PNG/HTML template file (relative to data directory) */
  template_file: z.string().nullable().default(null),
  /** optional custom font file (.woff2, .woff, .ttf, .otf) relative to data directory */
  template_font_file: z.string().nullable().default(null),
  /** optional footer/brand logo file (.svg, .png, .jpg, .webp) for studio/modern templates */
  template_logo_file: z.string().nullable().default(null),
  /** accent color for modern / illustrator overlay templates */
  template_accent: z.string().default('#18181b'),
  /** content insets in mm when overlaying onto an Illustrator PDF/SVG/PNG letterhead */
  template_offset_mm: z
    .object({
      top: z.number().min(0).max(150).default(44),
      right: z.number().min(0).max(80).default(16),
      bottom: z.number().min(0).max(150).default(24),
      left: z.number().min(0).max(80).default(16),
    })
    .default({}),
});

export const AuthSchema = z
  .object({
    password: z.string().nullable().optional(),
  })
  .optional();

export const ProfileSchema = z.object({
  issuer: IssuerSchema,
  bank: BankSchema,
  numbering: NumberingSchema.default({}),
  defaults: DefaultsSchema.default({}),
  print: PrintSchema.default({}),
  auth: AuthSchema,
});

export type Profile = z.infer<typeof ProfileSchema>;
export type PrintSettings = z.infer<typeof PrintSchema>;

export interface ResolvedPayment {
  beneficiary: string;
  account?: string;
  iban: string;
  bic?: string;
  bank?: string;
  variable_symbol?: string;
}

/**
 * The payment details for one invoice: the invoice's own block when it has one,
 * otherwise the profile's. Shared by the sheet and the ISDOC export so the two
 * can never name a different account.
 */
export function paymentOf(invoice: Invoice, profile: Profile): ResolvedPayment {
  const payment = invoice.payment;
  if (payment) return payment;
  return {
    beneficiary: profile.bank.beneficiary,
    ...(profile.bank.account !== undefined ? { account: profile.bank.account } : {}),
    iban: profile.bank.iban,
    ...(profile.bank.bic !== undefined ? { bic: profile.bank.bic } : {}),
    ...(profile.bank.bank !== undefined ? { bank: profile.bank.bank } : {}),
  };
}

/**
 * A profile that remembers where it was read from, so relative asset paths
 * (the logo) can be resolved against the data repo. Non-enumerable, so it never
 * leaks into YAML, JSON or a snapshot.
 */
export interface LoadedProfile extends Profile {
  sourceDir?: string;
}

export function parseProfile(input: unknown): Profile {
  return ProfileSchema.parse(input);
}

export function loadProfile(path: string): LoadedProfile {
  const profile = parseProfile(parseYaml(readFileSync(path, 'utf8')));
  Object.defineProperty(profile, 'sourceDir', { value: dirname(resolve(path)), enumerable: false });
  return profile;
}
