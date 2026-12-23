// Public scientific data sources, used through their documented public interfaces:
//   • NASA Exoplanet Archive TAP (https://exoplanetarchive.ipac.caltech.edu/docs/TAP/usingTAP.html):
//     confirmed planets (pscomppars), TESS Objects of Interest (toi), Kepler KOIs (cumulative).
//   • MAST (https://mast.stsci.edu/api/v0/): TESS SPOC 2-minute light curves (CAOM queries, products,
//     file download).
//   • arXiv API (https://info.arxiv.org/help/api/): astro-ph.EP papers — at most one request every
//     3 seconds, as arXiv asks.
//   • NASA Technical Reports Server (https://ntrs.nasa.gov/api): NASA reports.
//   • NASA ADS (https://ui.adsabs.harvard.edu/help/api/): needs the user's own API token (optional).
// Requests carry no private JARVIS information — only the scientific query. Responses are treated
// as untrusted data: parsed as JSON/XML text, sizes bounded, nothing executed.

export type SourceId = 'exoplanetArchive' | 'mast' | 'arxiv' | 'ntrs' | 'ads'
export const SOURCE_NAME: Record<SourceId, string> = { exoplanetArchive: 'NASA Exoplanet Archive', mast: 'MAST (Kepler/K2/TESS)', arxiv: 'arXiv astro-ph.EP', ntrs: 'NASA Technical Reports Server', ads: 'NASA Astrophysics Data System' }
const MIN_GAP: Record<SourceId, number> = { exoplanetArchive: 1000, mast: 500, arxiv: 3100, ntrs: 1000, ads: 1000 }
const UA = 'JARVIS-ScientificIntelligence/1.0 (personal research client)'

export class SourceError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean
  ) {
    super(message)
  }
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

export class Http {
  private last = new Map<SourceId, number>()
  status = new Map<SourceId, { ok: boolean; at: string; detail: string }>()
  constructor(
    private fetcher: Fetcher = (u, i) => fetch(u, i),
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private gaps: Partial<Record<SourceId, number>> = {}
  ) {}

  /** Polite request with per-source spacing, timeouts and retries (429/5xx/network). */
  async request(source: SourceId, url: string, o: { init?: RequestInit; maxBytes?: number; timeoutMs?: number; retries?: number; binary?: boolean } = {}): Promise<Buffer> {
    const retries = o.retries ?? 3
    let lastErr: unknown
    for (let attempt = 0; attempt <= retries; attempt++) {
      const gap = this.gaps[source] ?? MIN_GAP[source]
      const wait = (this.last.get(source) ?? 0) + gap - Date.now()
      if (wait > 0) await this.sleep(wait)
      this.last.set(source, Date.now())
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 60_000)
      try {
        const r = await this.fetcher(url, { ...o.init, headers: { 'User-Agent': UA, ...(o.init?.headers ?? {}) }, signal: ac.signal, redirect: 'follow' })
        if (r.status === 429 || r.status >= 500) throw new SourceError(`${SOURCE_NAME[source]} answered ${r.status}.`, true)
        if (r.status === 401 || r.status === 403) throw new SourceError(`${SOURCE_NAME[source]} refused access (${r.status}) — check the API token.`, false)
        if (!r.ok) throw new SourceError(`${SOURCE_NAME[source]} answered ${r.status}.`, false)
        const len = Number(r.headers.get('content-length') ?? 0)
        const max = o.maxBytes ?? 50 * 1024 * 1024
        if (len > max) throw new SourceError(`Response too large (${len} bytes).`, false)
        const buf = Buffer.from(await r.arrayBuffer())
        if (buf.length > max) throw new SourceError('Response too large.', false)
        this.status.set(source, { ok: true, at: new Date().toISOString(), detail: 'OK' })
        return buf
      } catch (e) {
        lastErr = e
        const retryable = e instanceof SourceError ? e.retryable : true
        if (!retryable || attempt === retries) break
        await this.sleep(Math.min(60_000, 2000 * 2 ** attempt))
      } finally {
        clearTimeout(timer)
      }
    }
    const msg = lastErr instanceof Error ? (lastErr.name === 'AbortError' ? 'timed out' : lastErr.message) : String(lastErr)
    this.status.set(source, { ok: false, at: new Date().toISOString(), detail: msg })
    throw lastErr instanceof SourceError ? lastErr : new SourceError(`${SOURCE_NAME[source]}: ${msg}`, true)
  }
  async json<T>(source: SourceId, url: string, init?: RequestInit): Promise<T> {
    const b = await this.request(source, url, { init })
    try {
      return JSON.parse(b.toString('utf8')) as T
    } catch {
      throw new SourceError(`${SOURCE_NAME[source]} returned invalid JSON.`, true)
    }
  }
}

