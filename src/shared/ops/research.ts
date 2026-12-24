// RESEARCH WORKSPACE — the rules of evidence. A project has questions and hypotheses; sources say things;
// findings record what a source says and whether it speaks for or against a hypothesis. Nothing here ever calls a
// hypothesis proven: it reports what the evidence you collected says, and the conclusion stays yours.

export const SOURCE_TYPES = ['primary', 'peer-reviewed', 'preprint', 'official', 'reference', 'news', 'company', 'community', 'dataset', 'own', 'unknown'] as const
export type SourceType = (typeof SOURCE_TYPES)[number]
export const SOURCE_LABEL: Record<SourceType, string> = { primary: 'Primary source', 'peer-reviewed': 'Peer-reviewed paper', preprint: 'Preprint (not reviewed)', official: 'Official body', reference: 'Reference work', news: 'News', company: 'Company', community: 'Blog, forum or video', dataset: 'Dataset', own: 'Your own material', unknown: 'Not known' }
export type Stance = 'supports' | 'contradicts' | 'neutral'
export type Verdict = 'untested' | 'supported' | 'contested' | 'contradicted'
export const VERDICT_LABEL: Record<Verdict, string> = { untested: 'No evidence yet', supported: 'Evidence supports it', contested: 'Evidence disagrees', contradicted: 'Evidence is against it' }

export interface ResProject { id: number; title: string; goal: string; topic: string; status: 'active' | 'paused' | 'done'; conclusion: string; projectId: number | null; createdAt: string; updatedAt: string }
export interface ResSource { id: number; title: string; url: string | null; doi: string | null; authors: string; publisher: string; year: number | null; type: SourceType; score: number; why: string[]; yours: boolean; origin: string; note: string; addedAt: string }
export interface ResFinding { id: number; text: string; sourceId: number | null; basis: 'quoted' | 'yours' | 'ai'; accepted: boolean; at: string; links: { hypothesisId: number; stance: Stance }[] }
export interface ResHypothesis { id: number; text: string; note: string; decided: '' | 'accepted' | 'rejected' | 'parked' }
export interface ResQuestion { id: number; text: string; answer: string; open: boolean }

