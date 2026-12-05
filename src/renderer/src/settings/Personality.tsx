// Settings → Personality: the dials JARVIS's tone is built from. Changes apply to the next reply
// (and every window) immediately; the preview shows exactly what JARVIS is told.
import type { ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import type { Settings as S } from '@shared/types'
import { DEFAULT_PERSONALITY, characterBlock, type PersonalitySettings } from '@shared/personality'
import { updateSettings } from '../state/store'

const DIALS: { key: keyof PersonalitySettings; label: string; low: string; high: string; hint: string }[] = [
  { key: 'humour', label: 'Humour', low: 'None', high: 'Witty', hint: 'How often wit appears. Even at its highest, most replies are simply good answers.' },
  { key: 'sarcasm', label: 'Sarcasm', low: 'None', high: 'Dry', hint: 'Understatement and dry remarks; never cutting.' },
  { key: 'formality', label: 'Formality', low: 'Casual', high: 'Formal', hint: 'From relaxed to butler-formal.' },
  { key: 'initiative', label: 'Initiative', low: 'Only answers', high: 'Observant', hint: 'How readily JARVIS adds a brief observation of its own.' },
  { key: 'teasing', label: 'Playful teasing', low: 'None', high: 'Playful', hint: 'Friendly ribbing when you’re relaxed (never when you’re busy or upset).' }
]

function Row({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[180px_1fr] items-center gap-4 border-b border-white/5 py-3">
      <div>
        <div className="text-[13.5px] text-ink">{label}</div>
        <div className="text-[11.5px] text-muted">{hint}</div>
      </div>
      <div>{children}</div>
    </div>
  )
}

export function PersonalitySection({ s }: { s: S }) {
  const p = s.personality ?? DEFAULT_PERSONALITY
  const set = (patch: Partial<PersonalitySettings>) => void updateSettings({ personality: { ...p, ...patch } })
  const off = p.professional
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <Sparkles size={18} className="text-accent" />
        <h2 className="font-display text-[15px] tracking-[0.2em] text-ink uppercase">Personality</h2>
      </div>
      <p className="mb-4 text-[13px] text-muted">How JARVIS talks to you in chat, voice and notifications. Tone never changes facts, safety or getting the job done, and JARVIS is always serious about emergencies, health, security and anything you’re upset about.</p>

      <Row label="Professional mode" hint="Strictly professional: no humour, sarcasm or teasing anywhere.">
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={p.professional} onChange={(e) => set({ professional: e.target.checked })} /> {p.professional ? 'On' : 'Off'}
        </label>
      </Row>
      {DIALS.map((d) => {
        const disabled = off && d.key !== 'formality' && d.key !== 'initiative'
        return (
          <Row key={d.key} label={d.label} hint={d.hint}>
            <div className={`flex items-center gap-3 ${disabled ? 'opacity-40' : ''}`}>
              <span className="w-20 text-right text-[11.5px] text-faint">{d.low}</span>
              <input type="range" min={0} max={100} step={5} disabled={disabled} value={p[d.key] as number} onChange={(e) => set({ [d.key]: Number(e.target.value) } as Partial<PersonalitySettings>)} className="flex-1 accent-[var(--accent)]" aria-label={d.label} />
              <span className="w-20 text-[11.5px] text-faint">{d.high}</span>
              <span className="data w-8 text-right text-[12px] text-ink">{p[d.key] as number}</span>
            </div>
          </Row>
        )
      })}
      <Row label="Contextual humour" hint="React to what’s going on: a maxed-out CPU, a repeated question, a finished task.">
        <label className={`flex items-center gap-2 text-[13px] ${off ? 'opacity-40' : ''}`}>
          <input type="checkbox" disabled={off} checked={p.contextual} onChange={(e) => set({ contextual: e.target.checked })} /> {p.contextual ? 'On' : 'Off'}
        </label>
      </Row>
      <div className="mt-3 flex gap-2">
        <button className="hud-btn" onClick={() => void updateSettings({ personality: DEFAULT_PERSONALITY })}>
          Reset to JARVIS default
        </button>
      </div>
      <details className="mt-4">
        <summary className="cursor-pointer text-[12.5px] text-muted hover:text-accent">What JARVIS is told</summary>
        <pre className="mt-2 rounded-sm border border-white/10 bg-black/30 p-3 text-[11.5px] whitespace-pre-wrap text-muted">{characterBlock(p)}</pre>
      </details>
    </div>
  )
}
