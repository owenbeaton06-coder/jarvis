// Safari through macOS's supported automation: Apple Events (JXA via osascript) for windows, tabs
// and navigation, and Safari's own "Allow JavaScript from Apple Events" setting for reading and
// acting on pages. macOS asks the user once to let JARVIS control Safari; nothing is bypassed.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { BrowserSetupError, type BrowserDriver, type BrowserTab } from './types'

function jxa<T>(fn: string, arg: unknown = null, timeoutMs = 20000): Promise<T> {
  // The argument travels as a separate argv entry (JSON), never spliced into the script text.
  const script = `function run(argv) { const arg = JSON.parse(argv[0]); const Safari = Application('Safari'); return JSON.stringify((${fn})(Safari, arg)) }`
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, JSON.stringify(arg)], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(classify(String(stderr || err.message)))
      try {
        resolve(JSON.parse(stdout.trim() || 'null') as T)
      } catch {
        reject(new Error(`Safari returned something unexpected: ${stdout.slice(0, 200)}`))
      }
    })
  })
}

function classify(msg: string): Error {
  if (/-1743|not authori[sz]ed to send apple events/i.test(msg))
    return new BrowserSetupError('macOS has not allowed JARVIS to control Safari. Open System Settings → Privacy & Security → Automation, find JARVIS and switch on Safari. (macOS asks once; if you clicked “Don’t Allow”, it must be switched on there.)', 'automation-permission')
  if (/JavaScript from Apple Events|Allow JavaScript/i.test(msg))
    return new BrowserSetupError('Safari is blocking page scripting from JARVIS. In Safari choose Settings → Advanced and tick “Show features for web developers”, then Settings → Developer and tick “Allow JavaScript from Apple Events”. Until then JARVIS can open pages and tabs but cannot read or click inside them.', 'page-scripting')
  if (/-600|isn.t running|Application isn’t running/i.test(msg)) return new Error('Safari is not running.')
  return new Error(msg.replace(/^.*execution error:\s*/i, '').replace(/\s*\(-?\d+\)\s*$/, '').trim().slice(0, 300) || 'Safari automation failed.')
}

export class SafariDriver implements BrowserDriver {
  readonly id = 'safari' as const
  readonly name = 'Safari'

  installed(): boolean {
    return existsSync('/Applications/Safari.app') || existsSync('/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app')
  }

  running(): Promise<boolean> {
    return jxa<boolean>('(S) => S.running()')
  }

  async launch(): Promise<void> {
    await jxa('(S) => { S.activate(); if (S.windows.length === 0) S.Document().make(); return true }')
  }

  async tabs(): Promise<BrowserTab[]> {
    if (!(await this.running())) return []
    return jxa<BrowserTab[]>(`(S) => {
      const out = []
      S.windows().forEach((w, wi) => {
        let cur = -1
        try { cur = w.currentTab().index() } catch (e) {}
        try { w.tabs().forEach((t) => out.push({ window: wi + 1, index: t.index(), title: t.name() || '', url: t.url() || '', active: wi === 0 && t.index() === cur })) } catch (e) {}
      })
      return out
    }`)
  }

  async open(url: string, newTab: boolean): Promise<void> {
    await jxa(
      `(S, a) => {
        S.activate()
        if (S.windows.length === 0) { S.Document({ url: a.url }).make(); return true }
        const w = S.windows[0]
        if (a.newTab) { w.tabs.push(S.Tab({ url: a.url })); w.currentTab = w.tabs[w.tabs.length - 1] } else w.currentTab().url = a.url
        return true
      }`,
      { url, newTab }
    )
  }

  async activateTab(window: number, index: number): Promise<void> {
    await jxa('(S, a) => { const w = S.windows[a.w - 1]; w.currentTab = w.tabs[a.i - 1]; w.index = 1; S.activate(); return true }', { w: window, i: index })
  }

  async closeTab(window: number, index: number): Promise<void> {
    await jxa('(S, a) => { S.windows[a.w - 1].tabs[a.i - 1].close(); return true }', { w: window, i: index })
  }

  async evaluate(script: string): Promise<string> {
    const r = await jxa<string | null>('(S, a) => { if (S.windows.length === 0) throw new Error("No Safari window is open."); return S.doJavaScript(a.js, { in: S.windows[0].currentTab() }) }', { js: script }, 30000)
    return r ?? ''
  }

  async evaluateIn(window: number, index: number, script: string): Promise<string> {
    const r = await jxa<string | null>('(S, a) => S.doJavaScript(a.js, { in: S.windows[a.w - 1].tabs[a.i - 1] })', { js: script, w: window, i: index }, 30000)
    return r ?? ''
  }

  async frontWindowId(): Promise<number | null> {
    return jxa<number | null>('(S) => S.windows.length ? S.windows[0].id() : null')
  }
}
