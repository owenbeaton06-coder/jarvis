// Development Centre state: the open project, editor groups and tabs, layout, problems, debugging and
// output. Editor text lives in Monaco models (kept outside React so typing never re-renders the UI).
import { create } from 'zustand'
import type { AgentSession, DebugState, DevProblem, DevProject, DevTask } from '@shared/devcentre'
import { call, errText } from '../lib/rpc'
import { attachLsp, detachLsp, languageOf, lspLanguageOf, modelUri, monaco, setTsLsp } from './monaco'

export type LeftPanel = 'projects' | 'files' | 'search' | 'git' | 'debug' | 'extensions' | 'agents' | 'architecture' | 'testing' | 'diagnostics' | 'performance'
export type BottomTab = 'terminal' | 'problems' | 'output' | 'debug' | 'tests' | 'git'

export interface Tab {
  id: string
  kind: 'file' | 'diff' | 'commit' | 'image' | 'binary'
  path: string
  title: string
  dirty: boolean
  /** Diff tabs: compare the staged version (HEAD ↔ index) instead of index ↔ working tree. */
  staged?: boolean
  hash?: string
  dataUrl?: string
  sensitive?: boolean
}
export interface Group {
  tabs: Tab[]
  active: string | null
}

interface Prefs {
  theme: string
  fontSize: number
  minimap: boolean
  wordWrap: boolean
  sizes: { left: number; right: number; bottom: number }
  open: { left: boolean; right: boolean; bottom: boolean }
  swap: boolean
}
const PREFS_KEY = 'jarvis.devcentre.prefs'
const defaults: Prefs = { theme: 'jarvis-dark', fontSize: 13, minimap: true, wordWrap: false, sizes: { left: 280, right: 380, bottom: 260 }, open: { left: true, right: true, bottom: true }, swap: false }
const loadPrefs = (): Prefs => {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') }
  } catch {
    return defaults
  }
}

interface DevState extends Prefs {
  project: DevProject | null
  left: LeftPanel
  bottom: BottomTab
  groups: Group[]
  activeGroup: number
  breakpoints: Record<string, number[]>
  lspProblems: Record<string, DevProblem[]>
  toolProblems: Record<string, DevProblem[]>
  output: { channel: string; line: string }[]
  debug: DebugState | null
  debugOutput: { text: string; stream: string }[]
  testLines: string[]
  servers: Record<string, string>
  notice: { text: string; tone: 'ok' | 'warn' | 'bad' } | null
  agentKey: string
  cursor: { line: number; col: number } | null
  agents: Record<string, AgentSession>
  tasks: Record<number, DevTask>
  fsTick: number
  gitTick: number
  setPrefs(p: Partial<Prefs>): void
}

export const useDev = create<DevState>((set, get) => ({
  ...loadPrefs(),
  project: null,
  left: 'files',
  bottom: 'terminal',
  groups: [{ tabs: [], active: null }],
  activeGroup: 0,
  breakpoints: {},
  lspProblems: {},
  toolProblems: {},
  output: [],
  debug: null,
  debugOutput: [],
  testLines: [],
  servers: {},
  notice: null,
  agentKey: 'chat:engineer',
  cursor: null,
  agents: {},
  tasks: {},
  fsTick: 0,
  gitTick: 0,
  setPrefs(p) {
    set(p)
    const s = get()
    localStorage.setItem(PREFS_KEY, JSON.stringify({ theme: s.theme, fontSize: s.fontSize, minimap: s.minimap, wordWrap: s.wordWrap, sizes: s.sizes, open: s.open, swap: s.swap }))
  }
}))

export const notify = (text: string, tone: 'ok' | 'warn' | 'bad' = 'ok') => {
  useDev.setState({ notice: { text, tone } })
  setTimeout(() => useDev.getState().notice?.text === text && useDev.setState({ notice: null }), tone === 'bad' ? 8000 : 3500)
}

// ---------------------------------------------------------------- models
interface Doc {
  model: monaco.editor.ITextModel
  mtime: number | null
  saved: number
  lang: string
  lsp: boolean
  timer: ReturnType<typeof setTimeout> | null
}
const docs = new Map<string, Doc>()
export const docOf = (path: string) => docs.get(path)

function markDirty(path: string, dirty: boolean): void {
  const gs = useDev.getState().groups
  if (!gs.some((g) => g.tabs.some((t) => t.id === path && t.dirty !== dirty))) return
  useDev.setState({ groups: gs.map((g) => ({ ...g, tabs: g.tabs.map((t) => (t.id === path ? { ...t, dirty } : t)) })) })
}

