// The public JARVIS website: product, pricing, downloads, docs and a live demo.
import { useEffect, useState } from 'react'
import { Link } from './ui'
import { Menu, X } from 'lucide-react'
import './site.css'
import { Home } from './Home'
import { Features } from './Features'
import { Pricing } from './Pricing'
import { Download } from './Download'
import { Docs } from './Docs'
import { Demo } from './Demo'

export interface SiteProps {
  signedIn: boolean
}

const NAV = [
  ['/features', 'Features'],
  ['/pricing', 'Pricing'],
  ['/download', 'Download'],
  ['/docs', 'Docs'],
  ['/demo', 'Live demo']
] as const

export function Site({ signedIn }: SiteProps) {
  const [path, setPath] = useState(location.pathname)
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    const on = () => (setPath(location.pathname), setMenu(false))
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])
  useEffect(() => {
    const t = { '/features': 'Features', '/pricing': 'Pricing', '/download': 'Download', '/docs': 'Documentation', '/demo': 'Live demo' }[path.replace(/\/$/, '')]
    document.title = t ? `${t} · J.A.R.V.I.S.` : 'J.A.R.V.I.S. — your personal AI operating system'
  }, [path])
  const page = path.replace(/\/$/, '') || '/'
  return (
    <div className="site backdrop">
      <header className="sticky top-0 z-20 border-b border-[rgba(var(--accent-rgb),0.1)] bg-[rgba(2,5,9,0.82)] backdrop-blur-md">
        <div className="site-wrap flex h-16 items-center gap-6">
          <Link to="/" className="site-h1 text-[15px]">
            J.A.R.V.I.S.
          </Link>
          <nav className="site-nav ml-auto hidden items-center gap-6 md:flex" aria-label="Site">
            {NAV.map(([to, label]) => (
              <Link key={to} to={to} active={page === to}>
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            {signedIn ? (
              <a className="site-btn primary !py-2" href="/app">
                Open JARVIS
              </a>
            ) : (
              <>
                <a className="site-nav hidden text-[15px] sm:inline" href="/signin">
                  Sign in
                </a>
                <a className="site-btn primary !py-2" href="/signup">
                  Get started
                </a>
              </>
            )}
            <button className="p-2 text-muted md:hidden" aria-label="Menu" onClick={() => setMenu(!menu)}>
              {menu ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {menu && (
          <nav className="site-nav site-wrap flex flex-col gap-4 pb-5 md:hidden" aria-label="Site menu">
            {NAV.map(([to, label]) => (
              <Link key={to} to={to} active={page === to}>
                {label}
              </Link>
            ))}
            {!signedIn && <a href="/signin">Sign in</a>}
          </nav>
        )}
      </header>
      <main key={page} className="site-fade">
        {page === '/' && <Home signedIn={signedIn} />}
        {page === '/features' && <Features />}
        {page === '/pricing' && <Pricing signedIn={signedIn} />}
        {page === '/download' && <Download />}
        {page.startsWith('/docs') && <Docs />}
        {page === '/demo' && <Demo signedIn={signedIn} />}
        {!['/', '/features', '/pricing', '/download', '/demo'].includes(page) && !page.startsWith('/docs') && (
          <div className="site-wrap py-32 text-center">
            <h1 className="site-h2 mb-4">Not found</h1>
            <p className="site-lede mb-8">That page doesn't exist.</p>
            <Link to="/" className="site-btn">
              Back home
            </Link>
          </div>
        )}
      </main>
      <footer className="mt-24 border-t border-[rgba(var(--accent-rgb),0.1)] py-10 text-[14px] text-muted">
        <div className="site-wrap flex flex-wrap items-center gap-x-8 gap-y-3">
          <span className="site-h1 text-[12px]">J.A.R.V.I.S.</span>
          {NAV.map(([to, label]) => (
            <Link key={to} to={to} className="hover:text-accent">
              {label}
            </Link>
          ))}
          <Link to="/docs/privacy" className="hover:text-accent">
            Privacy & security
          </Link>
          <span className="ml-auto text-faint">An independent personal-AI project. Not affiliated with Marvel or Disney.</span>
        </div>
      </footer>
    </div>
  )
}
