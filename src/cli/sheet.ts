#!/usr/bin/env tsx
/**
 * `npm run sheet [-- --items N]` — print the demo invoice sheet to stdout.
 *
 * This is the calibration harness: change the grid constants in profile.yaml or
 * the ratios in layout/metrics.ts and diff the output against the reference.
 * `--items N` generates a long invoice, which is how pagination is eyeballed.
 */

import { checkPages, pagesText, renderPages } from '../layout/sheet';
import { fitReport, metrics } from '../layout/metrics';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { toSheetModel } from '../render/model';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';

function intFlag(args: readonly string[], name: string, fallback: number): number {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = Number(args[i + 1]);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} needs a non-negative integer`);
  return value;
}

const args = process.argv.slice(2);
const count = intFlag(args, '--items', 0);
const onlyPage = intFlag(args, '--page', 0);

const profile = parseProfile(DEMO_PROFILE);
const baseItems = [...DEMO_INVOICE.items] as Record<string, unknown>[];
const items =
  count > 0
    ? Array.from({ length: count }, (_, i) => {
        const base = baseItems[i % baseItems.length];
        return { ...base, description: `${base.description} ${i + 1}` };
      })
    : baseItems;

const invoice = parseInvoice(
  { ...DEMO_INVOICE, items },
  { vatRegistered: profile.issuer.vat_registered },
);
const m = metrics({
  W: profile.print.cols,
  H: profile.print.rows,
  pad: profile.print.pad,
  textWrap: profile.print.text_wrap,
});

const pages = renderPages(toSheetModel(invoice, profile, m), m);
const shown = onlyPage > 0 ? pages.filter((p) => p.number === onlyPage) : pages;
process.stdout.write(pagesText(shown) + '\n');

const issues = checkPages(pages, m);
const fit = fitReport(m, profile.print.margin_mm);
process.stderr.write(
  [
    '',
    `grid      ${m.W} x ${m.H}   content ${m.CW} cells   wrap ${m.textWrap}`,
    `pages     ${pages.length}`,
    `page      ${fit.page} ${fit.printableWidthMm} x ${fit.printableHeightMm} mm printable`,
    `font      ${fit.fontPt} pt   cell ${fit.cellWidthMm} x ${fit.cellHeightMm} mm`,
    `height    ${fit.usedHeightMm} mm used, ${fit.slackMm} mm slack`,
    `checks    ${issues.length === 0 ? 'all good' : JSON.stringify(issues)}`,
    '',
  ].join('\n'),
);
if (issues.length > 0) process.exitCode = 1;
