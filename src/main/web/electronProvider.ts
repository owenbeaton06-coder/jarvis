// Chromium provider: JARVIS's controlled browser runs in Electron's own Chromium. Each session has its
// own persistent, isolated profile (partition); each tab is an off-screen Chromium page, so it keeps
// rendering — and accepts input — whether or not JARVIS's window is visible. Interaction goes through
// the Chrome DevTools Protocol (real, trusted mouse and keyboard input; screenshots; the accessibility
// tree). The Live Browser is a real-time stream of the page's frames; when the user takes control,
// their mouse and keyboard input from the stream is forwarded to the page.
import { app, BrowserWindow, session as electronSession, type Session, type WebContents } from 'electron'
import type { UserInput, WebTab } from '@shared/web/types'
import type { PageProvider, ProviderEvent, Rect } from './provider'

interface Tab {
  id: number
  sessionId: number
  win: BrowserWindow
  wc: WebContents
  loading: boolean
  crashed: boolean
  error: string | null
}

export interface LiveFrame {
  sessionId: number
  tabId: number
  data: string // base64 JPEG
  width: number
  height: number
}

export type { UserInput } from '@shared/web/types'

const WORLD = 1207
const VIEW_W = 1280
const VIEW_H = 820
const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  Tab: { code: 'Tab', vk: 9 },
  Escape: { code: 'Escape', vk: 27 },
  Backspace: { code: 'Backspace', vk: 8 },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
  ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowRight: { code: 'ArrowRight', vk: 39 },
  PageDown: { code: 'PageDown', vk: 34 },
  PageUp: { code: 'PageUp', vk: 33 },
  Home: { code: 'Home', vk: 36 },
  End: { code: 'End', vk: 35 },
  Space: { code: 'Space', vk: 32, text: ' ' }
}

export class ElectronProvider implements PageProvider {
  readonly name = 'JARVIS browser (Chromium)'
  private tabsById = new Map<number, Tab>()
  private active = new Map<number, number>() // session → tab
  private sessions = new Map<number, Session>()
  private streaming: number | null = null
  private popouts = new Set<number>()
  private listeners: ((e: ProviderEvent) => void)[] = []
  private nextId = 1
  private frameTimers = new Map<number, NodeJS.Timeout>()
  private downloadPolicy: (sessionId: number, url: string, filename: string) => string | null = () => null

  constructor(
    private d: {
      /** Send a live frame to the workspace (and pop-out windows). */
      frame: (f: LiveFrame) => void
      /** Open the pop-out window for a session (a JARVIS window showing its live stream). */
      openPopout: (sessionId: number, title: string, onClosed: () => void) => void
    }
  ) {}

  available(): { ok: true } | { ok: false; why: string } {
    return app.isReady() ? { ok: true } : { ok: false, why: 'The browser engine is starting.' }
  }

  onEvent(cb: (e: ProviderEvent) => void): void {
    this.listeners.push(cb)
  }

  private fire(e: ProviderEvent): void {
    for (const l of this.listeners) l(e)
  }

  setDownloadPolicy(fn: (sessionId: number, url: string, filename: string) => string | null): void {
    this.downloadPolicy = fn
  }

  private ses(sessionId: number): Session {
    let s = this.sessions.get(sessionId)
    if (s) return s
    s = electronSession.fromPartition(`persist:jarvis-web-${sessionId}`)
    // A dedicated, locked-down profile: no camera, microphone, location, notifications, MIDI, USB…
    s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    s.setPermissionCheckHandler(() => false)
    // The plain Chromium user agent (without the app's name) so sites serve their normal pages.
    s.setUserAgent(app.userAgentFallback.replace(/\s+(Electron|jarvis|J\.A\.R\.V\.I\.S\.)\/\S+/gi, ''))
    s.on('will-download', (_e, item) => {
      const path = this.downloadPolicy(sessionId, item.getURL(), item.getFilename())
      if (!path) item.cancel()
      else item.setSavePath(path)
    })
    this.sessions.set(sessionId, s)
    return s
  }

  openSession(sessionId: number): void {
    this.ses(sessionId)
  }

  hasSession(sessionId: number): boolean {
    return [...this.tabsById.values()].some((t) => t.sessionId === sessionId)
  }

  async closeSession(sessionId: number, wipe = false): Promise<void> {
    for (const t of [...this.tabsById.values()]) if (t.sessionId === sessionId) this.closeTab(t.id)
    if (this.streaming === sessionId) this.streaming = null
    if (wipe) await this.ses(sessionId).clearStorageData().catch(() => undefined)
    this.active.delete(sessionId)
  }

