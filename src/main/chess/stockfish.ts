// Stockfish service (native backend only). Finds the user's EXISTING Stockfish executable (it never
// downloads one), validates the path, runs the UCI handshake, and serves analysis and engine moves
// through one engine process with a small priority queue (interactive requests before background
// game analysis), so engine processes never overlap and resource use stays bounded.
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync, openSync, readSync, closeSync, realpathSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import type { EngineCandidate, EngineSettings, EngineStatus, PositionAnalysis, Strength } from '@shared/chess/types'
import { Chess, uciLineToSan, validateFen } from '@shared/chess/rules'
import { EngineError, UciEngine, type GoResult } from './uci'

const NOT_A_PROGRAM = 'That file is not a Mac program.'

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = { path: null, threads: 2, hashMb: 128, depth: 18, movetimeMs: 1500, multiPv: 3, autoConnect: true }

/** Playing strengths. Club levels and above use Stockfish's own UCI_Elo, which the Stockfish team
 *  calibrated at 120s+1s against CCRL 40/4. Below its 1320 floor JARVIS weakens play itself — those
 *  levels are approximate and labelled so. */
export const STRENGTHS: Strength[] = [
  { id: 'novice', label: 'Novice', elo: 700, calibrated: false, how: 'Approximate. JARVIS picks among Stockfish’s top 5 moves at depth 3, often accepting moves up to 3 pawns worse and sometimes a clear error.' },
  { id: 'beginner', label: 'Beginner', elo: 1000, calibrated: false, how: 'Approximate. JARVIS picks among Stockfish’s top 4 moves at depth 6, accepting moves up to 1.2 pawns worse.' },
  { id: 'casual', label: 'Casual', elo: 1320, calibrated: true, how: 'Stockfish UCI_Elo 1320 (the lowest calibrated setting).' },
  { id: 'club-1500', label: 'Club 1500', elo: 1500, calibrated: true, how: 'Stockfish UCI_Elo 1500.' },
  { id: 'club-1700', label: 'Club 1700', elo: 1700, calibrated: true, how: 'Stockfish UCI_Elo 1700.' },
  { id: 'strong-1900', label: 'Strong 1900', elo: 1900, calibrated: true, how: 'Stockfish UCI_Elo 1900.' },
  { id: 'expert-2200', label: 'Expert 2200', elo: 2200, calibrated: true, how: 'Stockfish UCI_Elo 2200.' },
  { id: 'master-2500', label: 'Master 2500', elo: 2500, calibrated: true, how: 'Stockfish UCI_Elo 2500.' },
  { id: 'max', label: 'Full strength', elo: 3190, calibrated: false, how: 'Unrestricted Stockfish (stronger than any human), 1 s per move.' }
]
const STRENGTH_TIME_MS = 700

const MAX_BYTES = 600 * 1024 * 1024
const NAME_RE = /^stockfish/i

export interface StockfishDeps {
  settings: () => EngineSettings
  save: (s: EngineSettings) => void
  homeDir: string
  log?: (m: string, e?: unknown) => void
  onStatus?: (s: EngineStatus) => void
  /** Tests only: allow script engines (a fake UCI engine). Production accepts Mach-O executables only. */
  allowScripts?: boolean
  /** Tests: skip Spotlight and the home-folder scan. */
  searchRoots?: string[]
  spotlight?: boolean
  /** Tests: shorter handshake / search time limits. */
  timeouts?: { handshakeMs?: number; searchMs?: number }
}

type Task = { priority: number; run: (e: UciEngine) => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void; signal?: AbortSignal }

export class StockfishService {
  private engine: UciEngine | null = null
  private state: EngineStatus['state'] = 'disconnected'
  private error: string | null = null
  private advice: string | null = null
  private queue: Task[] = []
  private running = false
  private connecting: Promise<EngineStatus> | null = null
  private lastTest: EngineStatus['lastTest'] = null

  constructor(private d: StockfishDeps) {}

  private settings(): EngineSettings {
    return { ...DEFAULT_ENGINE_SETTINGS, ...this.d.settings() }
  }

  status(): EngineStatus {
    const s = this.settings()
    return {
      state: this.state,
      path: s.path,
      name: this.engine?.name ?? null,
      author: this.engine?.author ?? null,
      options: this.engine?.options.filter((o) => ['Threads', 'Hash', 'MultiPV', 'Skill Level', 'UCI_LimitStrength', 'UCI_Elo', 'Move Overhead', 'UCI_ShowWDL'].includes(o.name)) ?? [],
      error: this.error,
      advice: this.advice,
      settings: s,
      cpus: cpus().length,
      memoryMb: Math.round(totalmem() / 1048576),
      lastTest: this.lastTest
    }
  }
  private emit(): void {
    this.d.onStatus?.(this.status())
  }
  get ready(): boolean {
    return this.state === 'ready' || this.state === 'busy'
  }

