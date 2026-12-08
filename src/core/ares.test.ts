import { describe, expect, it, vi } from 'vitest';
import { splitAddress } from './address';
import { AresLookupError, lookupAres, normalizeIco } from './ares';

describe('normalizeIco', () => {
  it('strips whitespace and accepts 8 digits', () => {
    expect(normalizeIco('270 82 440')).toBe('27082440');
    expect(normalizeIco(' 22480153 ')).toBe('22480153');
  });

  it('rejects non-8-digit inputs', () => {
    expect(normalizeIco('1234')).toBeNull();
    expect(normalizeIco('1234567a')).toBeNull();
    expect(normalizeIco('')).toBeNull();
  });
});

describe('lookupAres', () => {
  it('parses Prague address with cisloDomovni and cisloOrientacni for ISDOC', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ico: '27082440',
          obchodniJmeno: 'Alza.cz a.s.',
          dic: 'CZ27082440',
          seznamRegistraci: { stavZdrojeDph: 'AKTIVNI' },
          sidlo: {
            kodStatu: 'CZ',
            nazevObce: 'Praha',
            nazevMestskeCastiObvodu: 'Praha 7',
            nazevUlice: 'Jankovcova',
            cisloDomovni: 1522,
            cisloOrientacni: 53,
            psc: 17000,
          },
        }),
        { status: 200 },
      ),
    );

    const subject = await lookupAres('27082440', fetchMock as unknown as typeof fetch);
    expect(subject).toEqual({
      ico: '27082440',
      name: 'Alza.cz a.s.',
      dic: 'CZ27082440',
      country: 'CZ',
      address: ['Jankovcova 1522/53', '170 00 Praha 7'],
    });

    const parts = splitAddress(subject.address, subject.country);
    expect(parts).toEqual({
      street: 'Jankovcova',
      buildingNumber: '1522/53',
      postalZone: '170 00',
      city: 'Praha 7',
      countryCode: 'CZ',
      countryName: 'Česko',
    });
  });

  it('handles village address without street name and omits inactive DIČ', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ico: '12345678',
          obchodniJmeno: 'Jan Novák',
          dic: 'CZ12345678',
          seznamRegistraci: { stavZdrojeDph: 'NEEXISTUJICI' },
          sidlo: {
            kodStatu: 'CZ',
            nazevObce: 'Křivoklát',
            cisloDomovni: 42,
            psc: 27023,
          },
        }),
        { status: 200 },
      ),
    );

    const subject = await lookupAres('12345678', fetchMock as unknown as typeof fetch);
    expect(subject).toEqual({
      ico: '12345678',
      name: 'Jan Novák',
      country: 'CZ',
      address: ['Křivoklát 42', '270 23 Křivoklát'],
    });
  });

  it('rejects invalid IČO without making network request', async () => {
    const fetchMock = vi.fn();
    await expect(lookupAres('123', fetchMock as unknown as typeof fetch)).rejects.toMatchObject({
      name: 'AresLookupError',
      statusCode: 400,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws 404 AresLookupError when entity is missing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 404 }));
    await expect(lookupAres('99999999', fetchMock as unknown as typeof fetch)).rejects.toBeInstanceOf(
      AresLookupError,
    );
    await expect(lookupAres('99999999', fetchMock as unknown as typeof fetch)).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});
