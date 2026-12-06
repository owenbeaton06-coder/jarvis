// VIDEO CREATION CENTRE: the production workstation. One project at a time across seven sections
// (Overview, AI Studio, Video Editor, Storyboard Studio, Audio Studio, Media Library, Production
// Settings), all on the same project state, with the approval pipeline always visible.
import { Component, useEffect, useState, type ReactNode } from 'react'
import { AudioLines, Clapperboard, Film, Images, LayoutDashboard, Loader2, MessageSquare, Redo2, Settings2, Sparkles, Undo2, Wand2 } from 'lucide-react'
import { STAGES, type Approval, type Decision, type StageId } from '@shared/studio'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { useProject } from './useProject'
import { Pipeline, StageDialog } from './ui'
import { Overview } from './Overview'
import { AIStudio } from './AIStudio'
import { Editor } from './Editor'
import { StoryboardStudio } from './Storyboard'
import { AudioStudio } from './AudioStudio'
import { MediaLibrary } from './MediaLibrary'
import { ProductionSettings } from './ProductionSettings'

export type Section = 'overview' | 'ai' | 'editor' | 'storyboard' | 'audio' | 'media' | 'settings'
const SECTIONS: { id: Section; label: string; icon: ReactNode; needsProject: boolean }[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={15} />, needsProject: false },
  { id: 'ai', label: 'AI Studio', icon: <Wand2 size={15} />, needsProject: true },
  { id: 'editor', label: 'Video Editor', icon: <Film size={15} />, needsProject: true },
  { id: 'storyboard', label: 'Storyboard Studio', icon: <Clapperboard size={15} />, needsProject: true },
  { id: 'audio', label: 'Audio Studio', icon: <AudioLines size={15} />, needsProject: true },
  { id: 'media', label: 'Media Library', icon: <Images size={15} />, needsProject: true },
  { id: 'settings', label: 'Production Settings', icon: <Settings2 size={15} />, needsProject: false }
]

const LAST = 'jarvis.studio.last'

