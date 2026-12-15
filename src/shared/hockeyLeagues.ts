// HOCKEY INTELLIGENCE 2.0 — the league registry seed, country helpers and league-quality translation.
// The registry lives in the database (hk_leagues): these are the built-in rows it starts with. Users can
// add competitions or change a league's provider without a rebuild. A league's `provider` says where its
// data comes from: 'nhl' and 'liiga' are open public feeds; 'hockeytech' is the stats platform several
// North American leagues use, which needs a key the league issues (not bundled); 'none' means no open
// data source is connected and the league page shows identity (Wikidata) plus whatever career rows the
// NHL database holds for players who played there.

export type LeagueLevel = 'pro' | 'junior' | 'college' | 'international'
export type LeagueRegion = 'north-america' | 'eurasia' | 'europe' | 'international'
export type LeagueProvider = 'nhl' | 'liiga' | 'hockeytech' | 'none'

export interface LeagueSeed {
  id: string
  name: string
  short: string
  region: LeagueRegion
  /** ISO 3166-1 alpha-2 codes, comma-separated; null for international competitions. */
  country: string | null
  level: LeagueLevel
  /** 1 = the top division in its country (or the top tier of its competition). */
  tier: number | null
  format: string
  /** Names other sources use for it (the NHL's leagueAbbrev, older names). */
  aliases: string[]
  /** NHL-equivalency factor (approximate, from public research); null = not established, never translated. */
  nhle: number | null
  provider: LeagueProvider
  config?: Record<string, string>
  /** Search phrase used to find the league's Wikidata item (identity, country, logo licence). */
  wiki?: string
}

const L = (
  id: string,
  name: string,
  short: string,
  region: LeagueRegion,
  country: string | null,
  level: LeagueLevel,
  tier: number | null,
  aliases: string[],
  nhle: number | null,
  provider: LeagueProvider = 'none',
  extra: Partial<LeagueSeed> = {}
): LeagueSeed => ({
  id,
  name,
  short,
  region,
  country,
  level,
  tier,
  format: level === 'international' ? 'Tournament: group stage and knockout rounds' : 'Regular season and playoffs',
  aliases,
  nhle,
  provider,
  ...extra
})

