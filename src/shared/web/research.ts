// Research engine (deterministic part): source credibility, relevant-passage extraction, cross-source
// agreement, contradiction detection and an extractive report with numbered citations. The AI, when
// configured, writes a better-organized report from the same extracted passages; without it, this
// module's report is used and says so. Nothing here invents a claim: every sentence comes from a source.
import type { ResearchConflict, ResearchFinding, ResearchSource } from './types'
import { clip } from './diff'

const HIGH: [RegExp, string][] = [
  [/\.(gov|mil)(\.[a-z]{2})?$|\.gc\.ca$|\.gov\.uk$|europa\.eu$/, 'government or official agency'],
  [/\.edu$|\.ac\.[a-z]{2}$|(^|\.)(mit|stanford|harvard|ox|cam)\.(edu|ac\.uk)$/, 'university / academic'],
  [/(^|\.)(mpg\.de|mpia\.de|cnrs\.fr|stfc\.ac\.uk|nasa\.gov|esa\.int|noaa\.gov|nih\.gov|who\.int|cdc\.gov|un\.org|oecd\.org|worldbank\.org|nist\.gov|cern\.ch|eso\.org|caltech\.edu)$/, 'scientific or international institution'],
  [/(^|\.)(nature\.com|science\.org|sciencedirect\.com|springer\.com|wiley\.com|cell\.com|pnas\.org|aps\.org|iop\.org|nejm\.org|thelancet\.com|bmj\.com|plos\.org|ncbi\.nlm\.nih\.gov|pubmed\.ncbi\.nlm\.nih\.gov|jstor\.org|aanda\.org)$/, 'peer-reviewed publisher'],
  [/(^|\.)(britannica\.com|reuters\.com|apnews\.com|bbc\.co\.uk|bbc\.com|nytimes\.com|theguardian\.com|washingtonpost\.com|economist\.com|ft\.com|wsj\.com|npr\.org|cbc\.ca|nationalgeographic\.com|scientificamerican\.com|newscientist\.com|smithsonianmag\.com|si\.edu|space\.com|sciencenews\.org|snexplores\.org|quantamagazine\.org|skyandtelescope\.org|newyorker\.com|theatlantic\.com|nature\.org|pbs\.org|aljazeera\.com|ctvnews\.ca|globalnews\.ca)$/, 'established publication'],
  [/(^|\.)(developer\.mozilla\.org|docs\.python\.org|learn\.microsoft\.com|docs\.github\.com|developer\.apple\.com|nodejs\.org|w3\.org|ietf\.org|rfc-editor\.org|kernel\.org|python\.org|react\.dev|typescriptlang\.org)$/, 'official documentation']
]
const MEDIUM: [RegExp, string][] = [
  [/(^|\.)wikipedia\.org$/, 'encyclopedia (tertiary; check its cited sources)'],
  [/(^|\.)arxiv\.org$|(^|\.)biorxiv\.org$|(^|\.)medrxiv\.org$/, 'preprint (not yet peer reviewed)'],
  [/(^|\.)(github\.com|gitlab\.com|stackoverflow\.com|readthedocs\.io)$/, 'technical community / project source'],
  [/(^|\.)(forbes\.com|cnn\.com|cnbc\.com|bloomberg\.com|wired\.com|arstechnica\.com|theverge\.com|techcrunch\.com|phys\.org|livescience\.com|history\.com|khanacademy\.org|coursera\.org|astronomy\.com|stardate\.org|universetoday\.com|britannica\.com|howstuffworks\.com|investopedia\.com|mathworld\.wolfram\.com|3blue1brown\.com|ibm\.com|aws\.amazon\.com|cloud\.google\.com)$/, 'mainstream publication or established company']
]
const LOW: [RegExp, string][] = [[/(^|\.)(reddit\.com|quora\.com|medium\.com|substack\.com|blogspot\.com|wordpress\.com|tumblr\.com|facebook\.com|x\.com|twitter\.com|tiktok\.com|pinterest\.com|answers\.com|fandom\.com)$/, 'user-generated / blog platform']]

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

