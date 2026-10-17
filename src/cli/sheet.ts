#!/usr/bin/env tsx
/**
 * `npm run sheet` — print the demo invoice sheet to stdout.
 * This is the calibration harness: change the grid constants in profile.yaml or
 * the ratios in layout/metrics.ts and diff the output against the reference.
 */

import { metrics, fitReport } from '../layout/metrics';
import { checkSheet, renderSheet, sheetText } from '../layout/sheet';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { toSheetModel } from '../render/model';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';

const profile = parseProfile(DEMO_PROFILE);
const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: profile.issuer.vat_registered });
const m = metrics({
  W: profile.print.cols,
  H: profile.print.rows,
  pad: profile.print.pad,
  textWrap: profile.print.text_wrap,
});

const rows = renderSheet(toSheetModel(invoice, profile, m), m);
process.stdout.write(sheetText(rows) + '\n');

const issues = checkSheet(rows, m);
const fit = fitReport(m, profile.print.margin_mm);
process.stderr.write(
  [
    '',
    `grid      ${m.W} x ${m.H}   content ${m.CW} cells   wrap ${m.textWrap}`,
    `page      ${fit.page} ${fit.printableWidthMm} x ${fit.printableHeightMm} mm printable`,
    `font      ${fit.fontPt} pt   cell ${fit.cellWidthMm} x ${fit.cellHeightMm} mm`,
    `height    ${fit.usedHeightMm} mm used, ${fit.slackMm} mm slack`,
    `checks    ${issues.length === 0 ? 'all good' : JSON.stringify(issues)}`,
    '',
  ].join('\n'),
);
if (issues.length > 0) process.exitCode = 1;
