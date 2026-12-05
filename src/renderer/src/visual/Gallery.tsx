// The Visual workspace home: built-in interactive models and saved lessons.
import { useEffect, useState } from 'react'
import { Copy, FolderOpen, Trash2 } from 'lucide-react'
import type { VisualLessonSummary } from '@shared/visual/doc'
import { TEMPLATES } from '@shared/visual/spec'
import { TEMPLATE_DEFS } from '@shared/visual/templates'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { WsHeader } from '../workspaces/Workspaces'

export const BLURB: Record<(typeof TEMPLATES)[number], string> = {
  'black-hole': 'Event horizon, shadow, photon sphere, accretion disk and lensed starlight.',
  'neutron-star': 'A city-sized star: magnetic field, pulsar beams, compared to its Schwarzschild radius.',
  'solar-system': 'A live N-body simulation: change masses, distances and speeds.',
  quadratic: 'y = a(x − h)² + k with vertex, axis, roots, focus and directrix.',
  projectile: 'Launch speed, angle, gravity and height; flight time, range and apex.'
}

export function VisualGallery() {
  const [lessons, setLessons] = useState<VisualLessonSummary[]>([])
  const refresh = () => void call('visual.lessons').then(setLessons, () => undefined)
  useEffect(refresh, [])
  const open = (spec: unknown) => void call('visual.create', spec).catch((e) => toast(errText(e), 'error'))
  return (
    <>
      <WsHeader title="Visual" sub="Interactive models, simulations and visual explanations. Ask JARVIS “explain how black holes work”, or open one here." />
      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <div className="hud-label mb-2">Built-in models</div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {TEMPLATES.map((t) => (
            <button key={t} onClick={() => open({ format: 'template', template: t })} className="hud-panel p-3.5 text-left hover:border-[rgba(var(--accent-rgb),0.45)]">
              <div className="font-display text-[12px] tracking-[0.16em] text-accent uppercase">{TEMPLATE_DEFS[t].title}</div>
              <div className="mt-1 text-[13px] text-muted">{BLURB[t]}</div>
            </button>
          ))}
        </div>
        <div className="hud-label mt-6 mb-2">Saved lessons</div>
        {!lessons.length && <p className="text-[13.5px] text-muted">None yet. Use “Save lesson” in the workspace, or ask JARVIS to save it.</p>}
        {lessons.map((l) => (
          <div key={l.id} className="flex items-center gap-2 border-b border-white/5 py-2">
            <button className="min-w-0 flex-1 truncate text-left text-[14px] hover:text-accent" onClick={() => void call('visual.open', l.id).catch((e) => toast(errText(e), 'error'))}>
              {l.title} <span className="text-[12px] text-faint">· {l.kind} · {new Date(l.updatedAt).toLocaleDateString()}</span>
            </button>
            <button title="Open" onClick={() => void call('visual.open', l.id)} className="text-muted hover:text-accent">
              <FolderOpen size={14} />
            </button>
            <button title="Duplicate" onClick={() => void call('visual.duplicate', l.id).then(refresh)} className="text-muted hover:text-accent">
              <Copy size={14} />
            </button>
            <button title="Delete" onClick={() => confirm(`Delete the lesson “${l.title}”?`) && void call('visual.delete', l.id).then(refresh)} className="text-muted hover:text-crimson">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </>
  )
}
