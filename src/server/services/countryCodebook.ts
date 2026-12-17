export interface CountryCodeEntry {
  code: string;
  nameCs: string;
  nameEn: string;
  regionLabel: string;
  tlds: string[];
  languages: string[];
  aliases: string[];
  contentSignals: RegExp[];
}

export const COUNTRY_CODEBOOK: CountryCodeEntry[] = [
  {
    code: 'CZ',
    nameCs: 'Česko',
    nameEn: 'Czechia',
    regionLabel: 'Česko (CZ)',
    tlds: ['.cz'],
    languages: ['CS', 'CZ'],
    aliases: ['cz', 'cze', 'cesko', 'česko', 'ceska republika', 'česká republika', 'czechia', 'czech republic', 'tschechien'],
    contentSignals: [
      /\bičo\b|\bdič\b|\bcz\d{8,10}\b/i,
      /\bpraha\b|\bprague\b|\bbrno\b|\bostrava\b|\bplzeň\b|\bmošnov\b|\bmosnov\b|\bolomouc\b|\bhradec králové\b/i,
      /\bs\.r\.o\.\b.*\b(praha|brno|ostrava|česk|czech)/i,
      /\b\+420\b/,
    ],
  },
  {
    code: 'SK',
    nameCs: 'Slovensko',
    nameEn: 'Slovakia',
    regionLabel: 'Slovensko (SK)',
    tlds: ['.sk'],
    languages: ['SK'],
    aliases: ['sk', 'svk', 'slovensko', 'slovakia', 'slovak republic', 'slowakei'],
    contentSignals: [
      /\bsk\d{10}\b|\bič dph\b/i,
      /\bbratislava\b|\bsenec\b|\bkošice\b|\bkosice\b|\btrnava\b|\bžilina\b|\bzilina\b|\bnitra\b/i,
      /\b\+421\b/,
    ],
  },
  {
    code: 'DE',
    nameCs: 'Německo',
    nameEn: 'Germany',
    regionLabel: 'Německo (DE)',
    tlds: ['.de'],
    languages: ['DE'],
    aliases: ['de', 'deu', 'ger', 'nemecko', 'německo', 'germany', 'deutschland', 'allemagne'],
    contentSignals: [
      /\bust-idnr\b|\bhrb\s?\d+\b|\bamtsgericht\b|\bde\d{9}\b|\bimpressum\b/i,
      /\bberlin\b|\bmünchen\b|\bmunich\b|\bhamburg\b|\bfrankfurt\b|\bköln\b|\bcologne\b|\bdüsseldorf\b|\bstuttgart\b|\bleipzig\b|\bhannover\b|\bnürnberg\b|\bduisburg\b/i,
      /\bgmbh\b/i,
      /\b\+49\b/,
    ],
  },
  {
    code: 'AT',
    nameCs: 'Rakousko',
    nameEn: 'Austria',
    regionLabel: 'Rakousko (AT)',
    tlds: ['.at'],
    languages: ['DE-AT'],
    aliases: ['at', 'aut', 'rakousko', 'austria', 'österreich', 'osterreich', 'autriche'],
    contentSignals: [
      /\batu\d{8}\b|\bfirmenbuch\b|\bwirtschaftskammer\b/i,
      /\bwien\b|\bvienna\b|\bgraz\b|\blinz\b|\bsalzburg\b|\binnsbruck\b|\bklagenfurt\b|\bösterreich\b/i,
      /\b\+43\b/,
    ],
  },
  {
    code: 'CH',
    nameCs: 'Švýcarsko',
    nameEn: 'Switzerland',
    regionLabel: 'Švýcarsko (CH)',
    tlds: ['.ch'],
    languages: ['DE-CH'],
    aliases: ['ch', 'che', 'svycarsko', 'švýcarsko', 'switzerland', 'schweiz', 'suisse'],
    contentSignals: [
      /\bche-\d{3}\.\d{3}\.\d{3}\b|\bchf\b/i,
      /\bzürich\b|\bzurich\b|\bbasel\b|\bbern\b|\bgenf\b|\bgeneva\b|\blausanne\b|\bschweiz\b|\bswitzerland\b/i,
      /\b\+41\b/,
    ],
  },
  {
    code: 'PL',
    nameCs: 'Polsko',
    nameEn: 'Poland',
    regionLabel: 'Polsko (PL)',
    tlds: ['.pl'],
    languages: ['PL'],
    aliases: ['pl', 'pol', 'polsko', 'poland', 'polska', 'polen', 'pologne'],
    contentSignals: [
      /\bnip\s?:?\s?\d{10}\b|\bkrs\s?:?\s?\d{10}\b|\bregon\b|\bpl\d{10}\b|\bsp\.\s?z\s?o\.o\./i,
      /\bwarszawa\b|\bwarsaw\b|\bpoznań\b|\bpoznan\b|\bwrocław\b|\bwroclaw\b|\bkraków\b|\bkrakow\b|\bgdańsk\b|\bgdansk\b|\błódź\b|\blodz\b|\bkatowice\b|\bszczecin\b/i,
      /\b\+48\b/,
    ],
  },
  {
    code: 'NL',
    nameCs: 'Nizozemsko',
    nameEn: 'Netherlands',
    regionLabel: 'Nizozemsko (NL)',
    tlds: ['.nl'],
    languages: ['NL'],
    aliases: ['nl', 'nld', 'nizozemsko', 'holandsko', 'netherlands', 'the netherlands', 'holland', 'nederland', 'niederlande'],
    contentSignals: [
      /\bkvk\b|\bbtw-nummer\b|\bnl\d{9}b\d{2}\b|\bb\.v\.\b/i,
      /\bamsterdam\b|\brotterdam\b|\butrecht\b|\beindhoven\b|\btilburg\b|\bvenlo\b|\bwaalwijk\b|\balmere\b|\bnederland\b/i,
      /\b\+31\b/,
    ],
  },
  {
    code: 'BE',
    nameCs: 'Belgie',
    nameEn: 'Belgium',
    regionLabel: 'Belgie (BE)',
    tlds: ['.be'],
    languages: ['NL-BE', 'FR-BE'],
    aliases: ['be', 'bel', 'belgie', 'belgium', 'belgië', 'belgie', 'belgique', 'belgien'],
    contentSignals: [
      /\bbe\s?0?\d{3}\.?\d{3}\.?\d{3}\b/i,
      /\bbrussel\b|\bbrussels\b|\bbruxelles\b|\bantwerp\b|\bantwerpen\b|\bgent\b|\bghent\b|\bliège\b|\bliege\b|\bmechelen\b|\bbelgië\b|\bbelgique\b/i,
      /\b\+32\b/,
    ],
  },
  {
    code: 'LU',
    nameCs: 'Lucembursko',
    nameEn: 'Luxembourg',
    regionLabel: 'Lucembursko (LU)',
    tlds: ['.lu'],
    languages: ['LB'],
    aliases: ['lu', 'lux', 'lucembursko', 'luxembourg', 'luxemburg'],
    contentSignals: [/\bluxembourg\b|\bluxemburg\b|\blu\d{8}\b/i, /\b\+352\b/],
  },
  {
    code: 'FR',
    nameCs: 'Francie',
    nameEn: 'France',
    regionLabel: 'Francie (FR)',
    tlds: ['.fr'],
    languages: ['FR'],
    aliases: ['fr', 'fra', 'francie', 'france', 'frankreich'],
    contentSignals: [
      /\bsiret\b|\bsiren\b|\brcs\b|\bfr[a-z0-9]{2}\d{9}\b|\bmentions légales\b|\bs\.a\.s\.\b|\bsarl\b/i,
      /\bparis\b|\blyon\b|\bmarseille\b|\blille\b|\bbordeaux\b|\btoulouse\b|\bnantes\b|\bstrasbourg\b|\blogistique e-commerce\b/i,
      /\b\+33\b/,
    ],
  },
  {
    code: 'ES',
    nameCs: 'Španělsko',
    nameEn: 'Spain',
    regionLabel: 'Španělsko (ES)',
    tlds: ['.es'],
    languages: ['ES'],
    aliases: ['es', 'esp', 'spanelsko', 'španělsko', 'spain', 'españa', 'espana', 'spanien'],
    contentSignals: [
      /\bcif\b|\bnif\b|\bes[a-z0-9]\d{7}[a-z0-9]\b|\baviso legal\b|\bs\.l\.\b/i,
      /\bmadrid\b|\bbarcelona\b|\bvalencia\b|\bsevilla\b|\bzaragoza\b|\bbilbao\b|\bespaña\b|\bfulfillment españa\b/i,
      /\b\+34\b/,
    ],
  },
  {
    code: 'PT',
    nameCs: 'Portugalsko',
    nameEn: 'Portugal',
    regionLabel: 'Portugalsko (PT)',
    tlds: ['.pt'],
    languages: ['PT'],
    aliases: ['pt', 'prt', 'portugalsko', 'portugal'],
    contentSignals: [/\blisboa\b|\blisbon\b|\bporto\b|\bportugal\b|\bpt\d{9}\b/i, /\b\+351\b/],
  },
  {
    code: 'IT',
    nameCs: 'Itálie',
    nameEn: 'Italy',
    regionLabel: 'Itálie (IT)',
    tlds: ['.it'],
    languages: ['IT'],
    aliases: ['it', 'ita', 'italie', 'itálie', 'italy', 'italia', 'italien'],
    contentSignals: [
      /\bp\.?\s?iva\b|\bpartita iva\b|\bit\d{11}\b|\bs\.r\.l\.\b|\bs\.p\.a\.\b/i,
      /\bmilano\b|\bmilan\b|\broma\b|\brome\b|\bbologna\b|\btorino\b|\bturin\b|\bbergamo\b|\bverona\b|\bitalia\b|\blogistica ecommerce\b/i,
      /\b\+39\b/,
    ],
  },
  {
    code: 'GB',
    nameCs: 'Velká Británie',
    nameEn: 'United Kingdom',
    regionLabel: 'Velká Británie (GB)',
    tlds: ['.co.uk', '.uk', '.org.uk'],
    languages: ['EN-GB'],
    aliases: ['gb', 'gbr', 'uk', 'velka britanie', 'velká británie', 'britanie', 'británie', 'united kingdom', 'great britain', 'england', 'britain', 'großbritannien'],
    contentSignals: [
      /\bcompany\s?(no|number)\b|\bgb\d{9}\b|\bregistered in england\b|\blimited\b.*\b(london|manchester|birmingham|leeds|bristol|milton keynes|northampton)\b/i,
      /\blondon\b|\bmanchester\b|\bbirmingham\b|\bleeds\b|\bbristol\b|\bnorthampton\b|\bmidlands\b|\bunited kingdom\b|\buk fulfilment\b/i,
      /\b\+44\b/,
    ],
  },
  {
    code: 'IE',
    nameCs: 'Irsko',
    nameEn: 'Ireland',
    regionLabel: 'Irsko (IE)',
    tlds: ['.ie'],
    languages: ['EN-IE'],
    aliases: ['ie', 'irl', 'irsko', 'ireland'],
    contentSignals: [/\bdublin\b|\bcork\b|\bgalway\b|\bireland\b|\beircode\b/i, /\b\+353\b/],
  },
  {
    code: 'SE',
    nameCs: 'Švédsko',
    nameEn: 'Sweden',
    regionLabel: 'Švédsko (SE)',
    tlds: ['.se'],
    languages: ['SV'],
    aliases: ['se', 'swe', 'svedsko', 'švédsko', 'sweden', 'sverige', 'schweden'],
    contentSignals: [
      /\borg\.?\s?nr\b|\bse\d{12}\b|\baktiebolag\b|\btredjepartslogistik\b/i,
      /\bstockholm\b|\bgöteborg\b|\bgothenburg\b|\bmalmö\b|\bmalmo\b|\bborås\b|\bjönköping\b|\bsverige\b|\bsweden\b/i,
      /\b\+46\b/,
    ],
  },
  {
    code: 'DK',
    nameCs: 'Dánsko',
    nameEn: 'Denmark',
    regionLabel: 'Dánsko (DK)',
    tlds: ['.dk'],
    languages: ['DA'],
    aliases: ['dk', 'dnk', 'dansko', 'dánsko', 'denmark', 'danmark', 'dänemark'],
    contentSignals: [
      /\bcvr\b|\bdk\d{8}\b|\baps\b/i,
      /\bkøbenhavn\b|\bcopenhagen\b|\baarhus\b|\bodense\b|\bkolding\b|\bdanmark\b|\bdenmark\b/i,
      /\b\+45\b/,
    ],
  },
  {
    code: 'NO',
    nameCs: 'Norsko',
    nameEn: 'Norway',
    regionLabel: 'Norsko (NO)',
    tlds: ['.no'],
    languages: ['NO', 'NB'],
    aliases: ['no', 'nor', 'norsko', 'norway', 'norge', 'norwegen'],
    contentSignals: [/\boslo\b|\bbergen\b|\btrondheim\b|\bnorge\b|\bnorway\b|\bmva\b/i, /\b\+47\b/],
  },
  {
    code: 'FI',
    nameCs: 'Finsko',
    nameEn: 'Finland',
    regionLabel: 'Finsko (FI)',
    tlds: ['.fi'],
    languages: ['FI'],
    aliases: ['fi', 'fin', 'finsko', 'finland', 'suomi', 'finnland'],
    contentSignals: [/\bhelsinki\b|\bvantaa\b|\bespoo\b|\btampere\b|\bturku\b|\bsuomi\b|\bfinland\b|\by-tunnus\b/i, /\b\+358\b/],
  },
  {
    code: 'HU',
    nameCs: 'Maďarsko',
    nameEn: 'Hungary',
    regionLabel: 'Maďarsko (HU)',
    tlds: ['.hu'],
    languages: ['HU'],
    aliases: ['hu', 'hun', 'madarsko', 'maďarsko', 'hungary', 'magyarország', 'magyarorszag', 'ungarn'],
    contentSignals: [
      /\bkft\.?\b|\bhu\d{8}\b|\badószám\b|\bwebshop logisztika\b|\bfulfillment magyarország\b/i,
      /\bbudapest\b|\bgyőr\b|\bdebrecen\b|\bszeged\b|\bszigetszentmiklós\b|\bmagyarország\b/i,
      /\b\+36\b/,
    ],
  },
  {
    code: 'RO',
    nameCs: 'Rumunsko',
    nameEn: 'Romania',
    regionLabel: 'Rumunsko (RO)',
    tlds: ['.ro'],
    languages: ['RO'],
    aliases: ['ro', 'rou', 'rumunsko', 'romania', 'românia', 'rumänien'],
    contentSignals: [
      /\bs\.r\.l\.?\b.*\b(bucure|bucharest|cluj|ilfov|românia|romania)/i,
      /\bcui\b|\bro\d{6,10}\b|\bbucurești\b|\bbucuresti\b|\bbucharest\b|\bcluj\b|\btimișoara\b|\bilfov\b|\bromânia\b/i,
      /\b\+40\b/,
    ],
  },
  {
    code: 'BG',
    nameCs: 'Bulharsko',
    nameEn: 'Bulgaria',
    regionLabel: 'Bulharsko (BG)',
    tlds: ['.bg'],
    languages: ['BG'],
    aliases: ['bg', 'bgr', 'bulharsko', 'bulgaria', 'българия', 'bulgarien'],
    contentSignals: [/\bsofia\b|\bсофия\b|\bplovdiv\b|\bvarna\b|\bbulgaria\b|\bбългария\b|\bbg\d{9,10}\b/i, /\b\+359\b/],
  },
  {
    code: 'SI',
    nameCs: 'Slovinsko',
    nameEn: 'Slovenia',
    regionLabel: 'Slovinsko (SI)',
    tlds: ['.si'],
    languages: ['SL'],
    aliases: ['si', 'svn', 'slovinsko', 'slovenia', 'slovenija', 'slowenien'],
    contentSignals: [/\bljubljana\b|\bmaribor\b|\bkoper\b|\bslovenija\b|\bslovenia\b|\bsi\d{8}\b/i, /\b\+386\b/],
  },
  {
    code: 'HR',
    nameCs: 'Chorvatsko',
    nameEn: 'Croatia',
    regionLabel: 'Chorvatsko (HR)',
    tlds: ['.hr'],
    languages: ['HR'],
    aliases: ['hr', 'hrv', 'chorvatsko', 'croatia', 'hrvatska', 'kroatien'],
    contentSignals: [/\bzagreb\b|\bsplit\b|\brijeka\b|\bhrvatska\b|\bcroatia\b|\boib\b|\bhr\d{11}\b/i, /\b\+385\b/],
  },
  {
    code: 'LT',
    nameCs: 'Litva',
    nameEn: 'Lithuania',
    regionLabel: 'Litva (LT)',
    tlds: ['.lt'],
    languages: ['LT'],
    aliases: ['lt', 'ltu', 'litva', 'lithuania', 'lietuva', 'litauen'],
    contentSignals: [/\bvilnius\b|\bkaunas\b|\bklaipėda\b|\blietuva\b|\blithuania\b|\buab\b/i, /\b\+370\b/],
  },
  {
    code: 'LV',
    nameCs: 'Lotyšsko',
    nameEn: 'Latvia',
    regionLabel: 'Lotyšsko (LV)',
    tlds: ['.lv'],
    languages: ['LV'],
    aliases: ['lv', 'lva', 'lotyssko', 'lotyšsko', 'latvia', 'latvija', 'lettland'],
    contentSignals: [/\briga\b|\brīga\b|\blatvija\b|\blatvia\b|\bsia\b/i, /\b\+371\b/],
  },
  {
    code: 'EE',
    nameCs: 'Estonsko',
    nameEn: 'Estonia',
    regionLabel: 'Estonsko (EE)',
    tlds: ['.ee'],
    languages: ['ET'],
    aliases: ['ee', 'est', 'estonsko', 'estonia', 'eesti', 'estland'],
    contentSignals: [/\btallinn\b|\btartu\b|\beesti\b|\bestonia\b|\boü\b/i, /\b\+372\b/],
  },
  {
    code: 'GR',
    nameCs: 'Řecko',
    nameEn: 'Greece',
    regionLabel: 'Řecko (GR)',
    tlds: ['.gr'],
    languages: ['EL'],
    aliases: ['gr', 'grc', 'recko', 'řecko', 'greece', 'hellas', 'griechenland'],
    contentSignals: [/\bathens\b|\bthessaloniki\b|\bgreece\b|\bελλάδα\b/i, /\b\+30\b/],
  },
  {
    code: 'CY',
    nameCs: 'Kypr',
    nameEn: 'Cyprus',
    regionLabel: 'Kypr (CY)',
    tlds: ['.cy'],
    languages: [],
    aliases: ['cy', 'cyp', 'kypr', 'cyprus'],
    contentSignals: [/\blimassol\b|\bnicosia\b|\bcyprus\b/i, /\b\+357\b/],
  },
  {
    code: 'MT',
    nameCs: 'Malta',
    nameEn: 'Malta',
    regionLabel: 'Malta (MT)',
    tlds: ['.mt'],
    languages: [],
    aliases: ['mt', 'mlt', 'malta'],
    contentSignals: [/\bvalletta\b|\bmalta\b/i, /\b\+356\b/],
  },
  {
    code: 'US',
    nameCs: 'USA',
    nameEn: 'United States',
    regionLabel: 'USA (US)',
    tlds: ['.us'],
    languages: ['EN-US'],
    aliases: ['us', 'usa', 'united states', 'spojene staty', 'spojené státy', 'america'],
    contentSignals: [
      /\bnew york\b|\bchicago\b|\bsan francisco\b|\bcalifornia\b|\btexas\b|\bdelaware\b|\binc\.\b.*\b(usa|united states|ny|ca|tx|il)\b/i,
    ],
  },
  {
    code: 'CN',
    nameCs: 'Čína',
    nameEn: 'China',
    regionLabel: 'Čína (CN)',
    tlds: ['.cn'],
    languages: ['ZH'],
    aliases: ['cn', 'chn', 'cina', 'čína', 'china'],
    contentSignals: [/\bshanghai\b|\bshenzhen\b|\bbeijing\b|\bguangzhou\b|\bchina\b/i],
  },
  {
    code: 'EU',
    nameCs: 'Evropa (EU)',
    nameEn: 'Europe (EU)',
    regionLabel: 'Evropa (EU)',
    tlds: ['.eu'],
    languages: [],
    aliases: ['eu', 'eur', 'evropa', 'europe', 'pan-eu', 'cee', 'dach', 'benelux', 'nordics', 'balkans', 'baltics', 'evropa (eu)'],
    contentSignals: [/\beuropean\b|\beu-wide\b|\bpan-european\b|\beuropa\b|\bevrop/i],
  },
  {
    code: 'GLOBAL',
    nameCs: 'Globální',
    nameEn: 'Global',
    regionLabel: 'Globální (GLOBAL)',
    tlds: [],
    languages: [],
    aliases: ['global', 'globální', 'globalni', 'world', 'worldwide', 'celý svět', 'international', 'mezinárodní'],
    contentSignals: [],
  },
];