export const LEAGUE_SEED: LeagueSeed[] = [
  // North America
  L('NHL', 'National Hockey League', 'NHL', 'north-america', 'CA,US', 'pro', 1, ['NHL'], 1, 'nhl'),
  L('AHL', 'American Hockey League', 'AHL', 'north-america', 'CA,US', 'pro', 2, ['AHL'], 0.39, 'hockeytech', { config: { clientCode: 'ahl' } }),
  L('ECHL', 'ECHL', 'ECHL', 'north-america', 'CA,US', 'pro', 3, ['ECHL'], null, 'hockeytech', { config: { clientCode: 'echl' }, wiki: 'ECHL' }),
  L('OHL', 'Ontario Hockey League', 'OHL', 'north-america', 'CA,US', 'junior', 1, ['OHL'], 0.14, 'hockeytech', { config: { clientCode: 'ohl' } }),
  L('WHL', 'Western Hockey League', 'WHL', 'north-america', 'CA,US', 'junior', 1, ['WHL'], 0.14, 'hockeytech', { config: { clientCode: 'whl' } }),
  L('QMJHL', 'Quebec Maritimes Junior Hockey League', 'QMJHL', 'north-america', 'CA', 'junior', 1, ['QMJHL', 'LHJMQ'], 0.11, 'hockeytech', {
    config: { clientCode: 'lhjmq' },
    wiki: 'Quebec Maritimes Junior Hockey League'
  }),
  L('NCAA', 'NCAA Division I', 'NCAA', 'north-america', 'US', 'college', 1, ['NCAA', 'NCAA (NCHC)', 'BIG10', 'BIG 10', 'HE', 'NCHC', 'ECAC', 'AHA', 'CCHA'], 0.19, 'none', { wiki: "NCAA Division I men's ice hockey" }),
  L('USHL', 'United States Hockey League', 'USHL', 'north-america', 'US', 'junior', 1, ['USHL'], 0.1, 'hockeytech', { config: { clientCode: 'ushl' } }),
  L('NTDP', 'U.S. National Team Development Program', 'NTDP', 'north-america', 'US', 'junior', null, ['NTDP', 'USNTDP', 'USDP', 'USA-S17', 'USA-S16', 'USA-S15'], 0.12, 'none', {
    wiki: 'National Team Development Program'
  }),
  L('BCHL', 'British Columbia Hockey League', 'BCHL', 'north-america', 'CA', 'junior', 2, ['BCHL'], 0.06, 'hockeytech', { config: { clientCode: 'bchl' } }),
  L('NAHL', 'North American Hockey League', 'NAHL', 'north-america', 'US', 'junior', 2, ['NAHL'], null),
  L('AJHL', 'Alberta Junior Hockey League', 'AJHL', 'north-america', 'CA', 'junior', 2, ['AJHL'], 0.05),
  L('SJHL', 'Saskatchewan Junior Hockey League', 'SJHL', 'north-america', 'CA', 'junior', 2, ['SJHL'], null),
  L('OJHL', 'Ontario Junior Hockey League', 'OJHL', 'north-america', 'CA', 'junior', 2, ['OJHL'], null),
  L('CCHL', 'Central Canada Hockey League', 'CCHL', 'north-america', 'CA', 'junior', 2, ['CCHL'], null),
  L('USHS', 'U.S. high school and prep hockey', 'USHS', 'north-america', 'US', 'junior', null, ['USHS-Prep', 'USHS-MN', 'USHS-CA', 'USHS-MI', 'USHS-MA'], null, 'none', { wiki: '' }),
  // Russia and Eurasia
  L('KHL', 'Kontinental Hockey League', 'KHL', 'eurasia', 'RU', 'pro', 1, ['KHL'], 0.77),
  L('VHL', 'Supreme Hockey League (VHL)', 'VHL', 'eurasia', 'RU', 'pro', 2, ['VHL'], 0.27, 'none', { wiki: 'Supreme Hockey League' }),
  L('MHL', 'Junior Hockey League (MHL)', 'MHL', 'eurasia', 'RU', 'junior', 1, ['MHL'], 0.14, 'none', { wiki: 'Junior Hockey League' }),
  L('RUS-U18', 'Russian U18 and U17 competitions', 'Russia U18', 'eurasia', 'RU', 'junior', null, ['Russia U18', 'Russia U17', 'Russia U16'], null, 'none', { wiki: '' }),
  // Europe
  L('SHL', 'Swedish Hockey League', 'SHL', 'europe', 'SE', 'pro', 1, ['SHL', 'SEL'], 0.57),
  L('HA', 'HockeyAllsvenskan', 'Allsvenskan', 'europe', 'SE', 'pro', 2, ['HockeyAllsvenskan', 'Allsvenskan'], 0.3),
  L('J20', 'J20 Nationell', 'J20', 'europe', 'SE', 'junior', 1, ['J20 Nationell', 'J20 Nat', 'U20 Nationell', 'J20 Region'], 0.1, 'none', { wiki: 'J20 Nationell' }),
  L('LIIGA', 'Liiga', 'Liiga', 'europe', 'FI', 'pro', 1, ['Liiga', 'SM-liiga', 'SM_liiga'], 0.44, 'liiga', { wiki: 'Liiga' }),
  L('MESTIS', 'Mestis', 'Mestis', 'europe', 'FI', 'pro', 2, ['Mestis'], 0.18, 'none', { wiki: 'Mestis' }),
  L('U20SM', 'U20 SM-sarja', 'U20 SM', 'europe', 'FI', 'junior', 1, ['U20 SM-sarja', 'Jr. A SM-liiga', 'U20 SM-liiga'], 0.09, 'none', { wiki: '' }),
  L('DEL', 'Deutsche Eishockey Liga', 'DEL', 'europe', 'DE', 'pro', 1, ['DEL'], 0.4),
  L('DEL2', 'DEL2', 'DEL2', 'europe', 'DE', 'pro', 2, ['DEL2'], null, 'none', { wiki: 'DEL2' }),
  L('NL', 'National League (Switzerland)', 'NL', 'europe', 'CH', 'pro', 1, ['NL', 'NLA', 'Swiss'], 0.46, 'none', { wiki: 'National League' }),
  L('SL', 'Swiss League', 'SL', 'europe', 'CH', 'pro', 2, ['SL', 'NLB', 'Swiss-2'], null, 'none', { wiki: 'Swiss League' }),
  L('CZE', 'Czech Extraliga', 'Extraliga', 'europe', 'CZ', 'pro', 1, ['Czechia', 'Czech', 'ELH', 'ExtraLiga'], 0.4, 'none', { wiki: 'Czech Extraliga' }),
  L('SVK', 'Slovak Extraliga', 'Slovak Extraliga', 'europe', 'SK', 'pro', 1, ['Slovakia', 'Slovak'], null, 'none', { wiki: 'Slovak Extraliga' }),
  L('ICEHL', 'ICE Hockey League', 'ICEHL', 'europe', 'AT', 'pro', 1, ['ICEHL', 'EBEL', 'ICE', 'Austria'], null, 'none', { wiki: 'ICE Hockey League' }),
  L('NOR', 'Fjordkraft-ligaen (EliteHockey Ligaen)', 'Fjordkraft-ligaen', 'europe', 'NO', 'pro', 1, ['Norway', 'EliteHockey Ligaen', 'Fjordkraft-ligaen'], null, 'none', { wiki: 'EliteHockey Ligaen' }),
  L('DEN', 'Metal Ligaen', 'Metal Ligaen', 'europe', 'DK', 'pro', 1, ['Denmark', 'Metal Ligaen'], null, 'none', { wiki: 'Metal Ligaen' }),
  L('EIHL', 'Elite Ice Hockey League', 'EIHL', 'europe', 'GB', 'pro', 1, ['EIHL', 'UK'], null),
  L('FRA', 'Ligue Magnus', 'Ligue Magnus', 'europe', 'FR', 'pro', 1, ['France', 'Ligue Magnus'], null, 'none', { wiki: 'Ligue Magnus' }),
  L('POL', 'Polska Hokej Liga', 'PHL', 'europe', 'PL', 'pro', 1, ['Poland', 'PHL'], null, 'none', { wiki: 'Polska Hokej Liga' }),
  L('CHL-EU', 'Champions Hockey League', 'CHL', 'europe', null, 'pro', null, ['Champions HL'], null, 'none', { wiki: 'Champions Hockey League', format: 'European club tournament: group stage and knockout rounds' }),
  // International
  L('WC', 'IIHF World Championship', 'World Championship', 'international', null, 'international', 1, ['WC', 'WC-A'], null, 'none', { wiki: 'IIHF World Championship' }),
  L('WC-D', 'IIHF World Championship divisions', 'WC divisions', 'international', null, 'international', 2, ['WC-D1A', 'WC-D1B', 'WC-D2A', 'WC-D2B', 'WC D1A', 'WC D1B'], null, 'none', { wiki: '' }),
  L('WJC', 'IIHF World Junior Championship', 'World Juniors', 'international', null, 'international', 1, ['WJC-20', 'WJC-A', 'WJC'], null, 'none', { wiki: 'IIHF World Junior Championship' }),
  L('WJC-D', 'World Junior Championship divisions', 'WJC divisions', 'international', null, 'international', 2, ['WJC-20 D1A', 'WJC-20 D1B', 'WJC-20 D2A', 'WJC-20 D2B'], null, 'none', { wiki: '' }),
  L('U18', 'IIHF U18 World Championship', 'U18 Worlds', 'international', null, 'international', 1, ['WJC-18', 'WJ18-A', 'WJC-18 D1A', 'WJC-18 D2A'], null, 'none', { wiki: 'IIHF World U18 Championship' }),
  L('OG', 'Olympic Games ice hockey', 'Olympics', 'international', null, 'international', 1, ['OG', 'Olympics'], null, 'none', { wiki: 'Ice hockey at the Olympic Games' }),
  L('HG', 'Hlinka Gretzky Cup', 'Hlinka Gretzky', 'international', null, 'international', null, ['Hlinka Gretzky Cup', 'Hlinka-Gretzky'], null),
  L('WHC17', 'World Under-17 Hockey Challenge', 'U17 Challenge', 'international', null, 'international', null, ['WHC-17'], null, 'none', { wiki: 'World U-17 Hockey Challenge' }),
  L('WCUP', 'World Cup of Hockey', 'World Cup', 'international', null, 'international', null, ['WCup'], null),
  L('4N', '4 Nations Face-Off', '4 Nations', 'international', null, 'international', null, ['4 Nations'], null)
]

