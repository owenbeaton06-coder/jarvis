// JARVIS looking at its own construction. The map is made from the real source code when JARVIS is built
// (scripts/arch.mjs), so it is never out of date and never invented. These rules turn it, together with what was
// measured while running, into recommendations. They only recommend: nothing here can change code.

export interface ArchModule { id: string; layer: 'main' | 'screen' | 'shared' | 'server' | 'web'; files: number; lines: number; biggest: { file: string; lines: number }; uses: Record<string, number>; tests: number; tables: string[]; calls: string[]; tools: string[] }
export interface ArchMap { version: string; commit: string; builtAt: string; modules: ArchModule[]; tables: number; methods: number; testFiles: number; packages: { name: string; version: string; dev: boolean; direct: boolean }[] }
export interface MethodStat { method: string; calls: number; errors: number; avgMs: number; maxMs: number; lastError: string | null }
export interface Recommendation { id: string; problem: string; evidence: string[]; impact: string; solution: string; complexity: 'low' | 'medium' | 'high'; risk: 'low' | 'medium' | 'high'; weight: number }

/** Groups of modules that depend on each other in a circle (Tarjan's strongly connected components). */
export function cycles(ms: ArchModule[]): string[][] {
  const by = new Map(ms.map((m) => [m.id, m]))
  const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), st: string[] = [], out: string[][] = []
  let i = 0
  const go = (v: string) => {
    idx.set(v, i); low.set(v, i++); st.push(v); on.add(v)
    for (const w of Object.keys(by.get(v)!.uses)) { if (!by.has(w)) continue; if (!idx.has(w)) (go(w), low.set(v, Math.min(low.get(v)!, low.get(w)!))); else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!)) }
    if (low.get(v) === idx.get(v)) { const c: string[] = []; let w: string; do { w = st.pop()!; on.delete(w); c.push(w) } while (w !== v); if (c.length > 1) out.push(c.sort()) }
  }
  for (const m of ms) if (!idx.has(m.id)) go(m.id)
  return out.sort((a, b) => b.length - a.length)
}
export const usedBy = (ms: ArchModule[], id: string): string[] => ms.filter((m) => m.uses[id]).map((m) => m.id)

