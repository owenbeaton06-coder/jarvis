// Browser intelligence: one service between JARVIS's tools and the browser drivers. It reads pages
// (as untrusted data), performs actions, verifies their effect, keeps a task log for the dashboard,
// and enforces the user's automation level and the always-ask safety rules.
import { execFile } from 'node:child_process'
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BrowserActivity, BrowserMode, BrowserState, MainEvent } from '@shared/types'
import { NAV_JS, SNAPSHOT_JS, STATE_JS, clickJs, inspectJs, scrollJs, selectJs, typeJs } from './pageScripts'
import { sensitiveReason, type ElementFacts } from './safety'
import { SafariDriver } from './safari'
import { BrowserSetupError, type ActionResult, type BrowserDriver, type BrowserTab, type PageSnapshot } from './types'

export type BrowserAction = 'navigate' | 'tab' | 'click' | 'type' | 'submit' | 'select' | 'scroll' | 'download'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class BrowserService {
  readonly drivers: Record<string, BrowserDriver> = { safari: new SafariDriver() }
  private log: BrowserActivity[] = []
  private visited: { url: string; title: string; at: string }[] = []
  private paused = false
  private task: string | null = null
  private lastError: string | null = null
  private setupNeeded: { kind: string; message: string } | null = null

  constructor(
    private d: { emit: (e: MainEvent) => void; mode: () => BrowserMode; browser: () => string; screenshotsDir: string; log?: (m: string, e?: unknown) => void }
  ) {}

  get driver(): BrowserDriver {
    return this.drivers[this.d.browser()] ?? this.drivers.safari
  }

  // ---------------- state for the dashboard ----------------

  async state(): Promise<BrowserState> {
    let tabs: BrowserTab[] = []
    let error: string | null = null
    try {
      tabs = await this.driver.tabs()
    } catch (e) {
      error = this.note(e)
    }
    return { browser: this.driver.name, installed: this.driver.installed(), mode: this.d.mode(), paused: this.paused, task: this.task, active: tabs.find((t) => t.active) ?? null, tabs, log: this.log.slice(-80).reverse(), visited: this.visited.slice(-30).reverse(), error: error ?? this.lastError, setup: this.setupNeeded }
  }

  setPaused(p: boolean): void {
    this.paused = p
    this.record('control', p ? 'Paused by you' : 'Resumed by you', true)
  }

  setTask(t: string | null): void {
    this.task = t
    this.changed()
  }

  private changed(): void {
    this.d.emit({ type: 'browser-changed' })
  }

  private record(action: string, detail: string, ok: boolean, url?: string): void {
    this.log.push({ at: new Date().toISOString(), action, detail: detail.slice(0, 300), ok, url: url ?? null })
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300)
    if (!ok) this.lastError = detail
    this.changed()
  }

  private note(e: unknown): string {
    const msg = e instanceof Error ? e.message : String(e)
    if (e instanceof BrowserSetupError) this.setupNeeded = { kind: e.kind, message: msg }
    return msg
  }

  // ---------------- guards ----------------

  /** Observe-only and paused states refuse actions; returns why, or null if allowed to proceed. */
  blocked(action: BrowserAction | 'read'): string | null {
    if (action !== 'read' && this.paused) return 'Browser automation is paused. Tell the user, and continue only after they resume it in the Browser dashboard.'
    if (action !== 'read' && this.d.mode() === 'observe') return 'Browser control is set to “Observe only”: JARVIS may read pages but not act on them. The user can change this in the Browser dashboard.'
    return null
  }

  /** Whether this action needs the user's approval under the current automation level. */
  async needsApproval(action: BrowserAction, ref?: string, typed = ''): Promise<{ ask: boolean; reason: string | null; facts: ElementFacts | null; url: string }> {
    const mode = this.d.mode()
    let facts: ElementFacts | null = null
    let url = ''
    if (ref && ['click', 'type', 'submit', 'select'].includes(action)) {
      try {
        const raw = JSON.parse(await this.driver.evaluate(inspectJs(ref))) as ElementFacts & { missing?: boolean }
        facts = raw.missing ? null : raw
        url = JSON.parse(await this.driver.evaluate(STATE_JS)).url
      } catch {
        /* cannot inspect: fall back to asking */
        return { ask: true, reason: null, facts: null, url }
      }
    }
    const reason = sensitiveReason(action === 'download' ? 'click' : (action as 'click' | 'type' | 'submit' | 'select'), facts, url, typed)
    if (reason) return { ask: true, reason, facts, url } // always, at every level
    if (mode === 'ask') return { ask: true, reason: null, facts, url }
    if (mode === 'routine' && (action === 'submit' || action === 'download' || (action === 'click' && facts?.isSubmit))) return { ask: true, reason: null, facts, url }
    return { ask: false, reason: null, facts, url }
  }

  // ---------------- reading ----------------

  async snapshot(): Promise<PageSnapshot> {
    const snap = JSON.parse(await this.driver.evaluate(SNAPSHOT_JS)) as PageSnapshot
    this.setupNeeded = null
    if (!this.visited.length || this.visited.at(-1)!.url !== snap.url) this.visited.push({ url: snap.url, title: snap.title, at: new Date().toISOString() })
    this.record('read', snap.title || snap.url, true, snap.url)
    return snap
  }

  /** Wait for a navigation (URL/title change) or for the page to finish loading. */
  private async settle(before: { url: string; title: string } | null, ms = 12000): Promise<{ url: string; title: string; ready: string } | null> {
    const end = Date.now() + ms
    let last: { url: string; title: string; ready: string } | null = null
    await sleep(350)
    while (Date.now() < end) {
      try {
        last = JSON.parse(await this.driver.evaluate(STATE_JS))
        if (last && last.ready === 'complete' && (!before || last.url !== before.url || last.title !== before.title || Date.now() > end - ms + 1500)) return last
      } catch {
        /* page mid-navigation */
      }
      await sleep(300)
    }
    return last
  }

  // ---------------- acting ----------------

  async launch(): Promise<string> {
    await this.driver.launch()
    this.record('launch', `${this.driver.name} opened`, true)
    return `${this.driver.name} is open.`
  }

  async open(url: string, newTab: boolean): Promise<string> {
    const u = new URL(/^[a-z][\w+.-]*:/i.test(url) ? url : `https://${url}`)
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only web pages (http and https) can be opened.')
    await this.driver.open(u.toString(), newTab)
    let after: { url: string; title: string } | null = null
    try {
      after = await this.settle(null, 15000)
    } catch {
      /* page scripting off: the tab still opened */
    }
    // Confirm against the tabs themselves (not just "whatever is active"): a tab must be at the address.
    const norm = (x: string) => x.replace(/\/+$/, '').replace(/^https?:\/\/(www\.)?/, '').toLowerCase()
    const want = norm(u.toString())
    let tab: BrowserTab | undefined
    for (let i = 0; i < 20 && !tab; i++) {
      const tabs = await this.driver.tabs().catch(() => [] as BrowserTab[])
      tab = tabs.find((t) => t.active && (norm(t.url).startsWith(want) || (after && norm(t.url) === norm(after.url)))) ?? tabs.find((t) => norm(t.url).startsWith(want))
      if (!tab) await sleep(400)
    }
    const landed = after?.url ?? tab?.url ?? ''
    const title = after?.title || tab?.title || ''
    // Safari shows its own error page (with these titles) when a site cannot be reached.
    const failedLoad = /^(failed to open page|safari can.t (open|find|connect)|can.t (open|connect|find)|this site can.t be reached|problem loading page)/i.test(title)
    const ok = !failedLoad && (!!tab || (!!after && norm(after.url).length > 0))
    if (failedLoad) {
      this.record('navigate', `${u.host} could not be loaded (“${title}”)`, false, landed || u.toString())
      return `${this.driver.name} could not load ${u} (“${title}”): the site may be down, the address wrong, or the connection offline.`
    }
    this.record('navigate', ok ? `Opened ${title || landed}` : `Could not confirm ${u.host} opened`, ok, landed || u.toString())
    if (ok) this.visited.push({ url: landed, title, at: new Date().toISOString() })
    return ok ? `Opened ${landed}${title ? ` — “${title}”` : ''}${tab && !tab.active ? ' (in a background tab)' : ''}.` : `Asked ${this.driver.name} to open ${u}, but could not find a tab showing it.`
  }

  async tabAction(op: 'switch' | 'close' | 'reload' | 'back' | 'forward', window = 1, index?: number): Promise<string> {
    const before = await this.driver.evaluate(STATE_JS).then((s) => JSON.parse(s)).catch(() => null)
    if (op === 'switch' || op === 'close') {
      if (!index) throw new Error('Which tab? Give its index from browser_tabs.')
      if (op === 'switch') await this.driver.activateTab(window, index)
      else await this.driver.closeTab(window, index)
      const tabs = await this.driver.tabs()
      const active = tabs.find((t) => t.active)
      this.record('tab', op === 'switch' ? `Switched to ${active?.title ?? `tab ${index}`}` : `Closed tab ${index}`, true, active?.url)
      return op === 'switch' ? `Now on “${active?.title}” (${active?.url}).` : `Closed tab ${index}. ${tabs.length} tab${tabs.length === 1 ? '' : 's'} open.`
    }
    await this.driver.evaluate(NAV_JS[op])
    const after = await this.settle(before)
    const changed = !before || !after || after.url !== before.url || op === 'reload'
    this.record(op, changed ? `${op} → ${after?.title ?? after?.url}` : `${op}: the page did not change`, changed, after?.url)
    return changed ? `${op === 'reload' ? 'Reloaded' : op === 'back' ? 'Went back to' : 'Went forward to'} “${after?.title}” (${after?.url}).` : `Nothing to go ${op} to; still on ${after?.url}.`
  }

  /** Click, type, select or scroll; then verify what changed. */
  async act(action: 'click' | 'type' | 'submit' | 'select' | 'scroll', a: { ref?: string; text?: string; option?: string; direction?: 'up' | 'down' | 'top' | 'bottom' }): Promise<string> {
    const before = JSON.parse(await this.driver.evaluate(STATE_JS)) as { url: string; title: string }
    let r: ActionResult & { checked?: boolean }
    if (action === 'click') r = JSON.parse(await this.driver.evaluate(clickJs(a.ref!)))
    else if (action === 'type' || action === 'submit') r = JSON.parse(await this.driver.evaluate(typeJs(a.ref!, a.text ?? '', action === 'submit')))
    else if (action === 'select') r = JSON.parse(await this.driver.evaluate(selectJs(a.ref!, a.option ?? '')))
    else r = JSON.parse(await this.driver.evaluate(scrollJs(a.direction ?? 'down', a.ref)))
    if (!r.ok) {
      this.record(action, r.detail, false, before.url)
      return `Not done: ${r.detail}`
    }
    let outcome = r.detail
    if (action === 'click' || action === 'submit') {
      const after = await this.settle(before, 8000)
      if (after && after.url !== before.url) outcome += `; the page changed to “${after.title}” (${after.url})`
      else if (after && after.title !== before.title) outcome += `; the page title is now “${after.title}”`
      else outcome += r.checked !== undefined ? `; it is now ${r.checked ? 'checked' : 'unchecked'}` : '; the page address did not change (read the page to see what happened)'
    }
    this.record(action, outcome, true, before.url)
    return `Done: ${outcome}.`
  }

  /** Click a download link, then confirm a new file appeared in Downloads. */
  async download(ref: string): Promise<string> {
    const dir = join(homedir(), 'Downloads')
    const list = () => {
      try {
        return new Map(readdirSync(dir).filter((f) => !f.startsWith('.') && !f.endsWith('.download')).map((f) => [f, statSync(join(dir, f)).mtimeMs]))
      } catch {
        return null
      }
    }
    const before = list()
    const r = JSON.parse(await this.driver.evaluate(clickJs(ref))) as ActionResult
    if (!r.ok) {
      this.record('download', r.detail, false)
      return `Not done: ${r.detail}`
    }
    if (!before) {
      this.record('download', 'Clicked the download; could not check the Downloads folder (macOS has not allowed JARVIS to read it)', true)
      return 'Clicked the download link. JARVIS could not confirm the file arrived because macOS has not allowed it to read your Downloads folder.'
    }
    for (let i = 0; i < 60; i++) {
      await sleep(500)
      const now = list()
      const fresh = now ? [...now].filter(([f, m]) => !before.has(f) || before.get(f) !== m).map(([f]) => f) : []
      if (fresh.length) {
        this.record('download', `Downloaded ${fresh[0]}`, true)
        return `Downloaded ${fresh.join(', ')} to your Downloads folder.`
      }
    }
    this.record('download', 'Clicked, but no new file appeared in Downloads within 30 seconds', false)
    return 'Clicked the download link, but no new file appeared in Downloads within 30 seconds (the site may need another step, or the download is still starting).'
  }

  /** Screenshot of the browser window (needs macOS Screen Recording permission for JARVIS). */
  async screenshot(): Promise<string> {
    const id = await this.driver.frontWindowId()
    if (!id) throw new Error('No browser window is open.')
    mkdirSync(this.d.screenshotsDir, { recursive: true })
    const file = join(this.d.screenshotsDir, `browser-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
    await new Promise<void>((res, rej) => execFile('/usr/sbin/screencapture', ['-x', '-o', '-l', String(id), file], { timeout: 15000 }, (err) => (err ? rej(err) : res())))
    try {
      if (statSync(file).size < 2000) throw new Error('empty')
    } catch {
      const e = new BrowserSetupError('macOS did not allow the screenshot. Allow JARVIS in System Settings → Privacy & Security → Screen & System Audio Recording, then try again.', 'screen-recording')
      this.note(e)
      throw e
    }
    this.record('screenshot', `Saved ${file}`, true)
    return file
  }

  failed(action: string, e: unknown): string {
    const msg = this.note(e)
    this.record(action, msg, false)
    return msg
  }
}