  // ---------------------------------------------------------------- validation and detection

  /** Static checks on a path before anything is executed. */
  inspect(path: string): EngineCandidate {
    const note = (n: string) => ({ path, source: 'manual', plausible: false, note: n })
    if (typeof path !== 'string' || !isAbsolute(path) || path.length > 1024 || /[\0\n\r]/.test(path)) return note('Use a full path to the engine program.')
    if (!existsSync(path)) return note('No file at that path.')
    let real = path
    try {
      real = realpathSync(path)
    } catch {
      return note('The path could not be resolved.')
    }
    const st = statSync(real)
    if (st.isDirectory()) {
      // A Stockfish.app bundle: look inside it.
      const inner = join(real, 'Contents', 'MacOS')
      if (real.endsWith('.app') && existsSync(inner)) {
        const exe = readdirSync(inner).find((f) => NAME_RE.test(f))
        if (exe) return this.inspect(join(inner, exe))
      }
      return note('That is a folder, not the engine program. Choose the stockfish file inside it.')
    }
    if (!st.isFile()) return note('Not a regular file.')
    if (st.size < 1024 || st.size > MAX_BYTES) return note('That file is not the size of a chess engine.')
    // What the file is comes first: advice to make a source file or document executable would be wrong.
    const kind = this.fileKind(real)
    if (kind === 'other') return { path: real, source: 'manual', plausible: false, note: NOT_A_PROGRAM }
    if (kind === 'script' && !this.d.allowScripts) return { path: real, source: 'manual', plausible: false, note: 'That is a script, not a compiled engine. Choose the Stockfish program itself.' }
    if (!(st.mode & 0o111)) return { path: real, source: 'manual', plausible: false, note: 'The file is not marked executable (in Terminal: chmod +x on it).' }
    return { path: real, source: 'manual', plausible: true, note: null }
  }

  private fileKind(p: string): 'macho' | 'script' | 'other' {
    const fd = openSync(p, 'r')
    try {
      const b = Buffer.alloc(4)
      readSync(fd, b, 0, 4, 0)
      const m = b.readUInt32BE(0)
      // Mach-O 64/32 (both byte orders) and universal ("fat") binaries.
      if ([0xfeedfacf, 0xcffaedfe, 0xfeedface, 0xcefaedfe, 0xcafebabe, 0xbebafeca].includes(m)) return 'macho'
      if (b[0] === 0x23 && b[1] === 0x21) return 'script'
      return 'other'
    } finally {
      closeSync(fd)
    }
  }

  /** Looks for existing Stockfish executables. Never downloads anything. */
  async detect(): Promise<EngineCandidate[]> {
    const found = new Map<string, EngineCandidate>()
    const add = (p: string, source: string) => {
      const c = this.inspect(p)
      // Files that merely share the name (source code, notes) are not offered as engines.
      if (!found.has(c.path) && c.note !== NOT_A_PROGRAM && (c.plausible || NAME_RE.test(basename(c.path)))) found.set(c.path, { ...c, source })
    }
    const s = this.settings()
    if (s.path) add(s.path, 'saved')
    for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/opt/local/bin', ...(process.env.PATH ?? '').split(':')])
      try {
        for (const f of readdirSync(dir)) if (NAME_RE.test(f)) add(join(dir, f), 'PATH')
      } catch {
        /* missing dir */
      }
    const roots = this.d.searchRoots ?? ['Downloads', 'Desktop', 'Documents', 'Applications', 'bin', 'chess', 'Chess'].map((x) => join(this.d.homeDir, x)).concat(['/Applications'])
    const walk = (dir: string, depth: number) => {
      if (depth < 0 || found.size > 30) return
      let entries: string[] = []
      try {
        entries = readdirSync(dir)
      } catch {
        return
      }
      for (const e of entries) {
        if (e.startsWith('.') || e === 'node_modules') continue
        const p = join(dir, e)
        let st
        try {
          st = statSync(p)
        } catch {
          continue
        }
        if (st.isDirectory()) {
          if (/\.app$/i.test(e)) {
            if (NAME_RE.test(e)) add(p, 'app')
            continue
          }
          walk(p, depth - 1)
        } else if (NAME_RE.test(e) && st.isFile() && !/\.(md|txt|tar|zip|gz|cff|nnue|pdf|html|json)$/i.test(e)) add(p, dir.replace(this.d.homeDir, '~'))
      }
    }
    for (const r of roots) walk(r, 3)
    if (this.d.spotlight !== false && process.platform === 'darwin') {
      const paths = await new Promise<string[]>((resolve) =>
        execFile('/usr/bin/mdfind', ['-onlyin', this.d.homeDir, 'kMDItemFSName == "stockfish*"c'], { timeout: 5000, maxBuffer: 1 << 20 }, (err, out) => resolve(err ? [] : String(out).split('\n').filter(Boolean).slice(0, 40)))
      )
      for (const p of paths) {
        if (/\.(md|txt|tar|zip|gz|cff|nnue|pdf|html|json)$/i.test(p)) continue
        try {
          if (statSync(p).isFile() || p.endsWith('.app')) add(p, 'Spotlight')
        } catch {
          /* gone */
        }
      }
    }
    return [...found.values()].sort((a, b) => Number(b.plausible) - Number(a.plausible))
  }

