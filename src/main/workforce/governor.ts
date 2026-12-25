// RESOURCE GOVERNOR: how much may happen at once. Two limits that follow what is really going on:
//  - agents: lowered while this Mac is under pressure, raised again step by step;
//  - AI requests: halved when the provider says "too many", raised again after a run of good answers.
// All agents share the provider connection they are given; more agents never means more AI models.
import { ProviderError, type LLMProvider } from '../llm/provider'

export interface Load { cpu: number; memory: number; resting: string | null }
export interface GovernorDeps {
  maxAgents: () => number
  maxModel: () => number
  adaptive: () => boolean
  /** Measured on request, never on a timer of its own. */
  load?: () => Promise<Load>
  /** Pauses before a refused AI request is tried again. */
  backoff?: number[]
  now?: () => number
}
interface Waiting { rank: number; seq: number; go: () => void }
export interface CallMeter { calls: number; ms: number; heldBack: number }

const PRESSED = { cpu: 90, memory: 95 }, WARM = { cpu: 75, memory: 90 }
export class Governor {
  private agents = Infinity
  private model = Infinity
  private active = 0
  private queue: Waiting[] = []
  private seq = 0
  private good = 0
  private coolUntil = 0
  private seen: (Load & { at: number; failed?: boolean }) | null = null
  private measuring: Promise<void> | null = null
  private timer: NodeJS.Timeout | null = null
  private why: string | null = null
  constructor(private d: GovernorDeps) {}
  private now = () => this.d.now?.() ?? Date.now()

  /** Measure again if the last look is older than five seconds. */
  refresh(): Promise<void> {
    if (!this.d.load || (this.seen && this.now() - this.seen.at < 5000)) return Promise.resolve()
    return (this.measuring ??= this.d.load().then((l) => {
      this.seen = { ...l, at: this.now() }
      const max = this.d.maxAgents(), cur = Math.min(this.agents, max)
      const bad = l.cpu >= PRESSED.cpu ? `The processor is at ${Math.round(l.cpu)}%` : l.memory >= PRESSED.memory ? `Memory is ${Math.round(l.memory)}% full` : null
      if (bad) { this.agents = Math.max(1, Math.floor(cur / 2)); this.why = bad }
      else if (l.cpu < WARM.cpu && l.memory < WARM.memory) { this.agents = Math.min(max, cur + 1); if (this.agents >= max) this.why = null }
    }, () => { this.seen = { cpu: 0, memory: 0, resting: null, at: this.now(), failed: true } }).finally(() => { this.measuring = null }))
  }
  get measured(): boolean { return !this.d.load || !!this.seen }
  /** Tasks that may run at the same time right now. */
  limit(): number { return this.d.adaptive() ? Math.max(1, Math.min(this.agents, this.d.maxAgents())) : this.d.maxAgents() }
  /** Why ordinary work should not start at all for now (busy or low battery), or null. */
  resting(): string | null { return this.d.adaptive() ? (this.seen?.resting ?? null) : null }
  modelLimit(): number { return this.d.adaptive() ? Math.max(1, Math.min(this.model, this.d.maxModel())) : this.d.maxModel() }
  state(): { limit: number; why: string | null; modelLimit: number; modelActive: number; modelWaiting: number; coolingUntil: string | null; cpu: number | null; memory: number | null } {
    return { limit: this.limit(), why: this.resting() ?? (this.limit() < this.d.maxAgents() ? this.why : null), modelLimit: this.modelLimit(), modelActive: this.active, modelWaiting: this.queue.length, coolingUntil: this.coolUntil > this.now() ? new Date(this.coolUntil).toISOString() : null, cpu: this.seen && !this.seen.failed ? Math.round(this.seen.cpu) : null, memory: this.seen && !this.seen.failed ? Math.round(this.seen.memory) : null }
  }

  private pump(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    const wait = this.coolUntil - this.now()
    if (wait > 0) { if (this.queue.length) this.timer = setTimeout(() => this.pump(), wait); return }
    while (this.queue.length && this.active < this.modelLimit()) { this.queue.sort((a, b) => a.rank - b.rank || a.seq - b.seq); this.active++; this.queue.shift()!.go() }
  }
  private enter(rank: number, signal?: AbortSignal): Promise<void> {
    return new Promise((ok, fail) => {
      if (signal?.aborted) return fail(signal.reason ?? new Error('cancelled'))
      const stop = () => { this.queue = this.queue.filter((x) => x !== w); fail(signal!.reason ?? new Error('cancelled')) }
      const w: Waiting = { rank, seq: this.seq++, go: () => { signal?.removeEventListener('abort', stop); ok() } }
      signal?.addEventListener('abort', stop, { once: true })
      this.queue.push(w)
      this.pump()
    })
  }
  private pause(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((ok, fail) => {
      const stop = () => { clearTimeout(t); fail(signal!.reason ?? new Error('cancelled')) }
      const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok() }, ms)
      signal?.addEventListener('abort', stop, { once: true })
    })
  }
  /** The same provider, with its requests counted, ordered and held back when it is overloaded. */
  wrap(p: LLMProvider, o: { rank: number; retry: boolean; meter?: CallMeter }): LLMProvider {
    const run: LLMProvider['run'] = async (params) => {
      const steps = o.retry ? (this.d.backoff ?? [15_000, 30_000, 60_000]) : []
      for (let i = 0; ; i++) {
        const asked = this.now()
        await this.enter(o.rank, params.signal)
        const t0 = this.now()
        if (o.meter) o.meter.heldBack += t0 - asked
        try {
          const r = await p.run(params)
          if (++this.good >= 6 && this.model < this.d.maxModel()) { this.model = this.modelLimit() + 1; this.good = 0 }
          return r
        } catch (e) {
          if (!(e instanceof ProviderError) || e.kind !== 'rate_limit' || /too large/i.test(e.message)) throw e
          this.good = 0
          this.model = Math.max(1, Math.floor(this.modelLimit() / 2))
          if (i >= steps.length) throw e
          this.coolUntil = Math.max(this.coolUntil, this.now() + steps[i])
        } finally {
          if (o.meter) { o.meter.calls++; o.meter.ms += this.now() - t0 }
          this.active--
          this.pump()
        }
        await this.pause(Math.max(0, this.coolUntil - this.now()), params.signal)
      }
    }
    return new Proxy(p, { get: (t, k) => { if (k === 'run') return run; const v = Reflect.get(t, k, t) as unknown; return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v } })
  }
}