  async newTab(sessionId: number, url?: string): Promise<number> {
    const win = new BrowserWindow({
      show: false,
      width: VIEW_W,
      height: VIEW_H,
      useContentSize: true,
      webPreferences: { offscreen: true, session: this.ses(sessionId), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, webSecurity: true, spellcheck: false }
    })
    const wc = win.webContents
    const tab: Tab = { id: this.nextId++, sessionId, win, wc, loading: false, crashed: false, error: null }
    this.tabsById.set(tab.id, tab)
    wc.setFrameRate(this.streaming === sessionId ? 20 : 8)
    try {
      wc.debugger.attach('1.3')
    } catch {
      /* already attached */
    }
    const ev = (kind: ProviderEvent['kind'], extra: Partial<ProviderEvent> = {}) => this.fire({ kind, sessionId, tabId: tab.id, url: this.safeUrl(wc), title: wc.isDestroyed() ? '' : wc.getTitle(), ...extra })
    wc.on('did-start-loading', () => {
      tab.loading = true
      tab.error = null
      ev('loading')
    })
    wc.on('did-stop-loading', () => {
      tab.loading = false
      ev('loaded')
    })
    wc.on('did-navigate', () => ev('navigated'))
    wc.on('did-navigate-in-page', () => ev('navigated'))
    wc.on('page-title-updated', () => ev('title'))
    wc.on('did-fail-load', (_e, code, desc, failedUrl, isMain) => {
      if (!isMain || code === -3) return // -3: aborted by a newer navigation
      tab.error = `${desc} (${code})`
      ev('failed', { error: tab.error, url: failedUrl })
    })
    wc.on('render-process-gone', (_e, det) => {
      tab.crashed = true
      tab.loading = false
      tab.error = `The page stopped (${det.reason})`
      ev('crashed', { error: tab.error })
    })
    // Only web pages; links that would open apps or files are refused.
    wc.on('will-navigate', (e, u) => {
      if (!/^https?:/i.test(u)) e.preventDefault()
    })
    // New windows (target=_blank, window.open) become tabs in the same session.
    wc.setWindowOpenHandler(({ url: u }) => {
      if (/^https?:/i.test(u)) void this.newTab(sessionId, u).then((id) => this.activate(id))
      return { action: 'deny' }
    })
    // Live stream: forward painted frames of the shown tab (throttled), only while someone is watching.
    wc.on('paint', () => this.scheduleFrame(tab))
    this.active.set(sessionId, tab.id)
    this.fire({ kind: 'tabs', sessionId, tabId: tab.id })
    if (url) await this.load(tab.id, url)
    return tab.id
  }

  private watched(t: Tab): boolean {
    return (this.streaming === t.sessionId || this.popouts.has(t.sessionId)) && this.active.get(t.sessionId) === t.id
  }

  private scheduleFrame(t: Tab): void {
    if (!this.watched(t) || this.frameTimers.has(t.id)) return
    this.frameTimers.set(
      t.id,
      setTimeout(() => {
        this.frameTimers.delete(t.id)
        void this.sendFrame(t)
      }, 60)
    )
  }

  private async sendFrame(t: Tab): Promise<void> {
    if (t.wc.isDestroyed() || !this.watched(t)) return
    try {
      const img = await t.wc.capturePage()
      if (img.isEmpty()) return
      const s = img.getSize()
      this.d.frame({ sessionId: t.sessionId, tabId: t.id, data: img.toJPEG(72).toString('base64'), width: s.width, height: s.height })
    } catch {
      /* tab closing */
    }
  }

  private safeUrl(wc: WebContents): string {
    return wc.isDestroyed() ? '' : wc.getURL()
  }

  private tab(tabId: number): Tab {
    const t = this.tabsById.get(tabId)
    if (!t || t.wc.isDestroyed()) throw new Error('That browser tab is closed.')
    return t
  }

  closeTab(tabId: number): void {
    const t = this.tabsById.get(tabId)
    if (!t) return
    this.tabsById.delete(tabId)
    clearTimeout(this.frameTimers.get(tabId))
    this.frameTimers.delete(tabId)
    if (!t.win.isDestroyed()) t.win.destroy()
    if (this.active.get(t.sessionId) === tabId) {
      const next = [...this.tabsById.values()].filter((x) => x.sessionId === t.sessionId).at(-1)
      if (next) this.active.set(t.sessionId, next.id)
      else this.active.delete(t.sessionId)
    }
    this.fire({ kind: 'tabs', sessionId: t.sessionId, tabId })
    this.kick(t.sessionId)
  }

  tabs(sessionId: number): WebTab[] {
    const act = this.active.get(sessionId)
    return [...this.tabsById.values()]
      .filter((t) => t.sessionId === sessionId)
      .map((t) => ({ id: t.id, url: this.safeUrl(t.wc), title: t.wc.isDestroyed() ? '' : t.wc.getTitle(), loading: t.loading, active: t.id === act, crashed: t.crashed || t.wc.isCrashed(), error: t.error }))
  }

