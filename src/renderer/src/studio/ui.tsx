// Video Creation Centre: shared pieces (fields, panels, the approval pipeline, the paid-generation
// confirmation, provider/model selection, asset picking).
import { useEffect, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Check, CircleDashed, MessageSquareWarning, X } from 'lucide-react'
import type { MediaItem } from '@shared/archive'
import { STAGES, estimateUsd, type Approval, type Decision, type ProviderInfo, type ProviderModel, type StageId, type Capability } from '@shared/studio'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { thumbSrc } from '../archive/shared'

export function Panel({ title, right, children, className = '' }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)] ${className}`}>
      <header className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2">
        <h3 className="hud-label flex-1 !text-[10px]">{title}</h3>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10.5px] tracking-[0.12em] text-faint uppercase">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-faint">{hint}</span>}
    </label>
  )
}

export const input = 'hud-input w-full !py-1.5 !text-[13px]'

export async function act<T>(p: Promise<T>, ok?: string | ((v: T) => string | null)): Promise<T | null> {
  try {
    const v = await p
    const m = typeof ok === 'function' ? ok(v) : ok
    if (m) toast(m)
    return v
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

const decisionTone: Record<Decision, string> = { approved: 'text-ok border-ok/50', skipped: 'text-muted border-white/20', rejected: 'text-crimson border-crimson/50', changes: 'text-amber border-amber/50' }

/** The seven approval gates with their latest decision. */
export function Pipeline({ gates, onStage }: { gates: Record<StageId, Decision | null>; onStage: (s: StageId) => void }) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto scroll-thin" role="list" aria-label="Approval stages">
      {STAGES.map((s, i) => {
        const d = gates[s.id]
        return (
          <div key={s.id} className="flex shrink-0 items-center gap-1" role="listitem">
            {i > 0 && <span className="h-px w-3 bg-white/15" />}
            <button onClick={() => onStage(s.id)} title={`${s.label}: ${d ?? 'waiting'}${s.optional ? ' (optional)' : ''}`} className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] whitespace-nowrap transition hover:bg-white/5 ${d ? decisionTone[d] : 'border-white/12 text-faint'}`}>
              {d === 'approved' ? <Check size={10} /> : d === 'rejected' ? <X size={10} /> : d === 'changes' ? <MessageSquareWarning size={10} /> : <CircleDashed size={10} />}
              {s.label}
            </button>
          </div>
        )
      })}
    </div>
  )
}