const host = (u: string | null): string => { try { return new URL(u ?? '').hostname.replace(/^www\./, '').toLowerCase() } catch { return '' } }
const on = (h: string, ...ds: string[]) => ds.some((d) => h === d || h.endsWith(`.${d}`))
/** What kind of source an address is. Says 'unknown' rather than guess. */
export function sourceType(s: { url?: string | null; doi?: string | null; publisher?: string }): SourceType {
  const h = host(s.url ?? null)
  if (on(h, 'arxiv.org', 'biorxiv.org', 'medrxiv.org', 'ssrn.com', 'osf.io', 'chemrxiv.org')) return 'preprint'
  if (/^10\.(48550|1101|2139|31219|26434)\//.test(s.doi ?? '')) return 'preprint'
  if (/^10\.(5281|5061|7910|17632|6084)\//.test(s.doi ?? '') || on(h, 'zenodo.org', 'figshare.com', 'dataverse.org', 'kaggle.com', 'exoplanetarchive.ipac.caltech.edu', 'rcsb.org', 'uniprot.org', 'data.worldbank.org')) return 'dataset'
  if (s.doi || on(h, 'nature.com', 'science.org', 'cell.com', 'thelancet.com', 'nejm.org', 'pnas.org', 'iopscience.iop.org', 'journals.aps.org', 'pubmed.ncbi.nlm.nih.gov', 'pmc.ncbi.nlm.nih.gov', 'plos.org', 'sciencedirect.com', 'link.springer.com', 'onlinelibrary.wiley.com', 'academic.oup.com')) return 'peer-reviewed'
  if (/\.(gov|mil)$|\.gov\.[a-z]{2}$|\.gc\.ca$/.test(h) || on(h, 'canada.ca', 'europa.eu', 'who.int', 'un.org', 'worldbank.org', 'imf.org', 'oecd.org', 'iso.org', 'w3.org', 'ietf.org')) return 'official'
  if (on(h, 'wikipedia.org', 'britannica.com', 'merriam-webster.com')) return 'reference'
  if (on(h, 'reuters.com', 'apnews.com', 'bbc.com', 'bbc.co.uk', 'nytimes.com', 'theguardian.com', 'wsj.com', 'ft.com', 'bloomberg.com', 'cbc.ca', 'cnn.com', 'economist.com', 'theglobeandmail.com', 'washingtonpost.com')) return 'news'
  if (on(h, 'reddit.com', 'medium.com', 'substack.com', 'quora.com', 'x.com', 'twitter.com', 'youtube.com', 'facebook.com', 'tiktok.com', 'stackoverflow.com', 'blogspot.com', 'wordpress.com', 'news.ycombinator.com')) return 'community'
  return 'unknown'
}
const BASE: Record<SourceType, number> = { primary: 80, 'peer-reviewed': 82, official: 78, dataset: 74, reference: 62, preprint: 60, news: 60, company: 45, own: 50, community: 30, unknown: 40 }
const FAST = /\b(ai|artificial intelligence|software|market|stock|price|security|covid|election|language model)\b/i
/** A starting score with its reasons, from what is visible. It judges the kind of source, not whether it is right. */
export function credibility(s: { type: SourceType; year: number | null; authors: string; url: string | null; doi: string | null; title: string }, now = new Date()): { score: number; why: string[] } {
  let v = BASE[s.type]
  const why = [({ primary: 'A primary source', 'peer-reviewed': 'Published in a journal, normally after review by other scientists', official: 'From a government or international body', dataset: 'Published data', reference: 'A reference work that summarises others', preprint: 'Not yet reviewed by other scientists', news: 'An established news organisation', company: 'A company writing about itself', own: 'Your own material', community: 'Anyone can publish there', unknown: 'JARVIS does not know this publisher' } as Record<SourceType, string>)[s.type]]
  if (s.doi) (v += 4, why.push('Has a permanent identifier (DOI)'))
  if (s.authors.trim()) (v += 3, why.push('Names its authors'))
  else if (s.type !== 'official' && s.type !== 'own' && s.type !== 'dataset') (v -= 5, why.push('No author found'))
  if (s.year === null) (v -= 4, why.push('No date found'))
  else { const age = now.getFullYear() - s.year; if (age >= 4 && FAST.test(s.title)) (v -= 10, why.push(`${age} years old, in a field that changes quickly`)); else if (age >= 20) (v -= 5, why.push(`${age} years old`)) }
  if (s.url && s.url.startsWith('http:')) (v -= 5, why.push('The site is not secure (http)'))
  return { score: Math.max(5, Math.min(98, Math.round(v))), why }
}
export const band = (score: number): 'high' | 'medium' | 'low' => (score >= 70 ? 'high' : score >= 45 ? 'medium' : 'low')

export interface Weighing { verdict: Verdict; supports: number; contradicts: number; independent: number; strength: 'none' | 'weak' | 'moderate' | 'strong'; why: string }
/** Weighs accepted findings that name a source. Several findings from one source count as one voice. */
export function weigh(h: { id: number }, findings: ResFinding[], sources: ResSource[]): Weighing {
  const by = new Map(sources.map((s) => [s.id, s]))
  const voices = { supports: new Map<string, number>(), contradicts: new Map<string, number>() }
  let unsourced = 0
  for (const f of findings) {
    if (!f.accepted) continue
    const l = f.links.find((x) => x.hypothesisId === h.id)
    if (!l || l.stance === 'neutral') continue
    const src = f.sourceId ? by.get(f.sourceId) : null
    // A finding without a source is a claim, not evidence. Your own measurements can be a source too (“Your own data”).
    if (!src) { unsourced++; continue }
    const key = host(src.url) && !src.doi ? `h:${host(src.url)}` : `s:${src.id}`
    const w = src.score / 100
    voices[l.stance].set(key, Math.max(w, voices[l.stance].get(key) ?? 0))
  }
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  const s = sum(voices.supports), c = sum(voices.contradicts)
  const ns = voices.supports.size, nc = voices.contradicts.size
  const verdict: Verdict = !ns && !nc ? 'untested' : ns && nc && Math.min(s, c) / Math.max(s, c) >= 0.25 ? 'contested' : s > c ? 'supported' : 'contradicted'
  const lead = Math.max(s, c)
  const strength = !ns && !nc ? 'none' : verdict === 'contested' || Math.max(ns, nc) < 2 || lead < 1.2 ? 'weak' : Math.max(ns, nc) >= 3 && lead >= 2.2 ? 'strong' : 'moderate'
  const p = (n: number) => `${n} independent source${n === 1 ? '' : 's'}`
  const why = verdict === 'untested' ? (unsourced ? 'The findings linked to it name no source, so they do not count yet.' : 'Link a finding to it as support or as evidence against.') : `${p(ns)} for, ${p(nc)} against.${Math.max(ns, nc) < 2 ? ' One source is not enough to rely on.' : ''}`
  return { verdict, supports: ns, contradicts: nc, independent: new Set([...voices.supports.keys(), ...voices.contradicts.keys()]).size, strength, why }
}
/** Pairs of accepted findings that pull a hypothesis in opposite directions. */
export function contradictions(hs: ResHypothesis[], fs: ResFinding[]): { hypothesisId: number; a: number; b: number }[] {
  const out: { hypothesisId: number; a: number; b: number }[] = []
  for (const h of hs) {
    const side = (s: Stance) => fs.filter((f) => f.accepted && f.links.some((l) => l.hypothesisId === h.id && l.stance === s))
    for (const a of side('supports')) for (const b of side('contradicts')) if (a.id !== b.id) out.push({ hypothesisId: h.id, a: a.id, b: b.id })
  }
  return out.slice(0, 50)
}

const TOPICS: [string, RegExp][] = [
  ['Astronomy', /\b(planet|exoplanet|star|stellar|galax|transit|telescope|orbit|nasa|tess|kepler|jwst|cosmo|astro)/gi], ['Biochemistry', /\b(enzyme|protein|catalys|substrate|amino|folding|kinetic|biochem|metabol|genom|crispr|molecul)/gi],
  ['Medicine', /\b(patient|clinical|disease|treatment|drug|therap|vaccin|medical|health)/gi], ['Technology', /\b(software|algorithm|ai\b|artificial intelligence|machine learning|computer|robot|chip|programming|neural)/gi],
  ['Business', /\b(market|business|startup|customer|revenue|compan|competitor|industry|pricing|strategy)/gi], ['Finance', /\b(stock|invest|bond|portfolio|dividend|interest rate|inflation|earnings)/gi],
  ['Geography & world', /\b(country|countries|geograph|population|climate|trade|economy|gdp|region|geopolit)/gi], ['Sport', /\b(hockey|nhl|player|team|league|season|chess)/gi], ['History', /\b(history|historical|century|ancient|empire|war)\b/gi], ['Physics', /\b(quantum|particle|relativity|physics|energy|photon|magnet)/gi]
]
/** Best-matching topic by its words, or General when nothing stands out. */
export function classify(text: string): string {
  const s = TOPICS.map(([t, re]) => [t, (text.match(re) ?? []).length] as const).sort((a, b) => b[1] - a[1])
  return s[0][1] >= 1 && s[0][1] > s[1][1] ? s[0][0] : s[0][1] >= 2 ? s[0][0] : 'General'
}
export const cleanDoi = (t: string): string | null => /\b(10\.\d{4,9}\/[^\s"<>]+[^\s"<>.,;)])/i.exec(t)?.[1]?.toLowerCase() ?? null

const last = (a: string) => a.split(/;|, and | and |,/)[0].trim()
/** APA-like reference. Leaves out what is not known instead of inventing it. */
export const reference = (s: ResSource): string => `${s.authors ? `${s.authors.replace(/\.$/, '')}. ` : ''}(${s.year ?? 'n.d.'}). ${s.title.replace(/\.$/, '')}.${s.publisher ? ` ${s.publisher.replace(/\.$/, '')}.` : ''}${s.doi ? ` https://doi.org/${s.doi}` : s.url ? ` ${s.url}` : ''}`
export function bibtex(s: ResSource): string {
  const esc = (t: string) => t.replace(/[{}\\]/g, '').replace(/([&%#_$])/g, '\\$1')
  const key = `${(last(s.authors).split(/\s+/).pop() || host(s.url).split('.')[0] || 'source').replace(/[^a-z0-9]/gi, '').toLowerCase()}${s.year ?? 'nd'}s${s.id}`
  const f: [string, string | null][] = [['title', s.title], ['author', s.authors ? s.authors.split(/;\s*/).join(' and ') : null], ['year', s.year ? String(s.year) : null], [s.type === 'peer-reviewed' ? 'journal' : 'publisher', s.publisher || null], ['doi', s.doi], ['url', s.url]]
  return `@${s.type === 'peer-reviewed' ? 'article' : 'misc'}{${key},\n${f.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${k === 'url' || k === 'doi' ? v : esc(v!)}}`).join(',\n')}\n}`
}
export interface ResFull { project: ResProject; questions: ResQuestion[]; hypotheses: (ResHypothesis & { weighing: Weighing })[]; sources: ResSource[]; findings: ResFinding[]; notes: { id: number; text: string; at: string }[]; contradictions: { hypothesisId: number; a: number; b: number }[]; timeline: { at: string; text: string }[]; related: { id: number; title: string; why: string }[] }
/** The whole project as a readable document, with every claim tied to its source and AI suggestions marked. */
export function exportMarkdown(r: ResFull): string {
  const num = new Map(r.sources.map((s, i) => [s.id, i + 1]))
  const line = (f: ResFinding) => `- ${f.text}${f.sourceId && num.has(f.sourceId) ? ` [${num.get(f.sourceId)}]` : ''}${f.basis === 'ai' ? ' *(suggested by AI, accepted by you)*' : f.basis === 'yours' ? ' *(your own observation)*' : ''}`
  const ok = r.findings.filter((f) => f.accepted)
  const sec = (t: string, xs: string[]) => (xs.length ? `\n## ${t}\n\n${xs.join('\n')}\n` : '')
  return `# ${r.project.title}\n\n${r.project.goal}\n${sec('Questions', r.questions.map((q) => `- ${q.text}${q.answer ? ` — ${q.answer}` : q.open ? ' *(open)*' : ''}`))}${sec('Hypotheses', r.hypotheses.map((h) => `- ${h.text}\n  - ${VERDICT_LABEL[h.weighing.verdict]} (${h.weighing.strength}). ${h.weighing.why}${h.decided ? ` You marked it ${h.decided}.` : ''}`))}${sec('Findings', ok.map(line))}${sec('Where the evidence disagrees', r.contradictions.map((c) => `- On “${r.hypotheses.find((h) => h.id === c.hypothesisId)?.text}”: “${r.findings.find((f) => f.id === c.a)?.text}” against “${r.findings.find((f) => f.id === c.b)?.text}”`))}${sec('Conclusion', r.project.conclusion ? [r.project.conclusion] : [])}${sec('Sources', r.sources.map((s, i) => `${i + 1}. ${reference(s)} *${SOURCE_LABEL[s.type]}, ${band(s.score)} credibility*`))}`
}
