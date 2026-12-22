// The editor area: up to two editor groups side by side (split), each with tabs. File tabs are Monaco
// editors (syntax highlighting, completions, go-to-definition, find/replace, folding, minimap, multiple
// cursors, inline diagnostics, breakpoints in the gutter); diff tabs use Monaco's diff editor.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Columns2, FileCode2, X } from 'lucide-react'
import { call, errText } from '../lib/rpc'
import { monaco, setEnsureModel, setOpenLocation } from './monaco'
import { closeTab, docOf, editors, loadDoc, notify, openFile, save, split, toggleBreakpoint, useDev, type Tab } from './state'

export function EditorArea() {
  const groups = useDev((s) => s.groups)
  const project = useDev((s) => s.project)
  const [quick, setQuick] = useState(false)

  useEffect(() => {
    setOpenLocation((path, line, col) => void openFile(path, { line, col }))
    setEnsureModel(async (_root, path, tab) => {
      if (tab) await openFile(path, { background: true })
      else await loadDoc(path).catch(() => undefined)
    })
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        setQuick(true)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  if (!project) return <Welcome />
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      {groups.map((g, i) => (
        <div key={i} className={`flex min-h-0 min-w-0 flex-1 flex-col ${i > 0 ? 'border-l border-white/10' : ''}`}>
          <GroupView index={i} />
        </div>
      ))}
      {quick && <QuickOpen onClose={() => setQuick(false)} />}
    </div>
  )
}

function Welcome() {
  return (
    <div className="m-auto max-w-md p-6 text-center">
      <FileCode2 size={34} className="mx-auto text-accent/70" />
      <h2 className="mt-3 font-display text-[13px] tracking-[0.25em] text-accent uppercase">Open a project</h2>
      <p className="mt-2 text-[13px] text-muted">Choose a folder in Projects (left). JARVIS gets access to that folder only, indexes it incrementally, and Claude Code works inside it with the permissions you choose.</p>
    </div>
  )
}

function GroupView({ index }: { index: number }) {
  const g = useDev((s) => s.groups[index])
  const activeGroup = useDev((s) => s.activeGroup)
  const tab = g?.tabs.find((t) => t.id === g.active) ?? null
  if (!g) return null
  return (
    <>
      <div className={`flex h-8 shrink-0 items-stretch overflow-x-auto border-b border-white/10 bg-black/30 scroll-thin ${activeGroup === index ? '' : 'opacity-80'}`} onMouseDown={() => useDev.setState({ activeGroup: index })}>
        {g.tabs.map((t) => (
          <div
            key={t.id}
            data-testid={`dev-tab-${t.title}`}
            onClick={() => useDev.setState((s) => ({ activeGroup: index, groups: s.groups.map((gr, i) => (i === index ? { ...gr, active: t.id } : gr)) }))}
            onAuxClick={(e) => e.button === 1 && void closeTab(index, t.id)}
            className={`group flex max-w-[220px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-white/5 px-3 text-[12px] ${g.active === t.id ? 'border-t border-t-accent bg-[#060b12] text-ink' : 'text-muted hover:text-ink'}`}
            title={t.path}
          >
            <span className="truncate">{t.kind === 'diff' ? `${t.title} (${t.staged ? 'staged' : 'changes'})` : t.title}</span>
            {t.sensitive && <span className="text-amber" title="Credentials file — never indexed or shown to agents">●</span>}
            <button
              className="ml-0.5 flex h-4 w-4 items-center justify-center rounded hover:bg-white/10"
              onClick={(e) => {
                e.stopPropagation()
                void closeTab(index, t.id)
              }}
              aria-label={`Close ${t.title}`}
            >
              {t.dirty ? <span className="h-2 w-2 rounded-full bg-ink/80 group-hover:hidden" /> : null}
              <X size={12} className={t.dirty ? 'hidden group-hover:block' : 'opacity-60'} />
            </button>
          </div>
        ))}
        <span className="ml-auto flex items-center px-1">
          <button className="rounded p-1 text-faint hover:bg-white/10 hover:text-ink" title="Split editor (⌘\\)" onClick={split} data-testid="dev-split">
            <Columns2 size={14} />
          </button>
        </span>
      </div>
      <div className="relative min-h-0 flex-1" onMouseDown={() => useDev.setState({ activeGroup: index })}>
        {!tab && <div className="flex h-full items-center justify-center text-[12px] text-faint">⌘P to open a file · ⌘⇧F to search</div>}
        {tab?.kind === 'file' && <CodeEditor group={index} tab={tab} />}
        {tab?.kind === 'diff' && <DiffView tab={tab} />}
        {tab?.kind === 'commit' && <CommitView tab={tab} />}
        {tab?.kind === 'image' && (
          <div className="flex h-full items-center justify-center overflow-auto bg-[repeating-conic-gradient(#0b1520_0%_25%,#070d15_0%_50%)] bg-[length:20px_20px] p-4">
            <img src={tab.dataUrl} alt={tab.title} className="max-h-full max-w-full" />
          </div>
        )}
        {tab?.kind === 'binary' && <div className="p-6 text-[13px] text-muted">{tab.title} is a binary or very large file; it isn’t opened as text.</div>}
      </div>
    </>
  )
}

function CodeEditor({ group, tab }: { group: number; tab: Tab }) {
  const host = useRef<HTMLDivElement>(null)
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const deco = useRef<monaco.editor.IEditorDecorationsCollection | null>(null)
  const theme = useDev((s) => s.theme)
  const fontSize = useDev((s) => s.fontSize)
  const minimap = useDev((s) => s.minimap)
  const wordWrap = useDev((s) => s.wordWrap)
  const bps = useDev((s) => s.breakpoints[tab.path])
  const debug = useDev((s) => s.debug)

  useEffect(() => {
    const e = monaco.editor.create(host.current!, {
      automaticLayout: true,
      theme,
      fontSize,
      fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
      fontLigatures: true,
      minimap: { enabled: minimap },
      wordWrap: wordWrap ? 'on' : 'off',
      glyphMargin: true,
      lineNumbersMinChars: 4,
      smoothScrolling: true,
      cursorSmoothCaretAnimation: 'on',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true, indentation: true },
      renderWhitespace: 'selection',
      scrollBeyondLastLine: false,
      padding: { top: 6 },
      'semanticHighlighting.enabled': true,
      stickyScroll: { enabled: true },
      fixedOverflowWidgets: true,
      model: null
    })
    ed.current = e
    deco.current = e.createDecorationsCollection()
    editors.set(group, e)
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const p = e.getModel() && [...useDev.getState().groups[group].tabs].find((t) => t.id === useDev.getState().groups[group].active)?.path
      if (p) void save(p).then((ok) => ok && notify(`Saved ${p.split('/').pop()}`))
    })
    e.onDidChangeCursorPosition((ev) => useDev.setState({ cursor: { line: ev.position.lineNumber, col: ev.position.column } }))
    e.onMouseDown((ev) => {
      if (ev.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || ev.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS) {
        if (ev.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS && !ev.event.altKey) return
        const line = ev.target.position?.lineNumber
        const path = useDev.getState().groups[group].active
        if (line && path) toggleBreakpoint(path, line)
      }
    })
    return () => {
      editors.delete(group)
      e.setModel(null)
      e.dispose()
    }
  }, [group]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    ed.current?.updateOptions({ theme, fontSize, minimap: { enabled: minimap }, wordWrap: wordWrap ? 'on' : 'off' })
    monaco.editor.setTheme(theme)
  }, [theme, fontSize, minimap, wordWrap])

  // Show the tab's model, keeping each file's scroll/cursor state.
  const views = useMemo(() => new Map<string, monaco.editor.ICodeEditorViewState | null>(), [])
  useEffect(() => {
    const e = ed.current
    const d = docOf(tab.path)
    if (!e || !d) return
    const prev = e.getModel()
    if (prev && prev !== d.model) views.set(prev.uri.toString(), e.saveViewState())
    if (prev !== d.model) {
      e.setModel(d.model)
      const v = views.get(d.model.uri.toString())
      if (v) e.restoreViewState(v)
    }
    e.updateOptions({ readOnly: false })
    e.focus()
  }, [tab.path, views])

  // Breakpoints and the paused line.
  useEffect(() => {
    const here = debug?.status === 'paused' ? debug.frames.find((f) => f.path === tab.path) : null
    deco.current?.set([
      ...(bps ?? []).map((line) => ({ range: new monaco.Range(line, 1, line, 1), options: { glyphMarginClassName: 'dev-bp', glyphMarginHoverMessage: { value: 'Breakpoint — click to remove' }, stickiness: 1 } })),
      ...(here && debug?.frames[0]?.path === tab.path ? [{ range: new monaco.Range(here.line, 1, here.line, 1), options: { isWholeLine: true, className: 'dev-paused-line', glyphMarginClassName: 'dev-paused-arrow' } }] : [])
    ])
    if (here && debug?.frames[0]?.path === tab.path) ed.current?.revealLineInCenterIfOutsideViewport(here.line)
  }, [bps, debug, tab.path])

  return <div ref={host} className="absolute inset-0" data-testid="dev-editor" />
}

