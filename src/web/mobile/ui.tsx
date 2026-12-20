import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export function Sheet({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <section className="m-sheet flex flex-col" aria-label={title}>
      <div className="flex h-12 shrink-0 items-center gap-1 px-1">
        <button className="flex h-11 w-11 items-center justify-center text-accent" onClick={onBack} aria-label="Back"><ChevronLeft size={22} /></button>
        <h2 className="font-display text-[12px] tracking-[0.2em] text-ink uppercase">{title}</h2>
      </div>
      <div className="min-h-0 flex-1"><div className="m-scroll">{children}</div></div>
    </section>
  )
}
export function RowButton({ icon, title, hint, right, onClick }: { icon: ReactNode; title: string; hint?: ReactNode; right?: ReactNode; onClick: () => void }) {
  return (
    <button className="m-row" onClick={onClick}>
      <span className="text-accent">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15.5px] text-ink">{title}</span>
        {hint && <span className="block text-[12.5px] leading-snug text-muted">{hint}</span>}
      </span>
      {right ?? <ChevronRight size={16} className="shrink-0 text-faint" />}
    </button>
  )
}
