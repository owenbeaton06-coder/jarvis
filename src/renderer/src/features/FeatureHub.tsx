// The Feature Hub: every JARVIS feature in one launcher (search, categories, favourites, recently used).
// It only opens the existing screens — see src/shared/features.ts for the registry.
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity, Archive, AudioLines, BarChart3, Bell, Box, BrainCircuit, Camera, CandlestickChart, Clapperboard, Code2, Compass, Cpu, Crown, FileText, Film, Globe2,
  FlaskConical, FolderKanban, Gauge, HeartPulse, GitBranch, Globe, GraduationCap, History, Landmark, LayoutGrid, Laptop, Library, ListChecks, Mail, MessageCircle,
  MessagesSquare, Mic, Music, Network, Newspaper, Orbit, Radar, FileSearch, NotebookText, ShieldCheck, Paintbrush, Palette, Phone, PieChart, Plug, Receipt, RefreshCcw, ScanFace, Search, Share2,
  Smartphone, Smile, Sparkles, Star, Stethoscope, StickyNote, Target, Terminal, TrendingUp, Trophy, UserRound, Users, Wallet, Workflow, Wrench, X, Zap
} from 'lucide-react'
import { FEATURE_CATEGORIES, allFeatures, searchFeatures, type Feature, type FeatureCategory } from '@shared/features'
import type { SystemModule } from '@shared/systems'
import { useStore, load, setMode } from '../state/store'
import { openMemoryUniverse } from '../memory/MemoryUniverse'
import { openModule } from '../systems/Systems'

const ICONS: Record<string, typeof Star> = {
  Activity, Archive, AudioLines, BarChart3, Bell, Box, BrainCircuit, Camera, CandlestickChart, Clapperboard, Code2, Compass, Cpu, Crown, FileText, Film, Globe2,
  FlaskConical, FolderKanban, Gauge, HeartPulse, GitBranch, Globe, GraduationCap, History, Landmark, Laptop, Library, ListChecks, Mail, MessageCircle, MessagesSquare,
  Mic, Music, Network, Newspaper, Orbit, Radar, FileSearch, NotebookText, ShieldCheck, Paintbrush, Palette, Phone, PieChart, Plug, Receipt, RefreshCcw, ScanFace, Share2, Smartphone, Smile, Sparkles,
  Stethoscope, StickyNote, Target, Terminal, TrendingUp, Trophy, UserRound, Users, Wallet, Workflow, Wrench, Zap
}
export const featureIcon = (name: string) => ICONS[name] ?? LayoutGrid

// Favourites and recently used stay on this device.
const KEY = 'jarvis.featureHub'
type Saved = { fav: string[]; recent: string[] }
function readSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>
    return { fav: Array.isArray(v.fav) ? v.fav.filter((x) => typeof x === 'string') : [], recent: Array.isArray(v.recent) ? v.recent.filter((x) => typeof x === 'string') : [] }
  } catch {
    return { fav: [], recent: [] }
  }
}
const writeSaved = (s: Saved) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage full or blocked: favourites just won't persist */
  }
}

export const openFeatureHub = () => useStore.setState({ featureHub: true })

/** Opens a feature's existing screen. Returns false for planned features (nothing to open). */
export function openFeature(f: Feature): boolean {
  if (f.status !== 'live') return false
  const t = f.open
  const s = readSaved()
  writeSaved({ ...s, recent: [f.id, ...s.recent.filter((x) => x !== f.id)].slice(0, 8) })
  useStore.setState({ featureHub: false })
  const clear = { centerView: null, workspace: null, financeOverlay: false, memoryUniverse: false } as const
  if (t.kind === 'mode') {
    useStore.setState(clear)
    void setMode(t.mode)
    return true
  }
  if (t.kind === 'briefing') return void load.briefing(), true
  if (t.kind === 'mail') return useStore.setState({ mailOpen: true }), true
  if (t.kind === 'memory-universe') return openMemoryUniverse(), true
  if (t.kind === 'view' && t.view === 'finance') return useStore.setState({ ...clear, centerView: 'finance', financeTab: t.focus ?? 'overview' }), true
  if (t.kind === 'view' && t.view === 'learn') return useStore.setState({ ...clear, centerView: 'learn', ...(t.focus === 'chess' ? { learnActivity: 'chess' as const, chessFocus: 'overview' } : {}) }), true
  if (t.kind === 'view' && t.view === 'engineering') return useStore.setState({ ...clear, centerView: 'engineering', engFocus: t.focus ?? null }), true
  const mode = useStore.getState().settings?.mode
  if (mode === 'nexus' || mode === 'command') void setMode('standby')
  openModule({ id: f.id, name: f.name, description: f.description, branch: 'brain', open: t } as SystemModule, f.system ?? 'brain')
  return true
}

