// Real terminals (node-pty, the same pseudo-terminal library VS Code uses): your login shell in the project
// folder, streaming output, resizing, multiple sessions that persist while JARVIS runs (the window can
// close and reopen; the last 256 KB of each session is replayed). Nothing is simulated.
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { DevEvent, DevTerminal } from '@shared/devcentre'
import { devEnv } from './env'

type Pty = import('node-pty').IPty
const req = createRequire(import.meta.url)
let ptyMod: typeof import('node-pty') | null = null

function loadPty(): typeof import('node-pty') {
  if (ptyMod) return ptyMod
  const m = req('node-pty') as typeof import('node-pty')
  // npm can install spawn-helper without its executable bit; node-pty can't start a shell without it.
  try {
    const dir = join(dirname(req.resolve('node-pty/package.json')).replace('app.asar', 'app.asar.unpacked'), 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper')
    if (existsSync(dir) && !(statSync(dir).mode & 0o100)) chmodSync(dir, 0o755)
  } catch {
    /* packaged builds ship it executable */
  }
  ptyMod = m
  return m
}

interface Session {
  info: DevTerminal
  pty: Pty
  buf: string
  pending: string
  timer: NodeJS.Timeout | null
}

const MAX_BUF = 256 * 1024

export class Terminals {
  private s = new Map<number, Session>()
  private next = 1
  constructor(private emit: (e: DevEvent) => void) {}

  create(root: string, cwd: string, cols = 100, rows = 30): DevTerminal {
    const { spawn } = loadPty()
    const shell = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh'
    const pty = spawn(shell, ['-l'], { name: 'xterm-256color', cwd, cols: Math.max(20, cols), rows: Math.max(5, rows), env: devEnv({ TERM_PROGRAM: 'JARVIS', COLORTERM: 'truecolor' }) })
    const id = this.next++
    const info: DevTerminal = { id, root, title: shell.split('/').pop() ?? 'shell', cwd, process: pty.process, pid: pty.pid, alive: true, exitCode: null, startedAt: new Date().toISOString() }
    const sess: Session = { info, pty, buf: '', pending: '', timer: null }
    // Output is batched (~60 fps) so a fast command can't flood the window with messages.
    pty.onData((d) => {
      sess.buf = (sess.buf + d).slice(-MAX_BUF)
      sess.pending += d
      sess.timer ??= setTimeout(() => {
        sess.timer = null
        const data = sess.pending
        sess.pending = ''
        if (data) this.emit({ kind: 'term-data', id, data })
      }, 16)
    })
    pty.onExit(({ exitCode }) => {
      info.alive = false
      info.exitCode = exitCode
      if (sess.pending) this.emit({ kind: 'term-data', id, data: sess.pending })
      sess.pending = ''
      this.emit({ kind: 'term-exit', id, code: exitCode })
    })
    this.s.set(id, sess)
    return info
  }

  private get(id: number): Session {
    const s = this.s.get(id)
    if (!s) throw new Error('That terminal is closed.')
    return s
  }
  write(id: number, data: string): void {
    const s = this.get(id)
    if (s.info.alive) s.pty.write(data)
  }
  resize(id: number, cols: number, rows: number): void {
    const s = this.get(id)
    if (s.info.alive) s.pty.resize(Math.max(20, Math.floor(cols)), Math.max(5, Math.floor(rows)))
  }
  /** Ctrl-C to the foreground process. */
  interrupt(id: number): void {
    this.write(id, '\x03')
  }
  snapshot(id: number): string {
    return this.get(id).buf
  }
  close(id: number): void {
    const s = this.s.get(id)
    if (!s) return
    if (s.info.alive) {
      try {
        s.pty.kill('SIGHUP')
      } catch {
        /* already gone */
      }
    }
    if (s.timer) clearTimeout(s.timer)
    this.s.delete(id)
  }
  closeAll(): void {
    for (const id of [...this.s.keys()]) this.close(id)
  }
  count(): number {
    return [...this.s.values()].filter((s) => s.info.alive).length
  }
  pids(): { id: number; pid: number; process: string }[] {
    return [...this.s.values()].filter((s) => s.info.alive).map((s) => ({ id: s.info.id, pid: s.info.pid, process: s.pty.process }))
  }

  /** Sessions with their current foreground process and working directory. */
  async list(root?: string): Promise<DevTerminal[]> {
    const out: DevTerminal[] = []
    for (const s of this.s.values()) {
      if (root && s.info.root !== root) continue
      if (s.info.alive) {
        s.info.process = s.pty.process
        s.info.cwd = (await cwdOf(s.info.pid)) ?? s.info.cwd
      }
      out.push({ ...s.info })
    }
    return out
  }
}

/** A process's working directory (lsof; macOS has no /proc). */
function cwdOf(pid: number): Promise<string | null> {
  return new Promise((ok) => execFile('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeout: 2000 }, (e, out) => ok(e ? null : (out.split('\n').find((l) => l.startsWith('n'))?.slice(1) ?? null))))
}
