// Opportunity discovery logic without AI: need statements, theme clustering across sources, the
// multi-dimensional evaluation (each dimension with its own confidence and reason, estimates marked),
// and the eight-section report built only from the evidence.
import { terms } from '../web/research'
import type { DimensionKey, Dimension, DiscoveryCategory, Evidence, Opportunity } from './types'

const NEED: [RegExp, string][] = [
  [/\bis there (?:a|an|any) (?:good |simple |open[- ]source |free |better )?(?:tool|app|service|library|way|product|solution|alternative)[^.?!\n]*[?.!]?/i, 'asks for a tool that may not exist'],
  [/\bI (?:wish|would love|'d love|would pay|'d pay)[^.?!\n]*[.?!]?/i, 'states an unmet wish'],
  [/\b(?:looking|searching) for (?:a|an) [^.?!\n]{3,80}(?:tool|app|service|library|platform|solution)[^.?!\n]*/i, 'is looking for a solution'],
  [/\b(?:no good|there(?:'s| is) no|can't find (?:a|an|any)|nothing (?:out there )?that)[^.?!\n]{3,120}/i, 'reports a gap in existing tools'],
  [/\b(?:frustrat\w+|painful|tedious|annoying|waste(?:s|d)? (?:hours|time)|pain point)[^.?!\n]{0,120}/i, 'describes a pain point'],
  [/\b(?:alternative to|replacement for|instead of) [A-Z][\w.]+[^.?!\n]{0,80}/, 'wants an alternative to an existing product'],
  [/\bfeature request\b[^.?!\n]{0,160}|\bplease (?:add|support)\b[^.?!\n]{0,160}|\bit would be (?:great|nice|useful) (?:if|to)\b[^.?!\n]{0,160}/i, 'requests a missing feature'],
  [/\b(?:remains? (?:unclear|unknown|an open question|poorly understood|unexplained)|is (?:not yet|still not|poorly) understood|open (?:question|problem)s?|future work (?:should|could|will)|has not (?:yet )?been (?:studied|explored|investigated)|lack of (?:data|studies|methods))[^.?!\n]{0,160}/i, 'names an open research question']
]

/** Sentences that express a need, gap or open question (quoted as evidence, never invented). */
export function needStatements(text: string): { quote: string; kind: string }[] {
  const out: { quote: string; kind: string }[] = []
  for (const s of text.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').split(/(?<=[.?!])\s+|\n+/)) {
    const t = s.trim()
    if (t.length < 20 || t.length > 400) continue
    for (const [re, kind] of NEED)
      if (re.test(t)) {
        out.push({ quote: t, kind })
        break
      }
    if (out.length >= 4) break
  }
  return out
}

const GENERIC = new Set('people thing things work using user users time year years make made need needs want wants like just really good best better new way ways tool tools app apps something anyone know does doesn data system systems based paper approach results method methods model models show shows study using also ask hn show issue feature request support please add would could should help'.split(' '))

/** Characteristic terms of a piece of evidence. */
export function keyTerms(e: Pick<Evidence, 'title' | 'text'>, max = 8): string[] {
  const counts = new Map<string, number>()
  const title = terms(e.title).filter((w) => !GENERIC.has(w) && !/^\d+$/.test(w))
  for (const w of title) counts.set(w, (counts.get(w) ?? 0) + 3)
  for (const w of terms(e.text.slice(0, 1500)).filter((w) => !GENERIC.has(w) && !/^\d+$/.test(w))) counts.set(w, (counts.get(w) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([w]) => w)
}

const jaccard = (a: string[], b: string[]) => {
  const A = new Set(a)
  const B = new Set(b)
  let i = 0
  for (const x of A) if (B.has(x)) i++
  return i / Math.max(1, A.size + B.size - i)
}

export interface Theme {
  terms: string[]
  evidence: Evidence[]
}

/** Group evidence about the same theme (by shared characteristic terms). */
export function clusterEvidence(items: Evidence[], threshold = 0.22): Theme[] {
  const themes: Theme[] = []
  const withTerms = items.map((e) => ({ e, t: keyTerms(e) }))
  for (const { e, t } of withTerms) {
    let best: Theme | null = null
    let score = 0
    for (const th of themes) {
      const s = jaccard(t, th.terms)
      if (s > score) {
        score = s
        best = th
      }
    }
    if (best && score >= threshold && best.evidence[0].category === e.category) {
      best.evidence.push(e)
      const counts = new Map<string, number>()
      for (const x of best.evidence) for (const w of keyTerms(x)) counts.set(w, (counts.get(w) ?? 0) + 1)
      best.terms = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w]) => w)
    } else themes.push({ terms: t, evidence: [e] })
  }
  return themes
}

