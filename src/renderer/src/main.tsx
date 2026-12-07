import { DocumentCentre } from './documents/DocumentCentre'
import { Performance } from './performance/Performance'
import { PerformanceWidget } from './performance/Widget'
import { Studio } from './studio/Studio'
import { lazy, Suspense, useEffect } from 'react'
import { ArchiveCentre } from './archive/ArchiveCentre'
import { load, useStore } from './state/store'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { LoginGate } from './LoginGate'
import { OrbRoot } from './companion/OrbRoot'
import { CommandRoot } from './companion/CommandRoot'
import { HoloCore } from './hud/HoloCore'
import { LearningMode } from './learn/LearningMode'
import { ScientificIntelligence } from './science/ScientificIntelligence'
import { ToolsView } from './tools/ToolsView'

// One renderer, three surfaces: the main window, the floating orb (#orb) and the command center (#command).
// The companion windows are only shown while signed in (the main process enforces it).
const surface = location.hash.slice(1)
// Before the first paint, so the transparent orb window never flashes an opaque background.
if (surface === 'orb' || surface === 'command') document.documentElement.dataset.surface = surface
// Development check surface: PERFORMANCE INTELLIGENCE on a tab (or the home widget) — --performance-preview.
function PerfPreview({ tab }: { tab?: string }) {
  useEffect(() => {
    void load.settings()
    if (tab && tab !== 'widget') useStore.setState({ performanceFocus: decodeURIComponent(tab) })
  }, [tab])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className={`hud-panel flex min-h-0 flex-col overflow-hidden ${tab === 'widget' ? 'h-[260px] w-[560px]' : 'flex-1'}`}>
        {tab === 'widget' ? <PerformanceWidget /> : <Performance />}
      </section>
    </div>
  )
}

// Development check surface: CHESS ACADEMY at a section (--chess-preview=<section[:arg]>).
function ChessPreview({ focus }: { focus: string }) {
  useEffect(() => {
    void load.settings()
    useStore.setState({ learnActivity: 'chess', chessFocus: focus || 'overview' })
  }, [focus])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <LearningMode />
      </section>
    </div>
  )
}

// Development check surface: SCIENTIFIC INTELLIGENCE at a section (--science-preview=<section[:id]>).
function SciencePreview({ focus }: { focus: string }) {
  useEffect(() => {
    void load.settings()
    useStore.setState({ scienceFocus: focus || 'overview' })
  }, [focus])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <ScientificIntelligence />
      </section>
    </div>
  )
}

// Development check surface: TOOLS (--tools-preview=[tool:projectId[:selftest]]).
function ToolsPreview({ focus }: { focus: string }) {
  useEffect(() => {
    void load.settings()
    if (focus) useStore.setState({ toolsFocus: focus.replace(/:selftest$/, '') })
  }, [focus])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <ToolsView />
      </section>
    </div>
  )
}

function DocsPreview({ tab }: { tab?: string }) {
  useEffect(() => void load.settings(), [])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <DocumentCentre focusBatch={tab ? Number(tab) : null} />
      </section>
    </div>
  )
}

function StudioPreview({ arg }: { arg: string[] }) {
  useEffect(() => {
    void load.settings()
    if (arg[1] && arg[2]) localStorage.setItem(`jarvis.studio.t.${arg[1]}`, arg[2])
    useStore.setState({ studioFocus: { section: arg[0] || 'overview', projectId: arg[1] ? Number(arg[1]) : undefined, at: Date.now() } })
  }, [])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <Studio />
      </section>
    </div>
  )
}

function ArchivePreview({ arg }: { arg: string }) {
  useEffect(() => {
    void load.settings()
    if (arg) setTimeout(() => useStore.setState({ archiveFocus: /^\d+$/.test(arg) ? { id: Number(arg), at: Date.now() } : { query: arg.replace(/^q:/, ''), at: Date.now() } }), 600)
  }, [])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <ArchiveCentre />
      </section>
    </div>
  )
}

const WebLive = lazy(() => import('./web/WebIntelligence').then((m) => ({ default: m.WebLiveWindow })))
const WebIntel = lazy(() => import('./web/WebIntelligence').then((m) => ({ default: m.WebIntelligence })))
// Development check surface: WEB INTELLIGENCE at a tab (--web-preview=<tab>).
function WebPreview({ tab }: { tab: string }) {
  useEffect(() => {
    void load.settings()
    void load.reports()
    useStore.setState({ webFocus: tab || 'operator' })
  }, [tab])
  return (
    <div className="backdrop flex h-full p-3" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={null}>
          <WebIntel />
        </Suspense>
      </section>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {surface.startsWith('core-preview') ? (
      // Development check surface: the holographic core alone in a given state (used by --core-preview).
      <div style={{ position: 'fixed', inset: 0, background: '#03070c' }}>
        <HoloCore state={(surface.split('/')[1] || 'idle') as never} mode="standby" reduceMotion={false} onActivate={() => undefined} />
      </div>
    ) : surface.startsWith('archive-preview') ? (
      // Development check surface: ARCHIVE CENTRE alone (used by --archive-preview), optionally with
      // the viewer open on an item (archive-preview/<id>) or a search (archive-preview/q:<text>).
      <ArchivePreview arg={decodeURIComponent(surface.split('/')[1] ?? '')} />
    ) : surface.startsWith('web-live/') ? (
      <Suspense fallback={null}>
        <WebLive sessionId={Number(surface.split('/')[1])} />
      </Suspense>
    ) : surface.startsWith('web-preview') ? (
      <WebPreview tab={surface.split('/')[1] ?? ''} />
    ) : surface.startsWith('tools-preview') ? (
      <ToolsPreview focus={decodeURIComponent(surface.split('/').slice(1).join('/'))} />
    ) : surface.startsWith('science-preview') ? (
      <SciencePreview focus={decodeURIComponent(surface.split('/').slice(1).join('/'))} />
    ) : surface.startsWith('chess-preview') ? (
      <ChessPreview focus={decodeURIComponent(surface.split('/').slice(1).join('/'))} />
    ) : surface.startsWith('performance-preview') ? (
      <PerfPreview tab={surface.split('/')[1]} />
    ) : surface.startsWith('documents-preview') ? (
      <DocsPreview tab={surface.split('/')[1]} />
    ) : surface.startsWith('studio-preview') ? (
      <StudioPreview arg={surface.split('/').slice(1)} />
    ) : surface === 'orb' ? (
      <OrbRoot />
    ) : surface === 'command' ? (
      <CommandRoot />
    ) : (
      <LoginGate>
        <App />
      </LoginGate>
    )}
  </StrictMode>
)
