// Dedicated workspaces for the deeper features, opened over the HUD so the main screen stays
// focused on the conversation: Timeline, Projects, Profile, Knowledge graph and Second Brain.
import { useEffect, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Atom, BookOpenText, Clapperboard, FolderTree, Target, Images, BrainCircuit, Cpu, GitBranch, Wallet, FolderKanban, Globe, History, Network, UserRound, X } from 'lucide-react'
import { useStore, type WorkspaceId } from '../state/store'
import { Timeline } from './Timeline'
import { ProjectsWorkspace } from './ProjectsWorkspace'
import { Profile } from './Profile'
import { Graph } from './Graph'
import { Library } from './Library'
import { Browser } from './Browser'
import { SystemWorkspace } from './SystemWorkspace'
import { VisualGallery } from '../visual/Gallery'
import { Intelligence } from './Intelligence'
import { BranchesWorkspace } from '../branches/Branches'
import { isWeb } from '../settings/Account'

const TABS: { id: WorkspaceId; label: string; icon: ReactNode }[] = [
  { id: 'intelligence', label: 'Intelligence', icon: <BrainCircuit size={15} /> },
  { id: 'branches', label: 'System health', icon: <GitBranch size={15} /> },
  { id: 'finance', label: 'Finance', icon: <Wallet size={15} /> },
  { id: 'archive', label: 'Archive Centre', icon: <Images size={15} /> },
  { id: 'studio', label: 'Video Creation', icon: <Clapperboard size={15} /> },
  { id: 'performance', label: 'Performance', icon: <Target size={15} /> },
  { id: 'documents', label: 'Document Centre', icon: <FolderTree size={15} /> },
  { id: 'visual', label: 'Visual', icon: <Atom size={15} /> },
  { id: 'timeline', label: 'Timeline', icon: <History size={15} /> },
  { id: 'projects', label: 'Projects', icon: <FolderKanban size={15} /> },
  { id: 'profile', label: 'Profile', icon: <UserRound size={15} /> },
  { id: 'graph', label: 'Knowledge graph', icon: <Network size={15} /> },
  { id: 'library', label: 'Second Brain', icon: <BookOpenText size={15} /> },
  { id: 'browser', label: 'Web Intelligence', icon: <Globe size={15} /> },
  { id: 'system', label: 'System controls', icon: <Cpu size={15} /> }
]

export function Workspaces() {
  const ws = useStore((s) => s.workspace)
  if (!ws) return null
  const close = () => useStore.setState({ workspace: null })
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} className="hud-panel flex h-[100dvh] w-full flex-col md:h-[min(860px,92vh)] md:w-[min(1280px,96vw)] md:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-[rgba(var(--accent-rgb),0.12)] p-2 pr-12 md:block md:w-52 md:overflow-visible md:border-r md:border-b-0 md:p-3 scroll-thin" aria-label="Workspaces">
          <div className="hud-label mb-4 hidden px-2 pt-1 md:block">Workspaces</div>
          {TABS.map((t) => (
            <button key={t.id} onClick={() => (t.id === 'graph' && !isWeb() ? useStore.setState({ workspace: null, centerView: 'knowledge' }) : t.id === 'browser' ? useStore.setState({ workspace: null, centerView: 'web', webFocus: 'operator' }) : t.id === 'finance' || t.id === 'archive' || t.id === 'studio' || t.id === 'documents' || t.id === 'performance' ? useStore.setState({ workspace: null, centerView: t.id }) : useStore.setState({ workspace: t.id }))} className={`mb-0.5 flex shrink-0 items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-[14px] whitespace-nowrap transition md:w-full ${ws === t.id ? 'bg-accent-soft text-accent' : 'text-ink/80 hover:bg-white/5'}`}>
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
        <div key={ws} className="selectable relative flex min-h-0 min-w-0 flex-1 flex-col">
          <button className="absolute top-3 right-3 z-10 text-muted hover:text-accent" onClick={close} title="Close (Esc)" aria-label="Close workspaces">
            <X size={18} />
          </button>
          {ws === 'timeline' && <Timeline />}
          {ws === 'projects' && <ProjectsWorkspace />}
          {ws === 'profile' && <Profile />}
          {/* The Knowledge Graph runs on the Mac; the browser app keeps the simpler graph built from synced records. */}
          {ws === 'graph' && (isWeb() ? <Graph /> : <OpenUniverse />)}
          {ws === 'library' && <Library />}
          {ws === 'browser' && <Browser />}
          {ws === 'system' && <SystemWorkspace />}
          {ws === 'visual' && <VisualGallery />}
          {ws === 'intelligence' && <Intelligence />}
          {ws === 'branches' && <BranchesWorkspace />}
        </div>
      </motion.div>
    </div>
  )
}

/** On the Mac the knowledge graph is the Knowledge Universe: a workspace link to it opens it. */
function OpenUniverse() {
  useEffect(() => useStore.setState({ workspace: null, centerView: 'knowledge' }), [])
  return null
}

export function WsHeader({ title, sub, right }: { title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3 border-b border-[rgba(var(--accent-rgb),0.1)] px-5 pt-4 pb-3 pr-12">
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-[14px] tracking-[0.22em] text-accent uppercase">{title}</h2>
        {sub && <p className="mt-1 text-[13px] text-muted">{sub}</p>}
      </div>
      {right}
    </div>
  )
}

/** Open whatever a timeline/graph item refers to, in the place it lives. */
export async function openRef(ref: { type: string; id: number }): Promise<void> {
  const { load } = await import('../state/store')
  const set = useStore.setState
  if (ref.type === 'conversation') {
    await load.chat(ref.id)
    set({ workspace: null })
  } else if (ref.type === 'project') set({ workspace: 'projects', workspaceProject: ref.id })
  else {
    const tab = { task: 'tasks', note: 'notes', memory: 'memory', report: 'intel' }[ref.type] as 'tasks' | 'notes' | 'memory' | 'intel'
    set({ workspace: null, deckTab: tab })
  }
}