  /** Why macOS stopped the program, when we can tell (read-only check of the quarantine flag). */
  private async blockedAdvice(path: string): Promise<string> {
    const quarantined = await new Promise<boolean>((resolve) => execFile('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path], { timeout: 3000 }, (err) => resolve(!err)))
    const generic = `macOS stopped “${basename(path)}” as soon as it started. This usually means Gatekeeper blocked an unsigned program downloaded from the internet.`
    if (!quarantined) return `${generic} If you trust this file, open System Settings → Privacy & Security and allow it, then press Reconnect.`
    return `${generic} The file still carries the macOS download quarantine flag. If you trust it (downloaded from stockfishchess.org or GitHub), either: (1) open System Settings → Privacy & Security, look for the message about “${basename(path)}” and choose Allow Anyway, then Reconnect; or (2) in Terminal run:  xattr -d com.apple.quarantine "${path}"  and press Reconnect. JARVIS will not change macOS security settings for you.`
  }

  // ---------------------------------------------------------------- lifecycle

  private command(path: string): { command: string; args: string[] } {
    return { command: path, args: [] }
  }

  async connect(path?: string): Promise<EngineStatus> {
    if (this.connecting) return this.connecting
    this.connecting = this.doConnect(path).finally(() => (this.connecting = null))
    return this.connecting
  }

  private async doConnect(path?: string): Promise<EngineStatus> {
    const s = this.settings()
    const target = path ?? s.path
    if (!target) {
      this.state = 'disconnected'
      this.error = 'No Stockfish executable selected yet.'
      this.advice = 'Use Detect, or Browse to the Stockfish program you downloaded.'
      this.emit()
      return this.status()
    }
    const c = this.inspect(target)
    if (!c.plausible) {
      this.state = 'error'
      this.error = c.note ?? 'That file cannot be used.'
      this.advice = null
      this.emit()
      throw new EngineError(this.error, 'invalid')
    }
    await this.disconnect(false)
    this.state = 'connecting'
    this.error = null
    this.advice = null
    this.emit()
    const eng = new UciEngine(this.command(c.path), {
      onExit: ({ expected }) => {
        if (this.engine !== eng) return
        this.engine = null
        if (!expected) {
          this.state = 'error'
          this.error = 'Stockfish stopped unexpectedly. Press Reconnect to restart it.'
          this.d.log?.('stockfish exited unexpectedly')
        } else this.state = 'disconnected'
        for (const t of this.queue.splice(0)) t.reject(new EngineError('The engine is not running.', 'disconnected'))
        this.emit()
      }
    })
    try {
      await eng.start(this.d.timeouts?.handshakeMs)
      if (!/stockfish/i.test(eng.name ?? '') && !this.d.allowScripts) this.d.log?.(`engine identifies as ${eng.name}`)
      this.engine = eng
      this.applyResources(eng, s)
      await eng.ready()
      this.state = 'ready'
      if (s.path !== c.path) this.d.save({ ...s, path: c.path })
      this.emit()
      return this.status()
    } catch (e) {
      this.engine = null
      eng.kill()
      this.state = 'error'
      this.error = e instanceof Error ? e.message : String(e)
      this.advice = e instanceof EngineError && e.kind === 'blocked' ? await this.blockedAdvice(c.path) : null
      if (s.path !== c.path) this.d.save({ ...s, path: c.path })
      this.emit()
      throw e
    }
  }

  /** Threads and hash within what this Mac can spare. */
  private applyResources(e: UciEngine, s: EngineSettings): void {
    const maxThreads = Math.max(1, cpus().length - 1)
    const maxHash = Math.max(16, Math.min(2048, Math.floor(totalmem() / 1048576 / 8)))
    e.setOption('Threads', Math.max(1, Math.min(maxThreads, s.threads)))
    e.setOption('Hash', Math.max(16, Math.min(maxHash, s.hashMb)))
    e.setOption('UCI_LimitStrength', false)
    e.setOption('Skill Level', 20)
  }

  async configure(patch: Partial<EngineSettings>): Promise<EngineStatus> {
    const s = this.settings()
    const n = (v: unknown, lo: number, hi: number, def: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : def)
    const next: EngineSettings = {
      ...s,
      threads: patch.threads !== undefined ? n(patch.threads, 1, Math.max(1, cpus().length - 1), s.threads) : s.threads,
      hashMb: patch.hashMb !== undefined ? n(patch.hashMb, 16, 2048, s.hashMb) : s.hashMb,
      depth: patch.depth !== undefined ? n(patch.depth, 6, 40, s.depth) : s.depth,
      movetimeMs: patch.movetimeMs !== undefined ? n(patch.movetimeMs, 100, 30000, s.movetimeMs) : s.movetimeMs,
      multiPv: patch.multiPv !== undefined ? n(patch.multiPv, 1, 5, s.multiPv) : s.multiPv,
      autoConnect: patch.autoConnect !== undefined ? !!patch.autoConnect : s.autoConnect
    }
    this.d.save(next)
    if (this.engine) {
      await this.enqueue(0, async (e) => {
        this.applyResources(e, next)
        await e.ready()
      })
    }
    this.emit()
    return this.status()
  }

  async disconnect(forget = false): Promise<EngineStatus> {
    const e = this.engine
    this.engine = null
    for (const t of this.queue.splice(0)) t.reject(new EngineError('The engine was disconnected.', 'disconnected'))
    if (e) await e.quit()
    this.state = 'disconnected'
    if (forget) this.d.save({ ...this.settings(), path: null })
    this.emit()
    return this.status()
  }

  /** Connection test: handshake (if needed) plus a short real search from the start position. */
  async test(): Promise<{ ok: boolean; detail: string; status: EngineStatus }> {
    try {
      if (!this.engine) await this.connect()
      const t0 = Date.now()
      const a = await this.analyse('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { depth: 12, multipv: 1 })
      const detail = `${this.engine?.name ?? 'Engine'} answered: best move ${a.bestSan ?? a.bestmove ?? '—'} at depth ${a.depth} in ${Date.now() - t0} ms.`
      this.lastTest = { at: new Date().toISOString(), ok: true, detail }
      this.emit()
      return { ok: true, detail, status: this.status() }
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      this.lastTest = { at: new Date().toISOString(), ok: false, detail }
      this.emit()
      return { ok: false, detail, status: this.status() }
    }
  }

  // ---------------------------------------------------------------- queue

  private enqueue<T>(priority: number, run: (e: UciEngine) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!this.engine) return Promise.reject(new EngineError('Stockfish is not connected. Engine analysis is unavailable — open Engine Settings to connect it.', 'disconnected'))
    return new Promise<T>((resolve, reject) => {
      const task: Task = { priority, run: run as Task['run'], resolve: resolve as Task['resolve'], reject, signal }
      // Lower number = more urgent; stable within a priority.
      const i = this.queue.findIndex((t) => t.priority > priority)
      if (i < 0) this.queue.push(task)
      else this.queue.splice(i, 0, task)
      void this.pump()
    })
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length) {
        const t = this.queue.shift()!
        if (t.signal?.aborted) {
          t.reject(new EngineError('Cancelled.', 'disconnected'))
          continue
        }
        const e = this.engine
        if (!e) {
          t.reject(new EngineError('Stockfish is not connected.', 'disconnected'))
          continue
        }
        this.state = 'busy'
        try {
          t.resolve(await t.run(e))
        } catch (err) {
          t.reject(err)
        } finally {
          if (this.engine) this.state = 'ready'
        }
      }
    } finally {
      this.running = false
    }
  }
  get pending(): number {
    return this.queue.length
  }