const EU_ENTRY = COUNTRY_CODEBOOK.find((c) => c.code === 'EU')!;
const GLOBAL_ENTRY = COUNTRY_CODEBOOK.find((c) => c.code === 'GLOBAL')!;

function stripDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function getCountryByCode(code?: string | null): CountryCodeEntry | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  const mapped = upper === 'UK' ? 'GB' : upper;
  return COUNTRY_CODEBOOK.find((c) => c.code === mapped) || null;
}

/**
 * Normalizes any free-text country/region string into a canonical unified codebook entry.
 */
export function normalizeCountryToCodebook(
  raw?: string | null,
  fallback: 'EU' | 'GLOBAL' = 'EU',
): CountryCodeEntry {
  if (!raw || !raw.trim()) {
    return fallback === 'GLOBAL' ? GLOBAL_ENTRY : EU_ENTRY;
  }

  const cleaned = raw.trim();

  // Direct ISO code match (e.g. "DE", "CZ", "UK", "Česko (CZ)")
  const parenCode = cleaned.match(/\(([A-Z]{2,6})\)/i);
  if (parenCode) {
    const byParen = getCountryByCode(parenCode[1]);
    if (byParen) return byParen;
  }

  const directCode = getCountryByCode(cleaned);
  if (directCode) return directCode;

  const norm = stripDiacritics(cleaned);

  // Exact alias match
  for (const entry of COUNTRY_CODEBOOK) {
    if (
      stripDiacritics(entry.nameCs) === norm ||
      stripDiacritics(entry.nameEn) === norm ||
      entry.aliases.some((a) => stripDiacritics(a) === norm)
    ) {
      return entry;
    }
  }

  // Substring token match for compound strings like "Německo / Evropa" or "Spain & Italy"
  const tokens = norm.split(/[/,&|()]+/).map((s) => s.trim()).filter(Boolean);
  for (const tok of tokens) {
    for (const entry of COUNTRY_CODEBOOK) {
      if (entry.code === 'EU' || entry.code === 'GLOBAL') continue;
      if (
        stripDiacritics(entry.nameCs) === tok ||
        stripDiacritics(entry.nameEn) === tok ||
        entry.aliases.some((a) => stripDiacritics(a) === tok)
      ) {
        return entry;
      }
    }
  }

  for (const entry of COUNTRY_CODEBOOK) {
    if (entry.code === 'EU' || entry.code === 'GLOBAL') continue;
    if (
      norm.includes(stripDiacritics(entry.nameCs)) ||
      norm.includes(stripDiacritics(entry.nameEn)) ||
      entry.aliases.some((a) => a.length >= 4 && norm.includes(stripDiacritics(a)))
    ) {
      return entry;
    }
  }

  if (norm.includes('global') || norm.includes('world') || norm.includes('svet')) {
    return GLOBAL_ENTRY;
  }
  if (norm.includes('europ') || norm.includes('evrop') || norm.includes('dach') || norm.includes('benelux') || norm.includes('cee')) {
    return EU_ENTRY;
  }

  return fallback === 'GLOBAL' ? GLOBAL_ENTRY : EU_ENTRY;
}

