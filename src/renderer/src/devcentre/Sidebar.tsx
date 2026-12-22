// Left sidebar panels.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, File, FilePlus, Folder, FolderOpen, FolderPlus, GitBranch, GitMerge, Loader2, Minus, Pause, Play, Plus, RefreshCw, Square, StepForward, ArrowDownToLine, ArrowUpFromLine, CornerDownRight, Undo2, Check, X, Eye, Trash2, Pencil, Download, Upload } from 'lucide-react'
import type { DebugVar, DevEntry, DevPerf, DevProject, DevSearchHit, DevTask, GitBranch as Branch, GitReview, GitStatus, LspServerInfo, TestRun, TestTarget } from '@shared/devcentre'
import type { RepoSummary } from '@shared/engineering/types'
import { useShallow } from 'zustand/react/shallow'
import { call, errText } from '../lib/rpc'
import { THEMES } from './monaco'
import { allProblems, notify, openFile, openSpecial, reloadAllClean, setProject, useDev } from './state'

export function Sidebar() {
  const left = useDev((s) => s.left)
  const project = useDev((s) => s.project)
  const needs = !['projects', 'extensions', 'performance'].includes(left)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={`dev-panel-${left}`}>
      {needs && !project ? (
        <p className="p-3 text-[12px] text-faint">Open a project first (Projects, at the top of the bar).</p>
      ) : left === 'projects' ? (
        <Projects />
      ) : left === 'files' ? (
        <Files />
      ) : left === 'search' ? (
        <SearchPanel />
      ) : left === 'git' ? (
        <GitPanel />
      ) : left === 'debug' ? (
        <DebugPanel />
      ) : left === 'testing' ? (
        <Testing />
      ) : left === 'diagnostics' ? (
        <Diagnostics />
      ) : left === 'agents' ? (
        <Agents />
      ) : left === 'architecture' ? (
        <Architecture />
      ) : left === 'extensions' ? (
        <Extensions />
      ) : (
        <Performance />
      )}
    </div>
  )
}

const H = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex h-8 shrink-0 items-center gap-1 border-b border-white/10 px-3">
    <span className="font-display text-[10px] tracking-[0.25em] text-muted uppercase">{title}</span>
    <span className="ml-auto flex items-center gap-0.5">{children}</span>
  </div>
)
const B = ({ title, onClick, children, testid, disabled }: { title: string; onClick: () => void; children: ReactNode; testid?: string; disabled?: boolean }) => (
  <button title={title} disabled={disabled} onClick={onClick} data-testid={testid} className="rounded p-1 text-faint hover:bg-white/10 hover:text-ink disabled:opacity-40">
    {children}
  </button>
)
const Body = ({ children }: { children: ReactNode }) => <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">{children}</div>
const guard = async <T,>(p: Promise<T>, ok?: string): Promise<T | null> => {
  try {
    const r = await p
    if (ok) notify(ok)
    return r
  } catch (e) {
    notify(errText(e), 'bad')
    return null
  }
}

