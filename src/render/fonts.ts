/**
 * JetBrains Mono is embedded as base64 woff2, so the PDF is identical on the
 * Mac and inside the server container and never depends on a system font.
 *
 * The `latin-ext` subset is not optional: ě š č ř ž ý á í é all live in Latin
 * Extended-A, and falling through to a fallback font for them would shear the
 * grid. JetBrains Mono's advance is exactly 0.6em in every subset, which is the
 * constant the whole layout is built on.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

export const FONT_FAMILY = 'JetBrains Mono';
export const ADVANCE_EM = 0.6;
export const LINE_HEIGHT_EM = 1.18;

const LATIN =
  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,' +
  'U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,' +
  'U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';

const SUBSETS: readonly (readonly [string, string])[] = [
  ['latin', LATIN],
  ['latin-ext', LATIN_EXT],
];

function fontDir(): string {
  const pkg = require.resolve('@fontsource/jetbrains-mono/package.json');
  return join(dirname(pkg), 'files');
}

function face(subset: string, weight: number, unicodeRange: string): string {
  const file = join(fontDir(), `jetbrains-mono-${subset}-${weight}-normal.woff2`);
  const data = readFileSync(file).toString('base64');
  return [
    '@font-face {',
    `  font-family: '${FONT_FAMILY}';`,
    '  font-style: normal;',
    `  font-weight: ${weight};`,
    '  font-display: block;',
    `  src: url(data:font/woff2;base64,${data}) format('woff2');`,
    `  unicode-range: ${unicodeRange};`,
    '}',
  ].join('\n');
}

let cache: string | null = null;

/** @font-face CSS for the regular and bold faces, both subsets, inlined. */
export function fontFaceCss(weights: readonly number[] = [400, 700]): string {
  if (cache) return cache;
  const faces: string[] = [];
  for (const weight of weights) {
    for (const [subset, range] of SUBSETS) faces.push(face(subset, weight, range));
  }
  cache = faces.join('\n');
  return cache;
}