function DiffView({ tab }: { tab: Tab }) {
  const host = useRef<HTMLDivElement>(null)
  const project = useDev((s) => s.project)
  const theme = useDev((s) => s.theme)
  useEffect(() => {
    if (!project) return
    const e = monaco.editor.createDiffEditor(host.current!, { automaticLayout: true, theme, readOnly: true, renderSideBySide: true, fontSize: 12.5, minimap: { enabled: false }, originalEditable: false })
    let gone = false
    const models: monaco.editor.ITextModel[] = []
    void call('dev.git.versions', project.root, tab.path, !!tab.staged)
      .then((v) => {
        if (gone) return
        const lang = docOf(tab.path)?.lang ?? undefined
        const a = monaco.editor.createModel(v.original, lang)
        const b = monaco.editor.createModel(v.modified, lang)
        models.push(a, b)
        e.setModel({ original: a, modified: b })
      })
      .catch((err) => notify(errText(err), 'bad'))
    return () => {
      gone = true
      e.dispose()
      for (const m of models) m.dispose()
    }
  }, [project, tab.path, tab.staged, theme])
  return <div ref={host} className="absolute inset-0" data-testid="dev-diff" />
}

function CommitView({ tab }: { tab: Tab }) {
  const project = useDev((s) => s.project)
  const [text, setText] = useState('Loading…')
  useEffect(() => {
    if (project && tab.hash) void call('dev.git.show', project.root, tab.hash).then(setText, (e) => setText(errText(e)))
  }, [project, tab.hash])
  return (
    <pre className="absolute inset-0 overflow-auto p-3 font-mono text-[12px] leading-[1.45] scroll-thin">
      {text.split('\n').map((l, i) => (
        <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'text-ok' : l.startsWith('-') && !l.startsWith('---') ? 'text-crimson' : l.startsWith('@@') ? 'text-accent' : l.startsWith('diff --git') ? 'mt-2 text-ink' : 'text-muted'}>
          {l || ' '}
        </div>
      ))}
    </pre>
  )
}

