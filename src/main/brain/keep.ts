// Keeps the answer of an expensive look for a short while, and shares one look between everyone asking at once.
// A look that fails or finds nothing is not kept.
export interface KeepOptions { now?: () => number; /** Told how long each real look took. */ took?: (name: string, ms: number) => void }
export function keeper(o: KeepOptions = {}) {
  const now = o.now ?? (() => Date.now())
  const kept = new Map<string, { until: number; v: unknown }>()
  const timed = <T>(name: string, f: () => T): T => { const t = performance.now(); try { return f() } finally { o.took?.(name, performance.now() - t) } }
  return {
    /** The function `f`, answering from its last result for `ms`. */
    keep: <T>(name: string, ms: number, f: () => T): (() => T) => () => {
      const k = kept.get(name)
      if (k && k.until > now()) return k.v as T
      const v = timed(name, f)
      // Nothing to show yet (still starting): ask again next time.
      if (v === undefined || v === null) return v
      const e = { until: now() + ms, v: v as unknown }
      kept.set(name, e)
      if (v instanceof Promise) v.catch(() => { if (kept.get(name) === e) kept.delete(name) })
      return v
    }
  }
}
