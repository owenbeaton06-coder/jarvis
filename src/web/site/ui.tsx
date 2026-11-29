// Shared building blocks for the public site.
import type { ReactNode } from 'react'

export function go(path: string): void {
  if (/^https?:/.test(path) || path.startsWith('/app') || path.startsWith('/sign') || path.startsWith('/account') || path.startsWith('/downloads/')) return location.assign(path)
  history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
  document.querySelector('.site')?.scrollTo({ top: 0 })
}

export function Link(p: { to: string; className?: string; children: ReactNode; active?: boolean }) {
  return (
    <a href={p.to} data-active={p.active} className={p.className} onClick={(e) => (e.preventDefault(), go(p.to))}>
      {p.children}
    </a>
  )
}

export function Section(p: { title: string; kicker?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`site-wrap py-16 md:py-20 ${p.className ?? ''}`}>
      {p.kicker && <div className="site-h2 mb-3">{p.kicker}</div>}
      <h2 className="mb-8 max-w-3xl font-ui text-[30px] leading-tight font-semibold text-ink md:text-[38px]">{p.title}</h2>
      {p.children}
    </section>
  )
}