/** Credibility of a source by who publishes it (a starting point, shown with its reason). */
export function credibility(url: string): { level: ResearchSource['credibility']; why: string } {
  const d = domainOf(url)
  if (!d) return { level: 'unknown', why: 'unrecognised address' }
  for (const [re, why] of HIGH) if (re.test(d)) return { level: 'high', why }
  for (const [re, why] of MEDIUM) if (re.test(d)) return { level: 'medium', why }
  for (const [re, why] of LOW) if (re.test(d)) return { level: 'low', why }
  return { level: 'unknown', why: 'publisher not in JARVIS’s reliability list; judge by its citations' }
}

const RANK = { high: 3, medium: 2, unknown: 1, low: 0 } as const
export const credRank = (c: ResearchSource['credibility']) => RANK[c]

const STOP = new Set('a an and are as at be by for from has have how in is it its of on or that the this to was were what when where which who why will with about into than then there their these those also can could does did do been being over under between after before during more most other some such only very not no yes your you we our they them he she his her i me my history explain explained work works using use'.split(' '))

export function terms(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.replace(/(ies)$/, 'y').replace(/(?<=[a-z]{3})(es|s)$/, ''))
}

/** Split readable page text into sentences (keeps abbreviations like "Dr." and decimals intact). */
export function sentences(text: string): string[] {
  return text
    .replace(/\[\d+\]|\[citation needed\]|\[edit\]/gi, '')
    .split(/\n+/)
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z“"(])/))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 40 && s.length <= 600 && /[a-z]/.test(s) && /[.!?]$/.test(s) && (s.match(/[a-z]{3}[A-Z][a-z]{2,}/g) ?? []).length < 2 && !/your browser does not support|cookies?|subscribe|sign up|newsletter|all rights reserved/i.test(s))
}

/** The passages of a page most relevant to the question, in page order. */
export function relevantPassages(text: string, query: string, max = 8): string[] {
  const q = new Set(terms(query))
  if (!q.size) return sentences(text).slice(0, max)
  const scored = sentences(text).map((s, i) => {
    const t = terms(s)
    const hits = new Set(t.filter((w) => q.has(w)))
    // Coverage of the question's terms matters more than repetition; short boilerplate scores low.
    // Informative sentences beat generic ones: dates, figures and named people/places, with real length.
    const informative = (/\b(1[0-9]{3}|20[0-9]{2})\b/.test(s) ? 1.2 : 0) + (/\d/.test(s) ? 0.4 : 0) + (/\s[A-Z][a-z]+(?:\s[A-Z][a-z]+)?/.test(s.slice(1)) ? 0.6 : 0)
    return { s, i, score: hits.size * 2 + t.filter((w) => q.has(w)).length * 0.3 + informative - (s.length < 70 ? 1.2 : 0) - (s.length > 420 ? 0.4 : 0) - (/^(and|but|so|or|what|this|that|these|it)\b/i.test(s) ? 0.8 : 0) - (/\?$/.test(s) ? 1.5 : 0) }
  })
  return scored
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s)
}

const OPINION = /\b(i think|i believe|in my (?:opinion|view)|we believe|arguably|should|best|worst|amazing|terrible|must-read|we recommend)\b/i
const ESTIMATE = /\b(about|approximately|around|roughly|estimated?|an estimated|up to|nearly|almost|~|projected|expected to|could be|may be|might)\b/i
const UNCERTAIN = /\b(possibly|perhaps|unclear|unknown|debated|controvers|disputed|hypothes|theor(?:y|ize|ised|ized)|speculat|it is thought|believed to)\b/i

function classify(text: string, sourceLevels: ResearchSource['credibility'][]): ResearchFinding['kind'] {
  if (OPINION.test(text)) return 'opinion'
  if (UNCERTAIN.test(text)) return 'uncertain'
  if (ESTIMATE.test(text)) return 'estimate'
  const reliable = sourceLevels.filter((l) => l === 'high' || l === 'medium').length
  return reliable >= 2 ? 'confirmed' : 'single-source'
}

const jaccard = (a: Set<string>, b: Set<string>) => {
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / Math.max(1, a.size + b.size - inter)
}

