/**
 * Assets referenced by the profile — currently just the logo.
 *
 * The logo is inlined as a base64 data URI so the HTML handed to Chrome is
 * self-contained: `page.setContent` has no base URL, and the server container
 * must not need the artwork on disk in a particular place. A relative path is
 * resolved against the profile's own directory first, then the app directory, so
 * artwork can live either with the data or with the app that prints it.
 */

import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Profile, LoadedProfile } from '../core/profile';
import type { SheetLogo } from '../layout/sheet';

/** Repository root, derived from this module's location. */
export const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

export interface ResolvedAsset {
  path: string;
  mime: string;
  dataUri: string;
  bytes: number;
}

/** Directories a relative asset path is tried against, in order. */
export function assetRoots(profile: Profile): string[] {
  const sourceDir = (profile as LoadedProfile).sourceDir;
  return [sourceDir, APP_ROOT, process.cwd()].filter((dir): dir is string => Boolean(dir));
}

export function resolveAsset(spec: string, roots: readonly string[]): string {
  const candidates = isAbsolute(spec) ? [spec] : roots.map((root) => resolve(root, spec));
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // try the next root
    }
  }
  throw new Error(
    `asset ${JSON.stringify(spec)} was not found. Looked in:\n  ${candidates.join('\n  ')}`,
  );
}

export function loadAsset(spec: string, roots: readonly string[]): ResolvedAsset {
  const path = resolveAsset(spec, roots);
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase();
  const mime = MIME[extension];
  if (!mime) {
    throw new Error(
      `asset ${JSON.stringify(path)} has an unsupported type ${JSON.stringify(extension)}; ` +
        `expected one of ${Object.keys(MIME).join(', ')}`,
    );
  }
  const bytes = readFileSync(path);
  return { path, mime, dataUri: `data:${mime};base64,${bytes.toString('base64')}`, bytes: bytes.length };
}

/**
 * The logo the sheet should draw, or undefined to fall back to the wordmark.
 * Throws rather than silently printing nothing when the file is missing.
 */
export function logoFor(profile: Profile): SheetLogo | undefined {
  const spec = profile.issuer.logo;
  if (!spec) return undefined;
  const asset = loadAsset(spec, assetRoots(profile));
  return { dataUri: asset.dataUri, heightMm: profile.print.logo_height_mm };
}
