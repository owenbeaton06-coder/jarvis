// Debugger for JavaScript and TypeScript on Node.js, through Node's own inspector (the Chrome DevTools
// Protocol — what VS Code's JavaScript debugger speaks): breakpoints, pause, continue, step over/into/out,
// call stack, scopes and variables, evaluating expressions, and console output. TypeScript runs with Node's
// built-in type stripping (Node 22.6+), which keeps line numbers, so breakpoints land on the right lines.
import { spawn, type ChildProcess } from 'node:child_process'
import { relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { DebugFrame, DebugState, DebugVar, DevEvent } from '@shared/devcentre'
import { devEnv, which } from './env'
import { within } from './files'

interface Session {
  state: DebugState
  root: string
  proc: ChildProcess
  ws: WebSocket | null
  next: number
  pending: Map<number, { ok: (v: any) => void; fail: (e: Error) => void }> // eslint-disable-line @typescript-eslint/no-explicit-any
  breakpoints: Map<string, string[]> // path → CDP breakpoint ids
  wanted: Map<string, number[]>
  frames: any[] // eslint-disable-line @typescript-eslint/no-explicit-any
}

export class Debugger {
  private s = new Map<number, Session>()
  private nextId = 1
  constructor(private emit: (e: DevEvent) => void) {}

  count(): number {
    return [...this.s.values()].filter((x) => x.state.status !== 'exited').length
  }
  pids(): number[] {
    return [...this.s.values()].filter((x) => x.state.status !== 'exited' && x.proc.pid).map((x) => x.proc.pid!)
  }
  state(id: number): DebugState | null {
    return this.s.get(id)?.state ?? null
  }

  /** Start `program` (a .js/.mjs/.cjs/.ts file in the project) paused at the first line, with breakpoints. */
  start(root: string, program: string, args: string[], breakpoints: Record<string, number[]>): DebugState {
    const node = which('node')
    if (!node) throw new Error('Node.js was not found on your PATH. Install Node.js to debug JavaScript or TypeScript.')
    const abs = within(root, program)
    const id = this.nextId++
    const proc = spawn(node, ['--inspect-brk=127.0.0.1:0', '--enable-source-maps', abs, ...args], { cwd: root, env: devEnv({ FORCE_COLOR: '0' }), stdio: ['ignore', 'pipe', 'pipe'] })
    const state: DebugState = { id, status: 'starting', program, frames: [], scopes: [], reason: null, exitCode: null }
    const sess: Session = { state, root, proc, ws: null, next: 1, pending: new Map(), breakpoints: new Map(), wanted: new Map(Object.entries(breakpoints)), frames: [] }
    this.s.set(id, sess)
    let connecting = false
    proc.stdout!.on('data', (b: Buffer) => this.emit({ kind: 'debug-output', id, text: b.toString(), stream: 'stdout' }))
    proc.stderr!.on('data', (b: Buffer) => {
      const t = b.toString()
      const url = t.match(/ws:\/\/127\.0\.0\.1:\d+\/[\w-]+/)?.[0]
      if (url && !connecting) {
        connecting = true
        void this.connect(sess, url).catch((e) => this.emit({ kind: 'debug-output', id, text: `Could not attach the debugger: ${e.message}\n`, stream: 'stderr' }))
      }
      // The program finished; Node keeps it alive until the debugger lets go.
      if (/Waiting for the debugger to disconnect/.test(t)) sess.ws?.close()
      const visible = t.split('\n').filter((l) => !/^(Debugger listening on|For help, see: https:\/\/nodejs|Debugger attached\.|Waiting for the debugger to disconnect)/.test(l)).join('\n')
      if (visible.trim()) this.emit({ kind: 'debug-output', id, text: visible, stream: 'stderr' })
    })
    proc.on('exit', (code) => {
      state.status = 'exited'
      state.exitCode = code
      state.frames = []
      state.scopes = []
      sess.ws?.close()
      for (const p of sess.pending.values()) p.fail(new Error('The program exited.'))
      sess.pending.clear()
      this.emit({ kind: 'debug', state: { ...state } })
    })
    proc.on('error', (e) => this.emit({ kind: 'debug-output', id, text: `${e.message}\n`, stream: 'stderr' }))
    this.emit({ kind: 'debug', state: { ...state } })
    return { ...state }
  }

  private async connect(sess: Session, url: string): Promise<void> {
    const ws = new WebSocket(url)
    sess.ws = ws
    await new Promise<void>((ok, fail) => {
      ws.onopen = () => ok()
      ws.onerror = () => fail(new Error('connection failed'))
    })
    ws.onmessage = (ev) => this.onMessage(sess, JSON.parse(String(ev.data)))
    await this.cdp(sess, 'Runtime.enable')
    await this.cdp(sess, 'Debugger.enable')
    for (const [path, lines] of sess.wanted) await this.applyBreakpoints(sess, path, lines)
    // Skip the initial --inspect-brk stop unless you set a breakpoint on line 1.
    sess.state.status = 'running'
    await this.cdp(sess, 'Runtime.runIfWaitingForDebugger')
    this.emit({ kind: 'debug', state: { ...sess.state } })
  }

  private initialStop = new WeakSet<Session>()

  private onMessage(sess: Session, m: any): void { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (m.id !== undefined) {
      const p = sess.pending.get(m.id)
      if (!p) return
      sess.pending.delete(m.id)
      if (m.error) p.fail(new Error(m.error.message))
      else p.ok(m.result)
      return
    }
    const { id } = sess.state
    if (m.method === 'Debugger.paused') {
      const p = m.params
      // --inspect-brk stops once before the first line ("Break on start"): continue past it unless a breakpoint is there.
      if (p.reason === 'Break on start' && !this.initialStop.has(sess) && !(p.hitBreakpoints ?? []).length) {
        this.initialStop.add(sess)
        void this.cdp(sess, 'Debugger.resume').catch(() => undefined)
        return
      }
      this.initialStop.add(sess)
      sess.frames = p.callFrames
      sess.state.status = 'paused'
      sess.state.reason = p.reason === 'other' ? ((p.hitBreakpoints ?? []).length ? 'breakpoint' : 'step') : p.reason
      sess.state.frames = p.callFrames.map((f: any): DebugFrame => ({ id: f.callFrameId, name: f.functionName || '(anonymous)', path: this.relPath(sess, f.url), line: f.location.lineNumber + 1, col: (f.location.columnNumber ?? 0) + 1 })) // eslint-disable-line @typescript-eslint/no-explicit-any
      sess.state.scopes = (p.callFrames[0]?.scopeChain ?? []).filter((s: any) => s.type !== 'global' && s.object?.objectId).map((s: any) => ({ name: s.type === 'local' ? 'Local' : s.type === 'closure' ? `Closure${s.name ? ` (${s.name})` : ''}` : s.type[0].toUpperCase() + s.type.slice(1), ref: s.object.objectId })) // eslint-disable-line @typescript-eslint/no-explicit-any
      this.emit({ kind: 'debug', state: { ...sess.state } })
    } else if (m.method === 'Debugger.resumed') {
      if (sess.state.status === 'paused') {
        sess.state.status = 'running'
        sess.state.frames = []
        sess.state.scopes = []
        this.emit({ kind: 'debug', state: { ...sess.state } })
      }
    } else if (m.method === 'Runtime.consoleAPICalled') {
      const text = (m.params.args ?? []).map((a: any) => (a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : (a.description ?? a.type))).join(' ') // eslint-disable-line @typescript-eslint/no-explicit-any
      this.emit({ kind: 'debug-output', id, text: `${text}\n`, stream: 'console' })
    } else if (m.method === 'Runtime.exceptionThrown') {
      this.emit({ kind: 'debug-output', id, text: `${m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? 'Exception'}\n`, stream: 'stderr' })
    }
  }

  private relPath(sess: Session, url: string): string | null {
    if (!url?.startsWith('file://')) return null
    const p = fileURLToPath(url)
    return p.startsWith(sess.root + '/') ? relative(sess.root, p) : p
  }

  private cdp(sess: Session, method: string, params: Record<string, unknown> = {}): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!sess.ws || sess.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('The debugger is not connected.'))
    const id = sess.next++
    return new Promise((ok, fail) => {
      sess.pending.set(id, { ok, fail })
      sess.ws!.send(JSON.stringify({ id, method, params }))
    })
  }

  private get(id: number): Session {
    const s = this.s.get(id)
    if (!s) throw new Error('That debug session has ended.')
    return s
  }

  private async applyBreakpoints(sess: Session, path: string, lines: number[]): Promise<void> {
    for (const bp of sess.breakpoints.get(path) ?? []) await this.cdp(sess, 'Debugger.removeBreakpoint', { breakpointId: bp }).catch(() => undefined)
    const ids: string[] = []
    const url = pathToFileURL(within(sess.root, path)).href
    for (const line of [...new Set(lines)]) {
      const r = await this.cdp(sess, 'Debugger.setBreakpointByUrl', { url, lineNumber: line - 1, columnNumber: 0 }).catch(() => null)
      if (r?.breakpointId) ids.push(r.breakpointId)
    }
    sess.breakpoints.set(path, ids)
  }

  async setBreakpoints(id: number, path: string, lines: number[]): Promise<void> {
    const s = this.get(id)
    s.wanted.set(path, lines)
    if (s.ws && s.state.status !== 'exited') await this.applyBreakpoints(s, path, lines)
  }

  async control(id: number, action: 'continue' | 'pause' | 'stepOver' | 'stepInto' | 'stepOut'): Promise<void> {
    const s = this.get(id)
    const method = { continue: 'Debugger.resume', pause: 'Debugger.pause', stepOver: 'Debugger.stepOver', stepInto: 'Debugger.stepInto', stepOut: 'Debugger.stepOut' }[action]
    await this.cdp(s, method)
  }

  /** Select a different frame: its scopes. */
  frameScopes(id: number, frameId: string): { name: string; ref: string }[] {
    const s = this.get(id)
    const f = s.frames.find((x) => x.callFrameId === frameId)
    return (f?.scopeChain ?? []).filter((x: any) => x.type !== 'global' && x.object?.objectId).map((x: any) => ({ name: x.type === 'local' ? 'Local' : x.type[0].toUpperCase() + x.type.slice(1), ref: x.object.objectId })) // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  async variables(id: number, ref: string): Promise<DebugVar[]> {
    const s = this.get(id)
    const r = await this.cdp(s, 'Runtime.getProperties', { objectId: ref, ownProperties: true, generatePreview: true })
    return (r.result ?? [])
      .filter((p: any) => p.value) // eslint-disable-line @typescript-eslint/no-explicit-any
      .slice(0, 300)
      .map((p: any): DebugVar => ({ name: p.name, type: p.value.subtype ?? p.value.type, value: fmt(p.value), ref: p.value.objectId && p.value.type === 'object' && p.value.subtype !== 'null' ? p.value.objectId : p.value.type === 'function' ? null : null })) // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  async evaluate(id: number, expression: string, frameId?: string): Promise<DebugVar> {
    const s = this.get(id)
    const r = frameId ? await this.cdp(s, 'Debugger.evaluateOnCallFrame', { callFrameId: frameId, expression, generatePreview: true }) : await this.cdp(s, 'Runtime.evaluate', { expression, generatePreview: true })
    const v = r.result
    return { name: expression, type: v.subtype ?? v.type, value: r.exceptionDetails ? (r.exceptionDetails.exception?.description ?? 'Error') : fmt(v), ref: v.objectId && v.type === 'object' ? v.objectId : null }
  }

  stop(id: number): void {
    const s = this.s.get(id)
    if (!s) return
    if (s.state.status !== 'exited') s.proc.kill('SIGTERM')
    setTimeout(() => s.state.status !== 'exited' && s.proc.kill('SIGKILL'), 2000).unref()
  }
  stopAll(): void {
    for (const id of this.s.keys()) this.stop(id)
  }
}

function fmt(v: any): string { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (v.type === 'string') return JSON.stringify(v.value)
  if (v.type === 'undefined') return 'undefined'
  if (v.value !== undefined) return String(v.value)
  if (v.unserializableValue) return v.unserializableValue
  if (v.preview?.properties) {
    const props = v.preview.properties.map((p: any) => `${v.preview.subtype === 'array' ? '' : `${p.name}: `}${p.type === 'string' ? JSON.stringify(p.value) : p.value}`).join(', ') // eslint-disable-line @typescript-eslint/no-explicit-any
    return v.preview.subtype === 'array' ? `[${props}${v.preview.overflow ? ', …' : ''}]` : `${v.className && v.className !== 'Object' ? `${v.className} ` : ''}{${props}${v.preview.overflow ? ', …' : ''}}`
  }
  return v.description ?? v.type
}