function QuickOpen({ onClose }: { onClose: () => void }) {
  const project = useDev((s) => s.project)
  const [files, setFiles] = useState<string[]>([])
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  useEffect(() => {
    if (project) void call('dev.files', project.root).then(setFiles, () => undefined)
  }, [project])
  const hits = useMemo(() => {
    if (!q) return files.slice(0, 50)
    const ql = q.toLowerCase()
    const score = (f: string) => {
      const name = f.split('/').pop()!.toLowerCase()
      if (name.startsWith(ql)) return 0
      if (name.includes(ql)) return 1
      if (f.toLowerCase().includes(ql)) return 2
      let i = 0
      for (const c of f.toLowerCase()) if (c === ql[i]) i++
      return i === ql.length ? 3 : 9
    }
    return files
      .map((f) => [f, score(f)] as const)
      .filter(([, s]) => s < 9)
      .sort((a, b) => a[1] - b[1] || a[0].length - b[0].length)
      .slice(0, 50)
      .map(([f]) => f)
  }, [files, q])
  const go = (f: string | undefined) => {
    if (f) void openFile(f)
    onClose()
  }
  return (
    <div className="absolute inset-0 z-30 flex justify-center bg-black/40 pt-16" onMouseDown={onClose}>
      <div className="h-fit w-[560px] max-w-[90%] overflow-hidden rounded border border-accent/30 bg-[#07101a] shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={q}
          data-testid="dev-quickopen"
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(hits.length - 1, s + 1)))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)))
            else if (e.key === 'Enter') go(hits[sel])
          }}
          placeholder="Go to file…"
          className="w-full border-b border-white/10 bg-transparent px-3 py-2 text-[13px] text-ink outline-none"
        />
        <div className="max-h-[360px] overflow-y-auto scroll-thin">
          {hits.map((f, i) => (
            <button key={f} onMouseDown={() => go(f)} className={`flex w-full items-baseline gap-2 px-3 py-1 text-left ${i === sel ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
              <span className="text-[12.5px] text-ink">{f.split('/').pop()}</span>
              <span className="truncate text-[11px] text-faint">{f.split('/').slice(0, -1).join('/')}</span>
            </button>
          ))}
          {!hits.length && <p className="px-3 py-2 text-[12px] text-faint">No matching files.</p>}
        </div>
      </div>
    </div>
  )
}
