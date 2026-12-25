import { app, BrowserWindow, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, protocol, session, shell, Tray } from 'electron'
import { existsSync } from 'node:fs'
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { join } from 'node:path'
import { RPC_METHODS, TEST_ONLY_RPC, type RpcMethod } from '@shared/api'
import type { MainEvent } from '@shared/types'
import { JarvisApp, resolvePaths } from './app'
import { Companion } from './desktop/companion'

app.setName('JARVIS')
// Node gives each address only 250 ms to connect, so on slow Wi-Fi every request failed as "unreachable".
setDefaultAutoSelectFamilyAttemptTimeout(3000)
// Test/isolation hook: run against a separate data directory (used by the e2e suite).
if (process.env.JARVIS_USER_DATA) app.setPath('userData', process.env.JARVIS_USER_DATA)
// ARCHIVE CENTRE media (thumbnails, photos, streamed video). Registered before ready; served only
// for archive items by id (no file paths in URLs).
protocol.registerSchemesAsPrivileged([{ scheme: 'jarvis-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
let jarvis: JarvisApp | null = null
/** Hidden check windows (dev hooks) allowed to call RPCs while they exist. */
const checkWindows = new Set<Electron.WebContents>()
let win: BrowserWindow | null = null
let tray: Tray | null = null
let companion: Companion | null = null
let quitting = false

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL

function createWindow(): BrowserWindow {
  if (process.env.JARVIS_HIDDEN_WINDOW === '1') app.dock?.hide()
  const w = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    // Created transparent so Transparent Mode can show the desktop for real; Standard paints an
    // opaque background (window colour + CSS), so it looks exactly as before.
    transparent: process.platform === 'darwin',
    backgroundColor: '#020509',
    visualEffectState: 'active',
    hasShadow: true,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    title: 'J.A.R.V.I.S.',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false // keep the wake-word audio pipeline running when unfocused
    }
  })
  // JARVIS_HIDDEN_WINDOW=1 (isolated test profiles only): never put a window on the user's screen.
  w.once('ready-to-show', () => process.env.JARVIS_HIDDEN_WINDOW !== '1' && w.show())
  guard(w)
  jarvis?.applyWindowMaterial(w)
  w.on('close', (e) => {
    // Closing the window hides JARVIS to the menu bar; Quit from the tray or ⌘Q exits.
    if (!quitting && process.platform === 'darwin') {
      e.preventDefault()
      w.hide()
    }
  })
  loadRenderer(w)
  return w
}

/** External links open in the user's browser; JARVIS windows never navigate away. */
function guard(w: BrowserWindow): void {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e, url) => {
    const allowed = isDev ? url.startsWith(process.env.ELECTRON_RENDERER_URL!) : url.startsWith('file://')
    if (!allowed) {
      e.preventDefault()
      if (/^https?:/.test(url)) void shell.openExternal(url)
    }
  })
}

/** The same renderer for every window; the hash picks the surface (#orb, #command, or the app). */
function loadRenderer(w: BrowserWindow, hash = ''): void {
  if (isDev) void w.loadURL(process.env.ELECTRON_RENDERER_URL! + (hash ? `#${hash}` : ''))
  else void w.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

function showWindow(): void {
  if (!win || win.isDestroyed()) {
    win = createWindow()
    jarvis?.attach(win)
  }
  if (process.env.JARVIS_HIDDEN_WINDOW === '1') return
  win.show()
  win.focus()
}

/** Summon JARVIS and start listening (global hotkey / tray). Starts the microphone if needed. */
function talk(show = true): void {
  if (show) {
    showWindow()
    win?.webContents.send('event', { type: 'focus-input' })
  }
  const j = jarvis
  if (!j || j.locked || process.env.JARVIS_NO_MIC) return
  j.startVoice()
    .then(() => j.pushToTalk(true))
    .catch(() => undefined) // status/error is surfaced in the UI via voice-status
}

function createTray(): void {
  const iconPath = join(app.isPackaged ? process.resourcesPath : join(__dirname, '..', '..', 'resources'), 'trayTemplate.png')
  let img = existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()
  // Menu-bar status items are 18 pt; never let an oversized asset make the icon huge.
  if (!img.isEmpty() && img.getSize().height > 18) img = img.resize({ height: 18, quality: 'best' })
  img.setTemplateImage(true)
  tray = new Tray(img)
  if (img.isEmpty()) tray.setTitle('J')
  tray.setToolTip('J.A.R.V.I.S.')
  const menu = Menu.buildFromTemplate([
    { label: 'Show JARVIS', click: showWindow },
    { label: 'Talk (push-to-talk)', click: () => talk() },
    { label: 'Show / Hide Companion', click: () => companion?.toggle() },
    { type: 'separator' },
    { label: 'Quit JARVIS', click: () => ((quitting = true), app.quit()) }
  ])
  tray.setContextMenu(menu)
  tray.on('click', showWindow)
}

function lockDownSession(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'))
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'media')
  if (!isDev) {
    ses.webRequest.onHeadersReceived((details, cb) =>
      cb({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': ["default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: jarvis-media:; font-src 'self' data:; media-src 'self' blob: data: jarvis-media:; connect-src 'self' blob: data:; worker-src 'self' blob:"]
        }
      })
    )
  }
}

/** Startup/stall trace (JARVIS_TRACE=<file>), written synchronously so it survives crashes. */
function trace(msg: string): void {
  const f = process.env.JARVIS_TRACE
  if (f) require('node:fs').appendFileSync(f, `${new Date().toISOString()} ${msg}\n`)
  else if (/blocked/.test(msg)) console.warn(`[jarvis] ${msg}`)
}