/** Whether a theme matches an existing opportunity (so it is updated, not reported twice). */
export function sameOpportunity(themeTerms: string[], oppTerms: string[]): boolean {
  return jaccard(themeTerms, oppTerms) >= 0.35
}

const clamp = (x: number) => Math.max(0, Math.min(5, Math.round(x * 10) / 10))

/** Separate dimensions with reasons; no single "objective" number. */
export function evaluate(o: { category: DiscoveryCategory; evidence: Evidence[]; firstSeen: string; competitors: number | null; now?: Date }): { dims: Record<DimensionKey, Dimension>; priority: number } {
  const ev = o.evidence
  const sources = new Set(ev.map((e) => e.source))
  const independent = new Set(ev.map((e) => (e.author ?? e.url).toLowerCase())).size
  const needs = ev.reduce((s, e) => s + e.needs.length, 0)
  const engagement = ev.reduce((s, e) => s + Math.max(0, e.engagement), 0)
  const now = o.now ?? new Date()
  const newest = Math.max(...ev.map((e) => Date.parse(e.publishedAt ?? '') || 0))
  const ageDays = newest ? (now.getTime() - newest) / 86400000 : null
  const strong = ev.filter((e) => e.credibility === 'high' || e.credibility === 'medium').length
  const dims = {} as Record<DimensionKey, Dimension>
  dims.evidence = {
    score: clamp(Math.min(2.5, independent * 0.6) + Math.min(1.5, (sources.size - 1) * 1) + Math.min(1, strong * 0.25)),
    confidence: 'high',
    reason: `${ev.length} item(s) from ${independent} independent author(s) across ${sources.size} source type(s)${strong ? `; ${strong} from established sources` : ''}.`,
    estimate: false
  }
  dims.usefulness = needs
    ? { score: clamp(1.5 + Math.min(3.5, needs * 0.8)), confidence: needs >= 3 ? 'medium' : 'low', reason: `${needs} explicit statement(s) of a need, gap or open question.`, estimate: false }
    : { score: null, confidence: 'low', reason: 'No one in the evidence states the need directly.', estimate: false }
  dims.impact = {
    score: engagement ? clamp(Math.log10(1 + engagement) * 1.6) : null,
    confidence: engagement > 200 ? 'medium' : 'low',
    reason: engagement ? `Combined public engagement of ${engagement.toLocaleString()} (points, reactions, stars or comments) — interest, not proof of market size.` : 'No engagement data from these sources.',
    estimate: true
  }
  dims.novelty = {
    score: ageDays === null ? null : clamp(5 - ageDays / 14),
    confidence: 'medium',
    reason: ageDays === null ? 'Publication dates unknown.' : `Most recent evidence is ${Math.round(ageDays)} day(s) old; first seen by JARVIS ${o.firstSeen.slice(0, 10)}.`,
    estimate: false
  }
  const softwareish = o.category === 'software' || o.category === 'productivity' || o.category === 'technology'
  dims.feasibility = { score: o.category === 'productivity' ? 4.5 : softwareish ? 3.5 : o.category === 'science' ? 1.5 : 2.5, confidence: 'low', reason: o.category === 'productivity' ? 'Changes inside your own JARVIS are usually within reach.' : softwareish ? 'Software can typically be prototyped with modest resources.' : o.category === 'science' ? 'Research questions usually need data, expertise and time.' : 'Depends on the business model and market access.', estimate: true }
  dims.complexity = { score: o.category === 'productivity' ? 1.5 : softwareish ? 2.5 : o.category === 'science' ? 4 : 3, confidence: 'low', reason: 'JARVIS’s estimate from the category; refine it with research before committing.', estimate: true }
  dims.competition =
    o.competitors === null
      ? { score: null, confidence: 'low', reason: 'Existing solutions not yet checked.', estimate: false }
      : { score: clamp(o.competitors === 0 ? 0 : Math.log10(o.competitors + 1) * 1.4), confidence: 'medium', reason: `${o.competitors.toLocaleString()} public GitHub repositories match the theme’s key terms (a rough proxy for existing solutions).`, estimate: false }
  dims.risk = { score: o.category === 'science' ? 3.5 : o.category === 'market' || o.category === 'business' ? 3 : 2, confidence: 'low', reason: o.category === 'science' ? 'Scientific uncertainty: results may not replicate or may already be addressed.' : o.category === 'business' || o.category === 'market' ? 'Commercial risk: demand signals online may not translate into paying customers.' : 'Technical risk is usually manageable for software prototypes.', estimate: true }
  const unc = 5 - (dims.evidence.score ?? 0) * 0.6 - (needs ? 1 : 0)
  dims.uncertainty = { score: clamp(unc), confidence: 'medium', reason: unc >= 3.5 ? 'Thin or single-source evidence: treat as a lead, not a finding.' : 'Several independent signals point the same way.', estimate: false }
  const v = (k: DimensionKey) => dims[k].score ?? 0
  const priority = clamp(v('impact') * 0.25 + v('usefulness') * 0.25 + v('evidence') * 0.2 + v('feasibility') * 0.15 + v('novelty') * 0.15 - Math.max(0, (dims.competition.score ?? 0) - 3) * 0.2 - Math.max(0, v('uncertainty') - 3) * 0.3)
  return { dims, priority }
}