/** Group passages that say the same thing across sources; each group becomes one finding. */
export function findings(sources: ResearchSource[], max = 14): ResearchFinding[] {
  const items = sources.filter((s) => s.status === 'read').flatMap((s) => s.passages.map((p) => ({ n: s.n, text: p, t: new Set(terms(p)), cred: s.credibility })))
  const groups: { lead: (typeof items)[number]; members: (typeof items)[number][] }[] = []
  for (const it of items) {
    const g = groups.find((x) => jaccard(x.lead.t, it.t) >= 0.28)
    if (g) g.members.push(it)
    else groups.push({ lead: it, members: [it] })
  }
  return groups
    .map((g) => {
      const ns = [...new Set(g.members.map((m) => m.n))].sort((a, b) => a - b)
      // Lead with the passage from the most credible source.
      const best = [...g.members].sort((a, b) => credRank(b.cred) - credRank(a.cred) || a.text.length - b.text.length)[0]
      const levels = ns.map((n) => sources.find((s) => s.n === n)!.credibility)
      const facty = (/\b(1[0-9]{3}|20[0-9]{2})\b/.test(best.text) ? 1.5 : 0) + (/\d/.test(best.text) ? 0.5 : 0)
      return { text: best.text, sources: ns, kind: classify(best.text, levels), weight: ns.length * 2 + Math.max(...levels.map(credRank)) + facty }
    })
    .sort((a, b) => b.weight - a.weight)
    .slice(0, max)
    .map(({ text, sources: s, kind }) => ({ text, sources: s, kind }))
}

const YEAR = /\b(1[0-9]{3}|20[0-9]{2})\b/g
const NUM = /\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|percent|km|kilometres|kilometers|miles|kg|tonnes|tons|years|million|billion|trillion|light[- ]years|solar masses|degrees|°c|°f|metres|meters|feet)\b/gi

/** Facts with a year or a measured number, keyed by the words around them. */
function facts(text: string): { key: string; value: string; kind: 'year' | 'num' }[] {
  const out: { key: string; value: string; kind: 'year' | 'num' }[] = []
  const t = terms(text.replace(YEAR, ' ').replace(NUM, ' '))
  const key = t.slice(0, 6).sort().join(' ')
  for (const m of text.matchAll(YEAR)) out.push({ key, value: m[1], kind: 'year' })
  for (const m of text.matchAll(NUM)) out.push({ key, value: `${m[1].replace(/,/g, '')} ${m[2].toLowerCase()}`, kind: 'num' })
  return out
}

/** Where sources give different years or figures for what reads as the same claim. */
export function conflicts(sources: ResearchSource[], max = 6): ResearchConflict[] {
  const rows = sources
    .filter((s) => s.status === 'read')
    .flatMap((s) => s.passages.map((p) => ({ n: s.n, p, t: new Set(terms(p.replace(YEAR, ' ').replace(NUM, ' '))), f: facts(p) })))
    .filter((r) => r.f.length)
  const out: ResearchConflict[] = []
  const used = new Set<string>()
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]
      const b = rows[j]
      if (a.n === b.n || jaccard(a.t, b.t) < 0.45) continue
      for (const kind of ['year', 'num'] as const) {
        const va = new Set(a.f.filter((f) => f.kind === kind).map((f) => f.value))
        const vb = new Set(b.f.filter((f) => f.kind === kind).map((f) => f.value))
        if (!va.size || !vb.size) continue
        const shared = [...va].some((v) => vb.has(v))
        if (shared) continue
        if (kind === 'num') {
          // Same unit, materially different value (more than 5 % apart).
          const pa = [...va].map((v) => v.split(' '))
          const pb = [...vb].map((v) => v.split(' '))
          const clash = pa.some(([x, u]) => pb.some(([y, w]) => u === w && Math.abs(+x - +y) / Math.max(+x, +y) > 0.05))
          if (!clash) continue
        }
        const id = `${Math.min(a.n, b.n)}-${Math.max(a.n, b.n)}-${[...a.t].slice(0, 3).join()}`
        if (used.has(id)) continue
        used.add(id)
        out.push({ topic: clip([...a.t].filter((w) => b.t.has(w)).slice(0, 5).join(' '), 60), claims: [{ source: a.n, text: a.p }, { source: b.n, text: b.p }] })
      }
      if (out.length >= max) return out
    }
  return out
}

