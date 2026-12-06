// Full-view workspaces that take over the central area of the home screen (System Intelligence,
// Financial Intelligence). The chat column and the current session stay exactly as they were;
// Back (or Esc) returns to the home layout, and each view keeps its own state (e.g. the Finance tab).
import { ArrowLeft, Clapperboard, FolderTree, Target, Cpu, GraduationCap, Images, Wallet } from 'lucide-react'
import { Studio } from '../studio/Studio'
import { DocumentCentre } from '../documents/DocumentCentre'
import { Performance } from '../performance/Performance'
import { useStore as useDocStore } from '../state/store'
import { ArchiveCentre } from '../archive/ArchiveCentre'
import { LearningMode } from '../learn/LearningMode'
import { Finance } from '../finance/Finance'
import { SystemIntelligence } from '../system/SystemIntelligence'
import { useStore } from '../state/store'

const VIEWS = {
  system: { title: 'System Intelligence', icon: <Cpu size={14} /> },
  finance: { title: 'Financial Intelligence', icon: <Wallet size={14} /> },
  learn: { title: 'Learning Mode', icon: <GraduationCap size={14} /> },
  archive: { title: 'Archive Centre', icon: <Images size={14} /> },
  studio: { title: 'Video Creation Centre', icon: <Clapperboard size={14} /> },
  documents: { title: 'Document Centre', icon: <FolderTree size={14} /> },
  performance: { title: 'Performance Intelligence', icon: <Target size={14} /> }
} as const

export function CenterView({ view, wide }: { view: 'system' | 'finance' | 'learn' | 'archive' | 'studio' | 'documents' | 'performance'; wide?: boolean }) {
  const other = view === 'system' ? 'finance' : 'system'
  return (
    <section className={`hud-panel ${wide ? 'col-span-3' : 'col-span-2'} flex min-h-0 flex-col overflow-hidden`} aria-label={VIEWS[view].title}>
      <div className="flex shrink-0 items-center gap-3 border-b border-[rgba(var(--accent-rgb),0.12)] px-3 py-2">
        <button className="hud-btn flex items-center gap-1.5" onClick={() => useStore.setState({ centerView: null })} title="Back to the home screen (Esc)">
          <ArrowLeft size={13} /> Home
        </button>
        <span className="flex items-center gap-2 font-display text-[11px] tracking-[0.2em] text-accent uppercase">
          {VIEWS[view].icon} {VIEWS[view].title}
        </span>
        <button className="ml-auto flex items-center gap-1.5 text-[11.5px] text-muted hover:text-accent" onClick={() => useStore.setState({ centerView: other })}>
          {VIEWS[other].icon} {VIEWS[other].title}
        </button>
      </div>
      {view === 'performance' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Performance />
        </div>
      ) : view === 'documents' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <DocsView />
        </div>
      ) : view === 'studio' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Studio />
        </div>
      ) : view === 'learn' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <LearningMode />
        </div>
      ) : view === 'archive' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <ArchiveCentre />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-thin">{view === 'system' ? <SystemIntelligence /> : <Finance />}</div>
      )}
    </section>
  )
}

function DocsView() {
  const focus = useDocStore((s) => s.documentsFocus)
  return <DocumentCentre focusBatch={focus} />
}