/** Approve / request changes / reject / skip for one stage, with a note. */
export function StageDialog({ projectId, stage, approvals, onClose, onDone }: { projectId: number; stage: StageId; approvals: Approval[]; onClose: () => void; onDone: () => void }) {
  const s = STAGES.find((x) => x.id === stage)!
  const [note, setNote] = useState('')
  const history = approvals.filter((a) => a.stage === stage).reverse()
  const decide = async (d: Decision) => {
    if (await act(call('studio.decide', projectId, stage, d, note), `${s.label}: ${d}`)) {
      onDone()
      onClose()
    }
  }
  return (
    <Modal title={`${s.label} stage`} onClose={onClose}>
      <p className="mb-2 text-[12.5px] text-muted">
        {
          {
            concept: 'Approve the concept (logline, audience, tone, length) before JARVIS writes the script.',
            plan: 'Approve the script and production plan before JARVIS builds the storyboard.',
            storyboard: 'Approve the storyboard before any footage is generated.',
            generation: 'Approve the generated footage (or skip if you are using your own media).',
            'rough-cut': 'Approve the edit before the final render (optional).',
            'final-render': 'Approve rendering the final, full-resolution video.',
            export: 'Approve the finished video as the export kept in the Archive.'
          }[stage]
        }
      </p>
      <textarea className={`${input} min-h-[60px]`} placeholder="Note (what to change, why)…" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="hud-btn primary" onClick={() => void decide('approved')}>
          Approve
        </button>
        <button className="hud-btn" onClick={() => void decide('changes')}>
          Request changes
        </button>
        <button className="hud-btn danger" onClick={() => void decide('rejected')}>
          Reject
        </button>
        {s.optional && (
          <button className="hud-btn" onClick={() => void decide('skipped')}>
            Skip
          </button>
        )}
      </div>
      {history.length > 0 && (
        <div className="mt-4 max-h-40 overflow-y-auto border-t border-white/8 pt-2 text-[11.5px] scroll-thin">
          {history.map((a) => (
            <div key={a.id} className="py-0.5 text-muted">
              <span className="text-ink/80">{a.decision}</span> {a.by === 'jarvis' ? 'by JARVIS' : ''} · {new Date(a.at).toLocaleString()} {a.note && `— ${a.note}`}
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopImmediatePropagation(), onClose())
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={`hud-panel max-h-[90vh] overflow-y-auto p-5 scroll-thin ${wide ? 'w-[min(760px,94vw)]' : 'w-[min(480px,92vw)]'}`} role="dialog" aria-label={title}>
        <h3 className="mb-3 font-display text-[12px] tracking-[0.22em] text-accent uppercase">{title}</h3>
        {children}
      </motion.div>
    </div>
  )
}

/** The explicit confirmation for anything paid: provider, model, what, and the estimated cost. */
export function CostConfirm({ provider, model, what, seconds, chars, onConfirm, onClose, spend, consent }: { provider: ProviderInfo; model: ProviderModel; what: string; seconds?: number; chars?: number; spend: { month: number; limit: number } | null; consent?: { needed: boolean; set: (v: boolean) => void; value: boolean }; onConfirm: () => void; onClose: () => void }) {
  const est = provider.local ? 0 : estimateUsd(model, { seconds, images: what === 'image' ? 1 : undefined, chars })
  return (
    <Modal title={provider.local ? 'Generate' : 'Confirm paid generation'} onClose={onClose}>
      <div className="space-y-1.5 text-[13px]">
        <div>
          <span className="text-faint">Provider</span> <span className="text-ink">{provider.name}</span> · {model.label}
        </div>
        <div>
          <span className="text-faint">Making</span> <span className="text-ink">{what}</span>
          {seconds ? ` · ${seconds}s` : ''}
        </div>
        <div>
          <span className="text-faint">Estimated cost</span>{' '}
          <span className="data text-ink">{provider.local ? 'Free (on this Mac)' : est !== null ? `$${est.toFixed(2)}` : 'Not published per item (charged by the provider)'}</span>
        </div>
        {!provider.local && spend && (
          <div className="text-[12px] text-muted">
            This month: ${spend.month.toFixed(2)} of your ${spend.limit.toFixed(2)} studio budget (estimated).
          </div>
        )}
        {model.note && <div className="text-[11.5px] text-faint">{model.note}</div>}
      </div>
      {consent?.needed && (
        <label className="mt-3 flex items-start gap-2 rounded-sm border border-amber/40 bg-amber/5 p-2 text-[12px] text-amber">
          <input type="checkbox" checked={consent.value} onChange={(e) => consent.set(e.target.checked)} className="mt-0.5" />
          This depicts a real person. I confirm it is me, or I have their consent, and it will not be used to deceive anyone.
        </label>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button className="hud-btn" onClick={onClose}>
          Cancel
        </button>
        <button className="hud-btn primary" disabled={consent?.needed && !consent.value} onClick={onConfirm}>
          {provider.local ? 'Generate' : est !== null ? `Generate · $${est.toFixed(2)}` : 'Generate (paid)'}
        </button>
      </div>
    </Modal>
  )
}

/** Providers/models that can do a capability, configured and enabled first. */
export function useProviders() {
  const [list, setList] = useState<ProviderInfo[]>([])
  const [spend, setSpend] = useState<{ month: number; limit: number } | null>(null)
  const refresh = () => {
    void call('studio.providers').then(setList, () => undefined)
    void call('studio.spend').then(setSpend, () => undefined)
  }
  useEffect(refresh, [])
  return { list, spend, refresh }
}

export function modelsFor(list: ProviderInfo[], caps: Capability[]): { p: ProviderInfo; m: ProviderModel }[] {
  return list.flatMap((p) => p.models.filter((m) => m.capabilities.some((c) => caps.includes(c))).map((m) => ({ p, m })))
}

export function ProviderSelect({ options, value, onChange }: { options: { p: ProviderInfo; m: ProviderModel }[]; value: string; onChange: (v: string) => void }) {
  return (
    <select className={input} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Provider and model">
      <option value="">Choose a provider…</option>
      {options.map(({ p, m }) => (
        <option key={`${p.id}:${m.id}`} value={`${p.id}:${m.id}`} disabled={!p.configured || !p.enabled}>
          {p.name} — {m.label}
          {!p.configured ? ' (needs API key)' : !p.enabled ? ' (switched off)' : m.usdPerSecond !== undefined ? ` · $${m.usdPerSecond.toFixed(2)}/s` : m.usdPerImage !== undefined ? ` · $${m.usdPerImage.toFixed(2)}/image` : p.local ? ' · free' : ''}
        </option>
      ))}
    </select>
  )
}

/** Pick project/Archive media (thumbnails) for references, covers or the timeline. */
export function AssetPicker({ items, selected, onToggle, kinds, empty }: { items: MediaItem[]; selected: number[]; onToggle: (id: number) => void; kinds?: MediaItem['kind'][]; empty?: string }) {
  const list = kinds ? items.filter((i) => kinds.includes(i.kind)) : items
  if (!list.length) return <div className="text-[12px] text-faint">{empty ?? 'No media yet.'}</div>
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-1.5">
      {list.map((i) => (
        <button key={i.id} onClick={() => onToggle(i.id)} title={i.name} aria-pressed={selected.includes(i.id)} className={`relative aspect-video overflow-hidden rounded-[2px] border-2 bg-black/40 ${selected.includes(i.id) ? 'border-accent' : 'border-transparent hover:border-white/20'}`}>
          {i.hasThumb ? <img src={thumbSrc(i)} alt="" className="h-full w-full object-cover" loading="lazy" /> : <span className="text-[10px] text-faint">{i.kind}</span>}
          {selected.includes(i.id) && <Check size={12} className="absolute top-1 right-1 rounded-full bg-accent text-black" />}
        </button>
      ))}
    </div>
  )
}

export const fmtSec = (ms: number) => {
  const s = Math.max(0, ms / 1000)
  const m = Math.floor(s / 60)
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`
}
