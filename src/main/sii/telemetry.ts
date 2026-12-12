// SII telemetry: real measurements only. Model calls are measured by wrapping the provider JARVIS
// already uses (latency, success, tokens when the provider reports them); memory recall by timing the
// existing recall; everything else is read from records JARVIS already keeps (system monitor samples,
// brain runs, jobs, memory revisions). Nothing here estimates or invents a value.
import type Database from 'better-sqlite3'
import type { LLMProvider } from '../llm/provider'
import type { SiiStore } from './store'
import { percentile } from '@shared/sii'

export interface CallDetail {
  op: 'run' | 'complete'
  model: string
  ok: boolean
  error?: string
  stop?: string
  input?: number
  output?: number
}

/** Wrap a provider so each call is recorded as one `llm.call` metric (value = milliseconds). */
export function instrumentProvider(p: LLMProvider, record: (ms: number, d: CallDetail) => void): LLMProvider {
  const wrapped: LLMProvider = Object.create(p)
  wrapped.run = async (params) => {
    const t0 = performance.now()
    try {
      const r = await p.run(params)
      record(performance.now() - t0, { op: 'run', model: r.model || p.model, ok: true, stop: r.stopReason, input: r.usage?.input, output: r.usage?.output })
      return r
    } catch (e) {
      if (!params.signal?.aborted) record(performance.now() - t0, { op: 'run', model: p.model, ok: false, error: e instanceof Error ? e.message.slice(0, 160) : String(e) })
      throw e
    }
  }
  wrapped.complete = async (params) => {
    const t0 = performance.now()
    try {
      const r = await p.complete(params)
      record(performance.now() - t0, { op: 'complete', model: p.model, ok: true })
      return r
    } catch (e) {
      if (!params.signal?.aborted) record(performance.now() - t0, { op: 'complete', model: p.model, ok: false, error: e instanceof Error ? e.message.slice(0, 160) : String(e) })
      throw e
    }
  }
  return wrapped
}

export interface LlmStats {
  calls: number
  errors: number
  p50: number | null
  p95: number | null
  inputTokens: number
  outputTokens: number
  /** Calls that reported token usage (others are not counted in the token totals). */
  withUsage: number
  byModel: { model: string; calls: number; p50: number | null; errors: number; input: number; output: number }[]
  topErrors: { error: string; count: number }[]
}

export function llmStats(store: SiiStore, sinceIso: string, model?: string): LlmStats {
  const rows = store.metrics('llm.call', sinceIso).filter((r) => !model || (r.detail as unknown as CallDetail | null)?.model === model)
  const det = rows.map((r) => ({ ms: r.value, d: (r.detail ?? {}) as unknown as CallDetail }))
  const ok = det.filter((x) => x.d.ok)
  const models = new Map<string, typeof det>()
  for (const x of det) models.set(x.d.model, [...(models.get(x.d.model) ?? []), x])
  const errs = new Map<string, number>()
  for (const x of det) if (!x.d.ok && x.d.error) errs.set(x.d.error.replace(/\d{3,}/g, '#'), (errs.get(x.d.error.replace(/\d{3,}/g, '#')) ?? 0) + 1)
  return {
    calls: det.length,
    errors: det.length - ok.length,
    p50: percentile(ok.map((x) => x.ms), 50),
    p95: percentile(ok.map((x) => x.ms), 95),
    inputTokens: det.reduce((a, x) => a + (x.d.input ?? 0), 0),
    outputTokens: det.reduce((a, x) => a + (x.d.output ?? 0), 0),
    withUsage: det.filter((x) => x.d.input !== undefined).length,
    byModel: [...models].map(([m, l]) => ({ model: m, calls: l.length, p50: percentile(l.filter((x) => x.d.ok).map((x) => x.ms), 50), errors: l.filter((x) => !x.d.ok).length, input: l.reduce((a, x) => a + (x.d.input ?? 0), 0), output: l.reduce((a, x) => a + (x.d.output ?? 0), 0) })),
    topErrors: [...errs].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([error, count]) => ({ error, count }))
  }
}

/** Cost in USD from measured tokens and the prices the user entered (null when no price is set). */
export function costOf(stats: LlmStats, prices: Record<string, { input: number; output: number } | null>): number | null {
  let total = 0
  let priced = false
  for (const m of stats.byModel) {
    const p = prices[m.model]
    if (!p) continue
    priced = true
    total += (m.input / 1e6) * p.input + (m.output / 1e6) * p.output
  }
  return priced ? Math.round(total * 10000) / 10000 : null
}

