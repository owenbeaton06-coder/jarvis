// Full-view workspaces that take over the central area of the home screen (System Intelligence,
// Financial Intelligence). The chat column and the current session stay exactly as they were;
// Back (or Esc) returns to the home layout, and each view keeps its own state (e.g. the Finance tab).
import { BrainCircuit, NotebookText, ShieldCheck, FileSearch, Gauge, ArrowLeft, AudioWaveform, MessageSquare, Globe, Sparkles, Clapperboard, Code2, Compass, FolderTree, Target, Cpu, GraduationCap, Images, Telescope, Wallet, Wrench, Dna, MonitorPlay, Network, Trophy, Users, Globe2, Radar, FlaskConical } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Studio } from '../studio/Studio'
import { DocumentCentre } from '../documents/DocumentCentre'
import { Performance } from '../performance/Performance'
import { useStore as useDocStore } from '../state/store'
import { ArchiveHub } from '../archive/ArchiveHub'
import { LearningMode } from '../learn/LearningMode'
import { Finance } from '../finance/Finance'
import { SystemCentre } from '../system/SystemCentre'
import { useStore } from '../state/store'

const ToolsView = lazy(() => import('../tools/ToolsView').then((m) => ({ default: m.ToolsView })))
const LooksIntelligence = lazy(() => import('../looks/LooksIntelligence').then((m) => ({ default: m.LooksIntelligence })))
const WebIntelligence = lazy(() => import('../web/WebIntelligence').then((m) => ({ default: m.WebIntelligence })))
const ScientificIntelligence = lazy(() => import('../science/ScientificIntelligence').then((m) => ({ default: m.ScientificIntelligence })))
const SoftwareEngineering = lazy(() => import('../engineering/SoftwareEngineering').then((m) => ({ default: m.SoftwareEngineering })))
const StrategicIntelligence = lazy(() => import('../strategy/StrategicIntelligence').then((m) => ({ default: m.StrategicIntelligence })))
const VideoLibrary = lazy(() => import('../video/VideoLibrary').then((m) => ({ default: m.VideoLibrary })))
const KnowledgeUniverse = lazy(() => import('../knowledge/KnowledgeUniverse').then((m) => ({ default: m.KnowledgeUniverse })))
const AgentWorkforce = lazy(() => import('../workforce/AgentWorkforce').then((m) => ({ default: m.AgentWorkforce })))
const Cosmos = lazy(() => import('../cosmos/Cosmos').then((m) => ({ default: m.Cosmos })))
const ContactsView = lazy(() => import('../contacts/Contacts').then((m) => ({ default: m.ContactsView })))
const SecurityCentre = lazy(() => import('../security/SecurityCentre').then((m) => ({ default: m.SecurityCentre })))
const NotionCentre = lazy(() => import('../notion/NotionCentre').then((m) => ({ default: m.NotionCentre })))
const FileCentre = lazy(() => import('../files/FileCentre').then((m) => ({ default: m.FileCentre })))
const AnomalyCentre = lazy(() => import('../anomaly/AnomalyCentre').then((m) => ({ default: m.AnomalyCentre })))
const WorldSimulator = lazy(() => import('../world/WorldSimulator').then((m) => ({ default: m.WorldSimulator })))
const ResearchView = lazy(() => import('../ops/LookOnly').then((m) => ({ default: m.ResearchView })))
const onMac = (): boolean => window.jarvis.platform !== 'web'
const OpsShell = lazy(() => import('../ops/OpsShell').then((m) => ({ default: m.OpsShell })))
const IntelligenceCentre = lazy(() => import('../centre/IntelligenceCentre').then((m) => ({ default: m.IntelligenceCentre })))
const ResearchCentre = lazy(() => import('../research/ResearchCentre').then((m) => ({ default: m.ResearchCentre })))
const CommsCentre = lazy(() => import('../comms/CommsCentre').then((m) => ({ default: m.CommsCentre })))
const SystemHub = lazy(() => import('../systems/Systems').then((m) => ({ default: m.SystemHub })))
const SonicIntelligence = lazy(() => import('../sonic/SonicIntelligence').then((m) => ({ default: m.SonicIntelligence })))
const HockeyCentre = lazy(() => import('../hockey/HockeyCentre').then((m) => ({ default: m.HockeyCentre })))
const EvolutionCentre = lazy(() => import('../sii/EvolutionCentre').then((m) => ({ default: m.EvolutionCentre })))
/** The Intelligence family: Financial, Performance, Scientific, Software Engineering and Strategic Intelligence. */
const INTEL = ['finance', 'performance', 'science', 'engineering', 'strategy'] as const

