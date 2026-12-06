// A UCI engine process (Stockfish). The engine is spawned directly (no shell) from a validated path;
// every command written to it is built here from validated values — there is no way for the
// interface, the AI or a tool to send arbitrary text to the engine or to the system.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { EngineLine } from '@shared/chess/types'
import type { Score } from '@shared/chess/evaluation'
import { Chess, UCI_RE, uciLineToSan, validateFen } from '@shared/chess/rules'

export class EngineError extends Error {
  constructor(
    message: string,
    readonly kind: 'missing' | 'invalid' | 'permission' | 'crash' | 'timeout' | 'protocol' | 'disconnected' | 'blocked'
  ) {
    super(message)
  }
}

export interface UciOption {
  name: string
  type: string
  default?: string
  min?: number
  max?: number
}
export interface GoParams {
  fen: string
  moves?: string[]
  depth?: number
  movetimeMs?: number
  nodes?: number
  multipv?: number
}
export interface GoResult {
  bestmove: string | null
  ponder: string | null
  lines: EngineLine[]
  depth: number
  timeMs: number
}

const OPTION_RE = /^option name (.+?) type (\w+)(?: default ?(.*?))?(?: min (-?\d+))?(?: max (-?\d+))?(?: var .*)?$/

export class UciEngine {
  private proc: ChildProcessWithoutNullStreams | null = null
  private buf = ''
  private waiters: { test: (l: string) => boolean; resolve: (l: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }[] = []
  private onLine: ((l: string) => void) | null = null
  private exitInfo: { code: number | null; signal: NodeJS.Signals | null } | null = null
  private stderr = ''
  private sawOutput = false
  name: string | null = null
  author: string | null = null
  options: UciOption[] = []
  private current = new Map<string, string>()

  constructor(
    private cmd: { command: string; args: string[] },
    private hooks: { onExit?: (info: { code: number | null; signal: NodeJS.Signals | null; expected: boolean }) => void; log?: (m: string) => void } = {}
  ) {}

  get running(): boolean {
    return !!this.proc && !this.exitInfo
  }
  private quitting = false

  /** Spawns the engine and performs the UCI handshake (uci → uciok, isready → readyok). */
  async start(timeoutMs = 8000): Promise<void> {
    let spawnErr: NodeJS.ErrnoException | null = null
    const p = spawn(this.cmd.command, this.cmd.args, { stdio: 'pipe', shell: false, env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME ?? '' }, windowsHide: true })
    this.proc = p
    p.on('error', (e: NodeJS.ErrnoException) => {
      spawnErr = e
      this.failAll(this.spawnError(e))
    })
    p.stdout.setEncoding('utf8')
    p.stdout.on('data', (d: string) => this.feed(d))
    p.stderr.setEncoding('utf8')
    p.stderr.on('data', (d: string) => (this.stderr = (this.stderr + d).slice(-2000)))
    p.on('exit', (code, signal) => {
      this.exitInfo = { code, signal }
      const expected = this.quitting
      this.failAll(expected ? new EngineError('The engine was shut down.', 'disconnected') : this.exitError())
      this.hooks.onExit?.({ code, signal, expected })
    })
    p.stdin.on('error', () => undefined)
    try {
      this.write('uci')
      await this.waitFor((l) => l === 'uciok', timeoutMs, () => (this.sawOutput ? new EngineError('The program answered, but not with the UCI protocol (no “uciok”). Is this really a chess engine?', 'protocol') : new EngineError(`The engine did not answer the UCI handshake within ${Math.round(timeoutMs / 1000)} s.`, 'timeout')))
      await this.ready(timeoutMs)
    } catch (e) {
      this.kill()
      if (spawnErr) throw this.spawnError(spawnErr)
      throw e
    }
  }

