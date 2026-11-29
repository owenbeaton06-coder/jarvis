import Parser from 'rss-parser'
import type { NewsItem } from '@shared/types'

const parser = new Parser({ timeout: 15000, headers: { 'User-Agent': 'JARVIS/0.1 (+personal assistant)' } })

/** The server replaces this with a fetcher that refuses private and internal addresses. */
let fetchFeed: ((url: string) => Promise<string>) | null = null
export function setFeedFetcher(fn: (url: string) => Promise<string>): void {
  fetchFeed = fn
}

export async function fetchHeadlines(feeds: string[], perFeed = 6): Promise<NewsItem[]> {
  const results = await Promise.allSettled(
    feeds.map(async (url) => {
      const feed = fetchFeed ? await parser.parseString(await fetchFeed(url)) : await parser.parseURL(url)
      const source = cleanSource(feed.title ?? new URL(url).hostname)
      return (feed.items ?? []).slice(0, perFeed).map((i) => ({
        title: (i.title ?? '').trim(),
        link: i.link ?? url,
        source,
        publishedAt: i.isoDate ?? (i.pubDate ? new Date(i.pubDate).toISOString() : null)
      }))
    })
  )
  const items = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).filter((i) => i.title)
  if (!items.length && results.length) {
    const firstErr = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined
    throw new Error(`No headlines could be fetched${firstErr ? `: ${String(firstErr.reason?.message ?? firstErr.reason)}` : ''}`)
  }
  return items.sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
}

/** "CBC | Top Stories News" → "CBC", "BBC News - World" → "BBC News", "NPR Topics: News" → "NPR". */
export function cleanSource(title: string): string {
  return title.split(/\s+[|–—-]\s+|:\s+/)[0].replace(/\s+Topics$/i, '').trim() || title
}
