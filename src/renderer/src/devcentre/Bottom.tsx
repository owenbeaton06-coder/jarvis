// Bottom panel: real terminals (xterm.js ⇄ node-pty), Problems, Output, Debug Console, Test output and Git
// activity.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { AlertCircle, AlertTriangle, Info, Plus, Square, Trash2, X } from 'lucide-react'
import type { DevEvent, DevTerminal, GitCommit } from '@shared/devcentre'
import { call, errText } from '../lib/rpc'
import { allProblems, notify, openFile, openSpecial, useDev, type BottomTab } from './state'

type TermEvent = Extract<DevEvent, { kind: 'term-data' | 'term-exit' }>
const listeners = new Map<number, (e: TermEvent) => void>()
export const terminalBus = { emit: (e: TermEvent) => listeners.get(e.id)?.(e) }

const TABS: { id: BottomTab; label: string }[] = [
  { id: 'terminal', label: 'Terminal' },
  { id: 'problems', label: 'Problems' },
  { id: 'output', label: 'Output' },
  { id: 'debug', label: 'Debug Console' },
  { id: 'tests', label: 'Test Results' },
  { id: 'git', label: 'Git Activity' }
]

export function BottomPanel() {
  const tab = useDev((s) => s.bottom)
  const problems = useDev((s) => Object.values(s.lspProblems).flat().length + Object.values(s.toolProblems).flat().length)
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-white/10 px-2">
        {TABS.map((t) => (
          <button key={t.id} data-testid={`dev-bottom-${t.id}`} onClick={() => useDev.setState({ bottom: t.id })} className={`rounded px-2 py-1 text-[11px] tracking-wide uppercase ${tab === t.id ? 'text-accent' : 'text-faint hover:text-ink'}`}>
            {t.label}
            {t.id === 'problems' && problems > 0 && <span className="ml-1 rounded bg-white/10 px-1 text-[10px]">{problems}</span>}
          </button>
        ))}
      </div>
      <div className="relative min-h-0 flex-1">
        {/* Terminals stay mounted so sessions keep their screen while you look at other tabs. */}
        <div className={tab === 'terminal' ? 'absolute inset-0 flex' : 'hidden'}>
          <Terminals visible={tab === 'terminal'} />
        </div>
        {tab === 'problems' && <Problems />}
        {tab === 'output' && <Output />}
        {tab === 'debug' && <DebugConsole />}
        {tab === 'tests' && <TestOutput />}
        {tab === 'git' && <GitActivity />}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- terminals
function Terminals({ visible }: { visible: boolean }) {
  const project = useDev((s) => s.project)
  const [list, setList] = useState<DevTerminal[]>([])
  const [active, setActive] = useState<number | null>(null)

  const refresh = async () => {
    if (!project) return
    const ts = await call('dev.term.list', project.root).catch(() => [])
    setList(ts)
    setActive((a) => (a && ts.some((t) => t.id === a) ? a : (ts[0]?.id ?? null)))
  }
  useEffect(() => {
    void refresh()
  }, [project?.root]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!visible || !project) return
    const t = setInterval(() => void refresh(), 3000)
    return () => clearInterval(t)
  }, [visible, project?.root]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    if (!project) return
    try {
      const t = await call('dev.term.create', project.root, 100, 24)
      setList((l) => [...l, t])
      setActive(t.id)
    } catch (e) {
      notify(errText(e), 'bad')
    }
  }
  // First visit: open one terminal.
  const started = useRef(false)
  useEffect(() => {
    if (visible && project && !started.current) {
      started.current = true
      void call('dev.term.list', project.root).then((ts) => (ts.length ? undefined : create()))
    }
  }, [visible, project]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!project) return <p className="p-3 text-[12px] text-faint">Open a project to use the terminal.</p>
  return (
    <>
      <div className="relative min-w-0 flex-1">
        {list.map((t) => (
          <div key={t.id} className={active === t.id ? 'absolute inset-0' : 'hidden'}>
            <TermView id={t.id} visible={visible && active === t.id} />
          </div>
        ))}
        {!list.length && <p className="p-3 text-[12px] text-faint">No terminal. Press + to open one.</p>}
      </div>
      <div className="flex w-44 shrink-0 flex-col border-l border-white/10">
        <div className="flex items-center gap-1 border-b border-white/10 p-1">
          <button className="rounded p-1 text-muted hover:bg-white/10 hover:text-ink" title="New terminal" data-testid="dev-term-new" onClick={() => void create()}>
            <Plus size={13} />
          </button>
          {active && (
            <>
              <button className="rounded p-1 text-muted hover:bg-white/10 hover:text-ink" title="Stop the running command (Ctrl-C)" onClick={() => void call('dev.term.interrupt', active)}>
                <Square size={12} />
              </button>
              <button
                className="rounded p-1 text-muted hover:bg-white/10 hover:text-crimson"
                title="Close terminal (ends its processes)"
                onClick={async () => {
                  await call('dev.term.close', active)
                  void refresh()
                }}
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          {list.map((t) => (
            <button key={t.id} onClick={() => setActive(t.id)} className={`block w-full px-2 py-1 text-left text-[11.5px] ${active === t.id ? 'bg-accent-soft text-ink' : 'text-muted hover:bg-white/5'}`} title={t.cwd}>
              <span className={t.alive ? '' : 'line-through opacity-60'}>
                {t.id}: {t.alive ? t.process : `exited (${t.exitCode})`}
              </span>
              <span className="block truncate text-[10px] text-faint">{t.cwd.replace(project.root, '.')}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

function TermView({ id, visible }: { id: number; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const fit = useRef<FitAddon | null>(null)
  const term = useRef<XTerm | null>(null)
  useEffect(() => {
    const t = new XTerm({
      fontFamily: "'JetBrains Mono', Menlo, monospace",
      fontSize: 12.5,
      cursorBlink: true,
      allowProposedApi: false,
      scrollback: 10000,
      macOptionIsMeta: true,
      theme: { background: '#03070c', foreground: '#d6e4f0', cursor: '#6cd4ff', selectionBackground: '#1b3a55', black: '#0b1520', brightBlack: '#36586a', blue: '#4ea8ff', cyan: '#6cd4ff', green: '#4dffb8', yellow: '#ffb547', red: '#ff4d5e', magenta: '#c792ea', white: '#d5f5ff' }
    })
    const f = new FitAddon()
    t.loadAddon(f)
    t.open(host.current!)
    term.current = t
    fit.current = f
    // Copy / paste with ⌘C / ⌘V (⌘C without a selection still reaches the shell as nothing; use Ctrl-C to interrupt).
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.metaKey) return true
      if (e.key === 'c' && t.hasSelection()) return void navigator.clipboard.writeText(t.getSelection()), false
      if (e.key === 'v') return void navigator.clipboard.readText().then((x) => t.paste(x)), false
      if (e.key === 'k') return t.clear(), false
      return true
    })
    t.onData((d) => void call('dev.term.write', id, d).catch(() => undefined))
    t.onResize(({ cols, rows }) => void call('dev.term.resize', id, cols, rows).catch(() => undefined))
    // Replay what the session printed while this view wasn't open, then stream.
    let live = false
    const queue: string[] = []
    listeners.set(id, (e) => {
      if (e.kind === 'term-exit') t.write(`\r\n\x1b[2m[process exited with code ${e.code}]\x1b[0m\r\n`)
      else if (live) t.write(e.data)
      else queue.push(e.data)
    })
    void call('dev.term.snapshot', id)
      .then((snap) => {
        t.write(snap)
        for (const q of queue) t.write(q)
        live = true
      })
      .catch(() => (live = true))
    const ro = new ResizeObserver(() => {
      try {
        f.fit()
      } catch {
        /* hidden */
      }
    })
    ro.observe(host.current!)
    return () => {
      ro.disconnect()
      listeners.delete(id)
      t.dispose()
    }
  }, [id])
  useEffect(() => {
    if (visible)
      requestAnimationFrame(() => {
        try {
          fit.current?.fit()
        } catch {
          /* not laid out */
        }
        term.current?.focus()
      })
  }, [visible])
  return <div ref={host} className="absolute inset-0 px-2 pt-1" data-testid={`dev-term-${id}`} />
}

// ---------------------------------------------------------------- problems
function Problems() {
  const project = useDev((s) => s.project)
  useDev((s) => s.lspProblems)
  useDev((s) => s.toolProblems)
  const [tools, setTools] = useState<{ id: string; label: string }[]>([])
  const [running, setRunning] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  useEffect(() => {
    if (project) void call('dev.diag.tools', project.root).then(setTools, () => setTools([]))
  }, [project])
  const items = allProblems().filter((p) => !filter || `${p.path} ${p.message}`.toLowerCase().includes(filter.toLowerCase()))
  const byFile = useMemo(() => {
    const m = new Map<string, typeof items>()
    for (const p of items) m.set(p.path, [...(m.get(p.path) ?? []), p])
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [items])
  const run = async (id: string) => {
    if (!project) return
    setRunning(id)
    try {
      const r = await call('dev.diag.run', project.root, id)
      useDev.setState((s) => ({ toolProblems: { ...s.toolProblems, [id]: r.problems } }))
      notify(`${tools.find((t) => t.id === id)?.label}: ${r.problems.length} problem(s)`, r.problems.some((p) => p.severity === 'error') ? 'warn' : 'ok')
    } catch (e) {
      notify(errText(e), 'bad')
    } finally {
      setRunning(null)
    }
  }
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/5 px-2 py-1">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" className="w-48 rounded border border-white/10 bg-black/40 px-2 py-0.5 text-[12px] text-ink outline-none" />
        <span className="text-[11px] text-faint">Live from language servers{tools.length ? ' · run project checks:' : ''}</span>
        {tools.map((t) => (
          <button key={t.id} className="hud-btn !py-0.5 text-[11px]" disabled={!!running} onClick={() => void run(t.id)} data-testid={`dev-diag-${t.id}`}>
            {running === t.id ? 'Running…' : t.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1 scroll-thin" data-testid="dev-problems">
        {byFile.map(([file, ps]) => (
          <div key={file} className="mb-1">
            <div className="text-[12px] text-ink">
              {file} <span className="text-faint">({ps.length})</span>
            </div>
            {ps.slice(0, 200).map((p, i) => (
              <button key={i} onClick={() => void openFile(p.path, { line: p.line, col: p.col })} className="flex w-full items-start gap-1.5 rounded px-2 py-0.5 text-left text-[12px] hover:bg-white/5">
                {p.severity === 'error' ? <AlertCircle size={12} className="mt-0.5 shrink-0 text-crimson" /> : p.severity === 'warning' ? <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber" /> : <Info size={12} className="mt-0.5 shrink-0 text-accent" />}
                <span className="whitespace-pre-wrap text-muted">
                  {p.message.split('\n')[0]} <span className="text-faint">{p.source}{p.code ? `(${p.code})` : ''} [{p.line}:{p.col}]</span>
                </span>
              </button>
            ))}
          </div>
        ))}
        {!byFile.length && <p className="p-2 text-[12px] text-faint">No problems found{filter ? ' matching the filter' : ''}. Open files are checked live; use a project check above for the whole project.</p>}
      </div>
    </div>
  )
}

function Output() {
  const out = useDev((s) => s.output)
  const [ch, setCh] = useState('')
  const channels = [...new Set(out.map((o) => o.channel))]
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [out.length])
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/5 px-2 py-1 text-[11px]">
        <select value={ch} onChange={(e) => setCh(e.target.value)} className="rounded border border-white/10 bg-black/40 px-1 py-0.5 text-ink">
          <option value="">All channels</option>
          {channels.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button className="ml-auto text-faint hover:text-ink" onClick={() => useDev.setState({ output: [] })}>
          Clear
        </button>
      </div>
      <pre className="min-h-0 flex-1 overflow-auto px-3 py-1 font-mono text-[11.5px] leading-[1.45] text-muted scroll-thin">
        {out
          .filter((o) => !ch || o.channel === ch)
          .map((o, i) => (
            <div key={i}>{o.line}</div>
          ))}
        <div ref={end} />
      </pre>
    </div>
  )
}

function DebugConsole() {
  const out = useDev((s) => s.debugOutput)
  const debug = useDev((s) => s.debug)
  const [expr, setExpr] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [out.length])
  const evaluate = async () => {
    if (!debug || !expr.trim()) return
    const e = expr
    setExpr('')
    useDev.setState((s) => ({ debugOutput: [...s.debugOutput, { text: `› ${e}\n`, stream: 'input' }] }))
    try {
      const r = await call('dev.debug.evaluate', debug.id, e, debug.status === 'paused' ? debug.frames[0]?.id : undefined)
      useDev.setState((s) => ({ debugOutput: [...s.debugOutput, { text: `${r.value}\n`, stream: 'result' }] }))
    } catch (err) {
      useDev.setState((s) => ({ debugOutput: [...s.debugOutput, { text: `${errText(err)}\n`, stream: 'stderr' }] }))
    }
  }
  return (
    <div className="flex h-full flex-col">
      <pre className="min-h-0 flex-1 overflow-auto px-3 py-1 font-mono text-[11.5px] leading-[1.45] scroll-thin" data-testid="dev-debug-console">
        {out.map((o, i) => (
          <span key={i} className={o.stream === 'stderr' ? 'text-crimson' : o.stream === 'input' ? 'text-accent' : o.stream === 'result' ? 'text-ok' : 'text-muted'}>
            {o.text}
          </span>
        ))}
        {!out.length && <span className="text-faint">Start a program from Run & Debug. Console output and evaluated expressions appear here.</span>}
        <div ref={end} />
      </pre>
      <div className="flex items-center gap-2 border-t border-white/5 px-2 py-1">
        <span className="text-accent">›</span>
        <input value={expr} disabled={!debug || debug.status === 'exited'} onChange={(e) => setExpr(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void evaluate()} placeholder={debug && debug.status !== 'exited' ? 'Evaluate an expression (in the paused frame)' : 'No program is being debugged'} className="flex-1 bg-transparent font-mono text-[12px] text-ink outline-none" />
        <button className="text-[11px] text-faint hover:text-ink" onClick={() => useDev.setState({ debugOutput: [] })}>
          <X size={12} />
        </button>
      </div>
    </div>
  )
}

function TestOutput() {
  const lines = useDev((s) => s.testLines)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [lines.length])
  return (
    <pre className="h-full overflow-auto px-3 py-1 font-mono text-[11.5px] leading-[1.45] scroll-thin" data-testid="dev-test-output">
      {lines.map((l, i) => (
        <div key={i} className={/✓|passed|\bok\b|PASS/.test(l) ? 'text-ok' : /✗|×|FAIL|failed|Error/.test(l) ? 'text-crimson' : 'text-muted'}>
          {l || ' '}
        </div>
      ))}
      {!lines.length && <span className="text-faint">Run tests from the Testing panel; their live output appears here.</span>}
      <div ref={end} />
    </pre>
  )
}

function GitActivity() {
  const project = useDev((s) => s.project)
  const tick = useDev((s) => s.gitTick)
  const [log, setLog] = useState<GitCommit[] | null>(null)
  useEffect(() => {
    if (project?.git) void call('dev.git.log', project.root).then(setLog, () => setLog([]))
  }, [project, tick])
  if (!project?.git) return <p className="p-3 text-[12px] text-faint">This project is not a git repository.</p>
  return (
    <div className="h-full overflow-y-auto px-2 py-1 scroll-thin">
      {(log ?? []).map((c) => (
        <button key={c.hash} onClick={() => openSpecial({ id: `commit:${c.hash}`, kind: 'commit', path: '', title: c.short, dirty: false, hash: c.hash })} className="flex w-full items-baseline gap-2 rounded px-2 py-0.5 text-left text-[12px] hover:bg-white/5">
          <span className="font-mono text-accent">{c.short}</span>
          <span className="truncate text-ink">{c.subject}</span>
          <span className="ml-auto shrink-0 text-[11px] text-faint">
            {c.author} · {c.when}
          </span>
        </button>
      ))}
      {log && !log.length && <p className="p-2 text-[12px] text-faint">No commits yet.</p>}
    </div>
  )
}
