// Development Analytics: ingests Claude Code's local logs (token counts only, never content) and limit
// readings, and derives costs, history, forecasts, recommendations and alerts from what is stored.
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type Database from 'better-sqlite3'
import type { DevUsage, DevUsageReading, DevUsageRow, LimitWindow } from '@shared/devusage'

/** USD per million tokens: input, 5-minute write, 1-hour write, cache read, output (Anthropic pricing page, Dec 2026). */
const PRICES: Record<string, number[]> = {
  'fable-5-2': [8, 10, 16, 0.2, 40], 'fable-5-1': [10, 12.5, 20, 0.25, 50], 'fable-5': [10, 12.5, 20, 1, 50],
  'opus-5-5': [4, 5, 8, 0.2, 20], 'opus-5': [5, 6.25, 10, 0.5, 25], 'opus-4-1': [15, 18.75, 30, 1.5, 75], 'opus-4': [5, 6.25, 10, 0.5, 25],
  'sonnet-5-5': [2, 2.5, 4, 0.1, 10], 'sonnet-5': [2, 2.5, 4, 0.2, 10], 'sonnet-4': [3, 3.75, 6, 0.3, 15], 'haiku-4': [1, 1.25, 2, 0.1, 5]
}
export function price(model: string, prompt: number): number[] | null {
  if (model.includes('haiku-5-5')) return prompt <= 100_000 ? [0.1, 0.125, 0.2, 0.01, 0.5] : [0.5, 0.625, 1, 0.05, 2.5]
  const k = Object.keys(PRICES).sort((a, b) => b.length - a.length).find((x) => model.includes(x))
  return k ? PRICES[k] : null
}
const localDay = (d: Date) => d.toLocaleDateString('en-CA')
const projectOf = (where: string): string | null => (/ultron/i.test(where) ? 'ULTRON' : /jarvis/i.test(where) ? 'JARVIS' : null)

export interface DevUsageDeps {
  db: Database.Database
  /** ~/.claude (tests point elsewhere). */
  claudeDir: string
  /** The bundled status line script to install. */
  statusScript: string
  notify?: (title: string, body: string) => void
  changed?: () => void
  now?: () => Date
}

export class DevUsageService {
  private scanning: Promise<void> | null = null
  constructor(private d: DevUsageDeps) {}
  private now = () => this.d.now?.() ?? new Date()