/** Load a file into a Monaco model (once). */
export async function loadDoc(path: string): Promise<Doc | { kind: 'image' | 'binary' | 'too-large'; dataUrl?: string }> {
  const root = useDev.getState().project!.root
  const have = docs.get(path)
  if (have) return have
  const f = await call('dev.read', root, path)
  if (f.kind !== 'text') return { kind: f.kind, dataUrl: f.kind === 'image' ? f.dataUrl : undefined }
  const lang = languageOf(path)
  const uri = modelUri(root, path)
  const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(f.text, lang, uri)
  if (model.getValue() !== f.text) model.setValue(f.text)
  const doc: Doc = { model, mtime: f.mtime, saved: model.getAlternativeVersionId(), lang, lsp: false, timer: null }
  docs.set(path, doc)
  model.onDidChangeContent(() => {
    markDirty(path, model.getAlternativeVersionId() !== doc.saved)
    if (doc.lsp) {
      if (doc.timer) clearTimeout(doc.timer)
      doc.timer = setTimeout(() => void call('dev.lsp.change', root, path, lspLanguageOf(path), model.getValue()).catch(() => undefined), 250)
    }
  })
  // Language server (when one exists for the language and the file isn't a credentials file).
  if (!f.sensitive)
    void call('dev.lsp.open', root, path, lspLanguageOf(path), f.text)
      .then((r) => {
        if (!r) return
        doc.lsp = true
        attachLsp(model, root, path, lspLanguageOf(path))
        if (lang === 'typescript' || lang === 'javascript') setTsLsp(true)
        useDev.setState((s) => ({ servers: { ...s.servers, [lang]: r.server } }))
      })
      .catch(() => undefined)
  return doc
}

function disposeDoc(path: string): void {
  const d = docs.get(path)
  if (!d) return
  const root = useDev.getState().project?.root
  if (d.lsp && root) {
    void call('dev.lsp.close', root, path, lspLanguageOf(path)).catch(() => undefined)
    detachLsp(d.model)
  }
  d.model.dispose()
  docs.delete(path)
}

const titleOf = (p: string) => p.split('/').pop() ?? p

/** Open a tab (or focus it), optionally at a position. */
export async function openFile(path: string, o: { line?: number; col?: number; group?: number; background?: boolean } = {}): Promise<void> {
  const st = useDev.getState()
  if (!st.project) return
  const gi = Math.min(o.group ?? st.activeGroup, st.groups.length - 1)
  let tab: Tab
  try {
    const d = await loadDoc(path)
    tab = 'model' in d ? { id: path, kind: 'file', path, title: titleOf(path), dirty: d.model.getAlternativeVersionId() !== d.saved } : { id: path, kind: d.kind === 'image' ? 'image' : 'binary', path, title: titleOf(path), dirty: false, dataUrl: d.dataUrl }
  } catch (e) {
    notify(errText(e), 'bad')
    return
  }
  useDev.setState((s) => {
    const groups = s.groups.map((g, i) => (i !== gi ? g : { tabs: g.tabs.some((t) => t.id === tab.id) ? g.tabs : [...g.tabs, tab], active: o.background ? (g.active ?? tab.id) : tab.id }))
    return { groups, activeGroup: o.background ? s.activeGroup : gi }
  })
  if (o.line) requestAnimationFrame(() => revealIn(gi, o.line!, o.col ?? 1))
}

/** Editors register so a tab can reveal a line. */
export const editors = new Map<number, monaco.editor.IStandaloneCodeEditor>()
function revealIn(group: number, line: number, col: number): void {
  const ed = editors.get(group)
  if (!ed) return setTimeout(() => editors.get(group) && revealIn(group, line, col), 80) as unknown as void
  ed.setPosition({ lineNumber: line, column: col })
  ed.revealLineInCenter(line)
  ed.focus()
}

export function openSpecial(tab: Tab): void {
  useDev.setState((s) => {
    const gi = s.activeGroup
    return { groups: s.groups.map((g, i) => (i !== gi ? g : { tabs: g.tabs.some((t) => t.id === tab.id) ? g.tabs.map((t) => (t.id === tab.id ? tab : t)) : [...g.tabs, tab], active: tab.id })) }
  })
}

export async function closeTab(group: number, id: string, force = false): Promise<boolean> {
  const g = useDev.getState().groups[group]
  const tab = g?.tabs.find((t) => t.id === id)
  if (!tab) return true
  if (tab.dirty && !force) {
    const keep = !window.confirm(`${tab.title} has unsaved changes. Close it and discard them?`)
    if (keep) return false
  }
  useDev.setState((s) => {
    const groups = s.groups.map((gr, i) => {
      if (i !== group) return gr
      const idx = gr.tabs.findIndex((t) => t.id === id)
      const tabs = gr.tabs.filter((t) => t.id !== id)
      return { tabs, active: gr.active === id ? (tabs[idx] ?? tabs[idx - 1] ?? null)?.id ?? null : gr.active }
    })
    // An empty second group closes (back to one editor).
    const pruned = groups.length > 1 ? groups.filter((gr, i) => i === 0 || gr.tabs.length) : groups
    return { groups: pruned, activeGroup: Math.min(s.activeGroup, pruned.length - 1) }
  })
  // Dispose the model when no group shows the file any more.
  if (tab.kind === 'file' && !useDev.getState().groups.some((gr) => gr.tabs.some((t) => t.id === id))) {
    if (tab.dirty) {
      const d = docs.get(id)
      if (d) d.saved = d.model.getAlternativeVersionId()
    }
    disposeDoc(id)
  }
  return true
}

