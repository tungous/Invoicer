/** The business profile: `profile.yaml` in the data repo. */

import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { PartySchema } from './schema';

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
  margin_mm: z.object({ x: z.number().default(14), y: z.number().default(12) }).default({}),
});

export const ProfileSchema = z.object({
  issuer: IssuerSchema,
  bank: BankSchema,
  numbering: NumberingSchema.default({}),
  defaults: DefaultsSchema.default({}),
  print: PrintSchema.default({}),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type PrintSettings = z.infer<typeof PrintSchema>;

export function parseProfile(input: unknown): Profile {
  return ProfileSchema.parse(input);
}

export function loadProfile(path: string): Profile {
  return parseProfile(parseYaml(readFileSync(path, 'utf8')));
}