export function recommend(a: ArchMap, run: { methods: MethodStat[]; failedJobs: { title: string; n: number; error: string | null }[]; vulnerable: { package: string; severity: string; fixed: string | null; direct: boolean }[]; dbBytes: number; notifications: { unread: number; topKind: string | null; topShare: number } }): Recommendation[] {
  const out: Recommendation[] = []
  const add = (r: Recommendation) => out.push(r)
  const bad = run.vulnerable.filter((v) => v.severity === 'high' || v.severity === 'critical')
  if (bad.length) add({ id: 'packages', problem: `${bad.length} package${bad.length === 1 ? ' has' : 's have'} a serious known flaw`, evidence: bad.slice(0, 6).map((v) => `${v.package}: ${v.severity}${v.fixed ? `, fixed in ${v.fixed}` : ', no fix published'}`), impact: 'Whether it can be reached inside JARVIS depends on how the package is used. Updating removes the question.', solution: 'Update the packages that have a fix, then run every test.', complexity: 'low', risk: 'medium', weight: 95 })
  for (const j of run.failedJobs.filter((x) => x.n >= 2).slice(0, 3)) add({ id: `job:${j.title}`, problem: `“${j.title}” keeps failing`, evidence: [`Failed ${j.n} times in 7 days`, ...(j.error ? [`Last error: ${j.error.slice(0, 160)}`] : [])], impact: 'Whatever it should do is not happening.', solution: 'Open it, fix the cause named in the error, and run it again.', complexity: 'low', risk: 'low', weight: 80 + Math.min(10, j.n) })
  for (const m of run.methods.filter((x) => x.calls >= 10 && x.errors / x.calls >= 0.2).slice(0, 3)) add({ id: `errors:${m.method}`, problem: `${m.method} fails often`, evidence: [`${m.errors} of ${m.calls} calls failed`, ...(m.lastError ? [`Last error: ${m.lastError}`] : [])], impact: 'A screen that uses it shows errors or missing data.', solution: 'Handle that error where it starts, or say clearly what is missing.', complexity: 'medium', risk: 'low', weight: 75 })
  for (const m of run.methods.filter((x) => x.calls >= 5 && x.avgMs >= 800).sort((x, y) => y.avgMs - x.avgMs).slice(0, 3)) add({ id: `slow:${m.method}`, problem: `${m.method} is slow`, evidence: [`${Math.round(m.avgMs)} ms on average over ${m.calls} calls, ${Math.round(m.maxMs)} ms at worst`], impact: 'The screen waits for it.', solution: 'Keep its last answer for a while, or do the work in the background.', complexity: 'medium', risk: 'low', weight: 60 })
  if (run.notifications.unread > 200) add({ id: 'notifications', problem: `${run.notifications.unread.toLocaleString('en-CA')} notifications are unread`, evidence: [run.notifications.topKind ? `${Math.round(run.notifications.topShare * 100)}% are of one kind: ${run.notifications.topKind}` : 'They come from several places'], impact: 'Important ones are hard to notice.', solution: 'Mark the old ones as read, and stop routine work from notifying.', complexity: 'low', risk: 'low', weight: 70 })
  for (const c of cycles(a.modules).slice(0, 2)) add({ id: `cycle:${c.slice(0, 3).join('+')}`, problem: `${c.length} modules depend on each other in a circle`, evidence: [c.slice(0, 12).join(', ') + (c.length > 12 ? '…' : '')], impact: 'None of them can be changed or tested completely on its own.', solution: 'Let them talk through the Event Hub or through shared types instead of importing each other.', complexity: 'high', risk: 'medium', weight: 45 })
  const big = a.modules.map((m) => m.biggest).filter((b) => b.lines >= 1500).sort((x, y) => y.lines - x.lines)
  if (big.length) add({ id: 'big-files', problem: `${big.length} file${big.length === 1 ? ' is' : 's are'} very long`, evidence: big.slice(0, 5).map((b) => `${b.file}: ${b.lines.toLocaleString('en-CA')} lines`), impact: 'Long files are slow to understand, so changes there break things more easily.', solution: `Move parts of ${big[0].file} into their own modules, one at a time, with the tests running after each.`, complexity: 'high', risk: 'medium', weight: 40 })
  const untested = a.modules.filter((m) => m.layer === 'main' && m.lines >= 300 && !m.tests).sort((x, y) => y.lines - x.lines)
  if (untested.length) add({ id: 'untested', problem: `${untested.length} module${untested.length === 1 ? ' has' : 's have'} no direct test`, evidence: untested.slice(0, 6).map((m) => `${m.id}: ${m.lines.toLocaleString('en-CA')} lines`), impact: 'A mistake there would first be noticed by you.', solution: `Write tests for ${untested[0].id} first: it is the largest.`, complexity: 'medium', risk: 'low', weight: 50 })
  if (run.dbBytes > 1.5e9) add({ id: 'db-size', problem: 'The database is large', evidence: [`${(run.dbBytes / 1e9).toFixed(1)} GB`], impact: 'Backups and start-up take longer.', solution: 'Shorten how long raw measurements are kept.', complexity: 'low', risk: 'low', weight: 35 })
  return out.sort((x, y) => y.weight - x.weight)
}

/** One check of JARVIS itself. 'off' means switched off or never set up, which is not a fault. */
export interface Check { id: string; group: 'Core' | 'Connections' | 'Background work' | 'Screens'; label: string; state: 'ok' | 'warn' | 'bad' | 'off'; detail: string; fix: string | null; open?: import('./intent').Target }