// ------------------------------------------------------------------ NASA Exoplanet Archive

const TAP = 'https://exoplanetarchive.ipac.caltech.edu/TAP/sync'
export const tapUrl = (adql: string) => `${TAP}?query=${encodeURIComponent(adql)}&format=json`

export interface CatalogRow {
  kind: 'confirmed' | 'toi' | 'koi'
  name: string
  tic: number | null
  kic: number | null
  host: string | null
  period: number | null
  radiusEarth: number | null
  massEarth: number | null
  eqTemp: number | null
  disposition: string | null
  ra: number | null
  dec: number | null
  discovered: string | null
  reference: string | null
  updated: string | null
  /** Extra archive columns (stored as JSON; read by the research laboratory). */
  extra?: Record<string, unknown>
}
const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const ticOf = (v: unknown) => {
  const m = String(v ?? '').match(/TIC\s*(\d+)/i)
  return m ? Number(m[1]) : null
}

/** Archive columns kept as-is in sci_catalog.extra (the Exoplanet Research Laboratory reads them). */
const pick = (r: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => r[k] !== null && r[k] !== undefined && r[k] !== '').map((k) => [k, r[k]]))
const PS_EXTRA = ['sy_dist', 'st_spectype', 'st_teff', 'st_rad', 'st_mass', 'st_lum', 'pl_orbsmax', 'pl_insol', 'discoverymethod', 'pl_orbeccen', 'sy_pnum', 'pl_dens', 'pl_radeerr1', 'pl_radeerr2', 'pl_bmassprov', 'sy_vmag']
const TOI_EXTRA = ['st_dist', 'st_teff', 'st_rad', 'st_tmag', 'st_logg', 'pl_insol', 'pl_trandep', 'pl_trandurh', 'pl_radeerr1', 'pl_radeerr2']
const KOI_EXTRA = ['kepler_name', 'koi_insol', 'koi_steff', 'koi_srad', 'koi_fpflag_nt', 'koi_fpflag_ss', 'koi_fpflag_co', 'koi_fpflag_ec', 'koi_score', 'koi_model_snr', 'koi_depth', 'koi_duration', 'koi_kepmag', 'koi_pdisposition', 'koi_prad_err1', 'koi_prad_err2']

export async function fetchCatalog(http: Http, kind: CatalogRow['kind']): Promise<CatalogRow[]> {
  if (kind === 'confirmed') {
    const rows = await http.json<Record<string, unknown>[]>('exoplanetArchive', tapUrl(`select pl_name,hostname,tic_id,pl_orbper,pl_rade,pl_bmasse,pl_eqt,ra,dec,disc_year,disc_refname,disc_facility,${PS_EXTRA.join(',')} from pscomppars`))
    return rows.map((r) => ({ kind, name: String(r.pl_name), tic: ticOf(r.tic_id), kic: null, host: String(r.hostname ?? '') || null, period: num(r.pl_orbper), radiusEarth: num(r.pl_rade), massEarth: num(r.pl_bmasse), eqTemp: num(r.pl_eqt), disposition: 'CONFIRMED', ra: num(r.ra), dec: num(r.dec), discovered: r.disc_year ? String(r.disc_year) : null, reference: r.disc_refname ? String(r.disc_refname).replace(/<[^>]+>/g, '') : null, updated: null, extra: { ...pick(r, PS_EXTRA), ...(r.disc_facility ? { disc_facility: r.disc_facility } : {}) } }))
  }
  if (kind === 'toi') {
    const rows = await http.json<Record<string, unknown>[]>('exoplanetArchive', tapUrl(`select toi,tid,tfopwg_disp,pl_orbper,pl_rade,pl_eqt,ra,dec,toi_created,rowupdate,${TOI_EXTRA.join(',')} from toi`))
    return rows.map((r) => ({ kind, name: `TOI-${r.toi}`, tic: num(r.tid), kic: null, host: null, period: num(r.pl_orbper), radiusEarth: num(r.pl_rade), massEarth: null, eqTemp: num(r.pl_eqt), disposition: r.tfopwg_disp ? String(r.tfopwg_disp) : null, ra: num(r.ra), dec: num(r.dec), discovered: r.toi_created ? String(r.toi_created).slice(0, 10) : null, reference: null, updated: r.rowupdate ? String(r.rowupdate) : null, extra: pick(r, TOI_EXTRA) }))
  }
  const rows = await http.json<Record<string, unknown>[]>('exoplanetArchive', tapUrl(`select kepoi_name,kepid,koi_disposition,koi_period,koi_prad,koi_teq,ra,dec,${KOI_EXTRA.join(',')} from cumulative`))
  return rows.map((r) => ({ kind, name: String(r.kepoi_name), tic: null, kic: num(r.kepid), host: null, period: num(r.koi_period), radiusEarth: num(r.koi_prad), massEarth: null, eqTemp: num(r.koi_teq), disposition: r.koi_disposition ? String(r.koi_disposition) : null, ra: num(r.ra), dec: num(r.dec), discovered: null, reference: null, updated: null, extra: pick(r, KOI_EXTRA) }))
}