export function Studio() {
  const focus = useStore((s) => s.studioFocus)
  const chat = useStore((s) => s.studioChat)
  const [section, setSection] = useState<Section>('overview')
  const [projectId, setProjectId] = useState<number | null>(() => Number(localStorage.getItem(LAST)) || null)
  const ps = useProject(projectId)
  const [gates, setGates] = useState<Record<StageId, Decision | null> | null>(null)
  const [approvals, setApprovals] = useState<Approval[]>([])
  const [stage, setStage] = useState<StageId | null>(null)

  useEffect(() => {
    if (!focus) return
    if (focus.projectId) setProjectId(focus.projectId)
    if (focus.section) setSection(focus.section as Section)
    useStore.setState({ studioFocus: null })
  }, [focus?.at])
  useEffect(() => {
    if (projectId) localStorage.setItem(LAST, String(projectId))
  }, [projectId])
  useEffect(() => {
    if (ps.error && projectId) {
      setProjectId(null)
      localStorage.removeItem(LAST)
    }
  }, [ps.error])

  const loadGates = () => {
    if (projectId) void call('studio.approvals', projectId).then((r) => (setGates(r.gates), setApprovals(r.approvals)), () => undefined)
  }
  useEffect(loadGates, [projectId, ps.project?.status])
  useEffect(() => window.jarvis.on((e) => e.type === 'studio-changed' && e.projectId === projectId && e.what === 'approval' && loadGates()), [projectId])

  // Global studio keys: ⌘Z / ⇧⌘Z (not while typing).
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t?.closest('input, textarea, select, [contenteditable]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.shiftKey ? ps.redo() : ps.undo()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [ps])

  const open = (id: number, s: Section = 'storyboard') => {
    setProjectId(id)
    setSection(s)
  }
  const p = ps.project
  const active = ps.jobs.filter((j) => ['queued', 'submitting', 'running', 'downloading'].includes(j.status)).length
  const needs = SECTIONS.find((s) => s.id === section)!.needsProject && !p

  return (
    <div className="flex min-h-0 flex-1">
      <nav className="flex w-[196px] shrink-0 flex-col border-r border-[rgba(var(--accent-rgb),0.1)] py-3" aria-label="Video Creation Centre">
        <div className="px-3 pb-3">
          <div className="font-display text-[11px] tracking-[0.26em] text-accent uppercase">Video Creation</div>
          <div className="text-[10.5px] text-faint">Production workstation</div>
        </div>
        <div className="flex-1 px-2">
          {SECTIONS.map((s) => (
            <button key={s.id} onClick={() => setSection(s.id)} data-active={section === s.id} className="arc-nav-item" disabled={s.needsProject && !p} title={s.needsProject && !p ? 'Open or create a project first' : s.label}>
              {s.icon}
              <span className="flex-1 truncate">{s.label}</span>
              {s.id === 'ai' && active > 0 && <Loader2 size={11} className="animate-spin text-accent" />}
            </button>
          ))}
        </div>
        <div className="space-y-1 border-t border-white/6 px-3 pt-2.5 text-[11px]">
          <button className="flex items-center gap-1.5 text-muted hover:text-accent" onClick={() => useStore.setState({ studioChat: !chat })}>
            <MessageSquare size={11} /> {chat ? 'Hide JARVIS chat' : 'Show JARVIS chat'}
          </button>
          <div className="text-faint">Paid generation always asks you first.</div>
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        {p && (
          <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-white/6 px-4 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[14px] text-ink">{p.name}</span>
                <span className="rounded-full border border-white/12 px-2 py-px text-[10px] tracking-[0.12em] text-muted uppercase">{p.status}</span>
              </div>
              <div className="text-[11px] text-faint">
                {p.aspect} · {p.resolution} · {p.fps} fps ·{' '}
                <span className={ps.saving === 'error' ? 'text-crimson' : ''}>{ps.saving === 'saved' ? 'All changes saved' : ps.saving === 'error' ? 'Not saved — retrying' : 'Saving…'}</span>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button className="flex h-7 w-7 items-center justify-center rounded-sm text-muted hover:text-accent disabled:opacity-30" onClick={ps.undo} disabled={!ps.canUndo} title="Undo (⌘Z)" aria-label="Undo">
                <Undo2 size={14} />
              </button>
              <button className="flex h-7 w-7 items-center justify-center rounded-sm text-muted hover:text-accent disabled:opacity-30" onClick={ps.redo} disabled={!ps.canRedo} title="Redo (⇧⌘Z)" aria-label="Redo">
                <Redo2 size={14} />
              </button>
            </div>
            <div className="ml-auto min-w-0 flex-1">{gates && <Pipeline gates={gates} onStage={setStage} />}</div>
          </header>
        )}
        <SectionBoundary key={section}>
          {needs ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <Sparkles size={22} className="text-accent" />
              <div className="text-[14px] text-ink">Open or create a project</div>
              <button className="hud-btn primary" onClick={() => setSection('overview')}>
                Go to Overview
              </button>
            </div>
          ) : ps.loading && !p && section !== 'overview' && section !== 'settings' ? (
            <div className="flex flex-1 items-center justify-center text-muted">
              <Loader2 className="animate-spin" />
            </div>
          ) : section === 'overview' ? (
            <Overview current={p} onOpen={open} />
          ) : section === 'ai' ? (
            <AIStudio ps={ps} />
          ) : section === 'editor' ? (
            <Editor ps={ps} gates={gates} onStage={setStage} />
          ) : section === 'storyboard' ? (
            <StoryboardStudio ps={ps} gates={gates} onStage={setStage} onGenerate={() => setSection('ai')} />
          ) : section === 'audio' ? (
            <AudioStudio ps={ps} />
          ) : section === 'media' ? (
            <MediaLibrary ps={ps} />
          ) : (
            <ProductionSettings ps={ps} approvals={approvals} onClosed={() => (setProjectId(null), localStorage.removeItem(LAST), setSection('overview'))} onOpen={open} />
          )}
        </SectionBoundary>
      </div>
      {stage && p && <StageDialog projectId={p.id} stage={stage} approvals={approvals} onClose={() => setStage(null)} onDone={() => (loadGates(), void ps.reload())} />}
    </div>
  )
}

export const stageLabel = (s: StageId) => STAGES.find((x) => x.id === s)!.label

/** Keeps a failure in one section from blanking the studio (the project is saved; retry re-mounts it). */
class SectionBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null }
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
  componentDidCatch(e: unknown) {
    console.error('studio section failed', e)
  }
  render() {
    if (this.state.error)
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <div className="text-[14px] text-ink">This section hit a problem</div>
          <div className="max-w-lg text-[12px] text-muted">{this.state.error}</div>
          <div className="text-[11.5px] text-faint">Your project is saved.</div>
          <button className="hud-btn primary mt-1" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      )
    return <div className="flex min-h-0 flex-1 flex-col">{this.props.children}</div>
  }
}