/** A short, factual title from the theme (not marketing). */
export function themeTitle(category: DiscoveryCategory, _t: string[], ev: Evidence[]): string {
  // Readable: the headline of the most-engaged item (stems in `terms` are for matching, not display).
  const best = [...ev].sort((a, b) => b.engagement - a.engagement)[0]
  const clean = (x: string) =>
    x
      .replace(/^\s*(?:ask hn|show hn|tell hn)\s*:\s*/i, '')
      .replace(/^\s*[[(]?\s*(?:feature(?:\s+request)?|fr|enhancement|request|proposal|rfc|idea)\s*[\])]?\s*[:\-–]?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim()
  let head = clean(best?.title ?? '') || clean(ev.flatMap((e) => e.needs)[0] ?? '') || 'Untitled'
  if (head.length > 90) head = `${head.slice(0, 90).replace(/\s+\S*$/, '')}…`
  const prefix = { technology: 'Technology', business: 'Unmet need', science: 'Open question', software: 'Developer need', productivity: 'JARVIS improvement', market: 'Market signal' }[category]
  return `${prefix}: ${head.charAt(0).toUpperCase()}${head.slice(1)}${ev.length > 1 ? ` (+${ev.length - 1} related)` : ''}`
}

/** The eight-section report, from evidence only; estimates and JARVIS suggestions are labelled. */
export function buildReport(o: Pick<Opportunity, 'title' | 'category' | 'evidence' | 'dims' | 'firstSeen' | 'priority' | 'terms'>): string {
  const needs = o.evidence.flatMap((e) => e.needs.map((n) => ({ n, e })))
  const cite = (e: Evidence) => `[${o.evidence.indexOf(e) + 1}]`
  const audience = [...new Set(o.evidence.map((e) => ({ hackernews: 'developers and technical founders (Hacker News)', 'github-issues': 'users and maintainers of open-source software (GitHub)', 'github-repos': 'open-source developers (GitHub)', 'arxiv-cs': 'computer-science researchers (arXiv)', 'arxiv-science': 'scientific researchers (arXiv)', 'jarvis-internal': 'you, through your own JARVIS', patents: 'inventors and companies (patents)' })[e.source]))]
  const d = o.dims
  const line = (k: keyof typeof d, label: string) => `- **${label}:** ${d[k].score === null ? 'not enough information' : `${d[k].score}/5`} (${d[k].confidence} confidence${d[k].estimate ? ', JARVIS estimate' : ''}) — ${d[k].reason}`
  const apps: Record<DiscoveryCategory, string[]> = {
    software: ['An open-source tool or library addressing the requested capability', 'A plugin/extension for the products people mention', 'A hosted service if the need recurs across many users'],
    technology: ['A prototype applying the technique to a concrete problem', 'Developer tooling around the new capability', 'An internal JARVIS capability built on it'],
    business: ['A focused product for the people describing the need', 'A service or consultancy while the product matures', 'A comparison/guide resource if solutions exist but are hard to find'],
    market: ['A product positioned against the gaps in current offerings', 'Market research to size demand before building'],
    science: ['A literature review to confirm the question is genuinely open', 'A small analysis or experiment using public data', 'Software that makes the question easier to study'],
    productivity: ['An automation or fix inside JARVIS', 'A workflow rule that removes the repeated step']
  }
  return [
    `# ${o.title}`,
    '',
    '## 1. Discovery overview',
    `- **Category:** ${o.category} · **First seen:** ${o.firstSeen.slice(0, 10)} · **Ranking aid:** ${o.priority}/5 (see dimensions — not an objective score)`,
    `- **Theme:** ${o.terms.join(', ')}`,
    `- **In short:** ${needs[0] ? `“${needs[0].n.slice(0, 220)}” ${cite(needs[0].e)}` : `${o.evidence[0]?.title ?? ''} ${o.evidence[0] ? cite(o.evidence[0]) : ''}`}`,
    '',
    '## 2. Why it matters',
    ...(needs.length ? needs.slice(0, 6).map(({ n, e }) => `- “${n.slice(0, 260)}” ${cite(e)}`) : ['- The evidence shows interest but no explicit statement of a need; treat as a weak signal.']),
    `- **Who could benefit (from where the evidence comes):** ${audience.join('; ')}`,
    '',
    '## 3. Research evidence',
    ...o.evidence.slice(0, 12).map((e, i) => `- [${i + 1}] ${e.title.slice(0, 140)} — ${e.source}${e.engagement ? `, engagement ${e.engagement}` : ''}${e.publishedAt ? `, ${e.publishedAt.slice(0, 10)}` : ''}`),
    `- **Existing solutions:** ${d.competition.reason}`,
    '- **Research gaps:** not yet investigated in depth — use “Research further” to run a cited multi-source investigation.',
    '',
    '## 4. Potential applications (JARVIS suggestions, not findings)',
    ...apps[o.category].map((a) => `- ${a}`),
    '',
    '## 5. Feasibility',
    line('feasibility', 'Technical feasibility'),
    line('complexity', 'Estimated complexity'),
    '- **Required resources and costs:** not estimated — JARVIS does not invent figures; research or a scoped plan is needed first.',
    '',
    '## 6. Risk assessment',
    line('risk', 'Risk'),
    line('uncertainty', 'Uncertainty'),
    o.category === 'science' ? '- Scientific claims here are open questions stated by authors, not discoveries by JARVIS.' : '- Legal/regulatory considerations: not assessed; check before building anything that handles personal, financial or health data.',
    '',
    '## 7. Recommendation',
    `- ${o.priority >= 3 ? 'Worth a closer look' : o.priority >= 2 ? 'A lead to keep an eye on' : 'Weak signal for now'}: ${d.evidence.score !== null && d.evidence.score >= 3 ? 'several independent signals' : 'limited evidence'}${d.usefulness.score ? ', with people stating the need directly' : ''}.`,
    '- **Next steps:** 1) Research further (independent sources, existing solutions); 2) if it holds up, approve and convert it into a project with a requirements document and roadmap.',
    '',
    '## 8. Sources',
    ...o.evidence.map((e, i) => `${i + 1}. [${e.title.replace(/[[\]]/g, '').slice(0, 140)}](${e.url})${e.author ? ` — ${e.author}` : ''}${e.publishedAt ? `, ${e.publishedAt.slice(0, 10)}` : ''} · credibility: ${e.credibility}`)
  ].join('\n')
}