export interface CollectorDeps {
  db: Database.Database
  /** System monitor samples (CPU %, memory %) since a time; empty when the monitor is off. */
  systemSamples: (sinceMs: number) => { at: number; cpu: number; mem: number }[]
  /** This app's own processes (Electron app metrics): CPU % and memory MB. */
  appMetrics: () => { cpu: number | null; memMb: number } | null
}

/**
 * One monitoring pass: store aggregates of what happened since the last pass. Returns the keys written.
 * Every value comes from a record or a reading taken now.
 */
export function collect(store: SiiStore, d: CollectorDeps, sinceIso: string): string[] {
  const written: string[] = []
  const put = (key: string, value: number | null, unit: string, detail?: Record<string, unknown>) => {
    if (value === null || !Number.isFinite(value)) return
    store.metric(key, Math.round(value * 100) / 100, unit, detail)
    written.push(key)
  }
  const sinceMs = Date.parse(sinceIso)
  const samples = d.systemSamples(sinceMs)
  if (samples.length) {
    put('system.cpu', samples.reduce((a, s) => a + s.cpu, 0) / samples.length, '%', { samples: samples.length })
    put('system.mem', samples.reduce((a, s) => a + s.mem, 0) / samples.length, '%', { samples: samples.length })
  }
  const app = d.appMetrics()
  if (app) {
    put('app.cpu', app.cpu, '%') // null on the very first reading (no interval yet): not recorded
    put('app.mem', app.memMb, 'MB')
  }
  const q = <T,>(sql: string, ...a: unknown[]) => d.db.prepare(sql).get(...a) as T
  const runs = q<{ n: number; err: number; tools: number; toolErr: number }>("SELECT count(*) AS n, sum(status = 'error') AS err, coalesce(sum(tools), 0) AS tools, coalesce(sum(tool_errors), 0) AS toolErr FROM brain_runs WHERE started_at >= ? AND status != 'running'", sinceIso)
  if (runs.n) {
    put('brain.runs', runs.n, 'runs')
    put('brain.error_rate', (runs.err ?? 0) / runs.n, 'ratio', { errors: runs.err })
    if (runs.tools) put('tools.error_rate', runs.toolErr / runs.tools, 'ratio', { tools: runs.tools, errors: runs.toolErr })
    const ms = (d.db.prepare("SELECT ms FROM brain_runs WHERE started_at >= ? AND ms IS NOT NULL AND status = 'ok'").all(sinceIso) as { ms: number }[]).map((r) => r.ms)
    put('brain.turn_ms_p50', percentile(ms, 50), 'ms', { n: ms.length })
  }
  // Job outcomes as the engine records them: a one-off ends 'completed'; a recurring run that succeeded is
  // rescheduled with its result ("… — next run …"); a failed attempt logs "Failed …" (retry or final) and
  // a recurring time-out is rescheduled with "Timed out …".
  const jobs = q<{ done: number; failed: number }>(`SELECT sum(status = 'completed' OR (status = 'scheduled' AND message LIKE '% — next run %' AND message NOT LIKE 'Timed out%')) AS done, sum(message LIKE 'Failed%' OR (status = 'scheduled' AND message LIKE 'Timed out%')) AS failed FROM job_events WHERE at >= ?`, sinceIso)
  if (jobs && (jobs.done || jobs.failed)) {
    put('jobs.completed', jobs.done ?? 0, 'runs')
    put('jobs.failed', jobs.failed ?? 0, 'runs')
    put('jobs.success_rate', (jobs.done ?? 0) / Math.max(1, (jobs.done ?? 0) + (jobs.failed ?? 0)), 'ratio')
  }
  // Corrections the user made to what JARVIS remembered (a signal of extraction quality).
  const corrections = q<{ n: number }>("SELECT count(*) AS n FROM memory_revisions WHERE at >= ? AND kind = 'corrected' AND source = 'user'", sinceIso) // JARVIS's own updates are not corrections
  put('memory.corrections', corrections?.n ?? 0, 'edits')
  const recall = store.metrics('memory.recall', sinceIso).map((r) => r.value)
  if (recall.length) put('memory.recall_ms_p95', percentile(recall, 95), 'ms', { n: recall.length })
  const calls = llmStats(store, sinceIso)
  if (calls.calls) {
    put('llm.latency_p50', calls.p50, 'ms', { n: calls.calls })
    put('llm.error_rate', calls.errors / calls.calls, 'ratio', { n: calls.calls })
    if (calls.withUsage) put('llm.tokens', calls.inputTokens + calls.outputTokens, 'tokens', { input: calls.inputTokens, output: calls.outputTokens, calls: calls.withUsage })
  }
  return written
}
