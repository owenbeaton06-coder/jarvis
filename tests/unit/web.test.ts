// Web Intelligence: page diffing and monitoring, research scoring, chess board reading, objective
// parsing, and the operator's safety gate (approvals, takeover, stop, failures, recovery) against a
// fake browser provider — no real browser or network.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { createRepos } from '../../src/main/db'
import { describeChange, diffBlocks, htmlToBlocks, robotsAllows } from '../../src/shared/web/diff'
import { conflicts, credibility, extractiveReport, findings, pickSources, relevantPassages } from '../../src/shared/web/research'
import { chessPageAllowed, detectMove, placementFen, placementFromClasses, squareCenter } from '../../src/shared/web/chessBoard'
import { parseObjective, planFor } from '../../src/shared/web/intent'
import type { ResearchSource, WebTab } from '../../src/shared/web/types'
import { ApprovalDenied, HumanCheckRequired, WebOperator, type At } from '../../src/main/web/operator'
import type { PageProvider, ProviderEvent } from '../../src/main/web/provider'
import { MonitorService } from '../../src/main/web/monitor'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { webTools } from '../../src/main/tools/web'
import { branchOfTool } from '../../src/shared/branches'

const db = () => createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-web-')), 'db.sqlite')).db.$raw

describe('page diff and monitoring helpers', () => {
  it('turns HTML into blocks without scripts, styles or navigation', () => {
    const b = htmlToBlocks('<html><head><title>x</title><script>var a=1</script></head><body><nav>Menu</nav><h1>Docs</h1><p>Install with npm &amp; run.</p><style>p{}</style><table><tr><td>A</td><td>1</td></tr></table></body></html>')
    expect(b).toEqual(['Docs', 'Install with npm & run.', 'A | 1'])
  })
  it('diffs blocks and describes added, removed and price changes', () => {
    const d = diffBlocks(['a', 'b', 'c'], ['a', 'c', 'd'])
    expect(d).toEqual({ added: ['d'], removed: ['b'], unchanged: 2 })
    const c = describeChange(['Widget Pro', 'Price: $49.99 CAD', 'In stock'], ['Widget Pro', 'Price: $39.99 CAD', 'In stock'])
    expect(c.changed && c.significant).toBe(true)
    expect(c.prices[0]).toEqual({ before: '$49.99', after: '$39.99' })
    expect(c.summary).toContain('$49.99 → $39.99')
    expect(describeChange(['x'], ['x']).changed).toBe(false)
    expect(describeChange(['Docs', 'Updated 5 minutes ago'], ['Docs', 'Updated 7 minutes ago']).significant).toBe(false)
  })
  it('honours robots.txt for our agent and the * group', () => {
    const r = 'User-agent: *\nDisallow: /private/\nAllow: /private/ok\n\nUser-agent: JARVIS-WebMonitor\nDisallow: /nojarvis'
    expect(robotsAllows(r, '/docs', 'JARVIS-WebMonitor')).toBe(true)
    expect(robotsAllows(r, '/nojarvis/page', 'JARVIS-WebMonitor')).toBe(false)
    expect(robotsAllows('User-agent: *\nDisallow: /private/\nAllow: /private/ok', '/private/x')).toBe(false)
    expect(robotsAllows('User-agent: *\nDisallow: /private/\nAllow: /private/ok', '/private/ok')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow:', '/anything')).toBe(true)
  })
})

describe('research engine', () => {
  const src = (n: number, url: string, passages: string[]): ResearchSource => ({ n, url, title: `S${n}`, domain: new URL(url).hostname, ...(() => { const c = credibility(url); return { credibility: c.level, credibilityWhy: c.why } })(), status: 'read', passages })
  it('rates publishers and prefers reliable, distinct sites', () => {
    expect(credibility('https://www.nasa.gov/x').level).toBe('high')
    expect(credibility('https://en.wikipedia.org/wiki/X').level).toBe('medium')
    expect(credibility('https://www.reddit.com/r/x').level).toBe('low')
    expect(credibility('https://some-blog.example/x').level).toBe('unknown')
    const picked = pickSources([{ url: 'https://www.reddit.com/a', title: 'r' }, { url: 'https://en.wikipedia.org/a', title: 'w' }, { url: 'https://en.wikipedia.org/b', title: 'w2' }, { url: 'https://science.nasa.gov/a', title: 'n' }, { url: 'https://www.youtube.com/watch', title: 'y' }], 3)
    expect(picked.map((p) => p.title)).toEqual(['n', 'w', 'r'])
  })
  it('extracts informative passages, groups agreement and flags contradictions', () => {
    const text = 'Black holes are fascinating. In 1916 Karl Schwarzschild found the first exact solution of Einstein’s equations describing a black hole. Many people like space. The term black hole was popularised by John Wheeler in 1967 during a lecture in New York.'
    const p = relevantPassages(text, 'history of black holes', 3)
    expect(p[0]).toContain('1916')
    expect(p.some((x) => x.startsWith('Many people'))).toBe(false)
    const s = [src(1, 'https://www.nasa.gov/a', ['The term black hole was popularised by John Wheeler in 1967 during a lecture.']), src(2, 'https://www.britannica.com/a', ['John Wheeler popularised the term black hole in 1967 at a lecture.']), src(3, 'https://some.example/a', ['John Wheeler popularised the term black hole in 1968 at a lecture.'])]
    const f = findings(s)
    expect(f[0].kind).toBe('confirmed')
    expect(f[0].sources).toEqual(expect.arrayContaining([1, 2]))
    const c = conflicts(s)
    expect(c.length).toBeGreaterThan(0)
    expect(c[0].claims.map((x) => x.source)).toContain(3)
    const r = extractiveReport('Who named black holes?', s, f, c)
    expect(r).toMatch(/\[1\]/)
    expect(r).toContain('## Where sources disagree')
    expect(r).toContain('## Source reliability')
    expect(r).toContain('without AI rewriting')
  })
})

describe('chess board reading', () => {
  it('reads Chess.com piece classes, detects moves and maps squares', () => {
    const start = new Chess()
    const classes: string[] = []
    for (const row of start.board()) for (const sq of row) if (sq) classes.push(`piece ${sq.color}${sq.type} square-${'abcdefgh'.indexOf(sq.square[0]) + 1}${sq.square[1]}`)
    const p = placementFromClasses(classes)
    expect(placementFen(p)).toBe(start.fen().split(' ')[0])
    expect(detectMove(start, p)).toBeNull()
    const after = placementFromClasses(classes.map((c) => c.replace('wp square-54', 'wp square-54').replace('piece wp square-52', 'piece wp square-54')))
    expect(detectMove(start, after)).toEqual({ san: 'e4', uci: 'e2e4' })
    expect(detectMove(start, {})).toBe('unknown')
    const rect = { x: 100, y: 50, width: 800, height: 800 }
    expect(squareCenter(rect, 'a1', false)).toEqual({ x: 150, y: 800 })
    expect(squareCenter(rect, 'a1', true)).toEqual({ x: 850, y: 100 })
  })
  it('plays only computer practice, never games against people', () => {
    expect(chessPageAllowed('https://www.chess.com/play/computer').ok).toBe(true)
    expect(chessPageAllowed('https://www.chess.com/game/live/123').ok).toBe(false)
    expect(chessPageAllowed('https://www.chess.com/play/online').ok).toBe(false)
    expect(chessPageAllowed('https://lichess.org/abcdef').ok).toBe(false)
  })
})

describe('objective planning', () => {
  it('recognises the built-in skills from natural requests', () => {
    expect(parseObjective('Open Wikipedia and find the section discussing the Apollo 11 landing.')).toMatchObject({ kind: 'find', site: 'wikipedia', query: 'Apollo 11 landing' })
    expect(parseObjective('Open Chess.com and start a practice game against the computer.')).toMatchObject({ kind: 'chess', level: 'beginner' })
    expect(parseObjective('Research the history of black holes using five reliable sources.')).toMatchObject({ kind: 'research', count: 5, question: 'the history of black holes' })
    expect(parseObjective('Find three reliable websites explaining how neural networks work, compare their explanations and teach me the fundamentals.')).toMatchObject({ kind: 'research', count: 3, teach: true, question: 'how neural networks work' })
    expect(parseObjective('Monitor https://nodejs.org/en/docs for updates.')).toMatchObject({ kind: 'monitor', url: 'https://nodejs.org/en/docs' })
    expect(parseObjective('Open example.com and let me take control.')).toMatchObject({ kind: 'open', handover: true })
    expect(parseObjective('Find a product and purchase it.')).toMatchObject({ kind: 'operate' })
    expect(planFor(parseObjective('Open Chess.com and play a game')).join(' ')).toContain('practice only')
  })
  it('routes web requests to the web tools in the Intelligence branch', () => {
    expect(routeGroups('Open Chess.com and start a practice game against the computer', 'standby').has('web')).toBe(true)
    expect(routeGroups('Monitor this documentation page for updates: https://nodejs.org/docs', 'standby').has('web')).toBe(true)
    expect(branchOfTool('web_task', 'web')).toBe('intelligence')
    expect(webTools.every((t) => t.category === 'web' && t.name.startsWith('web_'))).toBe(true)
  })
})

// ---------------- operator against a fake browser ----------------

interface FakePage {
  url: string
  title: string
  button?: { label: string; isSubmit: boolean; formAction?: string; formFields?: { type: string; name: string; autocomplete: string; label: string }[] }
  challenge?: string | null
}

class FakeProvider implements PageProvider {
  readonly name = 'fake'
  pages = new Map<number, FakePage>()
  sessionOfTab = new Map<number, number>()
  activeOf = new Map<number, number>()
  crashed = new Set<number>()
  calls: string[] = []
  loadResults: { ok: boolean; error?: string }[] = []
  next = 1
  listeners: ((e: ProviderEvent) => void)[] = []
  route: (url: string) => FakePage = (url) => ({ url, title: `Page ${url}` })
  available() {
    return { ok: true as const }
  }
  openSession() {}
  async closeSession(sid: number) {
    for (const [t, s] of this.sessionOfTab) if (s === sid) this.closeTab(t)
  }
  hasSession(sid: number) {
    return [...this.sessionOfTab.values()].includes(sid)
  }
  async newTab(sid: number, url?: string) {
    const id = this.next++
    this.sessionOfTab.set(id, sid)
    this.activeOf.set(sid, id)
    this.pages.set(id, { url: url ?? 'about:blank', title: '' })
    if (url) await this.load(id, url)
    return id
  }
  closeTab(id: number) {
    const s = this.sessionOfTab.get(id)
    this.sessionOfTab.delete(id)
    this.pages.delete(id)
    if (s !== undefined && this.activeOf.get(s) === id) this.activeOf.delete(s)
  }
  tabs(sid: number): WebTab[] {
    return [...this.sessionOfTab].filter(([, s]) => s === sid).map(([id]) => ({ id, url: this.pages.get(id)!.url, title: this.pages.get(id)!.title, loading: false, active: this.activeOf.get(sid) === id, crashed: this.crashed.has(id) }))
  }
  activate(id: number) {
    this.activeOf.set(this.sessionOfTab.get(id)!, id)
  }
  activeTab(sid: number) {
    return this.activeOf.get(sid) ?? null
  }
  sessionOf(id: number) {
    return this.sessionOfTab.get(id) ?? null
  }
  async load(id: number, url: string) {
    this.calls.push(`load ${url}`)
    const r = this.loadResults.shift() ?? { ok: true }
    if (r.ok) this.pages.set(id, this.route(url))
    return r
  }
  async history(id: number, op: string) {
    this.calls.push(`history ${op}`)
    this.crashed.delete(id)
    return { ok: true }
  }
  isLoading() {
    return false
  }
  url(id: number) {
    return this.pages.get(id)?.url ?? ''
  }
  title(id: number) {
    return this.pages.get(id)?.title ?? ''
  }
  async run<T>(id: number, js: string): Promise<T> {
    const p = this.pages.get(id)!
    if (js.includes('scrollMax')) return { url: p.url, title: p.title, ready: 'complete', scrollY: 0, scrollMax: 0, w: 1280, h: 820 } as T
    if (js.includes('verify (?:that )?you are')) return (p.challenge ?? null) as T
    if (js.includes('jarvis-overlay')) return true as T
    if (js.includes('formFields')) {
      const b = p.button!
      return JSON.stringify({ tag: 'button', type: b.isSubmit ? 'submit' : 'button', label: b.label, href: null, autocomplete: '', name: '', isSubmit: b.isSubmit, formAction: b.formAction ?? null, formFields: b.formFields ?? [] }) as T
    }
    if (js.includes('covered')) return (p.button ? { ok: true, ref: 'e1', x: 200, y: 300, label: p.button.label, tag: 'button', covered: null, rect: { x: 150, y: 280, width: 100, height: 40 }, field: false, password: false } : { ok: false, detail: 'No visible element matching that was found on this page.' }) as T
    return null as T
  }
  async mouse(_id: number, kind: string, x: number, y: number) {
    this.calls.push(`mouse ${kind} ${x},${y}`)
  }
  async wheel() {}
  async insertText(_id: number, t: string) {
    this.calls.push(`type ${t}`)
  }
  async key(_id: number, k: string) {
    this.calls.push(`key ${k}`)
  }
  async screenshot() {
    return Buffer.from([0xff, 0xd8, 0xff])
  }
  async regions() {
    return []
  }
  viewport() {
    return { width: 1280, height: 820 }
  }
  display() {}
  displayed() {
    return null
  }
  popOut() {}
  poppedOut() {
    return false
  }
  onEvent(cb: (e: ProviderEvent) => void) {
    this.listeners.push(cb)
  }
  setDownloadPolicy() {}
  async shutdown() {}
}

function rig(o: { mode?: 'observe' | 'ask' | 'routine' | 'autonomous'; approve?: boolean | (() => Promise<boolean>) } = {}) {
  const provider = new FakeProvider()
  const asked: string[] = []
  const database = db()
  const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-webdata-'))
  const op = new WebOperator({
    db: database,
    provider,
    emit: () => undefined,
    approvals: {
      request: async (_tool, need) => {
        asked.push(need.title)
        return typeof o.approve === 'function' ? o.approve() : (o.approve ?? false)
      }
    },
    mode: () => o.mode ?? 'routine',
    dataDir,
    log: () => undefined
  })
  return { provider, op, asked, database, dataDir }
}

async function inTask(op: WebOperator, run: (at: At) => Promise<string>) {
  const s = op.createSession('Test')
  const t = op.start({ kind: 'operate', objective: 'test', sessionId: s.id, run })
  await op.wait(t.id)
  return { task: op.task(t.id)!, session: s }
}

describe('web operator safety and reliability', () => {
  it('stops before a purchase and asks; declining means nothing is clicked', async () => {
    const r = rig({ approve: false })
    r.provider.route = (url) => ({ url, title: 'Cart', button: { label: 'Place your order', isSubmit: true, formAction: '/checkout' } })
    let err: unknown = null
    const { task } = await inTask(r.op, async (at) => {
      await r.op.navigate(at, 'https://shop.example/cart')
      try {
        return await r.op.click(at, { text: 'Place your order' })
      } catch (e) {
        err = e
        throw e
      }
    })
    expect(err).toBeInstanceOf(ApprovalDenied)
    expect(r.asked[0]).toMatch(/purchase or payment/)
    expect(r.provider.calls.some((c) => c.startsWith('mouse down'))).toBe(false)
    expect(task.status).toBe('failed')
    expect(task.error).toMatch(/You declined/)
    expect(r.op.auditLog()[0]).toMatchObject({ decision: 'declined' })
    expect(r.op.events(task.id).some((e) => e.status === 'requires_approval')).toBe(true)
  })

  it('clicks once approved, even in autonomous mode (purchases always ask)', async () => {
    const r = rig({ approve: true, mode: 'autonomous' })
    r.provider.route = (url) => ({ url, title: 'Cart', button: { label: 'Buy now', isSubmit: false } })
    const { task } = await inTask(r.op, async (at) => {
      await r.op.navigate(at, 'https://shop.example/item')
      return r.op.click(at, { text: 'Buy now' })
    })
    expect(r.asked.length).toBe(1)
    expect(r.provider.calls.filter((c) => c.startsWith('mouse down'))).toEqual(['mouse down 200,300'])
    expect(task.status).toBe('completed')
  })

  it('ordinary clicks run without asking in routine mode; observe-only refuses actions', async () => {
    const r = rig()
    r.provider.route = (url) => ({ url, title: 'Docs', button: { label: 'Next chapter', isSubmit: false } })
    const { task } = await inTask(r.op, async (at) => {
      await r.op.navigate(at, 'https://docs.example/1')
      return r.op.click(at, { text: 'Next chapter' })
    })
    expect(task.status).toBe('completed')
    expect(r.asked).toEqual([])
    const o = rig({ mode: 'observe' })
    const t2 = await inTask(o.op, async (at) => (await o.op.navigate(at, 'https://docs.example/1')).url)
    expect(t2.task.status).toBe('failed')
    expect(t2.task.error).toMatch(/Observe only/)
  })

  it('waits while the user has control and continues when control returns', async () => {
    const r = rig()
    r.provider.route = (url) => ({ url, title: 'Page', button: { label: 'Continue', isSubmit: false } })
    const s = r.op.createSession('Takeover')
    let clickedAt = 0
    const t = r.op.start({
      kind: 'operate',
      objective: 'takeover',
      sessionId: s.id,
      run: async (at) => {
        await r.op.navigate(at, 'https://site.example/')
        r.op.setController(s.id, 'user')
        const p = r.op.click(at, { text: 'Continue' }).then((x) => ((clickedAt = Date.now()), x))
        return p
      }
    })
    await new Promise((res) => setTimeout(res, 300))
    expect(clickedAt).toBe(0)
    expect(r.provider.calls.some((c) => c.startsWith('mouse down'))).toBe(false)
    expect(r.op.task(t.id)!.status).toBe('paused')
    const returned = Date.now()
    r.op.setController(s.id, 'jarvis')
    await r.op.wait(t.id)
    expect(clickedAt).toBeGreaterThanOrEqual(returned)
    expect(r.op.task(t.id)!.status).toBe('completed')
    expect(r.op.auditLog().map((a) => a.action)).toEqual(expect.arrayContaining(['take-control', 'return-control']))
  })

  it('stop cancels a waiting task without claiming completion', async () => {
    const r = rig()
    const s = r.op.createSession('Stop')
    const t = r.op.start({
      kind: 'operate',
      objective: 'stop me',
      sessionId: s.id,
      run: async (at) => {
        await r.op.navigate(at, 'https://a.example')
        r.op.setPaused(s.id, true)
        return (await r.op.navigate(at, 'https://b.example')).url
      }
    })
    await new Promise((res) => setTimeout(res, 200))
    expect(r.op.task(t.id)!.status).toBe('paused')
    r.op.stop(t.id)
    await r.op.wait(t.id)
    expect(r.op.task(t.id)!.status).toBe('cancelled')
    expect(r.provider.calls).not.toContain('load https://b.example/')
    expect(r.op.events(t.id).some((e) => e.status === 'completed')).toBe(false)
  })

  it('retries a network failure once, and fails honestly when the page cannot load', async () => {
    const r = rig()
    r.provider.loadResults = [{ ok: false, error: 'net::ERR_INTERNET_DISCONNECTED (-106)' }, { ok: true }]
    const ok = await inTask(r.op, async (at) => (await r.op.navigate(at, 'https://flaky.example')).url)
    expect(ok.task.status).toBe('completed')
    expect(r.provider.calls.filter((c) => c.startsWith('load')).length).toBe(2)
    const r2 = rig()
    r2.provider.loadResults = [{ ok: false, error: 'net::ERR_NAME_NOT_RESOLVED (-105)' }, { ok: false, error: 'net::ERR_NAME_NOT_RESOLVED (-105)' }]
    const bad = await inTask(r2.op, async (at) => (await r2.op.navigate(at, 'https://nope.invalid')).url)
    expect(bad.task.status).toBe('failed')
    expect(bad.task.error).toMatch(/could not be loaded/)
    expect(r2.op.events(bad.task.id).some((e) => e.status === 'completed')).toBe(false)
  })

  it('reports a missing element and recovers a crashed tab by reloading', async () => {
    const r = rig()
    const { task } = await inTask(r.op, async (at) => {
      await r.op.navigate(at, 'https://site.example/')
      return r.op.click(at, { text: 'Does not exist' })
    })
    expect(task.status).toBe('failed')
    expect(task.error).toMatch(/No visible element/)
    const r2 = rig()
    r2.provider.route = (url) => ({ url, title: 'P', button: { label: 'Go', isSubmit: false } })
    const t2 = await inTask(r2.op, async (at) => {
      await r2.op.navigate(at, 'https://site.example/')
      r2.provider.crashed.add(r2.provider.activeTab(at.sessionId)!)
      return r2.op.click(at, { text: 'Go' })
    })
    expect(t2.task.status).toBe('completed')
    expect(r2.provider.calls).toContain('history reload')
    expect(r2.op.events(t2.task.id).map((e) => e.action)).toContain('Recovered')
  })

  it('never bypasses human verification', async () => {
    const r = rig()
    r.provider.route = (url) => ({ url, title: 'Just a moment...', challenge: 'captcha' })
    let err: unknown = null
    await inTask(r.op, async (at) => {
      try {
        return (await r.op.navigate(at, 'https://protected.example')).url
      } catch (e) {
        err = e
        throw e
      }
    })
    expect(err).toBeInstanceOf(HumanCheckRequired)
  })

  it('marks tasks interrupted by a restart as failed, not finished', async () => {
    const r = rig()
    const id = r.op.createTask({ kind: 'operate', objective: 'half done', sessionId: null })
    const op2 = new WebOperator({ db: r.database, provider: new FakeProvider(), emit: () => undefined, approvals: { request: async () => false }, mode: () => 'routine', dataDir: r.dataDir, log: () => undefined })
    expect(op2.task(id)!.status).toBe('failed')
    expect(op2.task(id)!.error).toMatch(/closed while this task was running/)
  })
})

describe('website monitoring service', () => {
  it('records a baseline, detects changes, notifies by preference and keeps history', async () => {
    let page = '<h1>API docs</h1><p>Version 1.0 released.</p>'
    const notes: string[] = []
    const fetchFake = (async (u: string) => {
      if (String(u).endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /secret', { status: 200 })
      if (String(u).includes('/secret')) return new Response('x', { status: 200, headers: { 'content-type': 'text/html' } })
      return new Response(page, { status: 200, headers: { 'content-type': 'text/html' } })
    }) as typeof fetch
    const m = new MonitorService({ db: db(), fetch: fetchFake, notify: (t, b) => notes.push(`${t}: ${b}`), changed: () => undefined, log: () => undefined, minInterval: 0 })
    const { monitor, baseline } = await m.add({ url: 'https://docs.example/api', intervalMin: 5 })
    expect(baseline).toMatch(/Recorded the current version/)
    expect((await m.check(monitor.id)).changed).toBe(false)
    page = '<h1>API docs</h1><p>Version 2.0 released with streaming support and a new auth flow.</p><p>Breaking: the v1 endpoints are deprecated.</p>'
    const r = await m.check(monitor.id)
    expect(r.changed).toBe(true)
    expect(r.change!.added.join(' ')).toContain('Version 2.0')
    expect(r.change!.removed).toContain('Version 1.0 released.')
    expect(notes.length).toBe(1)
    expect(m.unread()).toBe(1)
    expect(m.briefingItems()[0].text).toMatch(/Website update/)
    m.markRead()
    expect(m.unread()).toBe(0)
    await expect(m.add({ url: 'https://docs.example/secret/page' })).rejects.toThrow(/robots\.txt/)
    await expect(m.add({ url: 'https://docs.example/api' })).rejects.toThrow(/already monitored/)
    m.update(monitor.id, { notify: 'none' })
    page = '<h1>API docs</h1><p>Version 3.0.</p>'
    await m.check(monitor.id)
    expect(notes.length).toBe(1)
    expect(m.changes(monitor.id).length).toBe(2)
  })
})