  refresh(): Promise<void> {
    this.scanning ??= this.scan().finally(() => (this.scanning = null))
    return this.scanning
  }
  private async scan() {
    let added = 0
    const root = join(this.d.claudeDir, 'projects')
    const files = existsSync(root) ? (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.jsonl')) : []
    const up = this.d.db.prepare(
      `INSERT INTO du_messages VALUES (@key,@ts,@day,@session,@project,@model,@input,@cache_write,@cache_read,@output,@c_input,@c_write,@c_read,@c_output)
       ON CONFLICT(key) DO UPDATE SET output = excluded.output, c_output = excluded.c_output WHERE excluded.output > du_messages.output`
    )
    for (const rel of files) {
      const path = join(root, rel)
      const st = statSync(path)
      const stamp = `${st.size}:${st.mtimeMs}`
      if ((this.d.db.prepare('SELECT stamp FROM du_files WHERE path = ?').get(path) as { stamp: string } | undefined)?.stamp === stamp) continue
      const rows: Record<string, unknown>[] = []
      // The project follows the session's most recent mention of a project path.
      let project = 'Other'
      for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
        const path2 = /Projects\/(jarvis|ultron)[\w-]*/i.exec(line)?.[0]
        if (path2) project = projectOf(path2) ?? project
        if (!line.includes('"usage"')) continue
        try {
          const e = JSON.parse(line)
          const m = e.message
          if (e.type !== 'assistant' || !m?.usage || m.model === '<synthetic>') continue
          const u = m.usage
          const input = u.input_tokens ?? 0, output = u.output_tokens ?? 0, read = u.cache_read_input_tokens ?? 0
          const write = u.cache_creation_input_tokens ?? 0, w1 = u.cache_creation?.ephemeral_1h_input_tokens ?? 0
          const p = price(m.model, input + write + read) ?? [0, 0, 0, 0, 0]
          const x = (u.speed === 'fast' ? 2 : 1) / 1e6
          rows.push({
            key: `${m.id}:${e.requestId ?? ''}`, ts: e.timestamp, day: localDay(new Date(e.timestamp)), session: e.sessionId ?? '',
            project: projectOf(`${e.cwd ?? ''} ${e.gitBranch ?? ''}`) ?? project, model: m.model, input, cache_write: write, cache_read: read, output,
            c_input: input * p[0] * x, c_write: (Math.max(write - w1, 0) * p[1] + w1 * p[2]) * x, c_read: read * p[3] * x, c_output: output * p[4] * x
          })
        } catch {
          /* a partly written line is picked up next time */
        }
      }
      this.d.db.transaction(() => {
        for (const r of rows) added += up.run(r).changes
        this.d.db.prepare('INSERT INTO du_files VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET stamp = excluded.stamp').run(path, stamp)
      })()
    }
    added += this.readStatusline()
    this.alerts()
    if (added) this.d.changed?.()
  }
  private addLimit(ts: string, window: LimitWindow, pct: number, resetsAt: string | null, source: 'claude-code' | 'entered'): number {
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 0
    // Append-only; an unchanged reading is not stored again.
    const last = this.latest(window)
    if (last && last.pct === pct && last.resetsAt === resetsAt && last.source === source) return 0
    return this.d.db.prepare('INSERT OR IGNORE INTO du_limits VALUES (?, ?, ?, ?, ?)').run(ts, window, pct, resetsAt, source).changes
  }
  private readStatusline(): number {
    const f = join(this.d.claudeDir, 'jarvis-limits.jsonl')
    if (!existsSync(f)) return 0
    const done = Number((this.d.db.prepare("SELECT value FROM du_state WHERE key = 'statusline'").get() as { value: string } | undefined)?.value ?? 0)
    const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean)
    let n = 0
    for (const l of lines.slice(done <= lines.length ? done : 0)) {
      try {
        const e = JSON.parse(l)
        for (const [k, w] of [['five_hour', '5h'], ['seven_day', 'week']] as const)
          if (e[k]) n += this.addLimit(new Date(e.ts * 1000).toISOString(), w, e[k].pct, e[k].resets_at ? new Date(e[k].resets_at * 1000).toISOString() : null, 'claude-code')
      } catch {
        /* skip a broken line */
      }
    }
    this.d.db.prepare("INSERT INTO du_state VALUES ('statusline', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(lines.length))
    return n
  }
  /** A reading the user copied from Claude Code's /usage screen. */
  enter(o: { window: LimitWindow; pct: number; resetsAt?: string | null }) {
    this.addLimit(this.now().toISOString(), o.window, o.pct, o.resetsAt ? new Date(o.resetsAt).toISOString() : null, 'entered')
    this.alerts()
    this.d.changed?.()
  }
  private readings(window: LimitWindow): DevUsageReading[] {
    return this.d.db.prepare('SELECT ts, pct, resets_at AS resetsAt, source FROM du_limits WHERE window = ? ORDER BY ts').all(window) as DevUsageReading[]
  }
  private latest(window: LimitWindow): DevUsageReading | null {
    return (this.d.db.prepare('SELECT ts, pct, resets_at AS resetsAt, source FROM du_limits WHERE window = ? ORDER BY ts DESC LIMIT 1').get(window) as DevUsageReading) ?? null
  }
  private limit(window: LimitWindow) {
    const all = this.readings(window)
    const last = all.at(-1) ?? null
    const now = this.now().getTime()
    const expired = !!last?.resetsAt && Date.parse(last.resetsAt) <= now
    const status = !last ? 'unavailable' : expired || now - Date.parse(last.ts) > 15 * 60_000 ? 'historical' : last.source === 'claude-code' ? 'verified' : 'entered'
    // Forecast from readings of the current window only (percentages never carry across a reset).
    let runsOutAt: string | null = null
    if (last && !expired) {
      const same = all.filter((r) => r.resetsAt === last.resetsAt && now - Date.parse(r.ts) <= (window === '5h' ? 2 : 48) * 3600_000)
      const first = same[0]
      const hours = first ? (Date.parse(last.ts) - Date.parse(first.ts)) / 3600_000 : 0
      if (first && hours >= (window === '5h' ? 0.25 : 3) && last.pct > first.pct) {
        const at = Date.parse(last.ts) + ((100 - last.pct) / ((last.pct - first.pct) / hours)) * 3600_000
        if (!last.resetsAt || at < Date.parse(last.resetsAt)) runsOutAt = new Date(at).toISOString()
      }
    }
    return { current: expired ? null : last, last, status: status as DevUsage['limits']['5h']['status'], runsOutAt, history: all.slice(-600) }
  }
  /** Percent of the allowance consumed per local day: rises between readings within the same window. */
  daily(window: LimitWindow): { day: string; pct: number }[] {
    const out = new Map<string, number>()
    let prev: DevUsageReading | null = null
    for (const r of this.readings(window)) {
      const d = !prev ? 0 : prev.resetsAt === r.resetsAt ? Math.max(0, r.pct - prev.pct) : r.pct
      const day = localDay(new Date(r.ts))
      out.set(day, (out.get(day) ?? 0) + d)
      prev = r
    }
    return [...out].map(([day, pct]) => ({ day, pct }))
  }
  data(): DevUsage {
    const rows = this.d.db
      .prepare(
        `SELECT day, project, model, session, SUM(input) input, SUM(cache_write) cacheWrite, SUM(cache_read) cacheRead, SUM(output) output,
         SUM(c_input) cInput, SUM(c_write) cWrite, SUM(c_read) cRead, SUM(c_output) cOutput, COUNT(*) responses
         FROM du_messages GROUP BY day, project, model, session ORDER BY day`
      )
      .all() as DevUsageRow[]
    const limits = { '5h': this.limit('5h'), week: this.limit('week') }
    return { rows, limits, dailyPct: { '5h': this.daily('5h'), week: this.daily('week') }, tips: this.tips(rows), forecast: this.forecast(rows), statusline: this.statusline() }
  }
  private forecast(rows: DevUsageRow[]) {
    const cost = (r: DevUsageRow) => r.cInput + r.cWrite + r.cRead + r.cOutput
    const since = (n: number) => localDay(new Date(this.now().getTime() - (n - 1) * 86_400_000))
    const sum = (from: string, to = '9999') => rows.filter((r) => r.day >= from && r.day < to).reduce((a, r) => a + cost(r), 0)
    const week = sum(since(7))
    return { week, previousWeek: sum(since(14), since(7)), month: (week / 7) * 30, today: sum(since(1)) }
  }
  private tips(rows: DevUsageRow[]): string[] {
    if (!rows.length) return []
    const cost = (r: DevUsageRow) => r.cInput + r.cWrite + r.cRead + r.cOutput
    const total = rows.reduce((a, r) => a + cost(r), 0) || 1
    const by = (k: 'model' | 'project' | 'session') => [...rows.reduce((m, r) => m.set(r[k], (m.get(r[k]) ?? 0) + cost(r)), new Map<string, number>())].sort((a, b) => b[1] - a[1])
    const [model] = by('model'), [project] = by('project'), [session] = by('session')
    const read = rows.reduce((a, r) => a + r.cRead + r.cWrite, 0)
    const f = this.forecast(rows)
    const out = [
      `${model[0]} is the largest share of API-equivalent cost: ${Math.round((model[1] / total) * 100)}%.`,
      `${project[0]} uses the most: ${Math.round((project[1] / total) * 100)}%.`,
      `The most expensive session (${session[0].slice(0, 8)}) is $${session[1].toFixed(2)}, ${Math.round((session[1] / total) * 100)}% of everything.`
    ]
    if (read / total > 0.6) out.push(`${Math.round((read / total) * 100)}% of the cost is re-reading and caching context. Starting a new session (or /clear) between unrelated tasks reduces it.`)
    if (f.previousWeek > 0 && f.week > f.previousWeek * 1.5) out.push(`The last 7 days cost ${(f.week / f.previousWeek).toFixed(1)}× the 7 days before.`)
    return out
  }
  private alerts() {
    for (const window of ['5h', 'week'] as const) {
      const c = this.limit(window).current
      if (!c) continue
      const hit = [95, 85, 70, 50].find((t) => c.pct >= t) ?? 0
      const key = `alert:${window}`
      const prev = JSON.parse((this.d.db.prepare('SELECT value FROM du_state WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? '{}') as { reset?: string | null; t?: number }
      const same = prev.reset === c.resetsAt
      const name = window === '5h' ? '5-hour' : 'Weekly'
      if (!same && (prev.t ?? 0) > 0) this.d.notify?.('Claude limit reset', `${name} limit has a new window.`)
      if (hit > (same ? (prev.t ?? 0) : 0)) this.d.notify?.(`Claude ${name.toLowerCase()} limit ${Math.round(c.pct)}%`, `${Math.round(100 - c.pct)}% remaining.`)
      this.d.db.prepare('INSERT INTO du_state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify({ reset: c.resetsAt, t: Math.max(hit, same ? (prev.t ?? 0) : 0) }))
    }
  }
  statusline(): 'installed' | 'other' | 'none' {
    try {
      const s = JSON.parse(readFileSync(join(this.d.claudeDir, 'settings.json'), 'utf8')) as { statusLine?: { command?: string } }
      return !s.statusLine ? 'none' : s.statusLine.command?.includes('claude-limits-statusline') ? 'installed' : 'other'
    } catch {
      return 'none'
    }
  }
  /** Add JARVIS's status line to Claude Code's settings (only when the user asks; never replaces another). */
  install() {
    if (this.statusline() === 'other') throw new Error('Claude Code already has a status line; JARVIS will not replace it.')
    mkdirSync(this.d.claudeDir, { recursive: true })
    const script = join(this.d.claudeDir, 'claude-limits-statusline.py')
    copyFileSync(this.d.statusScript, script)
    const file = join(this.d.claudeDir, 'settings.json')
    const s = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {}
    s.statusLine = { type: 'command', command: `/usr/bin/python3 "${script}"` }
    writeFileSync(file, JSON.stringify(s, null, 2))
  }
}