const KIND_LABEL: Record<ResearchFinding['kind'], string> = { confirmed: 'Confirmed by several reliable sources', 'single-source': 'Single source', estimate: 'Estimate', opinion: 'Opinion', uncertain: 'Uncertain or debated' }

/** A complete report built only from what the sources say, each claim cited [n]. */
export function extractiveReport(question: string, sources: ResearchSource[], f: ResearchFinding[], c: ResearchConflict[]): string {
  const read = sources.filter((s) => s.status === 'read')
  const cite = (ns: number[]) => ns.map((n) => `[${n}]`).join('')
  const confirmed = f.filter((x) => x.kind === 'confirmed')
  const lines = [
    `# ${question}`,
    '',
    `*Compiled by JARVIS from ${read.length} source${read.length === 1 ? '' : 's'} it read in its browser. This report is extractive: every statement below is quoted or condensed from the cited source, without AI rewriting.*`,
    '',
    '## Bottom line',
    confirmed.length ? confirmed.slice(0, 3).map((x) => `- ${x.text} ${cite(x.sources)}`).join('\n') : f.length ? f.slice(0, 3).map((x) => `- ${x.text} ${cite(x.sources)}`).join('\n') : '- The sources read did not contain passages that answer this question directly.',
    '',
    '## Key findings'
  ]
  for (const kind of ['confirmed', 'single-source', 'estimate', 'uncertain', 'opinion'] as const) {
    const xs = f.filter((x) => x.kind === kind)
    if (!xs.length) continue
    lines.push('', `### ${KIND_LABEL[kind]}`, ...xs.map((x) => `- ${x.text} ${cite(x.sources)}`))
  }
  lines.push('', '## Where sources disagree')
  if (c.length) for (const x of c) lines.push(`- **${x.topic || 'Differing figures'}**: ${x.claims.map((cl) => `“${clip(cl.text, 220)}” [${cl.source}]`).join(' versus ')}`)
  else lines.push('- No contradictory years or figures were found between the sources read.')
  lines.push('', '## Confidence', confirmed.length ? `${confirmed.length} finding${confirmed.length === 1 ? ' is' : 's are'} supported by two or more reliable sources. Single-source findings, estimates and opinions are labelled above and should be checked before relying on them.` : 'No finding was confirmed by two independent reliable sources; treat these results as preliminary.')
  lines.push('', '## Source reliability', '', '| # | Source | Reliability | Why |', '|---|---|---|---|')
  for (const s of sources) lines.push(`| [${s.n}] | [${s.title.replace(/\|/g, '/') || s.domain}](${s.url}) | ${s.status === 'read' ? s.credibility : `not read (${s.status}${s.error ? `: ${clip(s.error, 60)}` : ''})`} | ${s.credibilityWhy} |`)
  return lines.join('\n')
}

/** Prefer a spread of reliable, distinct sites whose pages are about the question; drop duplicates and low-value pages. */
export function pickSources(results: { url: string; title: string }[], n: number, question = ''): { url: string; title: string }[] {
  const seen = new Set<string>()
  const q = new Set(terms(question))
  const relevance = (title: string) => (q.size ? terms(title).filter((w) => q.has(w)).length / q.size : 0)
  const scored = results
    .filter((r) => /^https?:\/\//.test(r.url) && !/\.(pdf|zip|mp4|mp3)(\?|$)/i.test(r.url) && !/(youtube\.com|youtu\.be|facebook\.com|instagram\.com|tiktok\.com|pinterest\.)/.test(r.url))
    // Landing, listing and search pages rarely explain anything.
    .filter((r) => { try { const p = new URL(r.url).pathname; return p.length > 1 && !/^\/(news|blog|tag|tags|category|search|topics?)\/?$/i.test(p) } catch { return false } })
    .map((r, i) => ({ ...r, i, score: credRank(credibility(r.url).level) + relevance(r.title) * 3 - i * 0.05 }))
    .sort((a, b) => b.score - a.score)
  const out: { url: string; title: string }[] = []
  for (const r of scored) {
    const d = domainOf(r.url)
    if (seen.has(d)) continue
    seen.add(d)
    out.push({ url: r.url, title: r.title })
    if (out.length >= n) break
  }
  return out
}
