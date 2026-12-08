/**
 * Lookup Czech business entities by IČO using the public ARES v2 REST API.
 */

export interface AresSubject {
  ico: string;
  name: string;
  dic?: string;
  country: string;
  address: string[];
}

export class AresLookupError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = 'AresLookupError';
  }
}

interface AresSidlo {
  kodStatu?: string;
  nazevObce?: string;
  nazevMestskeCastiObvodu?: string;
  nazevCastiObce?: string;
  nazevUlice?: string;
  cisloDomovni?: number | string;
  cisloOrientacni?: number | string;
  cisloOrientacniPismeno?: string;
  psc?: number | string;
  textovaAdresa?: string;
}

interface AresPayload {
  ico?: string;
  obchodniJmeno?: string;
  dic?: string;
  sidlo?: AresSidlo;
  adresaDorucovaci?: {
    radekAdresy1?: string;
    radekAdresy2?: string;
    radekAdresy3?: string;
  };
  seznamRegistraci?: {
    stavZdrojeDph?: string;
  };
}

/**
 * Strip whitespace and validate an 8-digit Czech IČO.
 * Returns null if the input is not a valid 8-digit IČO.
 */
export function normalizeIco(raw: string): string | null {
  const digits = raw.replace(/\s+/g, '');
  return /^\d{8}$/.test(digits) ? digits : null;
}

function formatPsc(psc: number | string | undefined): string {
  if (psc === undefined || psc === null) return '';
  const digits = String(psc).replace(/\D+/g, '');
  if (digits.length !== 5) return digits;
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

function formatAresAddress(payload: AresPayload): string[] {
  const s = payload.sidlo;
  if (s) {
    const streetBase = s.nazevUlice || s.nazevCastiObce || s.nazevObce || '';
    const houseNo = s.cisloDomovni !== undefined && s.cisloDomovni !== null ? String(s.cisloDomovni) : '';
    const orient =
      s.cisloOrientacni !== undefined && s.cisloOrientacni !== null
        ? `/${s.cisloOrientacni}${s.cisloOrientacniPismeno ?? ''}`
        : '';
    const line1 = streetBase && houseNo ? `${streetBase} ${houseNo}${orient}` : streetBase;

    const psc = formatPsc(s.psc);
    const city = s.nazevMestskeCastiObvodu || s.nazevObce || '';
    const line2 = [psc, city].filter(Boolean).join(' ');

    const lines = [line1, line2].filter(Boolean);
    if (lines.length > 0) return lines;
    if (s.textovaAdresa) return [s.textovaAdresa];
  }

  const d = payload.adresaDorucovaci;
  if (d) {
    const lines = [d.radekAdresy1, d.radekAdresy2, d.radekAdresy3].filter((x): x is string => Boolean(x?.trim()));
    if (lines.length > 0) return lines;
  }

  return [];
}

/**
 * Fetch and normalize an entity from ARES by 8-digit IČO.
 */
export async function lookupAres(rawIco: string, fetchImpl: typeof fetch = fetch): Promise<AresSubject> {
  const ico = normalizeIco(rawIco);
  if (!ico) {
    throw new AresLookupError('Zadejte platné 8místné IČO.', 400);
  }

  const url = `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/${ico}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AresLookupError('Nepodařilo se spojit s registrem ARES.', 502);
  }

  if (res.status === 404) {
    throw new AresLookupError(`Subjekt s IČO ${ico} nebyl v ARES nalezen.`, 404);
  }
  if (!res.ok) {
    throw new AresLookupError(`ARES vrátil chybu (${res.status}).`, 502);
  }

  const data = (await res.json()) as AresPayload;
  const name = (data.obchodniJmeno ?? '').trim();
  if (!name) {
    throw new AresLookupError('ARES nevrátil název subjektu.', 502);
  }

  const dic = data.dic?.trim();
  const isVatActive = data.seznamRegistraci?.stavZdrojeDph === 'AKTIVNI';

  return {
    ico: data.ico ?? ico,
    name,
    ...(dic && isVatActive ? { dic } : {}),
    country: (data.sidlo?.kodStatu ?? 'CZ').toUpperCase(),
    address: formatAresAddress(data),
  };
}
