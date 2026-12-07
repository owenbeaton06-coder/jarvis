// Website Monitoring Service: watches only the pages the user chose, at the interval they chose. Each
// check fetches the page (respecting robots.txt and a per-site rate limit), compares it with the last
// version, keeps the change history, and notifies according to the monitor's preference.
import type Database from 'better-sqlite3'
import type { MonitorNotify, WebMonitor, WebMonitorChange } from '@shared/web/types'
import { clip, describeChange, htmlToBlocks, robotsAllows, textToBlocks } from '@shared/web/diff'

export interface MonitorDeps {
  db: Database.Database
  fetch?: typeof fetch
  notify: (title: string, body: string, level: 'info' | 'warn') => void
  changed: () => void
  log: (m: string, e?: unknown) => void
  /** Render a page in JARVIS's browser and return its text (for selectors or script-built pages). */
  render?: (url: string, selector: string | null) => Promise<string>
  /** Minimum interval in minutes (15 by default; lower only in tests). */
  minInterval?: number
  now?: () => Date
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) JARVIS-WebMonitor/1.0 (personal page monitor; checks at most every 15 min)'
const MAX_BYTES = 5 * 1024 * 1024

type Row = { id: number; url: string; label: string; selector: string | null; interval_min: number; notify: string; briefing: number; render: number; active: number; last_checked_at: string | null; last_changed_at: string | null; last_error: string | null; created_at: string }

export class MonitorService {
  private timer: NodeJS.Timeout | null = null
  private busy = new Set<number>()
  private robots = new Map<string, { at: number; text: string | null }>()
  private hostLast = new Map<string, number>()

  constructor(private d: MonitorDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }

  private get min(): number {
    return this.d.minInterval ?? 15
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), 60000)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private view(r: Row): WebMonitor {
    const n = (this.d.db.prepare('SELECT COUNT(*) AS n FROM web_monitor_changes WHERE monitor_id = ?').get(r.id) as { n: number }).n
    return { id: r.id, url: r.url, label: r.label, selector: r.selector, intervalMin: r.interval_min, notify: r.notify as MonitorNotify, briefing: !!r.briefing, render: !!r.render, active: !!r.active, lastCheckedAt: r.last_checked_at, lastChangedAt: r.last_changed_at, lastError: r.last_error, changes: n, createdAt: r.created_at }
  }

  list(): WebMonitor[] {
    return (this.d.db.prepare('SELECT * FROM web_monitors ORDER BY id DESC').all() as Row[]).map((r) => this.view(r))
  }

  get(id: number): WebMonitor | null {
    const r = this.d.db.prepare('SELECT * FROM web_monitors WHERE id = ?').get(id) as Row | undefined
    return r ? this.view(r) : null
  }

  /** Add a monitor and record the page's current version as the baseline. */
  async add(o: { url: string; label?: string; selector?: string | null; intervalMin?: number; notify?: MonitorNotify; briefing?: boolean; render?: boolean }): Promise<{ monitor: WebMonitor; baseline: string }> {
    let u: URL
    try {
      u = new URL(/^https?:/i.test(o.url) ? o.url : `https://${o.url}`)
    } catch {
      throw new Error('That is not a valid web address.')
    }
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only web pages can be monitored.')
    const interval = Math.max(this.min, Math.min(7 * 24 * 60, Math.round(o.intervalMin ?? 360)))
    const existing = this.d.db.prepare('SELECT id FROM web_monitors WHERE url = ? AND COALESCE(selector, \'\') = ?').get(u.toString(), o.selector ?? '') as { id: number } | undefined
    if (existing) throw new Error(`That page is already monitored (monitor #${existing.id}).`)
    const render = !!o.render || !!o.selector
    const id = Number(
      this.d.db
        .prepare('INSERT INTO web_monitors (url, label, selector, interval_min, notify, briefing, render, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)')
        .run(u.toString(), clip(o.label?.trim() || u.hostname + u.pathname, 120), o.selector ?? null, interval, o.notify ?? 'significant', o.briefing === false ? 0 : 1, render ? 1 : 0, this.now().toISOString()).lastInsertRowid
    )
    try {
      const blocks = await this.fetchBlocks(this.get(id)!)
      this.saveVersion(id, blocks)
      this.d.db.prepare('UPDATE web_monitors SET last_checked_at = ?, last_error = NULL WHERE id = ?').run(this.now().toISOString(), id)
      this.d.changed()
      return { monitor: this.get(id)!, baseline: `Recorded the current version (${blocks.length} text blocks). Checking every ${fmtInterval(interval)}.` }
    } catch (e) {
      this.d.db.prepare('DELETE FROM web_monitors WHERE id = ?').run(id)
      throw e
    }
  }

  update(id: number, patch: { label?: string; intervalMin?: number; notify?: MonitorNotify; briefing?: boolean; active?: boolean }): WebMonitor {
    const m = this.get(id)
    if (!m) throw new Error('No such monitor.')
    this.d.db
      .prepare('UPDATE web_monitors SET label = ?, interval_min = ?, notify = ?, briefing = ?, active = ? WHERE id = ?')
      .run(clip(patch.label ?? m.label, 120), Math.max(this.min, Math.min(10080, Math.round(patch.intervalMin ?? m.intervalMin))), patch.notify ?? m.notify, (patch.briefing ?? m.briefing) ? 1 : 0, (patch.active ?? m.active) ? 1 : 0, id)
    this.d.changed()
    return this.get(id)!
  }

  remove(id: number): void {
    this.d.db.prepare('DELETE FROM web_monitors WHERE id = ?').run(id)
    this.d.changed()
  }

  changes(monitorId?: number, limit = 50): WebMonitorChange[] {
    const rows = (monitorId ? this.d.db.prepare('SELECT * FROM web_monitor_changes WHERE monitor_id = ? ORDER BY id DESC LIMIT ?').all(monitorId, limit) : this.d.db.prepare('SELECT * FROM web_monitor_changes ORDER BY id DESC LIMIT ?').all(limit)) as { id: number; monitor_id: number; at: string; summary: string; added: string; removed: string; significant: number; read: number }[]
    return rows.map((r) => ({ id: r.id, monitorId: r.monitor_id, at: r.at, summary: r.summary, added: JSON.parse(r.added), removed: JSON.parse(r.removed), significant: !!r.significant, read: !!r.read }))
  }

  markRead(ids?: number[]): void {
    if (ids?.length) this.d.db.prepare(`UPDATE web_monitor_changes SET read = 1 WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids)
    else this.d.db.prepare('UPDATE web_monitor_changes SET read = 1').run()
    this.d.changed()
  }

  unread(): number {
    return (this.d.db.prepare('SELECT COUNT(*) AS n FROM web_monitor_changes WHERE read = 0').get() as { n: number }).n
  }

  /** Significant unread changes from the last day, for the Daily Intelligence Briefing. */
  briefingItems(): { level: 'info' | 'warn' | 'critical'; text: string }[] {
    const since = new Date(this.now().getTime() - 26 * 3600000).toISOString()
    const rows = this.d.db.prepare('SELECT c.summary, m.label FROM web_monitor_changes c JOIN web_monitors m ON m.id = c.monitor_id WHERE c.significant = 1 AND c.read = 0 AND m.briefing = 1 AND c.at >= ? ORDER BY c.id DESC LIMIT 5').all(since) as { summary: string; label: string }[]
    return rows.map((r) => ({ level: 'info' as const, text: `Website update — ${r.label}: ${clip(r.summary, 160)}` }))
  }

  private saveVersion(id: number, blocks: string[]): void {
    this.d.db.prepare('INSERT INTO web_monitor_versions (monitor_id, at, blocks) VALUES (?, ?, ?)').run(id, this.now().toISOString(), JSON.stringify(blocks))
    // Keep the last 10 versions.
    this.d.db.prepare('DELETE FROM web_monitor_versions WHERE monitor_id = ? AND id NOT IN (SELECT id FROM web_monitor_versions WHERE monitor_id = ? ORDER BY id DESC LIMIT 10)').run(id, id)
  }

  private async allowed(u: URL): Promise<boolean> {
    const key = u.origin
    let r = this.robots.get(key)
    if (!r || Date.now() - r.at > 6 * 3600000) {
      let text: string | null = null
      try {
        const res = await (this.d.fetch ?? fetch)(`${u.origin}/robots.txt`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) })
        text = res.ok ? (await res.text()).slice(0, 200000) : null
      } catch {
        text = null
      }
      r = { at: Date.now(), text }
      this.robots.set(key, r)
    }
    return r.text ? robotsAllows(r.text, u.pathname + u.search, 'JARVIS-WebMonitor') : true
  }

  private async fetchBlocks(m: WebMonitor): Promise<string[]> {
    const u = new URL(m.url)
    if (!(await this.allowed(u))) throw new Error(`${u.host}'s robots.txt does not allow automated access to this page, so JARVIS will not monitor it.`)
    // At most one request per site per minute.
    const last = this.hostLast.get(u.host) ?? 0
    const wait = last + 60000 - Date.now()
    if (wait > 0 && this.d.minInterval === undefined) await new Promise((r) => setTimeout(r, wait))
    this.hostLast.set(u.host, Date.now())
    if (m.render && this.d.render) return textToBlocks(await this.d.render(m.url, m.selector))
    const res = await (this.d.fetch ?? fetch)(m.url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(20000) })
    if (res.status === 429) throw new Error('The site asked JARVIS to slow down (HTTP 429); the next check will wait.')
    if (res.status === 401 || res.status === 403) throw new Error(`The site refused access (HTTP ${res.status}). JARVIS does not get around access restrictions.`)
    if (!res.ok) throw new Error(`The page returned HTTP ${res.status}.`)
    const type = res.headers.get('content-type') ?? ''
    if (!/text|html|json|xml/.test(type)) throw new Error(`Unsupported content type (${type}).`)
    const buf = await res.arrayBuffer()
    if (buf.byteLength > MAX_BYTES) throw new Error('The page is too large to monitor (over 5 MB).')
    const text = new TextDecoder().decode(buf)
    return /html|xml/.test(type) ? htmlToBlocks(text) : textToBlocks(text)
  }

  /** Check one monitor now. */
  async check(id: number): Promise<{ changed: boolean; summary: string; change: WebMonitorChange | null }> {
    const m = this.get(id)
    if (!m) throw new Error('No such monitor.')
    if (this.busy.has(id)) return { changed: false, summary: 'A check is already running.', change: null }
    this.busy.add(id)
    const at = this.now().toISOString()
    try {
      const prev = this.d.db.prepare('SELECT blocks FROM web_monitor_versions WHERE monitor_id = ? ORDER BY id DESC LIMIT 1').get(id) as { blocks: string } | undefined
      const blocks = await this.fetchBlocks(m)
      const before = prev ? (JSON.parse(prev.blocks) as string[]) : []
      const d = describeChange(before, blocks)
      this.d.db.prepare('UPDATE web_monitors SET last_checked_at = ?, last_error = NULL WHERE id = ?').run(at, id)
      if (!prev) {
        this.saveVersion(id, blocks)
        this.d.changed()
        return { changed: false, summary: 'Recorded the first version.', change: null }
      }
      if (!d.changed || (!d.added.length && !d.removed.length)) {
        if (d.changed) this.saveVersion(id, blocks)
        this.d.changed()
        return { changed: false, summary: d.summary, change: null }
      }
      this.saveVersion(id, blocks)
      const cid = Number(this.d.db.prepare('INSERT INTO web_monitor_changes (monitor_id, at, summary, added, removed, significant, read) VALUES (?, ?, ?, ?, ?, ?, 0)').run(id, at, d.summary, JSON.stringify(d.added), JSON.stringify(d.removed), d.significant ? 1 : 0).lastInsertRowid)
      this.d.db.prepare('UPDATE web_monitors SET last_changed_at = ? WHERE id = ?').run(at, id)
      if (m.notify === 'all' || (m.notify === 'significant' && d.significant)) this.d.notify(`Website changed: ${clip(m.label, 60)}`, clip(d.summary, 220), d.prices.length ? 'warn' : 'info')
      this.d.changed()
      return { changed: true, summary: d.summary, change: this.changes(id, 1)[0] ?? { id: cid, monitorId: id, at, summary: d.summary, added: d.added, removed: d.removed, significant: d.significant, read: false } }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.d.db.prepare('UPDATE web_monitors SET last_checked_at = ?, last_error = ? WHERE id = ?').run(at, clip(msg, 300), id)
      this.d.changed()
      throw new Error(msg)
    } finally {
      this.busy.delete(id)
    }
  }

  /** Run the checks that are due (at most three at a time). */
  async tick(): Promise<number> {
    const now = this.now().getTime()
    const due = this.list().filter((m) => m.active && (!m.lastCheckedAt || now - Date.parse(m.lastCheckedAt) >= m.intervalMin * 60000))
    let n = 0
    for (const m of due.slice(0, 3)) {
      await this.check(m.id).catch((e) => this.d.log(`monitor ${m.id} check failed`, e))
      n++
    }
    return n
  }
}

export function fmtInterval(min: number): string {
  if (min % 1440 === 0) return `${min / 1440} day${min === 1440 ? '' : 's'}`
  if (min % 60 === 0) return `${min / 60} hour${min === 60 ? '' : 's'}`
  return `${min} minutes`
}
