import { describe, expect, it } from 'vitest';
import { countryOf, splitAddress } from './address';

describe('countryOf', () => {
  it('assumes Czechia when a record does not say', () => {
    expect(countryOf(undefined)).toEqual({ code: 'CZ', name: 'Česko' });
    expect(countryOf('')).toEqual({ code: 'CZ', name: 'Česko' });
  });

  it('accepts a code in either case', () => {
    expect(countryOf('CZ').code).toBe('CZ');
    expect(countryOf('de')).toEqual({ code: 'DE', name: 'Německo' });
  });

  it('accepts a name we know', () => {
    expect(countryOf('Slovensko')).toEqual({ code: 'SK', name: 'Slovensko' });
    expect(countryOf('Česko').code).toBe('CZ');
  });

  it('keeps an unknown country verbatim rather than mislabelling it', () => {
    expect(countryOf('Atlantis')).toEqual({ code: '', name: 'Atlantis' });
  });
});

describe('splitAddress', () => {
  it('splits a Czech street address and its postal line', () => {
    expect(splitAddress(['Lexova 306', '149 00 Praha 4'])).toMatchObject({
      street: 'Lexova',
      buildingNumber: '306',
      postalZone: '149 00',
      city: 'Praha 4',
      countryCode: 'CZ',
      countryName: 'Česko',
    });
  });

  it('keeps a compound building number together', () => {
    expect(splitAddress(['Vodičkova 30/710', '110 00 Praha 1'])).toMatchObject({
      street: 'Vodičkova',
      buildingNumber: '30/710',
    });
  });

  it('keeps a letter suffix on the number', () => {
    expect(splitAddress(['Na Příkopě 12a', '110 00 Praha 1'])).toMatchObject({
      street: 'Na Příkopě',
      buildingNumber: '12a',
    });
  });

  it('does not trip over a number inside the street name', () => {
    expect(splitAddress(['Náměstí 5. května 10', '140 00 Praha 4'])).toMatchObject({
      street: 'Náměstí 5. května',
      buildingNumber: '10',
    });
  });

  it('takes a postal code written without a space', () => {
    expect(splitAddress(['Lexova 306', '14900 Praha 4'])).toMatchObject({
      postalZone: '14900',
      city: 'Praha 4',
    });
  });

  it('leaves a part empty rather than inventing one', () => {
    expect(splitAddress(['Ulice 123'])).toMatchObject({
      street: 'Ulice',
      buildingNumber: '123',
      postalZone: '',
      city: '',
    });
    expect(splitAddress(['Někde'])).toMatchObject({
      street: 'Někde',
      buildingNumber: '',
      postalZone: '',
      city: '',
    });
    expect(splitAddress([])).toMatchObject({ street: '', buildingNumber: '', city: '', postalZone: '' });
  });

  it('uses explicit parts when the record provides them', () => {
    expect(
      splitAddress(['whatever the sheet prints'], 'CZ', {
        street: 'Vodičkova',
        building_number: '30/710',
        city: 'Praha 1',
        postal_code: '110 00',
      }),
    ).toMatchObject({
      street: 'Vodičkova',
      buildingNumber: '30/710',
      city: 'Praha 1',
      postalZone: '110 00',
    });
  });

  it('lets explicit parts carry the country too', () => {
    expect(splitAddress(['Hauptstraße 5', '10115 Berlin'], undefined, { country: 'DE' })).toMatchObject({
      countryCode: 'DE',
      countryName: 'Německo',
      // this one does parse, so nothing is thrown away
      buildingNumber: '5',
    });
  });
});
