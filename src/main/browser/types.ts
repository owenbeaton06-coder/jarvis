// The common browser-control interface. JARVIS's intelligence (tools, Agent Mode) talks only to
// this; each browser (Safari today; Chrome, Edge, Firefox later) implements it in a driver.
export interface BrowserTab {
  window: number
  index: number
  title: string
  url: string
  active: boolean
}

export interface PageElement {
  /** Stable for this page snapshot: pass it back to click/type/select. */
  ref: string
  tag: string
  type: string
  label: string
  href?: string
  name?: string
  value?: string
  options?: string[]
  inView: boolean
  disabled: boolean
  /** The form this control belongs to, if any. */
  form?: string
  /** Autocomplete/semantic hints used by the safety checks (password, cc-number, …). */
  autocomplete?: string
}

export interface PageSnapshot {
  url: string
  title: string
  ready: string
  scroll: { y: number; max: number }
  text: string
  elements: PageElement[]
  headings: string[]
}

export interface ActionResult {
  ok: boolean
  detail: string
}

export interface BrowserDriver {
  readonly id: 'safari' | 'chrome' | 'edge' | 'firefox'
  readonly name: string
  installed(): boolean
  running(): Promise<boolean>
  launch(): Promise<void>
  tabs(): Promise<BrowserTab[]>
  open(url: string, newTab: boolean): Promise<void>
  activateTab(window: number, index: number): Promise<void>
  closeTab(window: number, index: number): Promise<void>
  /** Runs a script in the active tab and returns its (string) result. Requires page scripting to be allowed. */
  evaluate(script: string): Promise<string>
  /** Same, in a specific (possibly background) tab: reading without switching. */
  evaluateIn(window: number, index: number, script: string): Promise<string>
  /** CGWindowID of the front window (for screenshots). */
  frontWindowId(): Promise<number | null>
}

/** Setup the user must complete; the message says exactly how. */
export class BrowserSetupError extends Error {
  constructor(
    message: string,
    readonly kind: 'automation-permission' | 'page-scripting' | 'screen-recording' | 'not-installed'
  ) {
    super(message)
  }
}
