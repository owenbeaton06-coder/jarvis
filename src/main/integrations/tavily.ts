// Tavily search & extract (https://docs.tavily.com). Requires a Tavily API key.
export interface SearchResult {
  title: string
  url: string
  content: string
  score?: number
  publishedDate?: string
}

export const TAVILY_URL = 'https://api.tavily.com'

export interface SearchOptions {
  topic?: 'general' | 'news'
  maxResults?: number
  depth?: 'basic' | 'advanced'
  /** Inclusive publish-date window, YYYY-MM-DD (Tavily start_date / end_date). */
  startDate?: string
  endDate?: string
}

export class Tavily {
  constructor(
    private apiKey: string,
    private baseUrl = process.env.JARVIS_TAVILY_URL || TAVILY_URL
  ) {}

  private async post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(30000)
    })
    if (res.status === 401 || res.status === 403) throw new Error('The Tavily API key was rejected. Check it in Settings.')
    if (res.status === 429 || res.status === 432) throw new Error('The Tavily usage limit has been reached.')
    if (!res.ok) throw new Error(`Tavily error ${res.status}: ${(await res.text()).slice(0, 200)}`)
    return (await res.json()) as T
  }

  async search(query: string, opts: SearchOptions = {}, signal?: AbortSignal): Promise<SearchResult[]> {
    const r = await this.post<{ results: { title: string; url: string; content: string; score: number; published_date?: string }[] }>(
      '/search',
      {
        query,
        topic: opts.topic ?? 'general',
        search_depth: opts.depth ?? 'advanced',
        max_results: opts.maxResults ?? 6,
        include_answer: false,
        // Date filtering uses start_date/end_date (the current API; the old `days` field is gone).
        ...(opts.startDate ? { start_date: opts.startDate } : {}),
        ...(opts.endDate ? { end_date: opts.endDate } : {})
      },
      signal
    )
    return r.results.map((x) => ({ title: x.title, url: x.url, content: x.content, score: x.score, publishedDate: x.published_date }))
  }

  async extract(urls: string[], signal?: AbortSignal): Promise<{ url: string; content: string }[]> {
    const r = await this.post<{ results: { url: string; raw_content: string }[]; failed_results?: { url: string; error: string }[] }>('/extract', { urls }, signal)
    return r.results.map((x) => ({ url: x.url, content: x.raw_content }))
  }
}
