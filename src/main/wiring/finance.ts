// Money and TickR: what each service is given when JARVIS starts. app.ts decides the order.
import { Tavily } from '../integrations/tavily'
import { MarketService } from '../finance/market/service'
import { createPaperModule } from '../finance/paper/module'
import type { JarvisApp } from '../app'

export function marketDeps(jarvis: JarvisApp): ConstructorParameters<typeof MarketService>[0] {
  return {
    db: jarvis.repos.db.$raw,
    finance: jarvis.finance,
    key: () => jarvis.vault.get('twelvedata'),
    avKey: () => jarvis.vault.get('alphavantage'),
    notify: (title, body, level) => jarvis.notifier?.notify(title, body, 'finance', level),
    changed: () => jarvis.emit({ type: 'data-changed', entity: 'finance' }),
    log: jarvis.log,
    newsAvailable: () => !!jarvis.vault.get('tavily'),
    news: async (query) => {
      const key = jarvis.vault.get('tavily')
      if (!key) return []
      const since = new Date(Date.now() - 21 * 86_400_000).toISOString().slice(0, 10)
      const r = await new Tavily(key).search(query, { topic: 'news', maxResults: 8, startDate: since })
      return r.map((x) => ({ title: x.title, url: x.url, source: (() => { try { return new URL(x.url).hostname.replace(/^www\./, '') } catch { return '' } })(), publishedAt: x.publishedDate ?? null, summary: x.content.slice(0, 400) }))
    },
    complete: (p) => jarvis.provider().complete(p),
    aiReady: () => jarvis.providers.canSend().ok,
    fallback: () => true
  }
}

export function paperDeps(jarvis: JarvisApp): Parameters<typeof createPaperModule>[0] {
  return {
    db: jarvis.repos.db.$raw,
    jobs: jarvis.jobs,
    market: () => jarvis.market,
    marketConfigured: () => !!jarvis.vault.get('twelvedata'),
    locked: () => jarvis.locked,
    complete: (p) => jarvis.provider().complete(p),
    aiReady: () => jarvis.providers.canSend().ok,
    propose: (p) => {
      try {
        jarvis.sii?.store.upsertProposal({ title: p.title, description: p.description, problem: p.description, evidence: [{ kind: 'record', ref: 'paper-trading', summary: p.description, measured: true, at: new Date().toISOString() }], origin: 'measured', kind: 'investigate', benefit: 'A better-tested trading strategy (simulated)', complexity: 'low', level: 1, cost: 'None (simulation)', successCriteria: [], capabilityId: 'finance', priority: 2, dedupeKey: `paper:${p.title}`, status: 'proposed' })
      } catch (e) {
        jarvis.log('paper proposal failed', e)
      }
    },
    notify: (title, body) => jarvis.notifier.notify(title, body, 'finance'),
    changed: () => jarvis.emit({ type: 'data-changed', entity: 'finance' }),
    log: jarvis.log
  }
}