/** The registry id for a league name as another source spells it (case-insensitive), or null. */
export function leagueIdOf(name: string, registry: { id: string; aliases: string[] }[] = LEAGUE_SEED): string | null {
  const k = name.trim().toLowerCase()
  if (!k) return null
  const hit = registry.find((l) => l.id.toLowerCase() === k || l.aliases.some((a) => a.toLowerCase() === k))
  return hit?.id ?? null
}

/**
 * League-adjusted production: points per 82 games translated to an NHL equivalent with the league's factor.
 * Null when the league has no established factor; such seasons are shown raw and labelled "not translated".
 */
export function leagueAdjusted(pts: number, gp: number, factor: number | null): number | null {
  if (factor === null || !(gp > 0)) return null
  return (pts / gp) * 82 * factor
}

// ---------------------------------------------------------------- countries
/** ISO alpha-3 (as the NHL and Liiga use) → alpha-2 and English name. */
export const COUNTRIES: Record<string, [string, string]> = {
  CAN: ['CA', 'Canada'],
  USA: ['US', 'United States'],
  SWE: ['SE', 'Sweden'],
  FIN: ['FI', 'Finland'],
  RUS: ['RU', 'Russia'],
  CZE: ['CZ', 'Czechia'],
  SVK: ['SK', 'Slovakia'],
  DEU: ['DE', 'Germany'],
  GER: ['DE', 'Germany'],
  CHE: ['CH', 'Switzerland'],
  SUI: ['CH', 'Switzerland'],
  AUT: ['AT', 'Austria'],
  NOR: ['NO', 'Norway'],
  DNK: ['DK', 'Denmark'],
  DEN: ['DK', 'Denmark'],
  GBR: ['GB', 'Great Britain'],
  FRA: ['FR', 'France'],
  POL: ['PL', 'Poland'],
  LVA: ['LV', 'Latvia'],
  LAT: ['LV', 'Latvia'],
  BLR: ['BY', 'Belarus'],
  KAZ: ['KZ', 'Kazakhstan'],
  SVN: ['SI', 'Slovenia'],
  SLO: ['SI', 'Slovenia'],
  UKR: ['UA', 'Ukraine'],
  NLD: ['NL', 'Netherlands'],
  ITA: ['IT', 'Italy'],
  JPN: ['JP', 'Japan'],
  CHN: ['CN', 'China'],
  AUS: ['AU', 'Australia'],
  HUN: ['HU', 'Hungary'],
  EST: ['EE', 'Estonia'],
  LTU: ['LT', 'Lithuania'],
  KOR: ['KR', 'South Korea'],
  BRA: ['BR', 'Brazil'],
  NGA: ['NG', 'Nigeria'],
  ZAF: ['ZA', 'South Africa'],
  JAM: ['JM', 'Jamaica'],
  HRV: ['HR', 'Croatia'],
  SRB: ['RS', 'Serbia'],
  ROU: ['RO', 'Romania'],
  BGR: ['BG', 'Bulgaria'],
  ISR: ['IL', 'Israel'],
  ESP: ['ES', 'Spain'],
  BEL: ['BE', 'Belgium'],
  ISL: ['IS', 'Iceland'],
  IRL: ['IE', 'Ireland'],
  MEX: ['MX', 'Mexico'],
  NZL: ['NZ', 'New Zealand'],
  TWN: ['TW', 'Taiwan'],
  VEN: ['VE', 'Venezuela'],
  HTI: ['HT', 'Haiti'],
  BHS: ['BS', 'Bahamas'],
  TTO: ['TT', 'Trinidad and Tobago'],
  LBN: ['LB', 'Lebanon'],
  TZA: ['TZ', 'Tanzania'],
  KEN: ['KE', 'Kenya'],
  GHA: ['GH', 'Ghana'],
  BRB: ['BB', 'Barbados'],
  GUY: ['GY', 'Guyana'],
  KOS: ['XK', 'Kosovo'],
  ARG: ['AR', 'Argentina']
}
const NAME2: Record<string, string> = Object.fromEntries(Object.values(COUNTRIES).map(([a2, n]) => [a2, n]))