  // ---------------------------------------------------------------- analysis and play

  /** Objective analysis (full strength). priority: 0 = interactive, 5 = background. */
  analyse(fen: string, o: { depth?: number; movetimeMs?: number; multipv?: number; priority?: number; signal?: AbortSignal } = {}): Promise<PositionAnalysis> {
    const v = validateFen(fen)
    if (!v.ok) return Promise.reject(new EngineError(`Invalid position: ${v.error}`, 'protocol'))
    const s = this.settings()
    const depth = o.depth ?? (o.movetimeMs ? undefined : s.depth)
    const movetimeMs = o.movetimeMs ?? (o.depth ? undefined : s.movetimeMs)
    return this.enqueue(o.priority ?? 0, async (e) => {
      e.setOption('UCI_LimitStrength', false)
      e.setOption('Skill Level', 20)
      const r = await e.go({ fen: v.fen, depth, movetimeMs, multipv: o.multipv ?? s.multiPv }, this.d.timeouts?.searchMs)
      return this.toAnalysis(v.fen, r, e)
    }, o.signal)
  }

  private toAnalysis(fen: string, r: GoResult, e: UciEngine): PositionAnalysis {
    const best = r.bestmove ? uciLineToSan(fen, [r.bestmove]) : null
    return { fen, source: 'stockfish', engine: e.name ?? 'UCI engine', depth: r.depth, timeMs: r.timeMs, turn: fen.split(' ')[1] as 'w' | 'b', lines: r.lines, bestmove: best?.valid ? r.bestmove : null, bestSan: best?.valid ? best.san[0] : null }
  }

