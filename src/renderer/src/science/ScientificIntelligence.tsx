// SCIENTIFIC INTELLIGENCE — a member of the Intelligence family (with Financial and Performance
// Intelligence). Modules come from the shared registry; Planet Discovery is the first.
import { useState } from 'react'
import { Orbit } from 'lucide-react'
import { SCIENCE_MODULES } from '@shared/science/types'
import { PlanetDiscovery } from './PlanetDiscovery'

export function ScientificIntelligence() {
  const [mod, setMod] = useState(SCIENCE_MODULES[0].id)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav className="flex shrink-0 items-center gap-1 border-b border-[rgba(var(--accent-rgb),0.1)] px-3 py-1.5" role="tablist" aria-label="Scientific modules">
        {SCIENCE_MODULES.filter((m) => m.available).map((m) => (
          <button key={m.id} role="tab" aria-selected={mod === m.id} title={m.description} onClick={() => setMod(m.id)} className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 font-display text-[10.5px] tracking-[0.14em] uppercase ${mod === m.id ? 'bg-accent-soft text-accent shadow-[inset_0_-2px_0_rgba(var(--accent-rgb),0.8)]' : 'text-muted hover:text-ink'}`}>
            <Orbit size={13} /> {m.name}
          </button>
        ))}
      </nav>
      {mod === 'planets' && <PlanetDiscovery />}
    </div>
  )
}