/** Two-letter code for a country code of either length (null when unknown). */
export function iso2(code: string | null | undefined): string | null {
  const c = String(code ?? '')
    .trim()
    .toUpperCase()
  if (/^[A-Z]{2}$/.test(c)) return c
  return COUNTRIES[c]?.[0] ?? null
}
export function countryName(code: string | null | undefined): string | null {
  const c2 = iso2(code)
  return c2 ? (NAME2[c2] ?? c2) : null
}
/** Flag emoji from regional-indicator symbols (system font; no image assets needed). GB uses the UK flag. */
export function flag(code: string | null | undefined): string {
  const c2 = iso2(code)
  if (!c2 || c2 === 'XK') return ''
  return String.fromCodePoint(...[...c2].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65))
}

/** Hosts the image service fetches from (official league/club asset hosts and Wikimedia Commons). */
export const ASSET_HOSTS = ['assets.nhle.com', 'cdn.builder.io', 'liiga-backend-prod.s3.eu-north-1.amazonaws.com', 'upload.wikimedia.org', 'commons.wikimedia.org', 'assets.leaguestat.com', 'lscluster.hockeytech.com']
export function assetAllowed(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && ASSET_HOSTS.includes(u.hostname)
  } catch {
    return false
  }
}
/** The interface's URL for a remote hockey image: always via the local cache, where the main process enforces the allowed hosts. */
export const assetSrc = (url: string | null | undefined): string | null => (url && /^https?:\/\//.test(url) ? `jarvis-media://hockey/img?u=${encodeURIComponent(url)}` : null)

/** National capitals [latitude, longitude] for the hockey world map (markers sit at capitals, not centroids). */
export const CAPITALS: Record<string, [number, number]> = {
  CA: [45.42, -75.7], US: [38.9, -77.04], SE: [59.33, 18.07], FI: [60.17, 24.94], RU: [55.76, 37.62], CZ: [50.08, 14.44], SK: [48.15, 17.11], DE: [52.52, 13.4],
  CH: [46.95, 7.45], AT: [48.21, 16.37], NO: [59.91, 10.75], DK: [55.68, 12.57], GB: [51.51, -0.13], FR: [48.86, 2.35], PL: [52.23, 21.01], LV: [56.95, 24.11],
  BY: [53.9, 27.57], KZ: [51.17, 71.45], SI: [46.06, 14.51], UA: [50.45, 30.52], NL: [52.37, 4.9], IT: [41.9, 12.5], JP: [35.68, 139.69], CN: [39.9, 116.4],
  AU: [-35.28, 149.13], HU: [47.5, 19.04], EE: [59.44, 24.75], LT: [54.69, 25.28], KR: [37.57, 126.98], HR: [45.81, 15.98], RS: [44.79, 20.45], RO: [44.43, 26.1],
  BG: [42.7, 23.32], IL: [31.77, 35.21], ES: [40.42, -3.7], BE: [50.85, 4.35], IS: [64.15, -21.94], IE: [53.35, -6.26], MX: [19.43, -99.13], NZ: [-41.29, 174.78]
}
