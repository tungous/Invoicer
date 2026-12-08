/**
 * What the deployed image is allowed to be missing.
 *
 * The container is built with `NODE_ENV=production`, so `npm ci` installs the
 * runtime dependencies and *not* the dev ones. That makes every import in the
 * service a promise that its package is a runtime dependency, and breaking that
 * promise fails in a place the test suite never looks: the image builds, the
 * container starts, and then it dies on `Cannot find package '<x>'`.
 *
 * That is not hypothetical. `tsx` was a devDependency, the service is started by
 * running TypeScript directly rather than from a compiled build, and the first
 * `docker run` of a green build failed exactly that way. Nothing here noticed,
 * because the suite runs on a machine where the dev dependencies exist.
 *
 * So the invariant is asserted directly: everything the non-test source imports
 * has to be a runtime dependency, and so does whatever the image's CMD loads.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
};
const runtime = new Set(Object.keys(pkg.dependencies ?? {}));

/** every non-test source file, so test-only imports do not count here */
function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, found);
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) found.push(path);
  }
  return found;
}

/** the package a bare import names: 'a/b' -> 'a', '@scope/x/y' -> '@scope/x' */
function packageOf(specifier: string): string | undefined {
  if (specifier.startsWith('.') || specifier.startsWith('node:')) return undefined;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

describe('the production image', () => {
  it('declares every package the source imports as a runtime dependency', () => {
    const imported = new Set<string>();
    const pattern = /(?:^|[\s;{}()])(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gm;

    for (const file of sourceFiles(join(ROOT, 'src'))) {
      for (const match of readFileSync(file, 'utf8').matchAll(pattern)) {
        const name = packageOf(match[1] ?? '');
        if (name) imported.add(name);
      }
    }

    // A guard on the guard: if the scanner stops finding imports, the assertion
    // below would pass by finding nothing to check.
    expect(imported.size, 'the scanner should find the service imports').toBeGreaterThan(3);

    const missing = [...imported].filter((name) => !runtime.has(name)).sort();
    expect(missing, 'imported by the service but not a runtime dependency').toEqual([]);
  });

  it('keeps the loader the image CMD uses installed at runtime', () => {
    const dockerfile = readFileSync(join(ROOT, 'docker/Dockerfile'), 'utf8');
    const cmd = dockerfile.match(/^CMD\s+(.+)$/m)?.[1];
    expect(cmd, 'docker/Dockerfile should have a CMD').toBeTruthy();

    // `CMD ["node", "--import", "tsx", ...]` — whatever follows --import is loaded
    // at startup and must survive `npm ci` with the dev dependencies left behind.
    const loader = cmd?.match(/--import[="\s,]+"?([a-z0-9@/_-]+)/i)?.[1];
    if (loader) {
      expect(runtime.has(loader), `${loader} is loaded by the image's CMD`).toBe(true);
    }
  });

  it('copies the brand logo asset so the container can resolve app-level artwork', () => {
    const dockerfile = readFileSync(join(ROOT, 'docker/Dockerfile'), 'utf8');
    expect(dockerfile, 'docker/Dockerfile should copy tung-logo-256px-black.png').toContain(
      'tung-logo-256px-black.png',
    );
  });
});