const VIEWS = {
  system: { title: 'System Intelligence', icon: <Cpu size={14} /> },
  finance: { title: 'Financial Intelligence', icon: <Wallet size={14} /> },
  learn: { title: 'Learning Mode', icon: <GraduationCap size={14} /> },
  archive: { title: 'Archive Centre', icon: <Images size={14} /> },
  studio: { title: 'Video Creation Centre', icon: <Clapperboard size={14} /> },
  documents: { title: 'Document Centre', icon: <FolderTree size={14} /> },
  performance: { title: 'Performance Intelligence', icon: <Target size={14} /> },
  science: { title: 'Scientific Intelligence', icon: <Telescope size={14} /> },
  engineering: { title: 'Software Engineering Intelligence', icon: <Code2 size={14} /> },
  strategy: { title: 'Strategic Intelligence', icon: <Compass size={14} /> },
  tools: { title: 'Creative Studio', icon: <Wrench size={14} /> },
  web: { title: 'Web Intelligence', icon: <Globe size={14} /> },
  looks: { title: 'Looksmaxxing Intelligence', icon: <Sparkles size={14} /> },
  evolution: { title: 'Self-Improvement Intelligence', icon: <Dna size={14} /> },
  videos: { title: 'Video Library', icon: <MonitorPlay size={14} /> },
  knowledge: { title: 'NEXUS Knowledge Universe', icon: <Network size={14} /> },
  workforce: { title: 'Agent Workforce', icon: <Users size={14} /> },
  hockey: { title: 'Hockey Intelligence', icon: <Trophy size={14} /> },
  sonic: { title: 'Sonic Intelligence', icon: <AudioWaveform size={14} /> },
  hub: { title: 'Systems', icon: <Network size={14} /> },
  comms: { title: 'Communications', icon: <MessageSquare size={14} /> },
  cosmos: { title: 'Cosmos', icon: <Telescope size={14} /> },
  centre: { title: 'Intelligence Centre', icon: <BrainCircuit size={14} /> },
  research: { title: 'Research Workspace', icon: <FlaskConical size={14} /> },
  command: { title: 'Command Centre', icon: <Gauge size={14} /> },
  contacts: { title: 'Contacts', icon: <Users size={14} /> },
  world: { title: 'World Simulator', icon: <Globe2 size={14} /> },
  anomaly: { title: 'Anomaly Detection', icon: <Radar size={14} /> },
  security: { title: 'Cybersecurity Centre', icon: <ShieldCheck size={14} /> },
  notion: { title: 'Notion Intelligence', icon: <NotebookText size={14} /> },
  files: { title: 'File Intelligence', icon: <FileSearch size={14} /> }
} as const