/**
 * Automatically detects the canonical country from a crawled web URL, HTML/text content,
 * detected language, and optional linked provider country.
 */
export function detectCountryFromWebContent(input: {
  url: string;
  title?: string;
  text?: string;
  language?: string;
  providerCountry?: string | null;
}): CountryCodeEntry {
  const scores = new Map<string, number>();
  const addScore = (code: string, pts: number) => {
    scores.set(code, (scores.get(code) || 0) + pts);
  };

  let host = '';
  let pathname = '';
  try {
    const parsed = new URL(input.url);
    host = parsed.hostname.toLowerCase();
    pathname = parsed.pathname.toLowerCase();
  } catch {
    // ignore invalid URL
  }

  // 1. ccTLD signal (strongest deterministic signal for country-specific domains)
  let matchedTldCode: string | null = null;
  for (const entry of COUNTRY_CODEBOOK) {
    if (entry.code === 'EU' || entry.code === 'GLOBAL') continue;
    for (const tld of entry.tlds) {
      if (host.endsWith(tld)) {
        matchedTldCode = entry.code;
        addScore(entry.code, 10);
        break;
      }
    }
    if (matchedTldCode) break;
  }

  if (!matchedTldCode && host.endsWith('.eu')) {
    addScore('EU', 3);
  }

  // 2. URL locale segment (e.g. /de/, /cs/, /nl-nl/, /fr/, /pl/, /en-gb/)
  const pathLocaleMatch = pathname.match(/^\/([a-z]{2})(?:[-_]([a-z]{2}))?(?:\/|$)/i);
  if (pathLocaleMatch) {
    const seg1 = pathLocaleMatch[1].toUpperCase();
    const seg2 = pathLocaleMatch[2]?.toUpperCase();
    const bySeg2 = seg2 ? getCountryByCode(seg2) : null;
    if (bySeg2 && bySeg2.code !== 'EU' && bySeg2.code !== 'GLOBAL') {
      addScore(bySeg2.code, 5);
    } else {
      const langToCountry: Record<string, string> = {
        CS: 'CZ',
        CZ: 'CZ',
        SK: 'SK',
        DE: 'DE',
        PL: 'PL',
        NL: 'NL',
        FR: 'FR',
        ES: 'ES',
        IT: 'IT',
        PT: 'PT',
        HU: 'HU',
        RO: 'RO',
        BG: 'BG',
        SV: 'SE',
        SE: 'SE',
        DA: 'DK',
        DK: 'DK',
        FI: 'FI',
        NO: 'NO',
        HR: 'HR',
        SL: 'SI',
        SI: 'SI',
        LT: 'LT',
        LV: 'LV',
        ET: 'EE',
        EE: 'EE',
        EL: 'GR',
        GR: 'GR',
        UK: 'GB',
        GB: 'GB',
      };
      if (langToCountry[seg1]) {
        addScore(langToCountry[seg1], 4);
      }
    }
  }

  // 3. Crawled page title + text content signals (VAT IDs, cities, legal suffixes, phone codes)
  const sample = `${input.title || ''}\n${(input.text || '').slice(0, 14000)}`;
  if (sample.trim().length > 0) {
    for (const entry of COUNTRY_CODEBOOK) {
      if (entry.code === 'EU' || entry.code === 'GLOBAL') continue;
      for (const regex of entry.contentSignals) {
        if (regex.test(sample)) {
          addScore(entry.code, 4);
        }
      }
    }
    if (EU_ENTRY.contentSignals.some((r) => r.test(sample))) {
      addScore('EU', 1);
    }
  }

  // 4. Linked provider country (strong context when source belongs to a known operator)
  if (input.providerCountry) {
    const normProv = normalizeCountryToCodebook(input.providerCountry, 'EU');
    if (normProv.code !== 'EU' && normProv.code !== 'GLOBAL') {
      addScore(normProv.code, 6);
    }
  }

  // 5. Language cue (tie-breaker for unambiguous country languages)
  const langUpper = (input.language || '').trim().toUpperCase().slice(0, 2);
  const unambiguousLangMap: Record<string, string> = {
    CS: 'CZ',
    CZ: 'CZ',
    SK: 'SK',
    PL: 'PL',
    HU: 'HU',
    RO: 'RO',
    BG: 'BG',
    IT: 'IT',
    NL: 'NL',
    SV: 'SE',
    DA: 'DK',
    FI: 'FI',
    NO: 'NO',
    LT: 'LT',
    LV: 'LV',
    ET: 'EE',
    HR: 'HR',
    SL: 'SI',
    EL: 'GR',
  };
  if (unambiguousLangMap[langUpper]) {
    addScore(unambiguousLangMap[langUpper], 3);
  } else if (langUpper === 'DE' && !scores.has('AT') && !scores.has('CH')) {
    addScore('DE', 2);
  } else if (langUpper === 'FR' && !scores.has('BE') && !scores.has('CH')) {
    addScore('FR', 2);
  } else if (langUpper === 'ES') {
    addScore('ES', 2);
  }

  // Pick highest scoring country
  let bestCode: string | null = null;
  let bestScore = 0;
  for (const [code, score] of scores.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestCode = code;
    }
  }

  if (bestCode && bestScore >= 2) {
    return getCountryByCode(bestCode) || EU_ENTRY;
  }

  return host.endsWith('.eu') ? EU_ENTRY : GLOBAL_ENTRY;
}