/** Planets with atmospheric spectroscopy in the archive (transmission, emission or direct imaging spectra). */
export async function fetchSpectraPlanets(http: Http): Promise<string[]> {
  const rows = await http.json<{ pl_name: string }[]>('exoplanetArchive', tapUrl('select distinct pl_name from spectra'))
  return rows.map((r) => String(r.pl_name)).filter(Boolean)
}

// ------------------------------------------------------------------ MAST

const MAST = 'https://mast.stsci.edu/api/v0/invoke'
async function mastInvoke<T>(http: Http, req: Record<string, unknown>): Promise<T> {
  const body = new URLSearchParams({ request: JSON.stringify(req) })
  return http.json<T>('mast', MAST, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
}
export interface MastObs {
  obsid: string
  tic: number
  sector: number
  obsId: string
  tMin: number
  tMax: number
  ra: number | null
  dec: number | null
}
/** SPOC 2-minute light curves in a sector, from MAST's official bulk-download list for the sector
 *  (https://archive.stsci.edu/tess/bulk_downloads.html). The list is a shell script; it is parsed as
 *  plain text with a strict pattern and never executed. `page`/`pageSize` slice the parsed list. */
export async function listSector(http: Http, sector: number, page: number, pageSize = 500): Promise<{ rows: MastObs[]; pages: number }> {
  if (!Number.isInteger(sector) || sector < 1 || sector > 999) throw new SourceError('Bad sector.', false)
  const text = (await http.request('mast', `https://archive.stsci.edu/missions/tess/download_scripts/sector/tesscurl_sector_${sector}_lc.sh`, { maxBytes: 20 * 1024 * 1024, timeoutMs: 120_000 })).toString('latin1')
  const all: MastObs[] = []
  const seen = new Set<string>()
  for (const m of text.matchAll(/\b(tess\d{13}-s(\d{4})-(\d{16})-\d{4}-s)_lc\.fits\b/g)) {
    if (seen.has(m[1]) || Number(m[2]) !== sector) continue
    seen.add(m[1])
    all.push({ obsid: m[1], tic: Number(m[3]), sector, obsId: m[1], tMin: NaN, tMax: NaN, ra: null, dec: null })
  }
  const pages = Math.max(1, Math.ceil(all.length / pageSize))
  return { rows: all.slice((page - 1) * pageSize, page * pageSize), pages }
}
/** All SPOC 2-minute sectors for a star (for multi-sector re-analysis). */
export async function sectorsForTic(http: Http, tic: number): Promise<MastObs[]> {
  const r = await mastInvoke<{ data: Record<string, unknown>[] }>(http, { service: 'Mast.Caom.Filtered', format: 'json', params: { columns: 'obsid,target_name,obs_id,sequence_number,t_min,t_max,s_ra,s_dec', filters: [{ paramName: 'obs_collection', values: ['TESS'] }, { paramName: 'dataproduct_type', values: ['timeseries'] }, { paramName: 'target_name', values: [String(tic)] }] }, pagesize: 200, page: 1 })
  return (r.data ?? []).filter((x) => /-s$/.test(String(x.obs_id))).map((x) => ({ obsid: String(x.obsid), tic, sector: Number(x.sequence_number), obsId: String(x.obs_id), tMin: Number(x.t_min), tMax: Number(x.t_max), ra: num(x.s_ra), dec: num(x.s_dec) }))
}
export const lcUri = (obsId: string) => `mast:TESS/product/${obsId}_lc.fits`
export const lcUrl = (obsId: string) => `https://mast.stsci.edu/api/v0.1/Download/file?uri=${encodeURIComponent(lcUri(obsId))}`
export async function downloadLightCurve(http: Http, obsId: string): Promise<Buffer> {
  if (!/^tess\d{13}-s\d{4}-\d{16}-\d{4}-s$/.test(obsId)) throw new SourceError('Unexpected TESS product identifier.', false)
  return http.request('mast', lcUrl(obsId), { maxBytes: 20 * 1024 * 1024, timeoutMs: 120_000, binary: true })
}
/** TESS sectors and their approximate start dates (sector 1 began 2018-07-25; ~27.4 days each). */
export const sectorStart = (s: number) => new Date(Date.UTC(2018, 6, 25) + (s - 1) * 27.4 * 86_400_000)
export function sectorsInWindow(from: Date, to: Date): number[] {
  const out: number[] = []
  for (let s = 1; s < 200; s++) {
    const d = sectorStart(s)
    if (d > to) break
    if (d >= new Date(from.getTime() - 27.4 * 86_400_000)) out.push(s)
  }
  return out
}

// ------------------------------------------------------------------ arXiv

export interface Paper {
  source: 'arxiv' | 'ntrs' | 'ads'
  externalId: string
  title: string
  authors: string[]
  abstract: string
  published: string | null
  url: string
  pdfUrl: string | null
  doi: string | null
  categories: string[]
}
const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const tag = (xml: string, t: string) => {
  const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))
  return m ? unxml(m[1]) : ''
}
export function parseArxiv(xml: string): { total: number; papers: Paper[] } {
  const total = Number(xml.match(/<opensearch:totalResults[^>]*>(\d+)</)?.[1] ?? 0)
  const papers: Paper[] = []
  for (const e of xml.split('<entry>').slice(1)) {
    const id = tag(e, 'id').replace(/^https?:\/\/arxiv\.org\/abs\//, '')
    const base = id.replace(/v\d+$/, '')
    if (!/^[\w.\-/]+$/.test(base)) continue
    papers.push({
      source: 'arxiv',
      externalId: `arXiv:${base}`,
      title: tag(e, 'title').slice(0, 500),
      authors: [...e.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => unxml(m[1])).slice(0, 50),
      abstract: tag(e, 'summary').slice(0, 8000),
      published: tag(e, 'published').slice(0, 10) || null,
      url: `https://arxiv.org/abs/${base}`,
      pdfUrl: `https://arxiv.org/pdf/${base}`,
      doi: tag(e, 'arxiv:doi') || null,
      categories: [...e.matchAll(/<category[^>]*term="([^"]+)"/g)].map((m) => m[1]).slice(0, 10)
    })
  }
  return { total, papers }
}
const ym = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`
/** astro-ph.EP submissions in one calendar month (UTC), paged. */
export async function arxivMonth(http: Http, month: string, start: number, size = 100): Promise<{ total: number; papers: Paper[] }> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new SourceError('Bad month.', false)
  const [y, m] = month.split('-').map(Number)
  const from = new Date(Date.UTC(y, m - 1, 1))
  const to = new Date(Date.UTC(y, m, 0))
  const q = `cat:astro-ph.EP AND submittedDate:[${ym(from)}010000 TO ${ym(to)}${String(to.getUTCDate()).padStart(2, '0')}2359]`
  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(q)}&start=${start}&max_results=${size}&sortBy=submittedDate&sortOrder=ascending`
  return parseArxiv((await http.request('arxiv', url, { maxBytes: 20 * 1024 * 1024 })).toString('utf8'))
}
export async function arxivRecent(http: Http, size = 100): Promise<{ total: number; papers: Paper[] }> {
  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent('cat:astro-ph.EP')}&start=0&max_results=${size}&sortBy=submittedDate&sortOrder=descending`
  return parseArxiv((await http.request('arxiv', url, { maxBytes: 20 * 1024 * 1024 })).toString('utf8'))
}

// ------------------------------------------------------------------ NTRS and ADS

export async function ntrsSearch(http: Http, from: string, to: string, page: number, size = 100): Promise<{ total: number; papers: Paper[] }> {
  const url = `https://ntrs.nasa.gov/api/citations/search?q=exoplanet&published.gte=${from}&published.lte=${to}&page.size=${size}&page.from=${page * size}`
  const r = await http.json<{ stats?: { total?: number }; results?: Record<string, unknown>[] }>('ntrs', url)
  return {
    total: r.stats?.total ?? 0,
    papers: (r.results ?? []).map((x) => ({
      source: 'ntrs' as const,
      externalId: `NTRS:${x.id}`,
      title: String(x.title ?? '').slice(0, 500),
      authors: ((x.authorAffiliations as { meta?: { author?: { name?: string } } }[]) ?? []).map((a) => a.meta?.author?.name ?? '').filter(Boolean).slice(0, 50),
      abstract: String(x.abstract ?? '').replace(/<[^>]+>/g, ' ').slice(0, 8000),
      published: String((x.publications as { publicationDate?: string }[] | undefined)?.[0]?.publicationDate ?? x.submittedDate ?? '').slice(0, 10) || null,
      url: `https://ntrs.nasa.gov/citations/${x.id}`,
      pdfUrl: null,
      doi: null,
      categories: [String(x.stiType ?? 'report')]
    }))
  }
}
export async function adsSearch(http: Http, token: string, q: string, rows = 50): Promise<Paper[]> {
  const url = `https://api.adsabs.harvard.edu/v1/search/query?q=${encodeURIComponent(q)}&fl=${encodeURIComponent('bibcode,title,author,abstract,pubdate,doi,identifier')}&rows=${rows}&sort=${encodeURIComponent('date desc')}`
  const r = await http.json<{ response?: { docs?: Record<string, unknown>[] } }>('ads', url, { headers: { Authorization: `Bearer ${token}` } })
  return (r.response?.docs ?? []).map((d) => ({ source: 'ads' as const, externalId: `ADS:${d.bibcode}`, title: String((d.title as string[])?.[0] ?? ''), authors: ((d.author as string[]) ?? []).slice(0, 50), abstract: String(d.abstract ?? '').slice(0, 8000), published: String(d.pubdate ?? '').replace(/-00/g, '-01').slice(0, 10) || null, url: `https://ui.adsabs.harvard.edu/abs/${d.bibcode}`, pdfUrl: null, doi: (d.doi as string[])?.[0] ?? null, categories: [] }))
}

// ------------------------------------------------------------------ entity extraction

/** Astronomical object identifiers mentioned in text (deterministic patterns). */
export function extractEntities(text: string): string[] {
  const out = new Set<string>()
  const add = (s: string) => out.add(s.replace(/\s+/g, ' ').trim())
  for (const m of text.matchAll(/\bTIC[\s-]?(\d{3,10})\b/g)) add(`TIC ${m[1]}`)
  for (const m of text.matchAll(/\bTOI[\s-]?(\d{2,5})(?:\.(\d{2}))?\b/g)) add(`TOI-${m[1]}`)
  for (const m of text.matchAll(/\bKOI[\s-]?(\d{1,5})(?:\.\d{2})?\b/g)) add(`KOI-${m[1]}`)
  for (const m of text.matchAll(/\b(Kepler|K2|WASP|HAT-P|HATS|KELT|XO|TrES|Qatar|NGTS|GJ|LHS|LTT|HD|HIP|TYC|LP|Wolf|Ross|TRAPPIST|CoRoT|EPIC)[\s-]?(\d+[A-Za-z]?)(?:\s?([b-h]))?\b/g)) add(`${m[1]}-${m[2]}${m[3] ? ` ${m[3]}` : ''}`)
  return [...out].slice(0, 60)
}
