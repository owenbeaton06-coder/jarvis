// JARVIS DEVELOPMENT CENTRE — the window: activity bar, left sidebar, editor area, JARVIS Engineering
// Intelligence on the right, terminal/problems/output/debug/tests/git below. Panels resize, collapse and
// the side bars can swap sides.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Activity, Bot, Boxes, Bug, Code2, FlaskConical, FolderGit2, FolderTree, GitBranch, PanelBottom, PanelLeft, PanelRight, Puzzle, Search, Stethoscope, ArrowLeftRight, X } from 'lucide-react'
import type { DevEvent } from '@shared/devcentre'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../state/store'
import { call } from '../lib/rpc'
import { monaco, registerLspProviders } from './monaco'
import { docOf, notify, reloadIfClean, saveAll, setProject, split, useDev, type LeftPanel } from './state'
import { EditorArea } from './EditorArea'
import { Sidebar } from './Sidebar'
import { BottomPanel, terminalBus } from './Bottom'
import { AgentPanel } from './Agent'

const PANELS: { id: LeftPanel; label: string; icon: ReactNode }[] = [
  { id: 'projects', label: 'Projects', icon: <FolderGit2 size={17} /> },
  { id: 'files', label: 'Files', icon: <FolderTree size={17} /> },
  { id: 'search', label: 'Search', icon: <Search size={17} /> },
  { id: 'git', label: 'Git', icon: <GitBranch size={17} /> },
  { id: 'debug', label: 'Run & Debug', icon: <Bug size={17} /> },
  { id: 'testing', label: 'Testing', icon: <FlaskConical size={17} /> },
  { id: 'diagnostics', label: 'Diagnostics', icon: <Stethoscope size={17} /> },
  { id: 'agents', label: 'AI Agents', icon: <Bot size={17} /> },
  { id: 'architecture', label: 'Architecture', icon: <Boxes size={17} /> },
  { id: 'extensions', label: 'Extensions', icon: <Puzzle size={17} /> },
  { id: 'performance', label: 'Performance', icon: <Activity size={17} /> }
]

function handle(e: DevEvent): void {
  const st = useDev.getState()
  switch (e.kind) {
    case 'term-data':
    case 'term-exit':
      terminalBus.emit(e)
      return
    case 'agent':
      useDev.setState((s) => ({ agents: { ...s.agents, [e.session.key]: e.session } }))
      // A task's agent needs you: show it on the right.
      if (e.session.key.startsWith('task:') && e.session.status === 'waiting-approval' && st.agentKey !== e.session.key) {
        useDev.setState({ agentKey: e.session.key })
        st.setPrefs({ open: { ...st.open, right: true } })
      }
      return
    case 'task':
      useDev.setState((s) => ({ tasks: { ...s.tasks, [e.task.id]: e.task } }))
      return
    case 'lsp-diagnostics': {
      if (st.project?.root !== e.root) return
      useDev.setState((s) => ({ lspProblems: { ...s.lspProblems, [e.path]: e.problems } }))
      const d = docOf(e.path)
      if (d) monaco.editor.setModelMarkers(d.model, 'lsp', e.problems.map((p) => ({ startLineNumber: p.line, startColumn: p.col, endLineNumber: p.endLine ?? p.line, endColumn: p.endCol ?? p.col + 1, message: p.message, severity: p.severity === 'error' ? 8 : p.severity === 'warning' ? 4 : 2, source: p.source, code: p.code })))
      return
    }
    case 'debug':
      useDev.setState({ debug: e.state })
      if (e.state.status === 'paused') useDev.setState({ bottom: 'debug' })
      return
    case 'debug-output':
      useDev.setState((s) => ({ debugOutput: [...s.debugOutput, { text: e.text, stream: e.stream }].slice(-2000) }))
      return
    case 'test-output':
      if (st.project?.root === e.root) useDev.setState((s) => ({ testLines: [...s.testLines, e.line].slice(-5000) }))
      return
    case 'output':
      if (st.project?.root === e.root) useDev.setState((s) => ({ output: [...s.output, { channel: e.channel, line: e.line }].slice(-5000) }))
      return
    case 'fs-changed':
      if (st.project?.root !== e.root) return
      for (const p of e.paths) void reloadIfClean(p)
      useDev.setState((s) => ({ fsTick: s.fsTick + 1, gitTick: s.gitTick + 1 }))
  }
}

function Resizer({ axis, onDrag }: { axis: 'x' | 'y'; onDrag: (delta: number) => void }) {
  const start = useRef<number | null>(null)
  return (
    <div
      className={`group relative z-10 shrink-0 ${axis === 'x' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'} bg-white/[0.03] hover:bg-accent/40`}
      onPointerDown={(ev) => {
        start.current = axis === 'x' ? ev.clientX : ev.clientY
        ;(ev.target as HTMLElement).setPointerCapture(ev.pointerId)
      }}
      onPointerMove={(ev) => {
        if (start.current === null) return
        const pos = axis === 'x' ? ev.clientX : ev.clientY
        onDrag(pos - start.current)
        start.current = pos
      }}
      onPointerUp={() => (start.current = null)}
    />
  )
}