/**
 * Detects a unified codebook country/region from a search query and language.
 */
export function detectCountryFromQuery(query: string, language?: string): CountryCodeEntry {
  const norm = stripDiacritics(query);
  for (const entry of COUNTRY_CODEBOOK) {
    if (entry.code === 'EU' || entry.code === 'GLOBAL') continue;
    const matchedAlias = entry.aliases.some(
      (a) => a.length >= 4 && new RegExp(`\\b${stripDiacritics(a)}\\b`, 'i').test(norm),
    );
    if (matchedAlias) return entry;
  }

  const langUpper = (language || '').trim().toUpperCase();
  const byLang: Record<string, string> = {
    CS: 'CZ',
    SK: 'SK',
    DE: 'DE',
    PL: 'PL',
    NL: 'NL',
    FR: 'FR',
    ES: 'ES',
    IT: 'IT',
    HU: 'HU',
    RO: 'RO',
    SV: 'SE',
    DA: 'DK',
  };
  if (byLang[langUpper]) {
    return getCountryByCode(byLang[langUpper]) || EU_ENTRY;
  }

  if (norm.includes('global') || norm.includes('world') || norm.includes('usa')) {
    return GLOBAL_ENTRY;
  }
  return EU_ENTRY;
}

/**
 * Normalizes an array of served country codes to unified ISO alpha-2 codes.
 */
export function normalizeCountriesServed(rawList?: string[], fallbackCode = 'EU'): string[] {
  const result = new Set<string>();
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item || typeof item !== 'string') continue;
      const entry = normalizeCountryToCodebook(item, 'EU');
      if (entry.code !== 'GLOBAL') {
        result.add(entry.code);
      }
    }
  }
  if (result.size === 0) {
    const fb = getCountryByCode(fallbackCode);
    result.add(fb ? fb.code : 'EU');
  }
  return Array.from(result).slice(0, 12);
}