// ---------------------------------------------------------------- projects
function Projects() {
  const project = useDev((s) => s.project)
  const [list, setList] = useState<DevProject[]>([])
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const load = () => void call('dev.projects').then(setList, () => undefined)
  useEffect(() => {
    load()
  }, [])
  const opened = async (p: DevProject | null) => {
    if (!p) return
    await setProject(p)
    load()
    useDev.setState({ left: 'files' })
  }
  return (
    <>
      <H title="Projects" />
      <Body>
        <div className="space-y-2 p-3">
          <button className="hud-btn primary w-full" data-testid="dev-open-folder" onClick={async () => opened(await guard(call('dev.open', null)))}>
            <FolderOpen size={12} className="mr-1 inline" /> Open folder…
          </button>
          <div className="flex gap-1">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New project name" className="min-w-0 flex-1 rounded border border-white/10 bg-black/40 px-2 py-1 text-[12px] text-ink outline-none" />
            <button className="hud-btn !py-0.5" disabled={!name.trim() || !!busy} onClick={async () => (setBusy('create'), await opened(await guard(call('dev.createProject', name.trim()), 'Project created (git repository with a README).')), setBusy(''), setName(''))}>
              Create
            </button>
          </div>
          <div className="flex gap-1">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/… (clone)" className="min-w-0 flex-1 rounded border border-white/10 bg-black/40 px-2 py-1 text-[12px] text-ink outline-none" />
            <button className="hud-btn !py-0.5" disabled={!url.trim() || !!busy} onClick={async () => (setBusy('clone'), await opened(await guard(call('dev.clone', url.trim()), 'Repository cloned.')), setBusy(''), setUrl(''))}>
              {busy === 'clone' ? <Loader2 size={11} className="animate-spin" /> : 'Clone'}
            </button>
          </div>
          <p className="text-[11px] leading-snug text-faint">JARVIS can only touch folders you open here. Credentials (.env, keys) are never indexed or shown to agents.</p>
        </div>
        <div className="px-2 pb-2">
          <div className="px-1 pb-1 text-[10px] tracking-[0.2em] text-faint uppercase">Recent</div>
          {list.map((p) => (
            <div key={p.root} className={`group flex items-center rounded px-2 py-1.5 ${project?.root === p.root ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
              <button className="min-w-0 flex-1 text-left" onClick={() => void opened(p)} data-testid={`dev-project-${p.name}`}>
                <div className="truncate text-[12.5px] text-ink">{p.name}</div>
                <div className="truncate text-[10.5px] text-faint">
                  {p.root.replace(/^\/Users\/[^/]+/, '~')}
                  {p.git ? ' · git' : ''}
                </div>
              </button>
              <button className="hidden rounded p-1 text-faint group-hover:block hover:text-crimson" title="Remove from the list (files are not touched)" onClick={async () => (await guard(call('dev.forget', p.root)), project?.root === p.root && (await setProject(null)), load())}>
                <X size={12} />
              </button>
            </div>
          ))}
          {!list.length && <p className="px-2 text-[12px] text-faint">No projects yet.</p>}
        </div>
      </Body>
    </>
  )
}

// ---------------------------------------------------------------- files
/** Expanded folders per project (kept while you switch panels). */
const openDirs = new Map<string, Set<string>>()
function Files() {
  const project = useDev((s) => s.project)!
  const tick = useDev((s) => s.fsTick)
  const [expanded, setExpandedState] = useState<Set<string>>(() => openDirs.get(project.root) ?? new Set(['']))
  const setExpanded = (v: Set<string> | ((s: Set<string>) => Set<string>)) =>
    setExpandedState((cur) => {
      const next = typeof v === 'function' ? v(cur) : v
      openDirs.set(project.root, next)
      return next
    })
  const [entries, setEntries] = useState<Record<string, DevEntry[]>>({})
  const [status, setStatus] = useState<Record<string, string>>({})
  const [sel, setSel] = useState<string>('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [creating, setCreating] = useState<{ dir: string; kind: 'file' | 'folder' } | null>(null)
  const drag = useRef<string | null>(null)

  const loadDir = async (dir: string) => {
    const es = await call('dev.ls', project.root, dir).catch(() => null)
    if (es) setEntries((m) => ({ ...m, [dir]: es }))
  }
  useEffect(() => {
    setEntries({})
    setExpandedState(openDirs.get(project.root) ?? new Set(['']))
  }, [project.root])
  useEffect(() => {
    for (const d of expanded) void loadDir(d)
    if (project.git)
      void call('dev.git.status', project.root).then(
        (s) => setStatus(Object.fromEntries(s.files.map((f) => [f.path, f.conflict ? 'C' : f.x === '?' ? 'U' : f.y !== ' ' ? f.y : f.x]))),
        () => undefined
      )
  }, [project.root, tick, expanded]) // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => useDev.setState((s) => ({ fsTick: s.fsTick + 1 }))
  const dirOf = (p: string) => p.split('/').slice(0, -1).join('/')
  const selDir = () => {
    const all = Object.values(entries).flat()
    const e = all.find((x) => x.path === sel)
    return e ? (e.dir ? e.path : dirOf(e.path)) : ''
  }
  const changedIn = (dir: string) => Object.keys(status).some((p) => p.startsWith(dir + '/'))

  const row = (e: DevEntry, depth: number): ReactNode => {
    const open = expanded.has(e.path)
    const st = status[e.path]
    return (
      <div key={e.path}>
        {renaming === e.path ? (
          <NameInput
            initial={e.name}
            depth={depth}
            onDone={async (n) => {
              setRenaming(null)
              if (n && n !== e.name) {
                const to = [dirOf(e.path), n].filter(Boolean).join('/')
                if (await guard(call('dev.move', project.root, e.path, to))) refresh()
              }
            }}
          />
        ) : (
          <div
            draggable
            onDragStart={() => (drag.current = e.path)}
            onDragOver={(ev) => e.dir && ev.preventDefault()}
            onDrop={async (ev) => {
              ev.preventDefault()
              const from = drag.current
              drag.current = null
              if (!from || !e.dir || from === e.path || dirOf(from) === e.path) return
              if (!window.confirm(`Move ${from} into ${e.path}/?`)) return
              if (await guard(call('dev.move', project.root, from, `${e.path}/${from.split('/').pop()}`))) refresh()
            }}
            onClick={() => {
              setSel(e.path)
              if (e.dir) setExpanded((s) => (s.has(e.path) ? (s.delete(e.path), new Set(s)) : new Set(s).add(e.path)))
              else void openFile(e.path)
            }}
            onDoubleClick={() => !e.dir && setRenaming(e.path)}
            data-testid={`dev-file-${e.path}`}
            className={`group flex cursor-pointer items-center gap-1 py-[3px] pr-2 text-[12.5px] ${sel === e.path ? 'bg-accent-soft' : 'hover:bg-white/5'} ${e.ignored ? 'opacity-45' : ''}`}
            style={{ paddingLeft: 8 + depth * 12 }}
            title={e.sensitive ? `${e.path} — credentials: never indexed or shown to agents` : e.path}
          >
            {e.dir ? open ? <ChevronDown size={12} className="shrink-0 text-faint" /> : <ChevronRight size={12} className="shrink-0 text-faint" /> : <span className="w-3 shrink-0" />}
            {e.dir ? <Folder size={13} className="shrink-0 text-accent/70" /> : <File size={13} className={`shrink-0 ${e.sensitive ? 'text-amber' : 'text-faint'}`} />}
            <span className={`truncate ${st === 'M' ? 'text-amber' : st === 'U' || st === 'A' ? 'text-ok' : st === 'D' ? 'text-crimson line-through' : st === 'C' ? 'text-crimson' : e.dir && changedIn(e.path) ? 'text-amber/80' : 'text-ink/90'}`}>{e.name}</span>
            {st && <span className="ml-auto text-[10px] text-faint">{st}</span>}
            <span className={`${st ? '' : 'ml-auto'} hidden gap-0.5 group-hover:flex`}>
              <button title="Rename" className="text-faint hover:text-ink" onClick={(ev) => (ev.stopPropagation(), setRenaming(e.path))}>
                <Pencil size={11} />
              </button>
              <button
                title="Move to Trash"
                className="text-faint hover:text-crimson"
                onClick={async (ev) => {
                  ev.stopPropagation()
                  if (!window.confirm(`Move ${e.path} to the Trash? You can restore it from the Trash in Finder.`)) return
                  if (await guard(call('dev.trash', project.root, e.path), 'Moved to the Trash.')) refresh()
                }}
              >
                <Trash2 size={11} />
              </button>
            </span>
          </div>
        )}
        {e.dir && open && (
          <>
            {creating?.dir === e.path && <NameInput initial="" depth={depth + 1} onDone={(n) => void create(n)} />}
            {(entries[e.path] ?? []).map((c) => row(c, depth + 1))}
          </>
        )}
      </div>
    )
  }
  const create = async (n: string | null) => {
    const c = creating
    setCreating(null)
    if (!n || !c) return
    const p = await guard(call('dev.newEntry', project.root, [c.dir, n].filter(Boolean).join('/'), c.kind))
    if (!p) return
    refresh()
    if (c.kind === 'file') void openFile(p)
  }
  const startCreate = (kind: 'file' | 'folder') => {
    const dir = selDir()
    setExpanded((s) => new Set(s).add(dir))
    setCreating({ dir, kind })
  }
  return (
    <>
      <H title={project.name}>
        <B title="New file" onClick={() => startCreate('file')} testid="dev-new-file">
          <FilePlus size={13} />
        </B>
        <B title="New folder" onClick={() => startCreate('folder')}>
          <FolderPlus size={13} />
        </B>
        <B title="Reveal in Finder" onClick={() => void call('dev.reveal', project.root, sel)}>
          <Eye size={13} />
        </B>
        <B title="Refresh" onClick={refresh}>
          <RefreshCw size={13} />
        </B>
        <B title="Collapse all" onClick={() => setExpanded(new Set(['']))}>
          <Minus size={13} />
        </B>
      </H>
      <Body>
        <div className="py-1" data-testid="dev-tree">
          {creating?.dir === '' && <NameInput initial="" depth={0} onDone={(n) => void create(n)} />}
          {(entries[''] ?? []).map((e) => row(e, 0))}
        </div>
      </Body>
    </>
  )
}

function NameInput({ initial, depth, onDone }: { initial: string; depth: number; onDone: (name: string | null) => void }) {
  const [v, setV] = useState(initial)
  return (
    <div style={{ paddingLeft: 22 + depth * 12 }} className="pr-2 py-[2px]">
      <input
        autoFocus
        value={v}
        data-testid="dev-name-input"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onDone(v.trim() || null)}
        onKeyDown={(e) => (e.key === 'Enter' ? onDone(v.trim() || null) : e.key === 'Escape' ? onDone(null) : undefined)}
        className="w-full rounded border border-accent/50 bg-black/60 px-1 text-[12.5px] text-ink outline-none"
      />
    </div>
  )
}

// ---------------------------------------------------------------- search
function SearchPanel() {
  const project = useDev((s) => s.project)!
  const [q, setQ] = useState('')
  const [o, setO] = useState({ regex: false, caseSensitive: false, wholeWord: false })
  const [hits, setHits] = useState<DevSearchHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (!q.trim()) return setHits(null)
    setBusy(true)
    setHits(await guard(call('dev.search', project.root, q, o)))
    setBusy(false)
  }
  const grouped = useMemo(() => {
    const m = new Map<string, DevSearchHit[]>()
    for (const h of hits ?? []) m.set(h.path, [...(m.get(h.path) ?? []), h])
    return [...m.entries()]
  }, [hits])
  const toggle = (k: keyof typeof o, label: string) => (
    <button title={k} onClick={() => setO({ ...o, [k]: !o[k] })} className={`rounded px-1.5 text-[11px] ${o[k] ? 'bg-accent/30 text-ink' : 'text-faint hover:text-ink'}`}>
      {label}
    </button>
  )
  return (
    <>
      <H title="Search" />
      <div className="space-y-1 border-b border-white/5 p-2">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void run()} placeholder="Search the project (Enter)" data-testid="dev-search-input" className="w-full rounded border border-white/10 bg-black/40 px-2 py-1 text-[12.5px] text-ink outline-none focus:border-accent/50" />
        <div className="flex items-center gap-1">
          {toggle('caseSensitive', 'Aa')}
          {toggle('wholeWord', 'ab|')}
          {toggle('regex', '.*')}
          <span className="ml-auto text-[11px] text-faint">{busy ? 'Searching…' : hits ? `${hits.length}${hits.length >= 1000 ? '+' : ''} results in ${grouped.length} files` : ''}</span>
        </div>
      </div>
      <Body>
        <div data-testid="dev-search-results">
          {grouped.map(([path, hs]) => (
            <div key={path} className="py-0.5">
              <div className="truncate px-2 text-[12px] text-ink">{path}</div>
              {hs.slice(0, 100).map((h, i) => (
                <button key={i} onClick={() => void openFile(h.path, { line: h.line })} className="block w-full truncate px-4 py-[1px] text-left font-mono text-[11.5px] text-muted hover:bg-white/5">
                  <span className="text-faint">{h.line}</span> {h.text.trim()}
                </button>
              ))}
            </div>
          ))}
        </div>
      </Body>
    </>
  )
}

// ---------------------------------------------------------------- git
function GitPanel() {
  const project = useDev((s) => s.project)!
  const tick = useDev((s) => s.gitTick)
  const [st, setSt] = useState<GitStatus | null>(null)
  const [branches, setBranches] = useState<Branch[]>([])
  const [msg, setMsg] = useState('')
  const [review, setReview] = useState<GitReview | null>(null)
  const [busy, setBusy] = useState('')
  const load = async () => {
    setSt(await call('dev.git.status', project.root).catch(() => null))
    setBranches(await call('dev.git.branches', project.root).catch(() => []))
  }
  useEffect(() => {
    void load()
  }, [project.root, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const after = async () => {
    useDev.setState((s) => ({ gitTick: s.gitTick + 1, fsTick: s.fsTick + 1 }))
    await reloadAllClean()
  }
  const act = async (label: string, p: () => Promise<unknown>, ok?: string) => {
    setBusy(label)
    const r = await guard(p(), ok)
    setBusy('')
    await after()
    return r
  }
  if (!st) return <H title="Git" />
  if (!st.repo)
    return (
      <>
        <H title="Git" />
        <p className="p-3 text-[12px] text-faint">This folder is not a git repository. Run “git init” in the terminal to start tracking changes.</p>
      </>
    )
  const staged = st.files.filter((f) => f.x !== ' ' && f.x !== '?' && !f.conflict)
  const changes = st.files.filter((f) => (f.y !== ' ' || f.x === '?') && !f.conflict)
  const conflicts = st.files.filter((f) => f.conflict)
  const local = branches.filter((b) => !b.remote)
  const fileRow = (f: GitStatus['files'][number], isStaged: boolean) => (
    <div key={`${isStaged}-${f.path}`} className="group flex items-center gap-1 px-2 py-[2px] text-[12px] hover:bg-white/5">
      <button className="min-w-0 flex-1 truncate text-left text-ink/90" title="Show changes" onClick={() => openSpecial({ id: `diff:${isStaged ? 's' : 'w'}:${f.path}`, kind: 'diff', path: f.path, title: f.path.split('/').pop()!, dirty: false, staged: isStaged })}>
        {f.path.split('/').pop()} <span className="text-[10.5px] text-faint">{f.path.split('/').slice(0, -1).join('/')}</span>
      </button>
      <span className="hidden gap-0.5 group-hover:flex">
        <button title="Open file" className="text-faint hover:text-ink" onClick={() => void openFile(f.path)}>
          <File size={11} />
        </button>
        {isStaged ? (
          <button title="Unstage" className="text-faint hover:text-ink" onClick={() => void act('unstage', () => call('dev.git.unstage', project.root, [f.path]))}>
            <Minus size={12} />
          </button>
        ) : (
          <>
            <button title="Discard changes" className="text-faint hover:text-crimson" onClick={() => window.confirm(`Discard your changes to ${f.path}? ${f.x === '?' ? 'The new file goes to the Trash.' : 'This cannot be undone.'}`) && void act('discard', () => call('dev.git.discard', project.root, [f.path], true))}>
              <Undo2 size={11} />
            </button>
            <button title="Stage" className="text-faint hover:text-ink" onClick={() => void act('stage', () => call('dev.git.stage', project.root, [f.path]))}>
              <Plus size={12} />
            </button>
          </>
        )}
      </span>
      <span className={`w-3 text-center text-[10.5px] ${f.x === '?' ? 'text-ok' : (isStaged ? f.x : f.y) === 'D' ? 'text-crimson' : 'text-amber'}`}>{f.x === '?' ? 'U' : isStaged ? f.x : f.y}</span>
    </div>
  )
  return (
    <>
      <H title="Git">
        <B title="Pull (fast-forward only)" disabled={!!busy} onClick={() => void act('pull', () => call('dev.git.pull', project.root), 'Pulled.')}>
          <Download size={13} />
        </B>
        <B
          title="Push…"
          disabled={!!busy}
          testid="dev-git-push"
          onClick={() => window.confirm(`Push ${st.branch} to ${st.upstream ?? 'its remote'}${st.ahead ? ` (${st.ahead} commit${st.ahead === 1 ? '' : 's'})` : ''}?\n\nThis publishes your commits outside this Mac. It is never a force-push.`) && void act('push', () => call('dev.git.push', project.root, true), 'Pushed.')}
        >
          <Upload size={13} />
        </B>
        <B title="Refresh" onClick={() => void after()}>
          <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />
        </B>
      </H>
      <Body>
        <div className="space-y-2 p-2">
          <div className="flex items-center gap-1 text-[12px]">
            <GitBranch size={12} className="text-accent" />
            <select
              value={st.branch ?? ''}
              data-testid="dev-git-branch"
              onChange={(e) => {
                const v = e.target.value
                if (v === '__new') {
                  const n = window.prompt('New branch name (from the current commit)')
                  if (n) void act('branch', () => call('dev.git.checkout', project.root, n.trim(), true), `Created and switched to ${n}.`)
                } else if (v) void act('checkout', () => call('dev.git.checkout', project.root, v), `Switched to ${v}.`)
              }}
              className="min-w-0 flex-1 rounded border border-white/10 bg-black/40 px-1 py-0.5 text-ink"
            >
              {!st.branch && <option value="">(detached)</option>}
              {local.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
              {branches
                .filter((b) => b.remote && !local.some((l) => b.name.endsWith(`/${l.name}`)))
                .slice(0, 30)
                .map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name} (remote)
                  </option>
                ))}
              <option value="__new">+ New branch…</option>
            </select>
            <span className="text-[11px] text-faint" title="Commits ahead / behind the upstream">
              ↑{st.ahead} ↓{st.behind}
            </span>
          </div>
          {st.merging && (
            <div className="rounded border border-amber/40 bg-amber/10 p-2 text-[12px] text-amber">
              Merge in progress{conflicts.length ? ` — ${conflicts.length} conflict(s)` : ''}. Resolve, stage and commit, or{' '}
              <button className="underline" onClick={() => window.confirm('Abort the merge and return to the state before it?') && void act('abort', () => call('dev.git.abortMerge', project.root), 'Merge aborted.')}>
                abort the merge
              </button>
              .
            </div>
          )}
          <textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={3} placeholder={`Commit message (on ${st.branch ?? 'HEAD'})`} data-testid="dev-commit-msg" className="w-full resize-none rounded border border-white/10 bg-black/40 px-2 py-1 text-[12.5px] text-ink outline-none focus:border-accent/50" />
          <div className="flex gap-1">
            <button className="hud-btn primary flex-1 !py-1" disabled={!msg.trim() || !staged.length || !!busy || conflicts.length > 0} data-testid="dev-commit" onClick={async () => (await act('commit', () => call('dev.git.commit', project.root, msg), 'Committed.')) && (setMsg(''), setReview(null))}>
              <Check size={12} className="mr-1 inline" /> Commit {staged.length ? `(${staged.length})` : ''}
            </button>
            <button className="hud-btn !py-1" title="Review what is staged before committing" disabled={!staged.length} data-testid="dev-git-review" onClick={async () => setReview(await guard(call('dev.git.review', project.root)))}>
              Review
            </button>
          </div>
          {review && <ReviewCard r={review} onUse={() => setMsg(review.suggestedMessage)} />}
        </div>
        {conflicts.length > 0 && <Section title={`Conflicts (${conflicts.length})`}>{conflicts.map((f) => fileRow(f, false))}</Section>}
        <Section title={`Staged (${staged.length})`} action={staged.length ? <button className="text-faint hover:text-ink" title="Unstage all" onClick={() => void act('unstage', () => call('dev.git.unstage', project.root, staged.map((f) => f.path)))}><Minus size={12} /></button> : null}>
          {staged.map((f) => fileRow(f, true))}
        </Section>
        <Section title={`Changes (${changes.length})`} action={changes.length ? <button className="text-faint hover:text-ink" title="Stage all" data-testid="dev-stage-all" onClick={() => void act('stage', () => call('dev.git.stage', project.root, changes.map((f) => f.path)))}><Plus size={12} /></button> : null}>
          {changes.map((f) => fileRow(f, false))}
        </Section>
        <Section title="Merge a branch into this one">
          <div className="flex gap-1 px-2 pb-2">
            <select id="dev-merge-from" className="min-w-0 flex-1 rounded border border-white/10 bg-black/40 px-1 py-0.5 text-[12px] text-ink">
              {branches.filter((b) => !b.current).map((b) => (
                <option key={b.name}>{b.name}</option>
              ))}
            </select>
            <button
              className="hud-btn !py-0.5"
              onClick={async () => {
                const from = (document.getElementById('dev-merge-from') as HTMLSelectElement | null)?.value
                if (!from || !window.confirm(`Merge ${from} into ${st.branch}?`)) return
                const r = (await act('merge', () => call('dev.git.merge', project.root, from))) as { ok: boolean; message: string } | null
                if (r) notify(r.message, r.ok ? 'ok' : 'warn')
              }}
            >
              <GitMerge size={12} />
            </button>
          </div>
        </Section>
      </Body>
    </>
  )
}

function ReviewCard({ r, onUse }: { r: GitReview; onUse: () => void }) {
  const sev = { critical: 'text-crimson', high: 'text-crimson', medium: 'text-amber', low: 'text-muted', info: 'text-faint' }
  return (
    <div className="rounded border border-accent/25 bg-accent/5 p-2 text-[12px]" data-testid="dev-review">
      <div className="text-ink">{r.summary}</div>
      {r.suggestedMessage && (
        <button className="mt-1 text-[11.5px] text-accent hover:underline" onClick={onUse}>
          Use “{r.suggestedMessage}”
        </button>
      )}
      <div className="mt-1 space-y-1">
        {r.findings.slice(0, 30).map((f, i) => (
          <div key={i}>
            <span className={`${sev[f.severity]} uppercase text-[10px]`}>{f.severity}</span> <span className="text-muted">{f.message}</span>{' '}
            <button className="text-faint hover:text-ink" onClick={() => f.file && void openFile(f.file, { line: f.line ?? 1 })}>
              {f.file}
              {f.line ? `:${f.line}` : ''}
            </button>
          </div>
        ))}
        {!r.findings.length && <div className="text-ok">No problems found by the pre-commit checks.</div>}
      </div>
      <p className="mt-1 text-[10.5px] text-faint">For a deeper review, ask the Code Review Agent on the right.</p>
    </div>
  )
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="border-t border-white/5">
      <div className="flex items-center px-2 py-1">
        <button className="flex flex-1 items-center gap-1 text-[10.5px] tracking-[0.15em] text-muted uppercase" onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />} {title}
        </button>
        {action}
      </div>
      {open && children}
    </div>
  )
}

// ---------------------------------------------------------------- run & debug
function DebugPanel() {
  const project = useDev((s) => s.project)!
  const debug = useDev((s) => s.debug)
  const bps = useDev((s) => s.breakpoints)
  const g = useDev((s) => s.groups[s.activeGroup])
  const current = g?.tabs.find((t) => t.id === g.active)
  const [program, setProgram] = useState(() => localStorage.getItem(`jarvis.devcentre.debug:${project.root}`) ?? '')
  const [args, setArgs] = useState('')
  const [scopes, setScopes] = useState<{ name: string; ref: string }[]>([])
  const [frame, setFrame] = useState<string | null>(null)
  useEffect(() => {
    setScopes(debug?.scopes ?? [])
    setFrame(debug?.frames[0]?.id ?? null)
  }, [debug])
  const running = debug && debug.status !== 'exited'
  const start = async () => {
    const p = program.trim() || current?.path
    if (!p) return notify('Choose a .js or .ts file to run.', 'warn')
    if (!/\.(m?[jt]s|c[jt]s)$/.test(p)) return notify('The debugger runs JavaScript and TypeScript files on Node.js.', 'warn')
    localStorage.setItem(`jarvis.devcentre.debug:${project.root}`, p)
    setProgram(p)
    useDev.setState({ debugOutput: [], bottom: 'debug' })
    useDev.getState().setPrefs({ open: { ...useDev.getState().open, bottom: true } })
    const st = await guard(call('dev.debug.start', project.root, p, args.split(' ').filter(Boolean), bps))
    if (st) useDev.setState({ debug: st })
  }
  const ctl = (a: 'continue' | 'pause' | 'stepOver' | 'stepInto' | 'stepOut') => debug && void guard(call('dev.debug.control', debug.id, a))
  return (
    <>
      <H title="Run & Debug" />
      <Body>
        <div className="space-y-2 p-2 text-[12px]">
          <label className="block text-[10.5px] tracking-[0.15em] text-faint uppercase">Program (Node.js)</label>
          <input value={program} onChange={(e) => setProgram(e.target.value)} placeholder={current?.path ?? 'src/index.ts'} className="w-full rounded border border-white/10 bg-black/40 px-2 py-1 text-ink outline-none" data-testid="dev-debug-program" />
          <input value={args} onChange={(e) => setArgs(e.target.value)} placeholder="Arguments" className="w-full rounded border border-white/10 bg-black/40 px-2 py-1 text-ink outline-none" />
          <div className="flex flex-wrap gap-1">
            {!running ? (
              <button className="hud-btn primary !py-1" onClick={() => void start()} data-testid="dev-debug-start">
                <Play size={11} className="mr-1 inline" /> Start debugging
              </button>
            ) : (
              <>
                {debug!.status === 'paused' ? (
                  <button className="hud-btn !py-1" title="Continue" onClick={() => ctl('continue')} data-testid="dev-debug-continue">
                    <Play size={12} />
                  </button>
                ) : (
                  <button className="hud-btn !py-1" title="Pause" onClick={() => ctl('pause')}>
                    <Pause size={12} />
                  </button>
                )}
                <button className="hud-btn !py-1" title="Step over" disabled={debug!.status !== 'paused'} onClick={() => ctl('stepOver')} data-testid="dev-debug-stepover">
                  <StepForward size={12} />
                </button>
                <button className="hud-btn !py-1" title="Step into" disabled={debug!.status !== 'paused'} onClick={() => ctl('stepInto')}>
                  <ArrowDownToLine size={12} />
                </button>
                <button className="hud-btn !py-1" title="Step out" disabled={debug!.status !== 'paused'} onClick={() => ctl('stepOut')}>
                  <ArrowUpFromLine size={12} />
                </button>
                <button className="hud-btn danger !py-1" title="Stop" onClick={() => void call('dev.debug.stop', debug!.id)}>
                  <Square size={12} />
                </button>
              </>
            )}
          </div>
          <p className="text-[11px] leading-snug text-faint">Click the gutter left of a line number to set a breakpoint. TypeScript runs with Node’s built-in type stripping (Node 22.6+).</p>
          {debug && (
            <div className="text-[11.5px] text-muted" data-testid="dev-debug-status">
              {debug.program}: <span className={debug.status === 'paused' ? 'text-amber' : debug.status === 'exited' ? 'text-faint' : 'text-ok'}>{debug.status}</span>
              {debug.status === 'paused' && debug.reason ? ` (${debug.reason})` : ''}
              {debug.status === 'exited' ? ` · exit code ${debug.exitCode}` : ''}
            </div>
          )}
        </div>
        {debug?.status === 'paused' && (
          <>
            <Section title="Call stack">
              {debug.frames.slice(0, 40).map((f) => (
                <button
                  key={f.id}
                  onClick={async () => {
                    setFrame(f.id)
                    if (f.path && !f.path.startsWith('/')) void openFile(f.path, { line: f.line, col: f.col })
                    setScopes(await call('dev.debug.scopes', debug.id, f.id).catch(() => []))
                  }}
                  className={`flex w-full items-baseline gap-1 px-3 py-[2px] text-left text-[12px] ${frame === f.id ? 'bg-accent-soft' : 'hover:bg-white/5'}`}
                >
                  <span className="truncate text-ink">{f.name}</span>
                  <span className="ml-auto shrink-0 text-[10.5px] text-faint">
                    {f.path?.split('/').pop() ?? 'internal'}:{f.line}
                  </span>
                </button>
              ))}
            </Section>
            <Section title="Variables">
              <div data-testid="dev-debug-vars">
                {scopes.map((s, i) => (
                  <VarNode key={s.ref} id={debug.id} v={{ name: s.name, value: '', type: 'scope', ref: s.ref }} depth={0} open={i < 3} />
                ))}
              </div>
            </Section>
          </>
        )}
        <Section title="Breakpoints">
          {Object.entries(bps).flatMap(([p, ls]) =>
            ls.map((l) => (
              <button key={`${p}:${l}`} onClick={() => void openFile(p, { line: l })} className="flex w-full items-center gap-1 px-3 py-[2px] text-left text-[12px] hover:bg-white/5">
                <span className="h-2 w-2 rounded-full bg-crimson" /> {p.split('/').pop()}:{l}
              </button>
            ))
          )}
          {!Object.keys(bps).length && <p className="px-3 pb-2 text-[11.5px] text-faint">None.</p>}
        </Section>
      </Body>
    </>
  )
}

function VarNode({ id, v, depth, open: initial = false }: { id: number; v: DebugVar; depth: number; open?: boolean }) {
  const [open, setOpen] = useState(initial)
  const [kids, setKids] = useState<DebugVar[] | null>(null)
  useEffect(() => {
    if (open && v.ref && !kids) void call('dev.debug.variables', id, v.ref).then(setKids, () => setKids([]))
  }, [open, v.ref, kids, id])
  return (
    <div>
      <button onClick={() => v.ref && setOpen(!open)} className="flex w-full items-baseline gap-1 py-[1px] text-left text-[12px] hover:bg-white/5" style={{ paddingLeft: 10 + depth * 12 }}>
        {v.ref ? open ? <ChevronDown size={10} className="shrink-0 text-faint" /> : <ChevronRight size={10} className="shrink-0 text-faint" /> : <span className="w-[10px]" />}
        <span className={v.type === 'scope' ? 'text-muted uppercase text-[10.5px] tracking-wider' : 'text-accent'}>{v.name}</span>
        {v.type !== 'scope' && <span className="truncate font-mono text-[11.5px] text-ink/80">{v.value}</span>}
      </button>
      {open && kids?.map((k) => <VarNode key={k.name} id={id} v={k} depth={depth + 1} />)}
    </div>
  )
}

// ---------------------------------------------------------------- testing
function Testing() {
  const project = useDev((s) => s.project)!
  const [target, setTarget] = useState<TestTarget | null | undefined>(undefined)
  const [history, setHistory] = useState<Omit<TestRun, 'output'>[]>([])
  const [running, setRunning] = useState(false)
  const [name, setName] = useState('')
  const [q, setQ] = useState('')
  const load = () => void call('dev.test.history', project.root).then(setHistory, () => undefined)
  useEffect(() => {
    void call('dev.test.target', project.root).then(setTarget, () => setTarget(null))
    load()
  }, [project.root]) // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (file?: string, n?: string) => {
    setRunning(true)
    useDev.setState({ testLines: [], bottom: 'tests' })
    useDev.getState().setPrefs({ open: { ...useDev.getState().open, bottom: true } })
    const r = await guard(call('dev.test.run', project.root, file, n))
    setRunning(false)
    load()
    if (r) notify(`${r.passed} passed, ${r.failed} failed${r.skipped ? `, ${r.skipped} skipped` : ''}`, r.ok ? 'ok' : 'warn')
  }
  const current = useDev((s) => s.groups[s.activeGroup]?.active)
  const files = (target?.files ?? []).filter((f) => !q || f.toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <H title="Testing">
        {running ? (
          <B title="Stop" onClick={() => void call('dev.test.cancel', project.root)}>
            <Square size={12} />
          </B>
        ) : null}
      </H>
      <Body>
        {target === undefined ? (
          <p className="p-3 text-[12px] text-faint">Detecting the test framework…</p>
        ) : !target ? (
          <p className="p-3 text-[12px] text-faint">No test framework detected (Vitest, Jest, Mocha, pytest, go test, cargo test, swift test or an npm test script).</p>
        ) : (
          <div className="space-y-2 p-2 text-[12px]">
            <div className="text-muted">
              Framework: <span className="text-ink">{target.runner}</span> · {target.files.length} test file(s) · runs sandboxed (no network)
            </div>
            <div className="flex flex-wrap gap-1">
              <button className="hud-btn primary !py-1" disabled={running} onClick={() => void run()} data-testid="dev-test-all">
                {running ? <Loader2 size={11} className="mr-1 inline animate-spin" /> : <Play size={11} className="mr-1 inline" />} Run all
              </button>
              {current && target.files.includes(current) && (
                <button className="hud-btn !py-1" disabled={running} onClick={() => void run(current)}>
                  Run this file
                </button>
              )}
            </div>
            <div className="flex gap-1">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Test name (runs matching tests)" className="min-w-0 flex-1 rounded border border-white/10 bg-black/40 px-2 py-0.5 text-ink outline-none" />
              <button className="hud-btn !py-0.5" disabled={running || !name.trim()} onClick={() => void run(current && target.files.includes(current) ? current : undefined, name.trim())}>
                Run
              </button>
            </div>
          </div>
        )}
        {target && (
          <Section title={`Test files (${target.files.length})`}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="mx-2 mb-1 w-[calc(100%-1rem)] rounded border border-white/10 bg-black/40 px-2 py-0.5 text-[12px] text-ink outline-none" />
            {files.slice(0, 300).map((f) => (
              <div key={f} className="group flex items-center gap-1 px-3 py-[2px] text-[12px] hover:bg-white/5">
                <button className="min-w-0 flex-1 truncate text-left text-ink/90" onClick={() => void openFile(f)}>
                  {f}
                </button>
                <button className="hidden text-faint group-hover:block hover:text-ok" title="Run this file" disabled={running} onClick={() => void run(f)}>
                  <Play size={11} />
                </button>
              </div>
            ))}
          </Section>
        )}
        <Section title="History">
          {history.map((h) => (
            <details key={h.id} className="px-3 py-[2px] text-[12px]">
              <summary className="cursor-pointer">
                <span className={h.ok ? 'text-ok' : 'text-crimson'}>{h.ok ? '✓' : '✗'}</span> <span className="text-ink/90">{h.target}</span>{' '}
                <span className="text-[10.5px] text-faint">
                  {h.passed}✓ {h.failed}✗ · {(h.ms / 1000).toFixed(1)}s · {new Date(h.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                </span>
              </summary>
              {h.failures.map((f, i) => (
                <div key={i} className="ml-3 border-l border-crimson/40 pl-2 text-[11.5px] text-muted">
                  <div className="text-crimson">{f.name}</div>
                  <div className="whitespace-pre-wrap">{f.message.slice(0, 400)}</div>
                </div>
              ))}
              <button className="ml-3 text-[11px] text-accent hover:underline" onClick={async () => useDev.setState({ testLines: (await call('dev.test.output', h.id)).split('\n'), bottom: 'tests' })}>
                Show output
              </button>
              {!h.ok && (
                <button className="ml-3 text-[11px] text-accent hover:underline" onClick={() => askAgent('debugger', `These tests failed (${h.target}). Diagnose the root cause and propose a fix:\n${h.failures.map((f) => `- ${f.name}: ${f.message.slice(0, 300)}`).join('\n')}`)}>
                  Diagnose with the Debugging Agent
                </button>
              )}
            </details>
          ))}
          {!history.length && <p className="px-3 pb-2 text-[11.5px] text-faint">No runs yet.</p>}
        </Section>
      </Body>
    </>
  )
}

/** Hand a request to an agent in the right panel (prefilled; you press send). */
export function askAgent(role: string, text: string): void {
  useDev.setState({ agentKey: `chat:${role}` })
  useDev.getState().setPrefs({ open: { ...useDev.getState().open, right: true } })
  window.dispatchEvent(new CustomEvent('dev-agent-prefill', { detail: { role, text } }))
}

// ---------------------------------------------------------------- diagnostics
function Diagnostics() {
  useDev((s) => s.lspProblems)
  useDev((s) => s.toolProblems)
  const ps = allProblems()
  const errors = ps.filter((p) => p.severity === 'error')
  const warnings = ps.filter((p) => p.severity === 'warning')
  const byFile = [...ps.reduce((m, p) => m.set(p.path, (m.get(p.path) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  return (
    <>
      <H title="Diagnostics" />
      <Body>
        <div className="grid grid-cols-2 gap-2 p-2">
          <Stat label="Errors" value={errors.length} tone={errors.length ? 'text-crimson' : 'text-ok'} />
          <Stat label="Warnings" value={warnings.length} tone={warnings.length ? 'text-amber' : 'text-ok'} />
        </div>
        <p className="px-3 text-[11.5px] text-faint">Live diagnostics come from the language servers for open files. Run project-wide checks (TypeScript, ESLint, Ruff, cargo) from the Problems tab below.</p>
        <div className="flex gap-1 p-2">
          <button className="hud-btn !py-1" onClick={() => (useDev.setState({ bottom: 'problems' }), useDev.getState().setPrefs({ open: { ...useDev.getState().open, bottom: true } }))}>
            Open Problems
          </button>
          {errors.length > 0 && (
            <button className="hud-btn !py-1" onClick={() => askAgent('debugger', `Fix these errors:\n${errors.slice(0, 25).map((e) => `- ${e.path}:${e.line} ${e.message.split('\n')[0]}`).join('\n')}`)}>
              Ask the Debugging Agent
            </button>
          )}
        </div>
        <Section title="Files with the most problems">
          {byFile.slice(0, 40).map(([f, n]) => (
            <button key={f} className="flex w-full px-3 py-[2px] text-left text-[12px] hover:bg-white/5" onClick={() => void openFile(f)}>
              <span className="truncate text-ink/90">{f}</span>
              <span className="ml-auto text-faint">{n}</span>
            </button>
          ))}
        </Section>
      </Body>
    </>
  )
}
const Stat = ({ label, value, tone }: { label: string; value: number | string; tone?: string }) => (
  <div className="rounded border border-white/10 bg-black/30 px-2 py-1.5">
    <div className={`font-display text-[18px] ${tone ?? 'text-ink'}`}>{value}</div>
    <div className="text-[10px] tracking-[0.2em] text-faint uppercase">{label}</div>
  </div>
)

// ---------------------------------------------------------------- AI agents (workflow)
const STAGE_LABEL: Record<string, string> = { planning: 'Architect is planning', 'awaiting-plan-approval': 'Plan ready — needs your approval', implementing: 'Claude Code is implementing', checking: 'Running diagnostics', testing: 'Testing Agent is running tests', reviewing: 'Code Review Agent is reviewing', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled', paused: 'Paused' }
function Agents() {
  const project = useDev((s) => s.project)!
  const tasks = useDev((s) => s.tasks)
  const [objective, setObjective] = useState('')
  const [mode, setMode] = useState<'approval' | 'autonomous'>('approval')
  const [sel, setSel] = useState<number | null>(null)
  useEffect(() => {
    void call('dev.task.list', project.root).then((ts) => useDev.setState((s) => ({ tasks: { ...s.tasks, ...Object.fromEntries(ts.map((t) => [t.id, t])) } })), () => undefined)
  }, [project.root])
  const list = Object.values(tasks)
    .filter((t) => t.root === project.root)
    .sort((a, b) => b.id - a.id)
  const t = list.find((x) => x.id === sel) ?? null
  return (
    <>
      <H title="Engineering agents" />
      <Body>
        <div className="space-y-2 p-2">
          <textarea value={objective} onChange={(e) => setObjective(e.target.value)} rows={3} placeholder="Describe a feature or problem. The Architect plans it, you approve, Claude Code builds it, then diagnostics, tests and a code review run." className="w-full resize-none rounded border border-white/10 bg-black/40 px-2 py-1 text-[12.5px] text-ink outline-none focus:border-accent/50" data-testid="dev-task-objective" />
          <div className="flex items-center gap-1">
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="rounded border border-white/10 bg-black/40 px-1 py-0.5 text-[12px] text-ink" title="How Claude Code may act while implementing">
              <option value="approval">Approve each change</option>
              <option value="autonomous">Autonomous (risky actions still ask)</option>
            </select>
            <button
              className="hud-btn primary ml-auto !py-1"
              disabled={objective.trim().length < 3}
              data-testid="dev-task-start"
              onClick={async () => {
                const r = await guard(call('dev.task.create', project.root, objective.trim(), mode))
                if (r) (useDev.setState((s) => ({ tasks: { ...s.tasks, [r.id]: r } })), setSel(r.id), setObjective(''))
              }}
            >
              Start
            </button>
          </div>
        </div>
        {t ? <TaskView t={t} back={() => setSel(null)} /> : null}
        {!t &&
          list.map((x) => (
            <button key={x.id} onClick={() => setSel(x.id)} className="block w-full border-t border-white/5 px-3 py-1.5 text-left hover:bg-white/5">
              <div className="line-clamp-2 text-[12.5px] text-ink">{x.objective}</div>
              <div className={`text-[11px] ${x.stage === 'failed' ? 'text-crimson' : x.stage === 'completed' ? 'text-ok' : x.stage === 'awaiting-plan-approval' ? 'text-amber' : 'text-accent'}`}>
                {!['completed', 'failed', 'cancelled', 'paused', 'awaiting-plan-approval'].includes(x.stage) && <Loader2 size={10} className="mr-1 inline animate-spin" />}
                {STAGE_LABEL[x.stage] ?? x.stage}
              </div>
            </button>
          ))}
        {!t && !list.length && <p className="px-3 text-[11.5px] text-faint">No tasks yet. The roles (Architect, Frontend, Backend, Database, Debugging, Testing, Security, Code Review) all run through your Claude Code; nothing runs unless you start it.</p>}
      </Body>
    </>
  )
}

function TaskView({ t, back }: { t: DevTask; back: () => void }) {
  const [plan, setPlan] = useState(t.plan ?? '')
  useEffect(() => {
    setPlan(t.plan ?? '')
  }, [t.plan])
  const active = ['planning', 'implementing', 'checking', 'testing', 'reviewing'].includes(t.stage)
  const steps = ['planning', 'awaiting-plan-approval', 'implementing', 'checking', 'testing', 'reviewing', 'completed']
  const at = steps.indexOf(t.stage)
  const watch = (stage: 'plan' | 'impl' | 'review') => useDev.setState({ agentKey: `task:${t.id}:${stage}` })
  return (
    <div className="border-t border-white/10 p-2 text-[12px]" data-testid="dev-task">
      <button className="text-[11px] text-faint hover:text-ink" onClick={back}>
        ← All tasks
      </button>
      <div className="mt-1 text-[13px] text-ink">{t.objective}</div>
      <ol className="mt-2 space-y-0.5">
        {steps.slice(0, -1).map((s, i) => (
          <li key={s} className={`flex items-center gap-1.5 ${t.stage === s ? 'text-accent' : at > i || t.stage === 'completed' ? 'text-ok/80' : 'text-faint'}`}>
            {t.stage === s && active ? <Loader2 size={10} className="animate-spin" /> : at > i || t.stage === 'completed' ? <Check size={10} /> : <CornerDownRight size={10} />}
            {STAGE_LABEL[s]}
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap gap-1">
        <button className="hud-btn !py-0.5 text-[11px]" onClick={() => watch('plan')}>
          Architect
        </button>
        <button className="hud-btn !py-0.5 text-[11px]" onClick={() => watch('impl')}>
          Claude Code
        </button>
        <button className="hud-btn !py-0.5 text-[11px]" onClick={() => watch('review')}>
          Reviewer
        </button>
        {active && (
          <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void guard(call('dev.task.pause', t.id), 'Paused.')}>
            <Pause size={10} className="inline" /> Pause
          </button>
        )}
        {t.stage === 'paused' && (
          <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void guard(call('dev.task.resume', t.id))}>
            <Play size={10} className="inline" /> Resume
          </button>
        )}
        {(active || t.stage === 'paused' || t.stage === 'awaiting-plan-approval') && (
          <button className="hud-btn danger !py-0.5 text-[11px]" onClick={() => window.confirm('Cancel this task? Changes already made stay in your working copy.') && void guard(call('dev.task.cancel', t.id))}>
            Cancel
          </button>
        )}
      </div>
      {t.error && <p className="mt-2 text-crimson">{t.error}</p>}
      {t.stage === 'awaiting-plan-approval' && (
        <div className="mt-2">
          <div className="text-[10.5px] tracking-[0.15em] text-amber uppercase">Plan — edit if you like, then approve</div>
          <textarea value={plan} onChange={(e) => setPlan(e.target.value)} rows={14} className="mt-1 w-full rounded border border-amber/30 bg-black/40 p-2 font-mono text-[11.5px] text-ink outline-none" data-testid="dev-task-plan" />
          <button className="hud-btn primary mt-1 w-full !py-1" onClick={() => void guard(call('dev.task.approve', t.id, plan))} data-testid="dev-task-approve">
            Approve plan and implement ({t.mode === 'autonomous' ? 'autonomous' : 'you approve each change'})
          </button>
        </div>
      )}
      {t.stage !== 'awaiting-plan-approval' && t.plan && (
        <details className="mt-2">
          <summary className="cursor-pointer text-muted">Plan</summary>
          <pre className="mt-1 whitespace-pre-wrap text-[11.5px] text-muted">{t.plan}</pre>
        </details>
      )}
      {t.files.length > 0 && (
        <div className="mt-2">
          <div className="text-[10.5px] tracking-[0.15em] text-faint uppercase">Files changed</div>
          {t.files.map((f) => (
            <button key={f} className="block truncate text-accent hover:underline" onClick={() => openSpecial({ id: `diff:w:${f}`, kind: 'diff', path: f, title: f.split('/').pop()!, dirty: false })}>
              {f}
            </button>
          ))}
        </div>
      )}
      {t.diagnostics && (
        <div className="mt-1 text-muted">
          Diagnostics: <span className={t.diagnostics.errors ? 'text-crimson' : 'text-ok'}>{t.diagnostics.errors} errors</span>, {t.diagnostics.warnings} warnings
        </div>
      )}
      {t.tests && (
        <div className="text-muted">
          Tests: <span className={t.tests.ok ? 'text-ok' : 'text-crimson'}>{t.tests.passed} passed, {t.tests.failed} failed</span>
        </div>
      )}
      {t.report && (
        <details className="mt-2" open>
          <summary className="cursor-pointer text-ok">Completion report</summary>
          <pre className="mt-1 whitespace-pre-wrap text-[11.5px] text-muted" data-testid="dev-task-report">{t.report}</pre>
        </details>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- architecture
function Architecture() {
  const project = useDev((s) => s.project)!
  const [intel, setIntel] = useState<{ engId: number | null; name: string; summary: RepoSummary | null; analyzedAt: string | null; indexing: boolean; git: boolean } | null>(null)
  const [q, setQ] = useState('')
  const [answer, setAnswer] = useState('')
  const [focus, setFocus] = useState<string | null>(null)
  const load = () => void call('dev.intel', project.root).then(setIntel, () => undefined)
  useEffect(() => {
    load()
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [project.root]) // eslint-disable-line react-hooks/exhaustive-deps
  const s = intel?.summary
  return (
    <>
      <H title="Architecture">
        <B title="Re-index (incremental: only changed files are parsed)" onClick={() => void guard(call('dev.intel.index', project.root), 'Indexing…')}>
          <RefreshCw size={13} className={intel?.indexing ? 'animate-spin' : ''} />
        </B>
      </H>
      <Body>
        {!intel ? null : !intel.git ? (
          <p className="p-3 text-[12px] text-faint">Project intelligence works on git repositories (run “git init” in the terminal, then re-index).</p>
        ) : !s ? (
          <p className="p-3 text-[12px] text-faint">{intel.indexing ? 'Indexing the project… (runs off the main thread; large projects take a minute)' : 'Not indexed yet.'}</p>
        ) : (
          <div className="space-y-2 p-2 text-[12px]" data-testid="dev-architecture">
            <div className="grid grid-cols-3 gap-1.5">
              <Stat label="Files" value={s.files} />
              <Stat label="Lines" value={s.lines > 9999 ? `${Math.round(s.lines / 1000)}k` : s.lines} />
              <Stat label="Symbols" value={s.symbols} />
            </div>
            <div className="text-muted">
              {s.frameworks.join(' · ') || 'No framework detected'}
              {s.testRunner ? ` · tests: ${s.testRunner}` : ''}
            </div>
            {s.entryPoints.length > 0 && (
              <div>
                <div className="text-[10.5px] tracking-[0.15em] text-faint uppercase">Entry points</div>
                {s.entryPoints.slice(0, 8).map((e) => (
                  <button key={e} className="block truncate text-accent hover:underline" onClick={() => void openFile(e)}>
                    {e}
                  </button>
                ))}
              </div>
            )}
            <ModuleMap modules={s.modules} focus={focus} setFocus={setFocus} />
            <div className="space-y-1">
              <div className="text-[10.5px] tracking-[0.15em] text-faint uppercase">Ask about the code (instant, from the index)</div>
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={async (e) => e.key === 'Enter' && q.trim() && setAnswer((await guard(call('dev.intel.ask', project.root, q))) ?? '')} placeholder="What could break if I change the auth service?" className="w-full rounded border border-white/10 bg-black/40 px-2 py-1 text-ink outline-none" />
              {answer && <pre className="whitespace-pre-wrap rounded bg-black/30 p-2 text-[11.5px] text-muted">{answer}</pre>}
              <button className="text-[11.5px] text-accent hover:underline" onClick={() => askAgent('architect', q.trim() || 'Explain how this application works: its purpose, architecture, main flows (e.g. what happens when a user logs in), where authentication is handled, the database and APIs, external integrations, and the biggest architectural weaknesses.')}>
                Ask the Architect Agent for a deeper answer →
              </button>
            </div>
            {s.weaknesses.length > 0 && (
              <Section title={`Weaknesses (${s.weaknesses.length})`}>
                {s.weaknesses.slice(0, 15).map((w, i) => (
                  <div key={i} className="px-3 py-[1px] text-[11.5px] text-amber/90">
                    • {w}
                  </div>
                ))}
              </Section>
            )}
            {s.endpoints.length > 0 && (
              <Section title={`APIs (${s.endpoints.length})`}>
                {s.endpoints.slice(0, 60).map((e, i) => (
                  <button key={i} className="block w-full truncate px-3 py-[1px] text-left text-[11.5px] text-muted hover:bg-white/5" onClick={() => void openFile(e.file, { line: e.line })}>
                    <span className="text-accent">{e.kind}</span> {e.name}
                  </button>
                ))}
              </Section>
            )}
            {s.tables.length > 0 && (
              <Section title={`Database tables (${s.tables.length})`}>
                {s.tables.slice(0, 60).map((t) => (
                  <button key={t.name} className="block w-full truncate px-3 py-[1px] text-left text-[11.5px] text-muted hover:bg-white/5" onClick={() => void openFile(t.file)}>
                    {t.name} <span className="text-faint">{t.file}</span>
                  </button>
                ))}
              </Section>
            )}
            {s.integrations.length > 0 && (
              <Section title={`External integrations (${s.integrations.length})`}>
                {s.integrations.slice(0, 40).map((x) => (
                  <div key={x.host} className="px-3 py-[1px] text-[11.5px] text-muted">
                    {x.host} <span className="text-faint">({x.files.length} file{x.files.length === 1 ? '' : 's'})</span>
                  </div>
                ))}
              </Section>
            )}
            {s.markers.length > 0 && (
              <Section title={`TODO / FIXME (${s.markers.length})`}>
                {s.markers.slice(0, 60).map((m, i) => (
                  <button key={i} className="block w-full truncate px-3 py-[1px] text-left text-[11.5px] text-muted hover:bg-white/5" onClick={() => void openFile(m.file, { line: m.line })}>
                    <span className="text-amber">{m.kind}</span> {m.text}
                  </button>
                ))}
              </Section>
            )}
            <p className="text-[10.5px] text-faint">Indexed {intel.analyzedAt ? new Date(intel.analyzedAt).toLocaleString() : ''}. Updates incrementally after you save (only changed files are parsed); .env and key files are never indexed.</p>
          </div>
        )}
      </Body>
    </>
  )
}

/** Interactive module map: modules as nodes in dependency layers; select one to highlight what it uses and what uses it. */
function ModuleMap({ modules, focus, setFocus }: { modules: RepoSummary['modules']; focus: string | null; setFocus: (m: string | null) => void }) {
  const mods = modules.slice(0, 40)
  const layout = useMemo(() => {
    const depth = new Map<string, number>()
    const names = new Set(mods.map((m) => m.dir))
    const get = (d: string, seen = new Set<string>()): number => {
      if (depth.has(d)) return depth.get(d)!
      if (seen.has(d)) return 0
      seen.add(d)
      const m = mods.find((x) => x.dir === d)
      const v = m ? Math.max(0, ...m.dependsOn.filter((x) => names.has(x)).map((x) => get(x, seen) + 1)) : 0
      depth.set(d, v)
      return v
    }
    for (const m of mods) get(m.dir)
    const cols = new Map<number, string[]>()
    for (const [d, v] of depth) cols.set(Math.min(v, 5), [...(cols.get(Math.min(v, 5)) ?? []), d])
    const pos = new Map<string, { x: number; y: number }>()
    const ncol = Math.max(...cols.keys(), 0) + 1
    for (const [c, ds] of cols) ds.forEach((d, i) => pos.set(d, { x: 8 + (c * 230) / Math.max(1, ncol - 1 || 1), y: 12 + i * 22 }))
    const h = Math.max(...[...cols.values()].map((x) => x.length)) * 22 + 16
    return { pos, h }
  }, [mods])
  const sel = mods.find((m) => m.dir === focus)
  const related = new Set(sel ? [...sel.dependsOn, ...sel.dependedOnBy, sel.dir] : [])
  if (!mods.length) return null
  return (
    <div>
      <div className="text-[10.5px] tracking-[0.15em] text-faint uppercase">Modules and dependencies</div>
      <svg viewBox={`0 0 300 ${layout.h}`} className="mt-1 w-full rounded border border-white/10 bg-black/30" data-testid="dev-module-map">
        {mods.flatMap((m) =>
          m.dependsOn
            .filter((d) => layout.pos.has(d))
            .map((d) => {
              const a = layout.pos.get(m.dir)!
              const b = layout.pos.get(d)!
              const hot = sel && (m.dir === sel.dir || d === sel.dir)
              return <line key={`${m.dir}>${d}`} x1={a.x + 4} y1={a.y} x2={b.x + 4} y2={b.y} stroke={hot ? 'var(--accent)' : '#ffffff'} strokeOpacity={hot ? 0.8 : 0.07} strokeWidth={hot ? 1.2 : 0.8} />
            })
        )}
        {mods.map((m) => {
          const p = layout.pos.get(m.dir)!
          const dim = sel && !related.has(m.dir)
          return (
            <g key={m.dir} onClick={() => setFocus(focus === m.dir ? null : m.dir)} className="cursor-pointer" opacity={dim ? 0.3 : 1}>
              <circle cx={p.x + 4} cy={p.y} r={3 + Math.min(4, Math.log2(m.files + 1))} fill={focus === m.dir ? 'var(--accent)' : '#6f97a6'} />
              <text x={p.x + 12} y={p.y + 3} fontSize="8" fill="#d5f5ff">
                {m.dir.split('/').slice(-2).join('/')}
              </text>
            </g>
          )
        })}
      </svg>
      {sel && (
        <div className="mt-1 text-[11.5px] text-muted">
          <span className="text-ink">{sel.dir}</span> · {sel.files} files · uses {sel.dependsOn.length} · used by {sel.dependedOnBy.length}
          {sel.dependedOnBy.length > 0 && <div className="text-faint">Changing it can affect: {sel.dependedOnBy.slice(0, 8).join(', ')}</div>}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- extensions (language tooling)
function Extensions() {
  const project = useDev((s) => s.project)
  const prefs = useDev(useShallow((s) => ({ theme: s.theme, fontSize: s.fontSize, minimap: s.minimap, wordWrap: s.wordWrap })))
  const setPrefs = useDev((s) => s.setPrefs)
  const [servers, setServers] = useState<LspServerInfo[]>([])
  const [claude, setClaude] = useState<{ found: boolean; path: string | null; version: string | null; source: string | null } | null>(null)
  useEffect(() => {
    void call('dev.lsp.servers', project?.root).then(setServers, () => undefined)
    void call('dev.agent.install').then(setClaude, () => undefined)
  }, [project?.root])
  return (
    <>
      <H title="Extensions & tooling" />
      <Body>
        <Section title="Engineering agent">
          <div className="px-3 pb-2 text-[12px]" data-testid="dev-claude-install">
            {claude?.found ? (
              <>
                <div className="text-ok">Claude Code {claude.version}</div>
                <div className="text-[11px] text-faint">
                  {claude.source} · uses its own sign-in (no extra API key)
                </div>
              </>
            ) : claude ? (
              <div className="text-amber">Claude Code not found. Install it from claude.ai/code and sign in once by running “claude” in Terminal.</div>
            ) : (
              <div className="text-faint">Checking…</div>
            )}
          </div>
        </Section>
        <Section title="Language servers">
          {servers.map((s) => (
            <div key={s.id} className="px-3 py-1 text-[12px]">
              <div className="flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${s.running ? 'bg-ok' : s.available ? 'bg-accent/60' : 'bg-white/20'}`} />
                <span className="text-ink">{s.name}</span>
                <span className="ml-auto text-[10.5px] text-faint">{s.running ? 'running' : s.available ? 'ready' : 'not installed'}</span>
              </div>
              <div className="pl-3 text-[11px] text-faint">{s.how}</div>
            </div>
          ))}
          <p className="px-3 pb-2 text-[11px] text-faint">Servers start when you open a file of their language and stop after 5 minutes unused. Other languages get syntax highlighting.</p>
        </Section>
        <Section title="Editor">
          <div className="space-y-1.5 px-3 pb-3 text-[12px]">
            <label className="flex items-center gap-2">
              Theme
              <select value={prefs.theme} onChange={(e) => setPrefs({ theme: e.target.value })} className="ml-auto rounded border border-white/10 bg-black/40 px-1 py-0.5 text-ink" data-testid="dev-theme">
                {THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              Font size
              <input type="number" min={10} max={22} value={prefs.fontSize} onChange={(e) => setPrefs({ fontSize: Math.max(10, Math.min(22, Number(e.target.value) || 13)) })} className="ml-auto w-14 rounded border border-white/10 bg-black/40 px-1 py-0.5 text-ink" />
            </label>
            <label className="flex items-center gap-2">
              Minimap <input type="checkbox" checked={prefs.minimap} onChange={(e) => setPrefs({ minimap: e.target.checked })} className="ml-auto" />
            </label>
            <label className="flex items-center gap-2">
              Word wrap <input type="checkbox" checked={prefs.wordWrap} onChange={(e) => setPrefs({ wordWrap: e.target.checked })} className="ml-auto" />
            </label>
            <div className="pt-1 text-[11px] leading-relaxed text-faint">
              ⌘P open file · ⌘S save · ⌥⌘S save all · ⌘F find · ⌥⌘F replace · ⌘⇧F search project · F12 go to definition · ⇧F12 references · F2 rename · ⌘. quick fix · ⌥-click / ⌥⌘↓ multiple cursors · ⌘\ split · ⌘B sidebar · ⌘J panel · ⌘` terminal
            </div>
          </div>
        </Section>
      </Body>
    </>
  )
}

// ---------------------------------------------------------------- performance
function Performance() {
  const [p, setP] = useState<DevPerf | null>(null)
  useEffect(() => {
    const load = () => void call('dev.perf').then(setP, () => undefined)
    load()
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [])
  return (
    <>
      <H title="Performance" />
      <Body>
        {!p ? (
          <p className="p-3 text-[12px] text-faint">Measuring…</p>
        ) : (
          <div className="space-y-2 p-2 text-[12px]" data-testid="dev-perf">
            <div className="grid grid-cols-2 gap-1.5">
              <Stat label="JARVIS memory" value={`${p.memoryMb} MB`} tone={p.memoryMb > 2500 ? 'text-amber' : 'text-ink'} />
              <Stat label="JARVIS CPU" value={`${p.cpuPercent}%`} tone={p.cpuPercent > 80 ? 'text-amber' : 'text-ink'} />
              <Stat label="Terminals" value={p.terminals} />
              <Stat label="Agents running" value={p.agents} />
              <Stat label="Language servers" value={p.languageServers} />
              <Stat label="Debug sessions" value={p.debugSessions} />
            </div>
            <Section title={`Development processes (${p.processes.length})`}>
              {p.processes.map((x) => (
                <div key={x.pid} className="flex items-baseline gap-2 px-3 py-[2px] text-[11.5px]">
                  <span className="truncate text-ink/90">{x.kind}</span>
                  <span className="ml-auto shrink-0 text-faint">
                    {x.memoryMb} MB · {x.cpu}%
                  </span>
                </div>
              ))}
              {!p.processes.length && <p className="px-3 pb-1 text-[11.5px] text-faint">None running.</p>}
            </Section>
            <Section title="Project indexing">
              {p.indexing.map((x) => (
                <div key={x.root} className="flex px-3 py-[2px] text-[11.5px]">
                  <span className="truncate text-ink/90">{x.root.split('/').pop()}</span>
                  <span className={`ml-auto ${x.state === 'indexing' ? 'text-accent' : 'text-faint'}`}>{x.state === 'ready' ? `${x.files} files` : x.state}</span>
                </div>
              ))}
            </Section>
            <div className="flex flex-wrap gap-1 pt-1">
              <button className="hud-btn !py-0.5 text-[11px]" onClick={async () => (await Promise.all((await call('dev.agent.list')).filter((a) => ['starting', 'thinking', 'running-tool', 'waiting-approval'].includes(a.status)).map((a) => call('dev.agent.stop', a.key))), notify('Stopped running agents.'))}>
                Stop all agents
              </button>
              <button className="hud-btn !py-0.5 text-[11px]" onClick={async () => (await Promise.all((await call('dev.term.list')).filter((t) => !t.alive).map((t) => call('dev.term.close', t.id))), notify('Closed finished terminals.'))}>
                Close finished terminals
              </button>
            </div>
            <p className="text-[10.5px] text-faint">Nothing scans your projects in the background: indexing runs when you open a project and after saves (changed files only). Agents run only when you ask.</p>
          </div>
        )}
      </Body>
    </>
  )
}

