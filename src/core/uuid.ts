/**
 * A deterministic UUID (version 5, RFC 4122) derived from a name.
 *
 * ISDOC requires every document to carry a UUID, and the useful property here is
 * *stability*: regenerating an export must not churn the identifier, or every
 * re-export would look like a different document to an accounting system, and git
 * would show a diff for no change at all.
 */

import { createHash } from 'node:crypto';

/** Fixed for this application; arbitrary, but must never change. */
const NAMESPACE = '7b1e9c2a-4d38-4f0b-9a6e-2c5f8d1e0b47';

function hexToBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex');
}

export function uuidV5(name: string, namespace: string = NAMESPACE): string {
  const digest = createHash('sha1')
    .update(hexToBytes(namespace))
    .update(name, 'utf8')
    .digest();

  const out = Buffer.from(digest.subarray(0, 16));
  out[6] = (out[6] & 0x0f) | 0x50; // version 5
  out[8] = (out[8] & 0x3f) | 0x80; // RFC 4122 variant

  const hex = out.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}