// Main-thread stalls make the window and second launches unresponsive (macOS may then treat JARVIS
// as hung); log any stall over 1 s so its cause can be found.
{
  let last = Date.now()
  setInterval(() => {
    const now = Date.now()
    const lag = now - last - 500
    if (lag > 1000) trace(`main thread blocked for ${lag} ms (ended at ${process.uptime().toFixed(1)} s)`)
    last = now
  }, 500).unref()
}

const single = app.requestSingleInstanceLock()
if (!single) app.quit()
app.on('second-instance', (_e, argv) => {
  // `JARVIS --diagnose` while JARVIS is running: audit the providers inside the running app.
  // `--ask=<question>` (single argument: Chromium may reorder separate switch values).
  const ask = argv.find((a) => a.startsWith('--ask='))?.slice('--ask='.length).trim()
  // `--ask-extract=<question>`: same, then runs memory extraction on the turn and reports what was learned.
  const askExtract = argv.find((a) => a.startsWith('--ask-extract='))?.slice('--ask-extract='.length).trim()
  // `--learn=<text|path|URL>`: something shared through Claude Code becomes JARVIS's knowledge (learn.json).
  const learn = argv.find((a) => a.startsWith('--learn='))?.slice('--learn='.length).trim()
  if (learn) {
    void jarvis?.learnToFile(learn).then((f) => console.log(`[jarvis] learn result written to ${f}`))
    return
  }
  // `--trade=<JSON>`: a trade the user made and shared through Claude Code, recorded like in TickR (trade.json).
  const trade = argv.find((a) => a.startsWith('--trade='))?.slice('--trade='.length).trim()
  if (trade) {
    void jarvis?.tradeToFile(trade).then((f) => console.log(`[jarvis] trade result written to ${f}`))
    return
  }
  // `--watch=<URL or path>[|question]`: watch a video in the running app (watch.json).
  const watch = argv.find((a) => a.startsWith('--watch='))?.slice('--watch='.length).trim()
  if (watch) {
    void jarvis?.watchToFile(watch).then((f) => console.log(`[jarvis] watch result written to ${f}`))
    return
  }
  if (ask || askExtract) {
    void jarvis?.askToFile((ask || askExtract)!, { extract: !!askExtract }).then((f) => console.log(`[jarvis] ask result written to ${f}`))
    return
  }
  // `--calendar-access` / `--calendar-check`: ask the running JARVIS (launched normally, so macOS
  // attributes the request to JARVIS) to request or verify Apple Calendar access; result in calendar-access.json.
  const browserTest = argv.find((a) => a.startsWith('--browser-selftest='))?.slice('--browser-selftest='.length)
  if (browserTest) {
    const j = jarvis
    if (j) void j.browserSelfTest(browserTest).then((r) => j.writeResult('browser-selftest.json', r))
    return
  }
  // Read-only check of system control inside the app (so macOS answers for JARVIS, not a terminal).
  if (argv.includes('--system-check')) {
    const j = jarvis
    if (j)
      void (async () => {
        const [overview, permissions] = await Promise.all([j.mac.overview(), j.permissions.list()])
        const ax = permissions.find((p) => p.id === 'accessibility')?.status === 'granted' ? await j.mac.inspect({ app: 'Finder', max: 25 }).then((t) => ({ app: t.app, windows: t.windows, elements: t.elements.length, sample: t.elements.slice(0, 5) }), (e: Error) => ({ error: e.message })) : 'accessibility not granted'
        j.writeResult('system-check.json', { overview, permissions, ax })
      })().catch((e) => j.writeResult('system-check.json', { error: String(e) }))
    return
  }
  // Read-only: what removing a calendar would mean (eligibility, account, upcoming events).
  const calInfo = argv.find((a) => a.startsWith('--calendar-info='))?.slice('--calendar-info='.length)
  if (calInfo) {
    const j = jarvis
    if (j) void j.native.calendarInfo(calInfo).then((r) => j.writeResult('calendar-info.json', r), (e) => j.writeResult('calendar-info.json', { error: String(e instanceof Error ? e.message : e) }))
    return
  }
  if (argv.includes('--batch-delete-selftest')) {
    const j = jarvis
    if (j) void j.batchDeleteSelfTest().then((r) => j.writeResult('batch-delete-selftest.json', r), (e) => j.writeResult('batch-delete-selftest.json', { error: String(e) }))
    return
  }
  // `--jobs-retry=<id prefix>`: the Task Center's Retry / Run now, from the command line.
  const retry = argv.find((a) => a.startsWith('--jobs-retry='))?.slice('--jobs-retry='.length)
  if (retry) {
    const j = jarvis
    if (j) {
      const job = j.repos.jobs.list({ limit: 500 }).find((x) => x.id.startsWith(retry))
      try {
        if (!job) throw new Error('no such job')
        if (job.status === 'running' && !j.jobs.isRunning(job.id)) j.repos.jobs.update(job.id, { status: 'failed', leaseOwner: null, leaseUntil: null, lastError: 'Interrupted by a restart' }, new Date().toISOString())
        // A retry from the command line starts over in a fresh conversation.
        const { conversationId: _old, ...payload } = job.payload
        j.repos.jobs.update(job.id, { payload }, new Date().toISOString())
        j.writeResult('jobs-retry.json', { job: j.jobs.runNow(job.id) })
      } catch (e) {
        j.writeResult('jobs-retry.json', { error: String(e) })
      }
    }
    return
  }
  // The memory conflict judge on fixed examples with the configured provider (stores nothing).
  if (argv.includes('--memory-judge-check')) {
    const j = jarvis
    if (j)
      void (async () => {
        const { makeJudge } = await import('./memory/judge')
        const judge = makeJudge(() => j.provider())
        const pairs: [string, string, string][] = [
          ['User’s dentist appointment is on March 3.', 'User’s dentist appointment moved to March 10.', 'update'],
          ['User is vegetarian.', 'User enjoys eating steak.', 'conflict'],
          ['User’s favourite colour is blue.', 'User’s car is blue.', 'unrelated'],
          ['User’s favourite colour is blue.', 'Blue is the colour the user likes best.', 'same']
        ]
        const results = []
        for (const [a, b, expected] of pairs) {
          try {
            results.push({ a, b, expected, got: await judge(a, b) })
          } catch (e) {
            results.push({ a, b, expected, error: String(e) })
          }
        }
        j.writeResult('memory-judge-check.json', { results })
      })()
    return
  }
  // `--open=finance` / `--open=system`: bring the main window forward on that section (used to check the UI).
  // `--ui-check`: bring the main window forward and snapshot it (its own contents only; no screen
  // recording) on the home screen, Branches, Finance and each Transparent Mode level, then restore the
  // user's transparency setting. PNGs go to <data>/checks/ui-*.png.
  if (argv.includes('--monitor-check')) {
    const j = jarvis
    if (j) void j.monitor.detail().then((detail) => j.writeResult('monitor-check.json', { detail, history: j.monitor.samples(10 * 60_000) }))
    return
  }
  // `--universe-check=<query>`: open the Memory Universe, run a search, report what is on screen.
  const uqRaw = argv.find((a) => a.startsWith('--universe-check='))?.slice('--universe-check='.length)
  const uq = uqRaw === '*' ? '' : uqRaw
  if (uq !== undefined) {
    void (async () => {
      const j = jarvis
      if (!j) return
      const { mkdirSync, writeFileSync } = await import('node:fs')
      const dir = join(j.paths.dataDir, 'checks')
      mkdirSync(dir, { recursive: true })
      showWindow()
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
      j.emit({ type: 'navigate', target: 'memory-universe', tab: uq || undefined })
      await wait(4000)
      const w = win!
      writeFileSync(join(dir, 'universe.png'), (await w.webContents.capturePage()).toPNG())
      const dom = await w.webContents.executeJavaScript(
        `(() => ({ open: !!document.querySelector('[aria-label="Memory Universe"]'), canvas: !!document.querySelector('.memory-universe canvas'), header: document.querySelector('.memory-universe header')?.innerText.replace(/\\s+/g, ' ').slice(0, 300), found: Array.from(document.querySelectorAll('.memory-universe button')).map((b) => b.innerText).find((t) => /found/.test(t)) ?? null, detail: document.querySelector('.memory-universe aside h3')?.innerText ?? null }))()`
      )
      const data = (await j.handlers()['memory.universe']()) as import('@shared/memoryUniverse').UniverseData
      const search = uq ? ((await j.handlers()['memory.search'](uq)) as { id: number; content: string }[]).slice(0, 5).map((m) => ({ id: m.id, inGraph: data.nodes.some((n) => n.id === `memory:${m.id}`) })) : []
      j.writeResult('universe-check.json', { dom, nodes: data.nodes.length, edges: data.edges.length, byKind: data.edges.reduce<Record<string, number>>((a, e) => ((a[e.kind] = (a[e.kind] ?? 0) + 1), a), {}), stats: data.stats, search })
    })()
    return
  }
  // `--snap`: home screen snapshot of the JARVIS window only (checks/snap.png).
  // `--dom-check=<css selector>`: report whether an element is on screen in the main window (for UI checks).
  const domSel = argv.find((a) => a.startsWith('--dom-check='))?.slice('--dom-check='.length)
  if (domSel && win && !win.isDestroyed()) {
    void win.webContents
      .executeJavaScript(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(domSel)})]; return els.map((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { text: e.innerText.slice(0, 80), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), visible: cs.visibility !== 'hidden' && cs.display !== 'none' && r.width > 0 } }) })()`)
      .then((r) => jarvis?.writeResult('dom-check.json', { selector: domSel, found: r, width: win!.getContentSize()[0] }))
    return
  }
  // `--core-preview`: render the holographic core alone, per state, in a hidden window and save
  // checks/core-<state>.png (does not touch the main window the user is looking at).
  if (argv.includes('--core-preview')) {
    void (async () => {
      const { mkdirSync, writeFileSync } = await import('node:fs')
      const dir = join(jarvis!.paths.dataDir, 'checks')
      mkdirSync(dir, { recursive: true })
      for (const st of ['idle', 'listening', 'processing', 'executing', 'speaking']) {
        const w = new BrowserWindow({ show: false, width: 900, height: 640, paintWhenInitiallyHidden: true, backgroundColor: '#03070c', webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } })
        loadRenderer(w, `core-preview/${st}`)
        await new Promise((r) => setTimeout(r, 3500))
        writeFileSync(join(dir, `core-${st}.png`), (await w.webContents.capturePage()).toPNG())
        w.destroy()
      }
      jarvis?.writeResult('core-preview.json', { ok: true })
    })()
    return
  }
  // `--rpc-script=<file.json>`: run a list of [method, ...args] RPC calls in the running JARVIS and write
  // the results to rpc-script.json (dev checks against an isolated profile).
  const rpcScript = argv.find((a) => a.startsWith('--rpc-script='))?.slice('--rpc-script='.length)
  if (rpcScript && jarvis) {
    const j = jarvis
    void (async () => {
      const { readFileSync } = await import('node:fs')
      const steps = JSON.parse(readFileSync(rpcScript, 'utf8')) as [string, ...unknown[]][]
      const h = j.handlers() as Record<string, (...a: unknown[]) => unknown>
      const out: unknown[] = []
      for (const [m, ...args] of steps) {
        try {
          // "$n.path" in an argument refers to an earlier result (e.g. "$0.id").
          const resolved = JSON.parse(JSON.stringify(args).replace(/"\$(\d+)((?:\.\w+)*)"/g, (_s, i, path) => JSON.stringify(path.split('.').filter(Boolean).reduce((o: Record<string, unknown>, k: string) => o?.[k] as Record<string, unknown>, out[Number(i)] as Record<string, unknown>))))
          out.push(await h[m](...resolved))
        } catch (e) {
          out.push({ error: e instanceof Error ? e.message : String(e) })
        }
      }
      j.writeResult('rpc-script.json', { results: out })
    })()
    return
  }
  // `--studio-preview=<section>[/<projectId>]`: the Video Creation Centre in a hidden window → checks/studio.png.
  const docArg = argv.find((a) => a === '--documents-preview' || a.startsWith('--documents-preview='))
  const perfArg = argv.find((a) => a === '--performance-preview' || a.startsWith('--performance-preview='))
  const chessArg = argv.find((a) => a === '--chess-preview' || a.startsWith('--chess-preview='))
  const sciArg = argv.find((a) => a === '--science-preview' || a.startsWith('--science-preview='))
  const looksArg = argv.find((a) => a === '--looks-preview' || a.startsWith('--looks-preview='))
  const webArg = argv.find((a) => a === '--web-preview' || a.startsWith('--web-preview='))
  const toolsArg = argv.find((a) => a === '--tools-preview' || a.startsWith('--tools-preview='))
  const intelArg = argv.find((a) => a.startsWith('--intel-preview='))
  const stArg = intelArg ? `__intel/${intelArg.split('=').slice(1).join('=')}` : looksArg ? `__looks/${encodeURIComponent(looksArg.split('=').slice(1).join('=') || 'dashboard')}` : webArg ? `__web/${encodeURIComponent(webArg.split('=').slice(1).join('=') || 'operator')}` : toolsArg ? `__tools/${encodeURIComponent(toolsArg.split('=').slice(1).join('=') || '')}` : sciArg ? `__sci/${encodeURIComponent(sciArg.split('=').slice(1).join('=') || 'overview')}` : chessArg ? `__chess/${encodeURIComponent(chessArg.split('=').slice(1).join('=') || 'overview')}` : perfArg ? `__perf/${perfArg.split('=')[1] ?? ''}` : docArg ? `__docs/${docArg.split('=')[1] ?? ''}` : argv.find((a) => a.startsWith('--studio-preview='))?.slice('--studio-preview='.length)
  if (stArg) {
    void (async () => {
      const { mkdirSync, writeFileSync } = await import('node:fs')
      const dir = join(jarvis!.paths.dataDir, 'checks')
      mkdirSync(dir, { recursive: true })
      const w = new BrowserWindow({ show: false, width: 1600, height: 960, paintWhenInitiallyHidden: true, backgroundColor: '#03070c', webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } })
      checkWindows.add(w.webContents)
      jarvis?.frameSinks.add(w.webContents)
      const consoleErrors: string[] = []
      w.webContents.on('console-message', (e) => {
        if (e.level === 'error') consoleErrors.push(`${e.message.slice(0, 400)} @ ${String(e.sourceId).split('/').pop()}:${e.lineNumber}`)
      })
      loadRenderer(w, stArg.startsWith('__intel/') ? `intel-preview/${stArg.slice(8)}` : stArg.startsWith('__looks/') ? `looks-preview/${stArg.slice(8)}` : stArg.startsWith('__web/') ? `web-preview/${stArg.slice(6)}` : stArg.startsWith('__tools/') ? `tools-preview/${stArg.slice(8)}` : stArg.startsWith('__sci/') ? `science-preview/${stArg.slice(6)}` : stArg.startsWith('__chess/') ? `chess-preview/${stArg.slice(8)}` : stArg.startsWith('__perf/') ? `performance-preview/${stArg.slice(7)}` : stArg.startsWith('__docs/') ? `documents-preview/${stArg.slice(7)}` : `studio-preview/${stArg}`)
      await new Promise((r) => setTimeout(r, Number(process.env.JARVIS_PREVIEW_WAIT_MS) || 6000))
      writeFileSync(join(dir, 'studio.png'), (await w.webContents.capturePage()).toPNG())
      const text = await w.webContents.executeJavaScript(`document.body.innerText.slice(0, ${Number(process.env.JARVIS_PREVIEW_TEXT) || 800})`)
      const selfTest = await w.webContents.executeJavaScript('window.__selfTest ? window.__selfTest().catch((e) => ({ error: String(e) })) : null').catch((e) => ({ error: String(e) }))
      jarvis?.writeResult('studio-preview.json', { ok: true, text, consoleErrors, selfTest })
      checkWindows.delete(w.webContents)
      w.destroy()
    })()
    return
  }
  // `--archive-import=<path>|<path>…`: import files into the running JARVIS's Archive (dev checks).
  const arcImport = argv.find((a) => a.startsWith('--archive-import='))?.slice('--archive-import='.length)
  if (arcImport && jarvis) {
    const j = jarvis
    void j.archive.importPaths(arcImport.split('|').filter(Boolean)).then(async (r) => {
      await j.archive.idle()
      j.writeResult('archive-import.json', { result: r, stats: j.archive.stats() })
    })
    return
  }
  // `--archive-preview[=<id>|q:<search>]`: ARCHIVE CENTRE in a hidden window → checks/archive.png.
  const arcArg = argv.find((a) => a === '--archive-preview' || a.startsWith('--archive-preview='))
  if (arcArg) {
    void (async () => {
      const { mkdirSync, writeFileSync } = await import('node:fs')
      const dir = join(jarvis!.paths.dataDir, 'checks')
      mkdirSync(dir, { recursive: true })
      const w = new BrowserWindow({ show: false, width: 1400, height: 880, paintWhenInitiallyHidden: true, backgroundColor: '#03070c', webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } })
      checkWindows.add(w.webContents)
      loadRenderer(w, `archive-preview/${encodeURIComponent(arcArg.split('=')[1] ?? '')}`)
      await new Promise((r) => setTimeout(r, 5000))
      writeFileSync(join(dir, 'archive.png'), (await w.webContents.capturePage()).toPNG())
      const errors = await w.webContents.executeJavaScript('document.body.innerText.slice(0, 600)')
      // If a video is open: prove it streams, plays and seeks (range requests), not just that it renders.
      const playback = await w.webContents.executeJavaScript(`(async () => { const v = document.querySelector('video'); if (!v) return null; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); v.muted = true; try { await v.play() } catch (e) { return { error: String(e) } } await wait(1500); const t1 = v.currentTime; v.currentTime = 45; await wait(1500); return { playedTo: t1, afterSeek: v.currentTime, width: v.videoWidth, height: v.videoHeight, error: v.error && v.error.message } })()`)
      jarvis?.writeResult('archive-preview.json', { ok: true, text: errors, playback })
      checkWindows.delete(w.webContents)
      w.destroy()
    })()
    return
  }
  const snapArg = argv.find((a) => a === '--snap' || a.startsWith('--snap='))
  if (snapArg) {
    void (async () => {
      const j = jarvis
      if (!j) return
      showWindow()
      const target = (snapArg.split('=')[1] || 'home') as Extract<MainEvent, { type: 'navigate' }>['target']
      j.emit({ type: 'navigate', target: 'home' })
      if (target !== 'home') {
        await new Promise((r) => setTimeout(r, 300))
        j.emit({ type: 'navigate', target })
      }
      await new Promise((r) => setTimeout(r, 3500))
      const { mkdirSync, writeFileSync } = await import('node:fs')
      const dir = join(j.paths.dataDir, 'checks')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'snap.png'), (await win!.webContents.capturePage()).toPNG())
    })()
    return
  }
  if (argv.includes('--ui-check')) {
    void uiCheck()
    return
  }
  if (argv.includes('--jobs-check')) {
    const j = jarvis
    if (j) j.writeResult('jobs-check.json', { status: j.jobs.status(), jobs: j.repos.jobs.list({ limit: 50 }), timeline: j.repos.jobs.timeline(40) })
    return
  }
  if (argv.includes('--visual-check')) {
    const j = jarvis
    if (j) void visualCheck().then((r) => j.writeResult('visual-check.json', r), (e) => j.writeResult('visual-check.json', { error: String(e) }))
    return
  }
  if (argv.includes('--companion-check')) {
    const j = jarvis
    if (j) void companionCheck().then((r) => j.writeResult('companion-check.json', r), (e) => j.writeResult('companion-check.json', { error: String(e) }))
    return
  }
  if (argv.includes('--vision-check')) {
    const j = jarvis
    if (j) void j.vision.resolve().then((r) => j.writeResult('vision-check.json', { permission: j.cameraPermission(), ...r }), (e) => j.writeResult('vision-check.json', { error: String(e) }))
    return
  }
  if (argv.includes('--models')) {
    const j = jarvis
    if (j) void j.providers.listModels().then((models) => j.writeResult('models.json', { provider: j.settings.provider, models }), (e) => j.writeResult('models.json', { error: String(e) }))
    return
  }
  if (argv.includes('--calendar-selftest')) {
    const j = jarvis
    if (j) void j.calendarSelfTest().then((r) => j.writeResult('calendar-selftest.json', r))
    return
  }
  if (argv.includes('--calendar-access') || argv.includes('--calendar-check')) {
    const j = jarvis
    if (j) void (argv.includes('--calendar-access') ? j.requestMacAccess() : j.integrationStatus()).then((r) => j.writeResult('calendar-access.json', r))
    return
  }
  if (argv.includes('--diagnose')) {
    void jarvis?.diagnoseToFile().then((f) => console.log(`[jarvis] diagnostics written to ${f}`))
    return
  }
  showWindow()
})

// Isolated test profiles only: a synthetic camera (test pattern) instead of the real one.
if (process.env.JARVIS_FAKE_CAMERA === '1' && process.env.JARVIS_USER_DATA) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
}
app.whenReady().then(async () => {
  if (process.env.JARVIS_SELFTEST) return selfTest()
  lockDownSession()
  const tApp = Date.now()
  trace(`ready at ${process.uptime().toFixed(1)} s`)
  jarvis = new JarvisApp(resolvePaths())
  protocol.handle('jarvis-media', (req) => (!jarvis ? new Response('Not ready', { status: 503 }) : new URL(req.url).host === 'hockey' ? jarvis.hockey.assets.serve(req) : new URL(req.url).host === 'sonic' ? jarvis.sonic.serve(req) : jarvis.archive.serve(req)))
  trace(`core constructed in ${Date.now() - tApp} ms`)
  const handlers = jarvis.handlers() as Record<RpcMethod, (...a: unknown[]) => unknown>
  jarvis.answered = new Set(Object.keys(handlers).filter((k) => typeof handlers[k as RpcMethod] === 'function'))
  const allowed = new Set<string>(RPC_METHODS)
  // Test-only methods exist only in isolated test profiles; a normal JARVIS refuses them outright.
  if (!process.env.JARVIS_USER_DATA) for (const m of TEST_ONLY_RPC) allowed.delete(m)
  const trusted = (sender: Electron.WebContents) => (companion?.windows.some((w) => w.webContents === sender) ?? false) || checkWindows.has(sender) || (!!win && sender === win.webContents)
  // A file the user dropped or picked (the preload derives its path from the real File object).
  ipcMain.on('grant-file', (event, path: unknown) => {
    event.returnValue = trusted(event.sender) && !jarvis?.locked ? !!jarvis?.grantDropped(path) : false
  })
  ipcMain.handle('rpc', async (event, method: string, args: unknown[]) => {
    if (!trusted(event.sender)) throw new Error('Unauthorized sender')
    if (!allowed.has(method)) throw new Error(`Unknown method ${method}`)
    const a = Array.isArray(args) ? args : []
    // Signed out: only signing in works (enforced here, not just hidden behind the login screen).
    if (jarvis!.locked && !jarvis!.allowedWhileLocked(method, a)) throw new Error('Sign in to your JARVIS account to use JARVIS.')
    // Timed for App Health: the method's name, how long it took and any error text. Never what was sent.
    const t = performance.now()
    try {
      const r = await handlers[method as RpcMethod](...a)
      jarvis!.operations.health.meter(method, performance.now() - t, null)
      return r
    } catch (e) {
      jarvis!.operations.health.meter(method, performance.now() - t, (e as Error)?.message ?? String(e))
      throw e
    }
  })

  win = createWindow()
  jarvis.attach(win)
  // Pop-out windows (e.g. the Live Browser in its own window) load a renderer route.
  jarvis.openRoute = (route, o) => {
    const w = new BrowserWindow({ width: o.width, height: o.height, title: o.title, show: process.env.JARVIS_HIDDEN_WINDOW !== '1', backgroundColor: '#03070c', webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } })
    guard(w)
    loadRenderer(w, route)
    return w
  }
  // The camera never stays on out of sight.
  win.on('hide', () => jarvis?.stopCamera('JARVIS was hidden'))
  win.on('minimize', () => jarvis?.stopCamera('JARVIS was minimized'))
  powerMonitor.on('suspend', () => jarvis?.stopCamera('Your Mac went to sleep'))
  powerMonitor.on('lock-screen', () => jarvis?.stopCamera('The screen was locked'))
  createTray()
  jarvis.registerHotkey(() => talk())
  jarvis.showMain = showWindow
  const j0 = jarvis
  companion = new Companion({
    settings: () => j0.settings,
    update: (patch) => {
      j0.repos.settings.update(patch)
      j0.emit({ type: 'data-changed', entity: 'settings' })
    },
    preload: join(__dirname, '../preload/index.cjs'),
    load: loadRenderer,
    awareness: j0.awareness,
    locked: () => j0.locked,
    onState: (state) => j0.emit({ type: 'companion-state', state }),
    log: j0.log,
    useVibrancy: () => j0.useVibrancy(),
    secureWindow: guard,
    // From the companion: listen without bringing the main window forward (it keeps running hidden).
    talk: () => talk(false),
    openMain: showWindow,
    openAppearance: () => {
      showWindow()
      j0.emit({ type: 'navigate', target: 'settings:appearance' })
    }
  })
  jarvis.companion = companion
  companion.start()
  jarvis.awareness.sync()
  // macOS "Reduce transparency" changes take effect live.
  nativeTheme.on('updated', () => {
    j0.applyWindowMaterial()
    companion?.refreshMaterial()
    j0.emit({ type: 'data-changed', entity: 'settings' })
  })
  jarvis.applyLoginItem()
  // Verify the AI provider with a real (token-free) request at startup, then keep the status honest.
  void jarvis.providers.refresh()
  if (!jarvis.locked) {
    jarvis.notifier.start()
    jarvis.monitor.start()
    jarvis.operations.start()
    jarvis.centre.start()
    // System Intelligence's light tracker (skipped in isolated test profiles unless asked for).
    if (!process.env.JARVIS_USER_DATA || process.env.JARVIS_TEST_SYSINTEL) jarvis.startMonitoring()
  }
  if (process.argv.includes('--diagnose')) void jarvis.diagnoseToFile().then((f) => console.log(`[jarvis] diagnostics written to ${f}`))
  setInterval(() => {
    const st = jarvis?.providers.status()
    if (st && (st.state === 'offline' || (st.state === 'error' && st.fix === 'retry'))) void jarvis?.providers.verify(false)
  }, 60_000)
  app.on('activate', showWindow)
})

app.on('before-quit', (e) => {
  quitting = true
  if (jarvis) {
    e.preventDefault()
    const j = jarvis
    jarvis = null
    void j.shutdown().finally(() => app.exit(0))
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/**
 * Headless check that the on-device voice stack and native helper work inside this build:
 * synthesizes "Hey JARVIS, what's on my schedule today?" with macOS speech, runs it through
 * wake word -> Whisper, and prints a JSON report.  Usage: JARVIS_SELFTEST=1 <app binary>
 */
async function selfTest(): Promise<void> {
  const { WakeWordDetector } = await import('./voice/wakeWord')
  const { LocalWhisper, Vad } = await import('./voice/stt')
  const { MacSay } = await import('./voice/tts')
  const { NativeBridge } = await import('./integrations/native')
  const paths = resolvePaths()
  const report: Record<string, unknown> = { packaged: app.isPackaged }
  try {
    const clip = await new MacSay('Samantha', 175).synthesize('Hey Jarvis, what is on my schedule today?')
    // resample 22.05 kHz -> 16 kHz (linear) for the pipeline
    const src = new Int16Array(clip.audio.buffer, clip.audio.byteOffset + 44, (clip.audio.length - 44) >> 1)
    const n = Math.floor((src.length * 16000) / 22050)
    const pcm = new Int16Array(n + 32000)
    for (let i = 0; i < n; i++) pcm[16000 + i] = src[Math.min(src.length - 1, Math.round((i * 22050) / 16000))]
    const wake = await WakeWordDetector.create(paths.models)
    let best = 0
    for (let i = 0; i < pcm.length; i += 1280) best = Math.max(best, await wake.process(pcm.subarray(i, i + 1280)))
    report.wakeScore = Number(best.toFixed(3))
    const vad = await Vad.create(paths.models)
    report.vadSpeechHops = (await vad.push(pcm)).filter((p) => p > 0.5).length
    await vad.release()
    const stt = await LocalWhisper.create(paths.models, 'small.en')
    const t0 = Date.now()
    report.transcript = await stt.transcribe(pcm)
    report.sttMs = Date.now() - t0
    await stt.release()
    report.native = await new NativeBridge(paths.nativeBin).access()
    report.ok = best > 0.5 && /schedule/i.test(String(report.transcript))
  } catch (e) {
    report.ok = false
    report.error = e instanceof Error ? e.stack : String(e)
  }
  process.stdout.write(`SELFTEST ${JSON.stringify(report)}\n`)
  app.exit(report.ok ? 0 : 1)
}

/** Exercises the companion inside the running app and records what macOS reports, plus snapshots of
 *  the orb and command center (their own web contents only; no screen capture). */
async function companionCheck(): Promise<Record<string, unknown>> {
  const c = companion
  const j = jarvis
  if (!c || !j) return { error: 'companion not running' }
  const { screen } = await import('electron')
  const { snap, companionSize } = await import('./desktop/logic')
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const out: Record<string, unknown> = { settings: j.settings.companion, transparency: j.settings.transparency, awareness: j.settings.awareness }
  c.show()
  await wait(800)
  const orb = c.orb
  if (!orb) return { ...out, error: 'no orb window' }
  out.orb = { bounds: orb.getBounds(), visible: orb.isVisible(), alwaysOnTop: orb.isAlwaysOnTop(), allSpaces: orb.isVisibleOnAllWorkspaces(), focusable: orb.isFocusable() }
  out.state = c.state()
  out.displays = screen.getAllDisplays().map((d) => ({ id: d.id, label: d.label, bounds: d.bounds, workArea: d.workArea }))
  // Snapping on the real work area: drop near the top-left corner, expect the corner.
  const d = screen.getDisplayMatching(orb.getBounds())
  const size = companionSize(j.settings.companion.style, j.settings.companion.size)
  const snapped = snap({ x: d.workArea.x + 30, y: d.workArea.y + 40 }, size, d.workArea)
  orb.setBounds({ ...snapped, ...size })
  await wait(200)
  out.snapTopLeft = { expected: { x: d.workArea.x + 10, y: d.workArea.y + 10 }, actual: orb.getBounds() }
  c.place()
  await wait(300)
  out.restored = orb.getBounds()
  const img = await orb.webContents.capturePage()
  const dir = join(j.paths.dataDir, 'checks')
  const { mkdirSync, writeFileSync } = await import('node:fs')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'orb.png'), img.toPNG())
  c.expand()
  await wait(2500)
  const panel = c.panel
  if (panel) {
    out.panel = { bounds: panel.getBounds(), visible: panel.isVisible(), alwaysOnTop: panel.isAlwaysOnTop() }
    writeFileSync(join(dir, 'command.png'), (await panel.webContents.capturePage()).toPNG())
  }
  c.collapse()
  await wait(300)
  out.collapsed = !c.panel?.isVisible()
  out.frontmost = j.awareness.current
  out.lastExternal = j.awareness.lastExternal
  out.context = j.awareness.context()
  out.watcherNeeded = j.awareness.needed()
  out.vibrancy = j.useVibrancy()
  out.reduceTransparency = nativeTheme.prefersReducedTransparency
  out.snapshots = dir
  return out
}

/** Runs the Visual workspace for real in the main window: each demo is opened, driven through the same
 *  validated commands JARVIS uses, snapshotted (JARVIS's own window only) and timed. */
async function visualCheck(): Promise<Record<string, unknown>> {
  const j = jarvis
  if (!j || !win) return { error: 'not running' }
  const w = win
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const dir = join(j.paths.dataDir, 'checks')
  mkdirSync(dir, { recursive: true })
  showWindow()
  const out: Record<string, unknown> = {}
  const snap = async (name: string) => {
    await wait(1800)
    const stats = await w.webContents.executeJavaScript('JSON.stringify(window.__visualStats || null)').catch(() => 'null')
    writeFileSync(join(dir, `visual-${name}.png`), (await w.webContents.capturePage()).toPNG())
    const errors = await w.webContents.executeJavaScript('document.querySelector(".text-amber.grid") ? document.querySelector(".text-amber.grid").textContent : null').catch(() => null)
    out[name] = { stats: JSON.parse(stats), stageError: errors, labels: await w.webContents.executeJavaScript('document.querySelectorAll(".vlabel").length') }
  }
  const run = async (label: string, f: () => unknown) => {
    try {
      await f()
    } catch (e) {
      out[`${label}-error`] = e instanceof Error ? e.message : String(e)
    }
  }
  await run('bh', () => j.visual.create({ format: 'template', template: 'black-hole', level: 'beginner' }))
  await snap('black-hole')
  await run('bh-select', () => j.visual.command({ kind: 'select', component: 'photon-sphere' }))
  await run('bh-mass', () => j.visual.command({ kind: 'param', id: 'mass', value: 4300000 }))
  await snap('black-hole-selected')
  await run('compare', () => j.visual.compare({ format: 'template', template: 'neutron-star' }))
  await snap('compare')
  await run('solar', () => j.visual.create({ format: 'template', template: 'solar-system' }))
  await run('solar-speed', () => j.visual.command({ kind: 'param', id: 'years', value: 2 }))
  await snap('solar-system')
  await run('quad', () => j.visual.create({ format: 'template', template: 'quadratic' }))
  await run('quad-a', () => j.visual.command({ kind: 'param', id: 'a', value: -0.5 }))
  await run('quad-k', () => j.visual.command({ kind: 'param', id: 'k', value: 4 }))
  await run('quad-sel', () => j.visual.command({ kind: 'select', component: 'roots' }))
  await snap('quadratic')
  out.context = j.visual.context()
  j.visual.close()
  out.dir = dir
  return out
}

async function uiCheck(): Promise<void> {
  const j = jarvis
  if (!j) return
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const dir = join(j.paths.dataDir, 'checks')
  mkdirSync(dir, { recursive: true })
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  showWindow()
  const snap = async (name: string) => {
    await wait(1800)
    const w = win
    if (w && !w.isDestroyed()) writeFileSync(join(dir, `ui-${name}.png`), (await w.webContents.capturePage()).toPNG())
  }
  const go = (target: Extract<MainEvent, { type: 'navigate' }>['target'], tab?: string) => j.emit({ type: 'navigate', target, tab })
  // What is on screen right now (read from the live DOM), to verify navigation actually happened.
  const where = () =>
    win!.webContents.executeJavaScript(
      `(() => ({ centerView: document.querySelector('[aria-label="System Intelligence"],[aria-label="Financial Intelligence"]')?.getAttribute('aria-label') ?? null, overlay: !!document.querySelector('[role="dialog"][aria-label="Financial overview"]'), workspace: !!document.querySelector('nav [role="tablist"]') && !!document.querySelector('h2')?.textContent, home: !!Array.from(document.querySelectorAll('h2')).find((h) => h.textContent === 'Branches') }))()`
    ) as Promise<Record<string, unknown>>
  const nav: Record<string, unknown> = {}
  go('home')
  await snap('home')
  nav.home = await where()
  go('overlay:finance')
  await snap('finance-overlay')
  nav.overlay = await where()
  go('view:finance', 'reports')
  await snap('finance-view')
  nav.financeView = await where()
  go('home')
  await wait(600)
  nav.back = await where()
  go('view:system')
  await snap('system-view')
  nav.systemView = await where()
  go('workspace:branches', 'brain')
  await snap('branches-brain')
  go('home')
  const original = j.settings.transparency
  const h = j.handlers()
  // What the renderer actually applied (computed CSS on the live window), per level.
  const readTokens = () =>
    win!.webContents.executeJavaScript(
      `(() => { const cs = getComputedStyle(document.documentElement); const p = document.querySelector('.hud-panel'); return { interface: document.documentElement.dataset.interface, bg: cs.getPropertyValue('--background-opacity').trim(), panel: cs.getPropertyValue('--panel-opacity').trim(), border: cs.getPropertyValue('--border-opacity').trim(), panelBackground: p ? getComputedStyle(p).backgroundImage.slice(0, 120) : null, bodyBackground: getComputedStyle(document.querySelector('.backdrop') || document.body).backgroundColor } })()`
    ) as Promise<Record<string, string | null>>
  // How opaque the JARVIS window really is: mean alpha of its own pixels (0 = fully see-through,
  // 1 = opaque), from a capture of the window itself (never the screen behind it).
  const opacity = async () => {
    const img = await win!.webContents.capturePage()
    const bmp = img.toBitmap() // BGRA
    let sum = 0
    let n = 0
    for (let i = 3; i < bmp.length; i += 4 * 7) {
      sum += bmp[i]
      n++
    }
    return Math.round((sum / n / 255) * 1000) / 1000
  }
  const applied: Record<string, unknown> = { standard: { ...(await readTokens()), windowOpacity: await opacity() } }
  const setT = (t: typeof original) => {
    void h['settings.update']({ transparency: t })
    j.emit({ type: 'data-changed', entity: 'settings' })
  }
  try {
    for (const level of ['standard', 'veil', 'glass', 'crystal'] as const) {
      setT({ ...original, mode: level, level: level === 'standard' ? original.level : level })
      await snap(`transparent-${level}`)
      applied[level] = { ...(await readTokens()), windowOpacity: await opacity() }
    }
    // Transparent Mode over both full views.
    go('view:system')
    await snap('transparent-system')
    applied.systemView = await readTokens()
    go('view:finance', 'overview')
    await snap('transparent-finance')
    applied.financeView = await readTokens()
    go('home')
  } finally {
    setT(original)
  }
  await wait(800)
  j.writeResult('ui-check.json', { nav, restored: original.mode, applied, after: await readTokens() })
}