  activate(tabId: number): void {
    const t = this.tab(tabId)
    this.active.set(t.sessionId, tabId)
    this.fire({ kind: 'tabs', sessionId: t.sessionId, tabId })
    this.kick(t.sessionId)
  }

  /** Send the shown tab's current frame right away (after switching tabs or starting to watch). */
  private kick(sessionId: number): void {
    const id = this.active.get(sessionId)
    const t = id ? this.tabsById.get(id) : undefined
    if (t) {
      t.wc.setFrameRate(this.watched(t) ? 20 : 8)
      void this.sendFrame(t)
    }
  }

  activeTab(sessionId: number): number | null {
    return this.active.get(sessionId) ?? null
  }

  sessionOf(tabId: number): number | null {
    return this.tabsById.get(tabId)?.sessionId ?? null
  }

  isLoading(tabId: number): boolean {
    return this.tabsById.get(tabId)?.loading ?? false
  }

  url(tabId: number): string {
    const t = this.tabsById.get(tabId)
    return t ? this.safeUrl(t.wc) : ''
  }

  title(tabId: number): string {
    const t = this.tabsById.get(tabId)
    return t && !t.wc.isDestroyed() ? t.wc.getTitle() : ''
  }

  private waitLoad(t: Tab, timeoutMs: number): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      let failed: string | null = null
      const fail = (_e: unknown, code: number, desc: string, _u: string, isMain: boolean) => {
        if (isMain && code !== -3) failed = `${desc} (${code})`
      }
      const cleanup = () => {
        clearTimeout(timer)
        t.wc.off('did-stop-loading', done)
        t.wc.off('did-fail-load', fail)
        t.wc.off('render-process-gone', gone)
      }
      const done = () => {
        cleanup()
        resolve(failed ? { ok: false, error: failed } : { ok: true })
      }
      const gone = () => {
        failed = 'the page crashed while loading'
        done()
      }
      const timer = setTimeout(() => {
        cleanup()
        // A slow page that is still loading is usable once its document exists; report it as slow.
        resolve({ ok: !failed, error: failed ?? `still loading after ${Math.round(timeoutMs / 1000)} s` })
      }, timeoutMs)
      t.wc.on('did-fail-load', fail)
      t.wc.on('did-stop-loading', done)
      t.wc.once('render-process-gone', gone)
    })
  }

  async load(tabId: number, url: string, timeoutMs = 30000): Promise<{ ok: boolean; error?: string }> {
    const t = this.tab(tabId)
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Only web pages (http and https) can be opened.' }
    t.crashed = false
    const wait = this.waitLoad(t, timeoutMs)
    t.wc.loadURL(url).catch(() => undefined) // the outcome is reported by the load events
    return wait
  }

  async history(tabId: number, op: 'back' | 'forward' | 'reload', timeoutMs = 20000): Promise<{ ok: boolean; error?: string }> {
    const t = this.tab(tabId)
    const nav = t.wc.navigationHistory
    if (op === 'back' && !nav.canGoBack()) return { ok: false, error: 'There is no earlier page in this tab.' }
    if (op === 'forward' && !nav.canGoForward()) return { ok: false, error: 'There is no later page in this tab.' }
    const wait = this.waitLoad(t, timeoutMs)
    if (op === 'back') nav.goBack()
    else if (op === 'forward') nav.goForward()
    else {
      t.crashed = false
      t.wc.reload()
    }
    return wait
  }

  async run<T = unknown>(tabId: number, js: string): Promise<T> {
    const t = this.tab(tabId)
    if (t.crashed) throw new Error('The page has crashed; reload it first.')
    const out = await t.wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(() => { const __r = (${js}); return JSON.stringify(__r === undefined ? null : __r) })()` }])
    return (typeof out === 'string' ? JSON.parse(out) : out) as T
  }

  private async cdp<T = unknown>(t: Tab, method: string, params: Record<string, unknown> = {}, timeoutMs = 10000): Promise<T> {
    if (!t.wc.debugger.isAttached()) t.wc.debugger.attach('1.3')
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([t.wc.debugger.sendCommand(method, params) as Promise<T>, new Promise<T>((_r, rej) => (timer = setTimeout(() => rej(new Error(`The page did not respond to ${method} within ${timeoutMs / 1000} s.`)), timeoutMs)))])
    } finally {
      clearTimeout(timer)
    }
  }

  async mouse(tabId: number, kind: 'move' | 'down' | 'up', x: number, y: number, clickCount = 1): Promise<void> {
    const t = this.tab(tabId)
    const type = kind === 'move' ? 'mouseMoved' : kind === 'down' ? 'mousePressed' : 'mouseReleased'
    await this.cdp(t, 'Input.dispatchMouseEvent', { type, x, y, button: kind === 'move' ? 'none' : 'left', buttons: kind === 'down' ? 1 : 0, clickCount: kind === 'move' ? 0 : clickCount })
  }

  async wheel(tabId: number, x: number, y: number, deltaY: number): Promise<void> {
    await this.cdp(this.tab(tabId), 'Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
  }

  async insertText(tabId: number, text: string): Promise<void> {
    await this.cdp(this.tab(tabId), 'Input.insertText', { text })
  }

  async key(tabId: number, key: keyof typeof KEYS, modifiers = 0): Promise<void> {
    const t = this.tab(tabId)
    const k = KEYS[key]
    await this.cdp(t, 'Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', key: key === 'Space' ? ' ' : key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, text: k.text, unmodifiedText: k.text, modifiers })
    await this.cdp(t, 'Input.dispatchKeyEvent', { type: 'keyUp', key: key === 'Space' ? ' ' : key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers })
  }

  /** The user's own input from the Live Browser, forwarded to the shown tab. */
  userInput(sessionId: number, e: UserInput): void {
    const id = this.active.get(sessionId)
    const t = id ? this.tabsById.get(id) : undefined
    if (!t || t.wc.isDestroyed()) return
    const mods = 'modifiers' in e ? (e.modifiers ?? []) : []
    if (e.kind === 'mouse') {
      t.wc.sendInputEvent({ type: e.type === 'down' ? 'mouseDown' : e.type === 'up' ? 'mouseUp' : 'mouseMove', x: Math.round(e.x), y: Math.round(e.y), button: e.button ?? 'left', clickCount: e.clickCount ?? 1 })
      if (e.type === 'down') t.wc.focus()
    } else if (e.kind === 'wheel') t.wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(e.x), y: Math.round(e.y), deltaX: -e.deltaX, deltaY: -e.deltaY, canScroll: true })
    else {
      t.wc.sendInputEvent({ type: e.type === 'down' ? 'keyDown' : 'keyUp', keyCode: e.keyCode, modifiers: mods })
      if (e.type === 'down' && e.text && e.text.length === 1 && !mods.some((m) => m === 'meta' || m === 'control')) t.wc.sendInputEvent({ type: 'char', keyCode: e.text, modifiers: mods })
    }
  }

  async screenshot(tabId: number, quality = 72): Promise<Buffer> {
    const r = await this.cdp<{ data: string }>(this.tab(tabId), 'Page.captureScreenshot', { format: 'jpeg', quality }, 15000)
    return Buffer.from(r.data, 'base64')
  }

  async regions(tabId: number): Promise<{ role: string; label: string }[]> {
    const t = this.tab(tabId)
    const LANDMARKS = new Set(['banner', 'navigation', 'main', 'search', 'complementary', 'contentinfo', 'form', 'region', 'dialog', 'alertdialog', 'toolbar', 'menubar', 'tablist'])
    try {
      await this.cdp(t, 'Accessibility.enable')
      const r = await this.cdp<{ nodes: { role?: { value?: string }; name?: { value?: string }; ignored?: boolean }[] }>(t, 'Accessibility.getFullAXTree', { depth: 12 })
      const out: { role: string; label: string }[] = []
      for (const n of r.nodes) {
        const role = String(n.role?.value ?? '')
        if (n.ignored || !LANDMARKS.has(role)) continue
        if (role === 'region' && !n.name?.value) continue
        out.push({ role, label: String(n.name?.value ?? '').slice(0, 80) })
        if (out.length >= 40) break
      }
      return out
    } catch {
      return []
    }
  }

  viewport(_tabId: number): { width: number; height: number } {
    return { width: VIEW_W, height: VIEW_H }
  }

  crash(tabId: number): void {
    this.tab(tabId).wc.forcefullyCrashRenderer()
  }

  // ---------------- watching ----------------

  /** Stream a session's shown tab to the workspace (bounds only signal that it is on screen). */
  display(sessionId: number | null, bounds: Rect | null): void {
    const next = sessionId !== null && bounds && bounds.width > 40 && bounds.height > 40 ? sessionId : null
    const prev = this.streaming
    this.streaming = next
    if (prev !== null && prev !== next) this.kick(prev)
    if (next !== null) this.kick(next)
  }

  displayed(): number | null {
    return this.streaming
  }

  popOut(sessionId: number, title: string): void {
    if (this.popouts.has(sessionId)) return
    this.popouts.add(sessionId)
    this.kick(sessionId)
    this.d.openPopout(sessionId, title, () => {
      this.popouts.delete(sessionId)
      this.kick(sessionId)
      this.fire({ kind: 'popout-closed', sessionId, tabId: this.active.get(sessionId) ?? 0 })
    })
  }

  poppedOut(sessionId: number): boolean {
    return this.popouts.has(sessionId)
  }

  async shutdown(): Promise<void> {
    for (const t of [...this.tabsById.values()]) this.closeTab(t.id)
  }
}
