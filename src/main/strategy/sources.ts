// Discovery sources: legitimate public APIs used within their published limits (no scraping, no
// keys needed), plus JARVIS's own usage. Everything fetched is untrusted text, stored only as quoted
// evidence with its link.
import type { DiscoveryCategory, Evidence, SourceId } from '@shared/strategy/types'
import { needStatements } from '@shared/strategy/analysis'

export type RawEvidence = Omit<Evidence, 'id'>

const UA = 'JARVIS-Discovery/1.0 (personal research assistant; low volume)'

async function getJson<T>(url: string, signal?: AbortSignal, headers: Record<string, string> = {}): Promise<T> {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json', ...headers }, signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]) })
  if (r.status === 403 || r.status === 429) throw new Error(`rate-limited by the source (HTTP ${r.status}); JARVIS will try again later`)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return (await r.json()) as T
}

const strip = (s: string) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&#x2F;/g, '/')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

/** Hacker News (Algolia API): recent Ask/Show HN posts where people describe needs and products. */
export async function hackerNews(max: number, sinceDays: number, signal?: AbortSignal): Promise<RawEvidence[]> {
  const since = Math.floor(Date.now() / 1000) - sinceDays * 86400
  const queries = ['"is there a"', '"I wish"', '"looking for a"', '"alternative to"', 'tool']
  const out: RawEvidence[] = []
  const seen = new Set<string>()
  for (const q of queries) {
    if (out.length >= max) break
    const j = await getJson<{ hits: { objectID: string; title: string | null; story_text: string | null; url: string | null; author: string; points: number | null; num_comments: number | null; created_at: string; _tags: string[] }[] }>(`https://hn.algolia.com/api/v1/search_by_date?tags=ask_hn&query=${encodeURIComponent(q)}&numericFilters=created_at_i>${since},points>2&hitsPerPage=${Math.min(40, max)}`, signal)
    for (const h of j.hits) {
      if (seen.has(h.objectID) || !h.title) continue
      seen.add(h.objectID)
      const text = strip(h.story_text ?? '')
      const needs = needStatements(`${h.title}. ${text}`).map((n) => n.quote)
      if (!needs.length && (h.points ?? 0) < 20) continue
      out.push({ source: 'hackernews', url: `https://news.ycombinator.com/item?id=${h.objectID}`, title: strip(h.title), text: text.slice(0, 3000), author: h.author, publishedAt: h.created_at, engagement: (h.points ?? 0) + (h.num_comments ?? 0), category: /\b(startup|business|customers?|market|pricing|saas|revenue|sell)\b/i.test(`${h.title} ${text}`) ? 'business' : 'software', needs, credibility: 'low' })
      if (out.length >= max) break
    }
  }
  return out
}

/** GitHub: open feature requests with the most reactions (unmet developer needs). */
export async function githubIssues(max: number, sinceDays: number, signal?: AbortSignal): Promise<RawEvidence[]> {
  const since = new Date(Date.now() - sinceDays * 86400000).toISOString().slice(0, 10)
  const j = await getJson<{ items: { html_url: string; title: string; body: string | null; user: { login: string } | null; created_at: string; comments: number; reactions?: { total_count: number }; repository_url: string }[] }>(`https://api.github.com/search/issues?q=${encodeURIComponent(`is:issue is:open label:"feature request","enhancement" created:>${since} comments:>3`)}&sort=reactions&order=desc&per_page=${Math.min(50, max)}`, signal, { accept: 'application/vnd.github+json' })
  return j.items.slice(0, max).map((i) => {
    const repo = i.repository_url.split('/').slice(-2).join('/')
    const text = strip(i.body ?? '').slice(0, 3000)
    return { source: 'github-issues' as const, url: i.html_url, title: `${repo}: ${i.title}`, text, author: i.user?.login ?? null, publishedAt: i.created_at, engagement: (i.reactions?.total_count ?? 0) + i.comments, category: 'software' as const, needs: needStatements(`${i.title}. ${text}`).map((n) => n.quote).concat(needStatements(`${i.title}. ${text}`).length ? [] : [`Feature request: ${i.title}`]), credibility: 'medium' as const }
  })
}

/** GitHub: repositories matching a theme — a rough count of existing solutions. */
export async function githubCompetition(terms: string[], signal?: AbortSignal): Promise<number> {
  const q = terms.slice(0, 3).join(' ')
  if (!q) return 0
  const j = await getJson<{ total_count: number }>(`https://api.github.com/search/repositories?q=${encodeURIComponent(`${q} in:name,description,readme`)}&per_page=1`, signal, { accept: 'application/vnd.github+json' })
  return j.total_count
}

/** GitHub: fast-rising new repositories (emerging tools). */
export async function githubRepos(max: number, sinceDays: number, signal?: AbortSignal): Promise<RawEvidence[]> {
  const since = new Date(Date.now() - sinceDays * 86400000).toISOString().slice(0, 10)
  const j = await getJson<{ items: { html_url: string; full_name: string; description: string | null; owner: { login: string }; created_at: string; stargazers_count: number; topics?: string[] }[] }>(`https://api.github.com/search/repositories?q=${encodeURIComponent(`created:>${since} stars:>50`)}&sort=stars&order=desc&per_page=${Math.min(30, max)}`, signal, { accept: 'application/vnd.github+json' })
  return j.items.slice(0, max).map((r) => ({ source: 'github-repos' as const, url: r.html_url, title: `${r.full_name}${r.description ? ` — ${r.description}` : ''}`.slice(0, 300), text: `${r.description ?? ''} Topics: ${(r.topics ?? []).join(', ')}`, author: r.owner.login, publishedAt: r.created_at, engagement: r.stargazers_count, category: 'technology' as const, needs: [], credibility: 'medium' as const }))
}

/** arXiv API (Atom): newest papers in chosen categories, with the open questions they state. */
export async function arxiv(cats: string[], category: DiscoveryCategory, source: SourceId, max: number, signal?: AbortSignal): Promise<RawEvidence[]> {
  const q = cats.map((c) => `cat:${c}`).join('+OR+')
  const r = await fetch(`https://export.arxiv.org/api/query?search_query=${q}&sortBy=submittedDate&sortOrder=descending&max_results=${Math.min(60, max)}`, { headers: { 'user-agent': UA }, signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]) })
  if (!r.ok) throw new Error(`arXiv HTTP ${r.status}`)
  const xml = await r.text()
  const out: RawEvidence[] = []
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1]
    const pick = (tag: string) => strip(e.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? '')
    const summary = pick('summary')
    const needs = needStatements(summary).map((n) => n.quote)
    const authors = [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((a) => strip(a[1]))
    out.push({ source, url: pick('id').replace(/^http:/, 'https:'), title: pick('title'), text: summary.slice(0, 3000), author: authors.slice(0, 3).join(', ') + (authors.length > 3 ? ' et al.' : ''), publishedAt: pick('published') || null, engagement: 0, category, needs, credibility: 'medium' })
  }
  return out.slice(0, max)
}
