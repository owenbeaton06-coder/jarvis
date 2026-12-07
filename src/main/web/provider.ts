// The browser-provider abstraction behind Web Intelligence. The operator (sessions, tasks, safety,
// timeline) talks only to this interface; the Electron/Chromium provider implements it today, and
// another engine (e.g. a Playwright-driven browser) could be added without touching the operator.
import type { WebTab } from '@shared/web/types'

export interface ProviderEvent {
  kind: 'loading' | 'loaded' | 'navigated' | 'failed' | 'crashed' | 'title' | 'user-input' | 'tabs' | 'popout-closed'
  sessionId: number
  tabId: number
  url?: string
  title?: string
  error?: string
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface PageProvider {
  readonly name: string
  available(): { ok: true } | { ok: false; why: string }
  openSession(sessionId: number): void
  /** Close every tab; `wipe` also clears the session's cookies and storage. */
  closeSession(sessionId: number, wipe?: boolean): Promise<void>
  hasSession(sessionId: number): boolean
  newTab(sessionId: number, url?: string): Promise<number>
  closeTab(tabId: number): void
  tabs(sessionId: number): WebTab[]
  activate(tabId: number): void
  activeTab(sessionId: number): number | null
  sessionOf(tabId: number): number | null
  /** Navigate and wait for the load to finish (or fail). */
  load(tabId: number, url: string, timeoutMs?: number): Promise<{ ok: boolean; error?: string }>
  history(tabId: number, op: 'back' | 'forward' | 'reload', timeoutMs?: number): Promise<{ ok: boolean; error?: string }>
  isLoading(tabId: number): boolean
  url(tabId: number): string
  title(tabId: number): string
  /** Run a script (in an isolated world: page scripts cannot see or tamper with it); returns its JSON result. */
  run<T = unknown>(tabId: number, js: string): Promise<T>
  mouse(tabId: number, kind: 'move' | 'down' | 'up', x: number, y: number, clickCount?: number): Promise<void>
  wheel(tabId: number, x: number, y: number, deltaY: number): Promise<void>
  insertText(tabId: number, text: string): Promise<void>
  key(tabId: number, key: 'Enter' | 'Tab' | 'Escape' | 'Backspace' | 'ArrowDown' | 'ArrowUp' | 'ArrowLeft' | 'ArrowRight' | 'PageDown' | 'PageUp' | 'Home' | 'End' | 'Space', modifiers?: number): Promise<void>
  screenshot(tabId: number, quality?: number): Promise<Buffer>
  /** Landmarks from the browser's accessibility tree. */
  regions(tabId: number): Promise<{ role: string; label: string }[]>
  viewport(tabId: number): { width: number; height: number }
  /** Show a session's active tab inside the JARVIS window at these bounds (null = hide it). */
  display(sessionId: number | null, bounds: Rect | null): void
  displayed(): number | null
  popOut(sessionId: number, title: string): void
  poppedOut(sessionId: number): boolean
  /** The user's own input from the Live Browser (forwarded to the shown tab). */
  userInput?(sessionId: number, e: import('@shared/web/types').UserInput): void
  /** Simulate a crash of a tab's page (reliability tests). */
  crash?(tabId: number): void
  onEvent(cb: (e: ProviderEvent) => void): void
  /** Decide where an incoming download is saved (a path) or cancel it (null). */
  setDownloadPolicy(fn: (sessionId: number, url: string, filename: string) => string | null): void
  shutdown(): Promise<void>
}
