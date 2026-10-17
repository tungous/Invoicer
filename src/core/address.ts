/**
 * Splitting a free-form address into the parts ISDOC demands.
 *
 * The sheet prints whatever the record says, line by line — a human reads it. But
 * ISDOC has a fixed shape: a street, a building number, a city, a postal zone and
 * a country, each its own field. Everything here is best-effort, and the design
 * rule is that it never invents: a part it cannot find comes back empty, which the
 * schema allows, rather than being filled with a plausible-looking guess. A record
 * that wants exactness sets `address_parts` and this is not consulted.
 */

export interface AddressParts {
  street: string;
  buildingNumber: string;
  city: string;
  postalZone: string;
  /** ISO 3166-1 alpha-2, e.g. `CZ` */
  countryCode: string;
  /** the human name that goes beside the code, e.g. `Česko` */
  countryName: string;
}

/** Czech and near neighbours first: this is who the issuer actually invoices. */
const COUNTRY_BY_CODE: Record<string, string> = {
  CZ: 'Česko',
  SK: 'Slovensko',
  DE: 'Německo',
  AT: 'Rakousko',
  PL: 'Polsko',
  FR: 'Francie',
  IT: 'Itálie',
  ES: 'Španělsko',
  NL: 'Nizozemsko',
  BE: 'Belgie',
  GB: 'Velká Británie',
  IE: 'Irsko',
  US: 'Spojené státy',
  CA: 'Kanada',
  CH: 'Švýcarsko',
  SE: 'Švédsko',
  DK: 'Dánsko',
  FI: 'Finsko',
  NO: 'Norsko',
  PT: 'Portugalsko',
  HU: 'Maďarsko',
  RO: 'Rumunsko',
  UA: 'Ukrajina',
  VN: 'Vietnam',
};

/**
 * The issuer is a Czech OSVČ and so is nearly every client, so a blank country
 * means Czechia rather than nowhere. A record that means something else says so.
 */
const DEFAULT_COUNTRY: [string, string] = ['CZ', 'Česko'];

/** `149 00 Praha 4` / `14900 Praha 4` */
const POSTAL_LINE = /^(\d{3}\s?\d{2})\s+(.+)$/;

/** `Lexova 306`, `Vodičkova 30/710`, `Na Příkopě 12a` */
const STREET_NUMBER = /^(.+?)\s+(\d+[A-Za-z]?(?:[/-]\d+[A-Za-z]?)?)$/;

export function countryOf(country?: string | null): { code: string; name: string } {
  const raw = (country ?? '').trim();
  if (raw === '') return { code: DEFAULT_COUNTRY[0], name: DEFAULT_COUNTRY[1] };

  const upper = raw.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) return { code: upper, name: COUNTRY_BY_CODE[upper] ?? raw };

  const match = Object.entries(COUNTRY_BY_CODE).find(
    ([, name]) => name.toLowerCase() === raw.toLowerCase(),
  );
  // an unknown name is kept verbatim with no code, rather than mislabelled as CZ
  return match ? { code: match[0], name: match[1] } : { code: '', name: raw };
}

export function splitAddress(
  lines: readonly string[],
  country?: string | null,
  explicit?: {
    street?: string;
    building_number?: string;
    city?: string;
    postal_code?: string;
    country?: string;
  },
): AddressParts {
  const { code, name } = countryOf(explicit?.country ?? country);

  const trimmed = lines.map((line) => line.trim()).filter((line) => line !== '');
  const postalIndex = trimmed.findIndex((line) => POSTAL_LINE.test(line));
  const postalLine = postalIndex >= 0 ? trimmed[postalIndex] : undefined;
  const postalMatch = postalLine ? POSTAL_LINE.exec(postalLine) : null;

  const rest = trimmed.filter((_, index) => index !== postalIndex);
  const streetLine = rest[0] ?? '';
  const streetMatch = streetLine ? STREET_NUMBER.exec(streetLine) : null;

  return {
    street: explicit?.street ?? streetMatch?.[1] ?? streetLine,
    buildingNumber: explicit?.building_number ?? streetMatch?.[2] ?? '',
    city: explicit?.city ?? postalMatch?.[2] ?? '',
    postalZone: explicit?.postal_code ?? postalMatch?.[1] ?? '',
    countryCode: code,
    countryName: name,
  };
}