  private spawnError(e: NodeJS.ErrnoException): EngineError {
    if (e.code === 'ENOENT') return new EngineError('The engine executable was not found at that path.', 'missing')
    if (e.code === 'EACCES' || e.code === 'EPERM') return new EngineError('macOS refused to run the engine (permission denied). Check that the file is executable.', 'permission')
    if (e.code === 'ENOEXEC' || e.code === 'EBADARCH') return new EngineError('That file is not a program this Mac can run.', 'invalid')
    return new EngineError(`Could not start the engine: ${e.message}`, 'invalid')
  }
  private exitError(): EngineError {
    const i = this.exitInfo
    if (i?.signal === 'SIGKILL' && !this.sawOutput) return new EngineError('macOS stopped the engine as soon as it started.', 'blocked')
    return new EngineError(`The engine stopped unexpectedly (${i?.signal ? `signal ${i.signal}` : `exit code ${i?.code}`})${this.stderr.trim() ? `: ${this.stderr.trim().slice(-200)}` : ''}.`, 'crash')
  }

  private feed(d: string): void {
    this.buf += d
    let i: number
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, '').trim()
      this.buf = this.buf.slice(i + 1)
      if (!line) continue
      this.sawOutput = true
      this.parseIdentity(line)
      this.onLine?.(line)
      for (const w of [...this.waiters])
        if (w.test(line)) {
          clearTimeout(w.timer)
          this.waiters.splice(this.waiters.indexOf(w), 1)
          w.resolve(line)
        }
    }
    if (this.buf.length > 1_000_000) this.buf = ''
  }

  private parseIdentity(line: string): void {
    if (line.startsWith('id name ')) this.name = line.slice(8).trim()
    else if (line.startsWith('id author ')) this.author = line.slice(10).trim()
    else if (line.startsWith('option name ')) {
      const m = line.match(OPTION_RE)
      if (m && !this.options.some((o) => o.name === m[1])) this.options.push({ name: m[1], type: m[2], default: m[3]?.trim() || undefined, min: m[4] !== undefined ? Number(m[4]) : undefined, max: m[5] !== undefined ? Number(m[5]) : undefined })
    }
  }

  private waitFor(test: (l: string) => boolean, ms: number, onTimeout: () => Error): Promise<string> {
    if (this.exitInfo) return Promise.reject(this.exitError())
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer)
        reject(onTimeout())
      }, ms)
      this.waiters.push({ test, resolve, reject, timer })
    })
  }
  private failAll(e: Error): void {
    for (const w of this.waiters) {
      clearTimeout(w.timer)
      w.reject(e)
    }
    this.waiters = []
  }

  private write(cmd: string): void {
    if (!this.proc || this.exitInfo) throw new EngineError('The engine is not running.', 'disconnected')
    // Commands are single lines built internally; refuse anything with control characters.
    if (/[\r\n\0]/.test(cmd)) throw new EngineError('Refused an invalid engine command.', 'protocol')
    this.proc.stdin.write(`${cmd}\n`)
  }

  async ready(timeoutMs = 8000): Promise<void> {
    this.write('isready')
    await this.waitFor((l) => l === 'readyok', timeoutMs, () => new EngineError('The engine stopped responding (no “readyok”).', 'timeout'))
  }

  /** Sets an option the engine itself reported, with a value of the right type. */
  setOption(name: string, value: string | number | boolean): boolean {
    const o = this.options.find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (!o) return false
    let v: string
    if (o.type === 'spin') {
      const n = Math.round(Number(value))
      if (!Number.isFinite(n)) return false
      v = String(Math.max(o.min ?? n, Math.min(o.max ?? n, n)))
    } else if (o.type === 'check') v = value === true || value === 'true' ? 'true' : 'false'
    else return false // string/combo/button options are never set from outside
    if (this.current.get(o.name) === v) return true
    this.write(`setoption name ${o.name} value ${v}`)
    this.current.set(o.name, v)
    return true
  }
  hasOption(name: string): boolean {
    return this.options.some((x) => x.name.toLowerCase() === name.toLowerCase())
  }

  newGame(): void {
    this.write('ucinewgame')
  }

  /** One search. Resolves on "bestmove"; times out (stop, then kill) if the engine hangs. */
  async go(p: GoParams, timeoutMs?: number): Promise<GoResult> {
    const v = validateFen(p.fen)
    if (!v.ok) throw new EngineError(`Invalid position: ${v.error}`, 'protocol')
    const moves = (p.moves ?? []).filter((m) => UCI_RE.test(m))
    if ((p.moves ?? []).length !== moves.length) throw new EngineError('Invalid move list.', 'protocol')
    const depth = p.depth ? Math.max(1, Math.min(60, Math.round(p.depth))) : undefined
    const movetime = p.movetimeMs ? Math.max(10, Math.min(120_000, Math.round(p.movetimeMs))) : undefined
    const nodes = p.nodes ? Math.max(1, Math.min(1e9, Math.round(p.nodes))) : undefined
    if (!depth && !movetime && !nodes) throw new EngineError('A search needs a depth, time or node limit.', 'protocol')
    if (p.multipv) this.setOption('MultiPV', Math.max(1, Math.min(10, p.multipv)))
    const lines = new Map<number, EngineLine>()
    let maxDepth = 0
    const startFen = v.fen
    this.onLine = (l) => {
      if (!l.startsWith('info ') || !l.includes(' pv ') || / (lowerbound|upperbound) /.test(l)) return
      const t = l.split(/\s+/)
      const get = (k: string) => {
        const i = t.indexOf(k)
        return i >= 0 ? t[i + 1] : undefined
      }
      const d = Number(get('depth') ?? 0)
      const mp = Number(get('multipv') ?? 1)
      const si = t.indexOf('score')
      if (si < 0) return
      const score: Score | null = t[si + 1] === 'cp' ? { cp: Number(t[si + 2]) } : t[si + 1] === 'mate' ? { mate: Number(t[si + 2]) } : null
      if (!score) return
      const pv = t.slice(t.indexOf('pv') + 1).filter((m) => UCI_RE.test(m))
      lines.set(mp, { multipv: mp, depth: d, score, pv, san: [], nodes: get('nodes') ? Number(get('nodes')) : null })
      maxDepth = Math.max(maxDepth, d)
    }
    const started = Date.now()
    this.write(`position fen ${startFen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`)
    this.write(`go${depth ? ` depth ${depth}` : ''}${movetime ? ` movetime ${movetime}` : ''}${nodes ? ` nodes ${nodes}` : ''}`)
    const limit = timeoutMs ?? (movetime ?? 0) + (depth ? 20_000 + depth * 1500 : 0) + (nodes ? 30_000 : 0) + 5000
    let best: string
    try {
      best = await this.waitFor((l) => l.startsWith('bestmove'), limit, () => new EngineError('The engine took too long to answer.', 'timeout'))
    } catch (e) {
      if (e instanceof EngineError && e.kind === 'timeout' && this.running) {
        try {
          this.write('stop')
          best = await this.waitFor((l) => l.startsWith('bestmove'), 2000, () => new EngineError('The engine stopped responding and was shut down.', 'timeout'))
        } catch (e2) {
          this.kill()
          throw e2
        }
      } else throw e
    } finally {
      this.onLine = null
    }
    const parts = best.split(/\s+/)
    const bm = parts[1] && UCI_RE.test(parts[1]) ? parts[1] : null
    const ponder = parts[3] && UCI_RE.test(parts[3]) ? parts[3] : null
    // Validate every engine line against the rules from the searched position.
    let fen = startFen
    if (moves.length) {
      const r = uciLineToSan(startFen, moves)
      if (!r.valid) throw new EngineError('Invalid move list.', 'protocol')
      const c = new Chess(startFen)
      for (const m of moves) c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
      fen = c.fen()
    }
    const out = [...lines.values()].sort((a, b) => a.multipv - b.multipv)
    for (const ln of out) {
      const r = uciLineToSan(fen, ln.pv)
      ln.san = r.san
      ln.pv = ln.pv.slice(0, r.san.length)
    }
    return { bestmove: bm, ponder, lines: out.filter((l) => l.pv.length || l.score.mate === 0), depth: maxDepth, timeMs: Date.now() - started }
  }

  stop(): void {
    if (this.running) this.write('stop')
  }

  async quit(): Promise<void> {
    if (!this.proc || this.exitInfo) return
    this.quitting = true
    try {
      this.write('quit')
    } catch {
      /* already gone */
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => (this.kill(), resolve()), 1500)
      this.proc?.once('exit', () => (clearTimeout(t), resolve()))
    })
  }

  kill(): void {
    this.quitting = true
    try {
      this.proc?.kill('SIGKILL')
    } catch {
      /* ignore */
    }
  }
}