export function split(): void {
  const s = useDev.getState()
  const g = s.groups[s.activeGroup]
  const active = g.tabs.find((t) => t.id === g.active)
  if (s.groups.length >= 2) {
    useDev.setState({ activeGroup: s.activeGroup === 0 ? 1 : 0 })
    return
  }
  useDev.setState({ groups: [...s.groups, { tabs: active ? [active] : [], active: active?.id ?? null }], activeGroup: 1 })
}

export async function save(path: string, force = false): Promise<boolean> {
  const st = useDev.getState()
  const d = docs.get(path)
  if (!st.project || !d) return false
  // Format on save is not automatic: your files change only when you ask.
  const text = d.model.getValue()
  const version = d.model.getAlternativeVersionId()
  const r = await call('dev.write', st.project.root, path, text, d.mtime, force).catch((e) => (notify(errText(e), 'bad'), null))
  if (!r) return false
  if (!r.ok) {
    const overwrite = window.confirm(`${r.conflict}\n\nOK: overwrite the file on disk with your version.\nCancel: keep both — your edits stay unsaved here so you can compare and reload.`)
    return overwrite ? save(path, true) : false
  }
  d.mtime = r.mtime
  d.saved = version
  markDirty(path, d.model.getAlternativeVersionId() !== version)
  if (d.lsp) void call('dev.lsp.saved', st.project.root, path, lspLanguageOf(path)).catch(() => undefined)
  return true
}
export async function saveAll(): Promise<void> {
  const dirty = new Set(useDev.getState().groups.flatMap((g) => g.tabs.filter((t) => t.dirty && t.kind === 'file').map((t) => t.id)))
  for (const p of dirty) await save(p)
}

/** A file changed on disk (an agent edited it, git checkout…): reload it unless you have unsaved edits. */
export async function reloadIfClean(path: string): Promise<void> {
  const st = useDev.getState()
  const d = docs.get(path)
  if (!st.project || !d) return
  if (d.model.getAlternativeVersionId() !== d.saved) {
    notify(`${titleOf(path)} changed on disk; your unsaved edits were kept.`, 'warn')
    return
  }
  const f = await call('dev.read', st.project.root, path).catch(() => null)
  if (!f || f.kind !== 'text') return
  if (f.text !== d.model.getValue()) {
    d.model.pushEditOperations([], [{ range: d.model.getFullModelRange(), text: f.text }], () => null)
  }
  d.mtime = f.mtime
  d.saved = d.model.getAlternativeVersionId()
  markDirty(path, false)
}
export async function reloadAllClean(): Promise<void> {
  for (const p of docs.keys()) await reloadIfClean(p)
}

/** Switch project: close everything (asks about unsaved files). */
export async function setProject(p: DevProject | null): Promise<boolean> {
  const st = useDev.getState()
  if (st.project?.root === p?.root) return true
  const dirty = st.groups.flatMap((g) => g.tabs).filter((t) => t.dirty)
  if (dirty.length && !window.confirm(`${dirty.length} file(s) have unsaved changes. Switch project and discard them?`)) return false
  for (const path of [...docs.keys()]) disposeDoc(path)
  setTsLsp(false)
  useDev.setState({ project: p, groups: [{ tabs: [], active: null }], activeGroup: 0, lspProblems: {}, toolProblems: {}, output: [], breakpoints: JSON.parse(localStorage.getItem(`jarvis.devcentre.bp:${p?.root}`) ?? '{}'), servers: {} })
  if (p) localStorage.setItem('jarvis.devcentre.last', p.root)
  return true
}

export function toggleBreakpoint(path: string, line: number): void {
  const st = useDev.getState()
  const cur = st.breakpoints[path] ?? []
  const next = cur.includes(line) ? cur.filter((l) => l !== line) : [...cur, line].sort((a, b) => a - b)
  const bps = { ...st.breakpoints, [path]: next }
  if (!next.length) delete bps[path]
  useDev.setState({ breakpoints: bps })
  if (st.project) localStorage.setItem(`jarvis.devcentre.bp:${st.project.root}`, JSON.stringify(bps))
  if (st.debug && st.debug.status !== 'exited') void call('dev.debug.breakpoints', st.debug.id, path, next).catch(() => undefined)
}

export function allProblems(): DevProblem[] {
  const s = useDev.getState()
  const lsp = Object.values(s.lspProblems).flat()
  const seen = new Set(lsp.map((p) => `${p.path}:${p.line}:${p.message}`))
  return [...lsp, ...Object.values(s.toolProblems).flat().filter((p) => !seen.has(`${p.path}:${p.line}:${p.message}`))]
}