export function CenterView({ view, wide }: { view: 'system' | 'centre' | 'research' | 'security' | 'notion' | 'finance' | 'learn' | 'archive' | 'studio' | 'documents' | 'performance' | 'science' | 'engineering' | 'strategy' | 'tools' | 'web' | 'looks' | 'evolution' | 'videos' | 'knowledge' | 'workforce' | 'hockey' | 'sonic' | 'hub' | 'comms' | 'cosmos' | 'command' | 'contacts' | 'world' | 'anomaly' | 'files'; wide?: boolean }) {
  const other = view === 'system' ? 'finance' : 'system'
  return (
    <section className={`hud-panel ${wide ? 'col-span-3' : 'col-span-2'} flex min-h-0 flex-col overflow-hidden`} aria-label={VIEWS[view].title}>
      <div className="flex shrink-0 items-center gap-3 border-b border-[rgba(var(--accent-rgb),0.12)] px-3 py-2">
        <button className="hud-btn flex items-center gap-1.5" onClick={() => useStore.setState({ centerView: null })} title="Back to the home screen (Esc)">
          <ArrowLeft size={13} /> Home
        </button>
        {(INTEL as readonly string[]).includes(view) ? (
          <nav className="flex items-center gap-1" aria-label="Intelligence">
            <span className="mr-1 font-display text-[10px] tracking-[0.2em] text-faint uppercase">Intelligence</span>
            {INTEL.map((v) => (
              <button key={v} onClick={() => useStore.setState({ centerView: v })} aria-current={view === v ? 'page' : undefined} className={`flex items-center gap-1.5 rounded-sm px-2 py-1 font-display text-[10.5px] tracking-[0.12em] uppercase ${view === v ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                {VIEWS[v].icon} {VIEWS[v].title.replace(' Intelligence', '')}
              </button>
            ))}
          </nav>
        ) : (
          <span className="flex items-center gap-2 font-display text-[11px] tracking-[0.2em] text-accent uppercase">
            {VIEWS[view].icon} {VIEWS[view].title}
          </span>
        )}
        {window.jarvis.platform !== 'web' && (
          <button className="ml-auto text-[11.5px] text-muted hover:text-accent" data-testid="open-context" title="What JARVIS knows that is relevant to this screen" onClick={() => useStore.setState((s) => ({ contextPanel: !s.contextPanel }))}>
            Relevant here
          </button>
        )}
        {!(INTEL as readonly string[]).includes(view) && (
          <button className="flex items-center gap-1.5 text-[11.5px] text-muted hover:text-accent" onClick={() => useStore.setState({ centerView: other })}>
            {VIEWS[other].icon} {VIEWS[other].title}
          </button>
        )}
      </div>
      {view === 'looks' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Looksmaxxing Intelligence…</div>}>
            <LooksIntelligence />
          </Suspense>
        </div>
      ) : view === 'videos' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Video Library…</div>}>
            <VideoLibrary />
          </Suspense>
        </div>
      ) : view === 'workforce' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Agent Workforce…</div>}>
            <AgentWorkforce />
          </Suspense>
        </div>
      ) : view === 'command' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Command Centre…</div>}>
            <OpsShell />
          </Suspense>
        </div>
      ) : view === 'centre' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading the Intelligence Centre…</div>}>
            <IntelligenceCentre />
          </Suspense>
        </div>
      ) : view === 'research' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading the Research Workspace…</div>}>
            {onMac() ? <ResearchCentre /> : <ResearchView />}
          </Suspense>
        </div>
      ) : view === 'security' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading the Cybersecurity Centre…</div>}>
            <SecurityCentre />
          </Suspense>
        </div>
      ) : view === 'notion' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Notion Intelligence…</div>}>
            <NotionCentre />
          </Suspense>
        </div>
      ) : view === 'files' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading File Intelligence…</div>}>
            <FileCentre />
          </Suspense>
        </div>
      ) : view === 'anomaly' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Anomaly Detection…</div>}>
            <AnomalyCentre />
          </Suspense>
        </div>
      ) : view === 'world' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading World Simulator…</div>}>
            <WorldSimulator />
          </Suspense>
        </div>
      ) : view === 'contacts' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Contacts…</div>}>
            <ContactsView />
          </Suspense>
        </div>
      ) : view === 'cosmos' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading COSMOS…</div>}>
            <Cosmos />
          </Suspense>
        </div>
      ) : view === 'comms' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Communications…</div>}>
            <CommsCentre />
          </Suspense>
        </div>
      ) : view === 'hub' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading…</div>}>
            <SystemHub />
          </Suspense>
        </div>
      ) : view === 'sonic' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Sonic Intelligence…</div>}>
            <SonicIntelligence />
          </Suspense>
        </div>
      ) : view === 'hockey' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Hockey Intelligence…</div>}>
            <HockeyCentre />
          </Suspense>
        </div>
      ) : view === 'knowledge' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Knowledge Universe…</div>}>
            <KnowledgeUniverse />
          </Suspense>
        </div>
      ) : view === 'evolution' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Evolution Centre…</div>}>
            <EvolutionCentre />
          </Suspense>
        </div>
      ) : view === 'web' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Web Intelligence…</div>}>
            <WebIntelligence />
          </Suspense>
        </div>
      ) : view === 'tools' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Tools…</div>}>
            <ToolsView />
          </Suspense>
        </div>
      ) : view === 'engineering' || view === 'strategy' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading {VIEWS[view].title}…</div>}>{view === 'engineering' ? <SoftwareEngineering /> : <StrategicIntelligence />}</Suspense>
        </div>
      ) : view === 'science' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Scientific Intelligence…</div>}>
            <ScientificIntelligence />
          </Suspense>
        </div>
      ) : view === 'performance' ? (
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
          <ArchiveHub />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-thin">{view === 'system' ? <SystemCentre /> : <Finance />}</div>
      )}
    </section>
  )
}

function DocsView() {
  const focus = useDocStore((s) => s.documentsFocus)
  return <DocumentCentre focusBatch={focus} />
}