type Filter = 'all' | 'favourites' | 'recent' | FeatureCategory

export function FeatureHub({ afterOpen }: { afterOpen?: (f: Feature) => void }) {
  const open = useStore((s) => s.featureHub)
  return <AnimatePresence>{open && <Hub afterOpen={afterOpen} />}</AnimatePresence>
}

function Hub({ afterOpen }: { afterOpen?: (f: Feature) => void }) {
  const features = useMemo(allFeatures, [])
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [saved, setSaved] = useState(readSaved)
  const input = useRef<HTMLInputElement>(null)
  const close = () => useStore.setState({ featureHub: false })
  useEffect(() => {
    if (!matchMedia('(pointer: coarse)').matches) input.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  const byId = useMemo(() => new Map(features.map((f) => [f.id, f])), [features])
  const favs = saved.fav.map((id) => byId.get(id)).filter((f): f is Feature => !!f)
  const recent = saved.recent.map((id) => byId.get(id)).filter((f): f is Feature => !!f)
  const toggleFav = (id: string) => {
    const s = readSaved()
    const next = { ...s, fav: s.fav.includes(id) ? s.fav.filter((x) => x !== id) : [...s.fav, id] }
    writeSaved(next)
    setSaved(next)
  }
  const launch = (f: Feature) => {
    if (openFeature(f)) afterOpen?.(f)
  }

  const matches = searchFeatures(features, q)
  const sections: { id: string; title: string; items: Feature[] }[] = q.trim()
    ? [{ id: 'results', title: `${matches.length} result${matches.length === 1 ? '' : 's'}`, items: matches }]
    : filter === 'favourites'
      ? [{ id: 'fav', title: 'Favourites', items: favs }]
      : filter === 'recent'
        ? [{ id: 'recent', title: 'Recently used', items: recent }]
        : filter !== 'all'
          ? [{ id: filter, title: FEATURE_CATEGORIES.find((c) => c.id === filter)!.name, items: features.filter((f) => f.category === filter) }]
          : [
              ...(favs.length ? [{ id: 'fav', title: 'Favourites', items: favs }] : []),
              ...(recent.length ? [{ id: 'recent', title: 'Recently used', items: recent.slice(0, 4) }] : []),
              ...FEATURE_CATEGORIES.map((c) => ({ id: c.id, title: c.name, items: features.filter((f) => f.category === c.id) }))
            ]
  const chips: { id: Filter; label: string; n?: number }[] = [
    { id: 'all', label: 'All', n: features.length },
    { id: 'favourites', label: 'Favourites', n: favs.length },
    { id: 'recent', label: 'Recent', n: recent.length },
    ...FEATURE_CATEGORIES.map((c) => ({ id: c.id as Filter, label: c.name, n: features.filter((f) => f.category === c.id).length }))
  ]

  return (
    <motion.div
      className="feature-hub fixed inset-0 z-[70] flex flex-col bg-[rgba(2,6,10,0.86)] backdrop-blur-xl"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      role="dialog"
      aria-label="All features"
      data-testid="feature-hub"
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(var(--accent-rgb),0.10),transparent_60%)]" />
      <header className="fh-head relative mx-auto flex w-full max-w-[1280px] shrink-0 items-center gap-3 px-6 pt-6 pb-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.08)] text-accent shadow-[0_0_18px_rgba(var(--accent-rgb),0.25)]">
          <LayoutGrid size={18} />
        </div>
        <div className="min-w-0">
          <h1 className="font-display text-[15px] tracking-[0.28em] text-ink uppercase">All Features</h1>
          <p className="fh-sub truncate text-[11.5px] text-faint">Every JARVIS feature, tool, intelligence system and centre</p>
        </div>
        <label className="fh-search relative ml-auto flex h-10 w-[360px] max-w-full items-center rounded-md border border-[rgba(var(--accent-rgb),0.22)] bg-black/30 focus-within:border-[rgba(var(--accent-rgb),0.55)]">
          <Search size={15} className="ml-3 shrink-0 text-faint" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search features"
            aria-label="Search features"
            className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-[14px] text-ink outline-none placeholder:text-faint"
          />
          {q && (
            <button className="mr-2 text-faint hover:text-ink" onClick={() => setQ('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </label>
        <button className="fh-close flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-white/10 text-muted hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-ink" onClick={close} aria-label="Close all features" title="Close (Esc)">
          <X size={17} />
        </button>
      </header>
      <nav aria-label="Feature categories" className="fh-chips relative mx-auto flex w-full max-w-[1280px] shrink-0 gap-1.5 overflow-x-auto px-6 pb-3 [scrollbar-width:none]">
        {chips.map((c) => (
          <button
            key={c.id}
            onClick={() => (setFilter(c.id), setQ(''))}
            aria-pressed={filter === c.id && !q}
            className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] whitespace-nowrap transition-colors ${filter === c.id && !q ? 'border-[rgba(var(--accent-rgb),0.6)] bg-[rgba(var(--accent-rgb),0.14)] text-ink' : 'border-white/10 text-muted hover:border-[rgba(var(--accent-rgb),0.35)] hover:text-ink'}`}
          >
            {c.id === 'favourites' && <Star size={12} />}
            {c.id === 'recent' && <History size={12} />}
            {c.label}
            {!!c.n && <span className="text-[10.5px] text-faint">{c.n}</span>}
          </button>
        ))}
      </nav>
      <div className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden scroll-thin">
        <div className="fh-body mx-auto w-full max-w-[1280px] px-6 pt-2 pb-10">
          {sections.map((sec) => (
            <section key={sec.id} className="mb-7" aria-label={sec.title}>
              <h2 className="mb-2.5 flex items-center gap-2 font-display text-[11px] tracking-[0.24em] text-accent uppercase">
                {sec.title}
                <span className="h-px flex-1 bg-gradient-to-r from-[rgba(var(--accent-rgb),0.25)] to-transparent" />
              </h2>
              {sec.items.length ? (
                <div className="fh-grid grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 232px), 1fr))' }}>
                  {sec.items.map((f, i) => (
                    <Card key={`${sec.id}-${f.id}`} f={f} i={i} fav={saved.fav.includes(f.id)} onFav={() => toggleFav(f.id)} onOpen={() => launch(f)} />
                  ))}
                </div>
              ) : (
                <p className="text-[12.5px] text-faint">
                  {q ? 'No feature matches that. Try another word.' : sec.id === 'fav' ? 'Tap the star on any feature to keep it here.' : 'Features you open will show here.'}
                </p>
              )}
            </section>
          ))}
        </div>
      </div>
    </motion.div>
  )
}

function Card({ f, i, fav, onFav, onOpen }: { f: Feature; i: number; fav: boolean; onFav: () => void; onOpen: () => void }) {
  const Icon = featureIcon(f.icon)
  const planned = f.status === 'planned'
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, delay: Math.min(i, 12) * 0.015 }}
      className={`group relative flex min-h-[92px] rounded-lg border bg-[linear-gradient(160deg,rgba(var(--accent-rgb),0.07),rgba(255,255,255,0.015)_45%,rgba(0,0,0,0.25))] transition-[border-color,box-shadow,transform] ${planned ? 'border-white/[0.07] opacity-70' : 'border-[rgba(var(--accent-rgb),0.16)] hover:-translate-y-px hover:border-[rgba(var(--accent-rgb),0.5)] hover:shadow-[0_0_24px_-6px_rgba(var(--accent-rgb),0.45)]'}`}
    >
      <button
        className="flex min-w-0 flex-1 items-start gap-3 p-3 pr-9 text-left disabled:cursor-default"
        onClick={onOpen}
        disabled={planned}
        data-testid={`feature-${f.id}`}
        title={planned ? `${f.name}: planned, not built yet` : `Open ${f.name}`}
      >
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md border ${planned ? 'border-white/10 text-faint' : 'border-[rgba(var(--accent-rgb),0.3)] bg-[rgba(var(--accent-rgb),0.08)] text-accent group-hover:shadow-[0_0_14px_rgba(var(--accent-rgb),0.35)]'}`}>
          <Icon size={19} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[13.5px] font-medium text-ink">{f.name}</span>
            {planned && <span className="shrink-0 rounded-sm border border-amber/40 px-1 text-[9.5px] tracking-wider text-amber uppercase">Planned</span>}
          </span>
          <span className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-muted">{f.description}</span>
        </span>
      </button>
      <button
        className={`absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-md transition-opacity ${fav ? 'text-amber opacity-100' : 'text-faint opacity-60 hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100'}`}
        onClick={onFav}
        aria-label={fav ? `Remove ${f.name} from favourites` : `Add ${f.name} to favourites`}
        aria-pressed={fav}
      >
        <Star size={14} fill={fav ? 'currentColor' : 'none'} />
      </button>
    </motion.div>
  )
}
