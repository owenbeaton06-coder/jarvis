// Dependency graphs: where each box goes, which chain decides the end date, and what can run at the same time.
export interface GNode { id: string; title: string; sub: string; state: 'done' | 'running' | 'ready' | 'waiting' | 'blocked' | 'failed'; needs: string[]; size?: number }
export interface Laid { id: string; col: number; row: number }
/** Columns by depth. A circle (which should not exist) is cut instead of looping for ever. */
export function layers(ns: Pick<GNode, 'id' | 'needs'>[]): Laid[] {
  const by = new Map(ns.map((n) => [n.id, n])), depth = new Map<string, number>(), on = new Set<string>()
  const go = (id: string): number => {
    if (depth.has(id)) return depth.get(id)!
    if (on.has(id)) return 0
    on.add(id)
    const needs = by.get(id)!.needs.filter((x) => by.has(x))
    const d = needs.length ? 1 + Math.max(...needs.map(go)) : 0
    on.delete(id); depth.set(id, d)
    return d
  }
  const rows = new Map<number, number>()
  return ns.map((n) => { const col = go(n.id), row = rows.get(col) ?? 0; rows.set(col, row + 1); return { id: n.id, col, row } })
}
/** The longest chain of unfinished work: a delay on it delays the end. */
export function criticalPath(ns: GNode[]): string[] {
  const open = new Map(ns.filter((n) => n.state !== 'done').map((n) => [n.id, n])), memo = new Map<string, { w: number; path: string[] }>(), on = new Set<string>()
  const go = (id: string): { w: number; path: string[] } => {
    const m = memo.get(id); if (m) return m
    if (on.has(id)) return { w: 0, path: [] }
    on.add(id)
    const n = open.get(id)!
    const best = n.needs.filter((x) => open.has(x)).map(go).sort((a, b) => b.w - a.w)[0] ?? { w: 0, path: [] }
    on.delete(id)
    const r = { w: best.w + (n.size ?? 1), path: [...best.path, id] }
    memo.set(id, r)
    return r
  }
  return [...open.keys()].map(go).sort((a, b) => b.w - a.w)[0]?.path ?? []
}
