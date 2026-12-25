import type { ReactNode } from 'react'

/** The title row at the top of a workspace. */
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