  /** The engine's move at a playing strength. Returns a legal UCI move. */
  async playMove(fen: string, strengthId: string): Promise<{ uci: string; san: string; strength: Strength }> {
    const st = STRENGTHS.find((x) => x.id === strengthId) ?? STRENGTHS[2]
    const v = validateFen(fen)
    if (!v.ok) throw new EngineError(`Invalid position: ${v.error}`, 'protocol')
    const c = new Chess(v.fen)
    if (c.isGameOver()) throw new EngineError('The game is already over.', 'protocol')
    const uci = await this.enqueue(0, async (e) => {
      if (st.id === 'novice' || st.id === 'beginner') {
        e.setOption('UCI_LimitStrength', false)
        e.setOption('Skill Level', 20)
        const cfg = st.id === 'novice' ? { depth: 3, pv: 5, window: 300, blunder: 0.12 } : { depth: 6, pv: 4, window: 120, blunder: 0.04 }
        const r = await e.go({ fen: v.fen, depth: cfg.depth, multipv: cfg.pv })
        return pickWeak(r, cfg.window, cfg.blunder)
      }
      if (st.id === 'max') {
        e.setOption('UCI_LimitStrength', false)
        e.setOption('Skill Level', 20)
        const r = await e.go({ fen: v.fen, movetimeMs: 1000, multipv: 1 })
        return r.bestmove
      }
      e.setOption('Skill Level', 20)
      e.setOption('UCI_LimitStrength', true)
      e.setOption('UCI_Elo', st.elo)
      try {
        const r = await e.go({ fen: v.fen, movetimeMs: STRENGTH_TIME_MS, multipv: 1 })
        return r.bestmove
      } finally {
        e.setOption('UCI_LimitStrength', false)
      }
    })
    const r = uci ? uciLineToSan(v.fen, [uci]) : null
    if (!uci || !r?.valid) throw new EngineError('The engine returned an illegal move.', 'protocol')
    return { uci, san: r.san[0], strength: st }
  }

  async shutdown(): Promise<void> {
    await this.disconnect(false)
  }
}

/** Weakened choice for the sub-1320 levels: any of the top lines within `window` centipawns of the
 *  best, uniformly; with probability `blunder`, the worst of the candidates. */
export function pickWeak(r: GoResult, window: number, blunder: number, rnd: () => number = Math.random): string | null {
  const lines = r.lines.filter((l) => l.pv.length)
  if (!lines.length) return r.bestmove
  const val = (s: { cp?: number; mate?: number }) => (s.mate !== undefined ? (s.mate > 0 ? 10000 - s.mate : -10000 - s.mate) : s.cp!)
  const best = val(lines[0].score)
  if (lines.length > 1 && rnd() < blunder) return lines[lines.length - 1].pv[0]
  const ok = lines.filter((l) => val(l.score) >= best - window)
  return ok[Math.floor(rnd() * ok.length)]?.pv[0] ?? r.bestmove
}