export function DevCentre() {
  // Only layout fields: streaming agent output and diagnostics must not re-render the whole window.
  const s = useDev(useShallow((x) => ({ open: x.open, sizes: x.sizes, swap: x.swap, left: x.left, project: x.project, setPrefs: x.setPrefs })))
  const [ready, setReady] = useState(false)

  // Events from the main process, Monaco providers, and the last project.
  useEffect(() => {
    registerLspProviders()
    const off = window.jarvis.on((e) => e.type === 'dev-event' && handle(e.event))
    void (async () => {
      const [projects, agents] = await Promise.all([call('dev.projects'), call('dev.agent.list').catch(() => [])])
      useDev.setState({ agents: Object.fromEntries(agents.map((a) => [a.key, a])) })
      const last = localStorage.getItem('jarvis.devcentre.last')
      const p = projects.find((x) => x.root === last) ?? null
      if (p && !useDev.getState().project) await setProject(p)
      else if (!p) useDev.setState({ left: 'projects' })
      setReady(true)
    })()
    return off
  }, [])

  // Keyboard shortcuts (the editor handles its own: find, replace, multi-cursor, folding…).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const mod = ev.metaKey || ev.ctrlKey
      if (!mod) return
      const k = ev.key.toLowerCase()
      const st = useDev.getState()
      if (k === 's' && ev.altKey) (ev.preventDefault(), void saveAll())
      else if (k === 'b' && !ev.shiftKey) (ev.preventDefault(), st.setPrefs({ open: { ...st.open, left: !st.open.left } }))
      else if (k === 'j') (ev.preventDefault(), st.setPrefs({ open: { ...st.open, bottom: !st.open.bottom } }))
      else if (k === '`') (ev.preventDefault(), st.setPrefs({ open: { ...st.open, bottom: true } }), useDev.setState({ bottom: 'terminal' }))
      else if (k === '\\') (ev.preventDefault(), split())
      else if (k === 'f' && ev.shiftKey) (ev.preventDefault(), useDev.setState({ left: 'search' }), st.setPrefs({ open: { ...st.open, left: true } }))
      else if (k === 'e' && ev.shiftKey) (ev.preventDefault(), useDev.setState({ left: 'files' }), st.setPrefs({ open: { ...st.open, left: true } }))
      else if (k === 'g' && ev.shiftKey) (ev.preventDefault(), useDev.setState({ left: 'git' }), st.setPrefs({ open: { ...st.open, left: true } }))
      else if (k === 'l' && ev.shiftKey) (ev.preventDefault(), st.setPrefs({ open: { ...st.open, right: !st.open.right } }))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const size = useCallback((k: 'left' | 'right' | 'bottom', d: number) => {
    const st = useDev.getState()
    const lim = k === 'bottom' ? [120, window.innerHeight - 260] : [200, 720]
    st.setPrefs({ sizes: { ...st.sizes, [k]: Math.max(lim[0], Math.min(lim[1], st.sizes[k] + d)) } })
  }, [])

  const left = s.open.left && (
    <div style={{ width: s.sizes.left }} className="flex min-h-0 shrink-0 flex-col border-white/10 bg-black/30">
      <Sidebar />
    </div>
  )
  const right = s.open.right && (
    <div style={{ width: s.sizes.right }} className="flex min-h-0 shrink-0 flex-col border-white/10 bg-black/30">
      <AgentPanel />
    </div>
  )
  const leftDrag = (d: number) => size(s.swap ? 'right' : 'left', s.swap ? -d : d)
  const rightDrag = (d: number) => size(s.swap ? 'left' : 'right', s.swap ? d : -d)

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-white/10 bg-[#03070c]/95" data-testid="dev-centre">
      {/* Title strip */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/10 px-3">
        <Code2 size={15} className="text-accent" />
        <span className="font-display text-[11px] tracking-[0.3em] text-accent uppercase">Development Centre</span>
        {s.project && (
          <span className="ml-2 truncate text-[12px] text-muted" title={s.project.root} data-testid="dev-project-name">
            {s.project.name}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          <IconBtn title="Toggle left sidebar (⌘B)" on={s.open.left} onClick={() => s.setPrefs({ open: { ...s.open, left: !s.open.left } })} icon={<PanelLeft size={14} />} />
          <IconBtn title="Toggle panel (⌘J)" on={s.open.bottom} onClick={() => s.setPrefs({ open: { ...s.open, bottom: !s.open.bottom } })} icon={<PanelBottom size={14} />} />
          <IconBtn title="Toggle JARVIS Engineering Intelligence (⌘⇧L)" on={s.open.right} onClick={() => s.setPrefs({ open: { ...s.open, right: !s.open.right } })} icon={<PanelRight size={14} />} />
          <IconBtn title="Swap side bars" on={s.swap} onClick={() => s.setPrefs({ swap: !s.swap })} icon={<ArrowLeftRight size={14} />} />
          <button className="ml-1 rounded p-1 text-muted hover:bg-white/10 hover:text-ink" title="Close Development Centre" data-testid="dev-close" onClick={() => useStore.setState({ centerView: null })}>
            <X size={15} />
          </button>
        </span>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Activity bar */}
        <nav className="flex w-11 shrink-0 flex-col items-center gap-0.5 border-r border-white/10 bg-black/40 py-1.5" aria-label="Development Centre sections">
          {PANELS.map((p) => (
            <button
              key={p.id}
              title={p.label}
              data-testid={`dev-nav-${p.id}`}
              onClick={() => (s.left === p.id && s.open.left ? s.setPrefs({ open: { ...s.open, left: false } }) : (useDev.setState({ left: p.id }), s.setPrefs({ open: { ...s.open, left: true } })))}
              className={`relative flex h-9 w-9 items-center justify-center rounded transition-colors ${s.left === p.id && s.open.left ? 'text-accent' : 'text-faint hover:text-ink'}`}
            >
              {s.left === p.id && s.open.left && <motion.span layoutId="dev-nav-glow" className="absolute inset-y-1.5 left-[-6px] w-[2px] rounded bg-accent shadow-[0_0_8px_var(--accent)]" />}
              {p.icon}
            </button>
          ))}
        </nav>

        {s.swap ? right : left}
        {(s.swap ? s.open.right : s.open.left) && <Resizer axis="x" onDrag={leftDrag} />}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">{ready ? <EditorArea /> : <div className="m-auto text-[12px] text-faint">Loading…</div>}</div>
          {s.open.bottom && (
            <>
              <Resizer axis="y" onDrag={(d) => size('bottom', -d)} />
              <div style={{ height: s.sizes.bottom }} className="flex min-h-0 shrink-0 flex-col border-t border-white/10 bg-black/40">
                <BottomPanel />
              </div>
            </>
          )}
        </div>

        {(s.swap ? s.open.left : s.open.right) && <Resizer axis="x" onDrag={rightDrag} />}
        {s.swap ? left : right}
      </div>

      <StatusBar />
    </motion.div>
  )
}

function IconBtn({ title, on, onClick, icon }: { title: string; on: boolean; onClick: () => void; icon: ReactNode }) {
  return (
    <button title={title} onClick={onClick} className={`rounded p-1 ${on ? 'text-accent' : 'text-faint'} hover:bg-white/10`}>
      {icon}
    </button>
  )
}

function StatusBar() {
  const s = useDev()
  const g = s.groups[s.activeGroup]
  const tab = g?.tabs.find((t) => t.id === g.active)
  const lang = tab ? docOf(tab.path)?.lang : null
  const lsp = lang ? s.servers[lang] : null
  const errors = Object.values(s.lspProblems).flat().filter((p) => p.severity === 'error').length + Object.values(s.toolProblems).flat().filter((p) => p.severity === 'error').length
  const warnings = Object.values(s.lspProblems).flat().filter((p) => p.severity === 'warning').length + Object.values(s.toolProblems).flat().filter((p) => p.severity === 'warning').length
  const busy = Object.values(s.agents).filter((a) => ['starting', 'thinking', 'running-tool', 'waiting-approval'].includes(a.status))
  return (
    <div className="flex h-6 shrink-0 items-center gap-3 border-t border-white/10 bg-black/50 px-3 text-[11px] text-muted" data-testid="dev-status">
      <button className="hover:text-ink" onClick={() => useDev.setState({ bottom: 'problems' })}>
        <span className={errors ? 'text-crimson' : ''}>✕ {errors}</span> <span className={warnings ? 'text-amber' : ''}>⚠ {warnings}</span>
      </button>
      {busy.length > 0 && (
        <span className="flex items-center gap-1 text-accent">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" /> {busy.length} agent{busy.length === 1 ? '' : 's'} working{busy.some((b) => b.status === 'waiting-approval') ? ' · needs approval' : ''}
        </span>
      )}
      {s.debug && s.debug.status !== 'exited' && <span className="text-amber">Debugging · {s.debug.status}</span>}
      {s.notice && <span className={s.notice.tone === 'bad' ? 'text-crimson' : s.notice.tone === 'warn' ? 'text-amber' : 'text-ok'}>{s.notice.text}</span>}
      <span className="ml-auto flex items-center gap-3">
        {s.cursor && tab?.kind === 'file' && (
          <span>
            Ln {s.cursor.line}, Col {s.cursor.col}
          </span>
        )}
        {lang && <span>{lang}</span>}
        {lang && <span title="Language intelligence">{lsp ? `◆ ${lsp}` : '◇ editor only'}</span>}
      </span>
    </div>
  )
}

export { notify }
