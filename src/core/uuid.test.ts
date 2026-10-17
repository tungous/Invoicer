import { describe, expect, it } from 'vitest';
import { uuidV5 } from './uuid';

/** The pattern ISDOC's UUIDType enforces. */
const ISDOC_UUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

describe('uuidV5', () => {
  it('matches the RFC 4122 name-based vector', () => {
    // the DNS namespace and example from RFC 4122 / its published test vectors
    expect(uuidV5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('sets the version and variant bits', () => {
    const uuid = uuidV5('anything');
    expect(uuid[14]).toBe('5');
    expect(['8', '9', 'a', 'b']).toContain(uuid[19]?.toLowerCase());
  });

  it('is stable, so re-exporting does not churn the identifier', () => {
    expect(uuidV5('2026-0007')).toBe(uuidV5('2026-0007'));
  });

  it('separates different names, including near misses', () => {
    expect(uuidV5('2026-0007')).not.toBe(uuidV5('2026-0008'));
    expect(uuidV5('1:2026-0007')).not.toBe(uuidV5('2:2026-0007'));
    expect(uuidV5('2026-0007')).not.toBe(uuidV5('2026-0007 '));
  });

  it('produces something ISDOC will accept', () => {
    expect(uuidV5('12345678:2026-0007')).toMatch(ISDOC_UUID);
  });
});
