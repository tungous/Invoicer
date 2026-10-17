import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO_INVOICE, DEMO_PROFILE } from '../core/demo';
import { parseProfile } from '../core/profile';
import { parseInvoice } from '../core/schema';
import { metrics } from '../layout/metrics';
import { toSheetModel } from '../render/model';
import { APP_ROOT, assetRoots, loadAsset, logoFor, resolveAsset } from './logo';

/** 1x1 transparent PNG, enough to prove priority and plumbing. */
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

const LOGO_FILE = 'tung-logo-256px-black.png';

function profileWithLogo(spec: string | null) {
  return parseProfile({
    ...DEMO_PROFILE,
    issuer: { ...DEMO_PROFILE.issuer, logo: spec },
  });
}

describe('resolveAsset', () => {
  it('finds the brand mark in the app directory', () => {
    const path = resolveAsset(LOGO_FILE, [APP_ROOT]);
    expect(path).toBe(join(APP_ROOT, LOGO_FILE));
  });

  it('prefers the profile directory over the app directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'invoicer-logo-'));
    writeFileSync(join(dir, LOGO_FILE), PIXEL_PNG);
    expect(resolveAsset(LOGO_FILE, [dir, APP_ROOT])).toBe(join(dir, LOGO_FILE));
  });

  it('lists every location it tried when the asset is missing', () => {
    expect(() => resolveAsset('nope.png', ['/one', '/two'])).toThrow(/\/one\/nope\.png[\s\S]*\/two\/nope\.png/);
  });
});

describe('loadAsset', () => {
  it('inlines a png as a data uri', () => {
    const asset = loadAsset(LOGO_FILE, [APP_ROOT]);
    expect(asset.mime).toBe('image/png');
    expect(asset.dataUri.startsWith('data:image/png;base64,')).toBe(true);
    expect(asset.bytes).toBeGreaterThan(1000);
    // the data uri round-trips to the bytes on disk
    const decoded = Buffer.from(asset.dataUri.split(',')[1], 'base64');
    expect(decoded.length).toBe(asset.bytes);
  });

  it('refuses a type it cannot label', () => {
    const dir = mkdtempSync(join(tmpdir(), 'invoicer-logo-'));
    writeFileSync(join(dir, 'mark.tiff'), PIXEL_PNG);
    expect(() => loadAsset('mark.tiff', [dir])).toThrow(/unsupported type/);
  });
});

describe('logoFor', () => {
  it('is undefined when the profile has no logo', () => {
    expect(logoFor(profileWithLogo(null))).toBeUndefined();
  });

  it('returns the inlined mark and the configured height', () => {
    const logo = logoFor(profileWithLogo(LOGO_FILE));
    expect(logo?.dataUri.startsWith('data:image/png;base64,')).toBe(true);
    expect(logo?.heightMm).toBe(12);
  });

  it('throws when the configured file is missing, rather than printing nothing', () => {
    expect(() => logoFor(profileWithLogo('missing-mark.png'))).toThrow(/was not found/);
  });
});

describe('the mark and the wordmark are mutually exclusive', () => {
  const m = metrics({ W: 95, H: 72, pad: 2 });
  const invoice = parseInvoice(DEMO_INVOICE, { vatRegistered: false });

  it('keeps the wordmark when there is no logo', () => {
    const model = toSheetModel(invoice, profileWithLogo(null), m);
    expect(model.wordmark).toBe('* TUNG STUDIO');
    expect(model.logo).toBeUndefined();
  });

  it('blanks the wordmark and carries the logo when there is one', () => {
    const model = toSheetModel(invoice, profileWithLogo(LOGO_FILE), m);
    expect(model.wordmark).toBe('');
    expect(model.logo?.heightMm).toBe(12);
  });
});

describe('assetRoots', () => {
  it('falls back to the app root and the working directory', () => {
    const roots = assetRoots(parseProfile(DEMO_PROFILE));
    expect(roots).toContain(APP_ROOT);
    expect(roots).toContain(process.cwd());
  });
});
