import type { ReactNode } from 'react'

export function Panel(props: { title: string; code?: string; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`hud-panel flex min-h-0 flex-col ${props.className ?? ''}`}>
      <header className="flex items-center justify-between border-b border-[rgba(var(--accent-rgb),0.1)] px-3.5 py-2">
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 rotate-45 bg-accent shadow-[0_0_8px_var(--accent)]" />
          <h2 className="hud-label">{props.title}</h2>
          {props.code && <span className="data text-[10px] text-faint">{props.code}</span>}
        </div>
        {props.right}
      </header>
      <div className={`min-h-0 flex-1 ${props.bodyClass ?? 'p-3.5'}`}>{props.children}</div>
    </section>
  )
}

export function Empty(props: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-4 py-3 text-center text-sm text-muted">
      <div>{props.children}</div>
      {props.action}
    </div>
  )
}

export function Meter(props: { value: number; warnAt?: number; dangerAt?: number }) {
  const v = Math.max(0, Math.min(100, props.value))
  const color = v >= (props.dangerAt ?? 90) ? 'var(--color-crimson)' : v >= (props.warnAt ?? 75) ? 'var(--color-amber)' : 'var(--accent)'
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[rgba(var(--accent-rgb),0.08)]">
      <div className="h-full transition-[width] duration-700 ease-out" style={{ width: `${v}%`, background: color, boxShadow: `0 0 10px ${color}` }} />
    </div>
  )
}
