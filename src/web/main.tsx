// Website entry: read the server's public config, restore or establish a Supabase session, then
// install the web bridge and start the same interface the Mac app uses.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@renderer/styles.css'
import { WebAccount, type WebConfig } from './account'
import { AuthScreen } from './Auth'
import { webBridge } from './bridge'

const root = createRoot(document.getElementById('root')!)

async function boot() {
  let config: WebConfig
  try {
    const res = await fetch('/api/config')
    if (!res.ok) throw new Error(String(res.status))
    config = (await res.json()) as WebConfig
  } catch {
    root.render(<div className="backdrop flex h-[100dvh] items-center justify-center p-6 text-center text-muted">The JARVIS server is not reachable right now. Try again in a moment.</div>)
    return
  }
  const account = new WebAccount(config)
  const path = location.pathname.replace(/\/$/, '') || '/'
  // A recovery link signs the browser in temporarily, solely to set a new password.
  const recovering = path === '/reset' || location.hash.includes('type=recovery')
  const session = await account.init()
  const q = new URLSearchParams(location.search)
  const notice = q.has('disconnected') ? 'JARVIS was disconnected from your Owen ID. Sign in to reconnect it.' : q.has('deleted') ? 'Your account was deleted.' : q.has('password-changed') ? 'Password changed. You are signed in.' : q.has('confirmed') ? 'Email confirmed.' : undefined
  if (recovering) {
    if (session) return root.render(<AuthScreen account={account} initial="new-password" />)
    return root.render(<AuthScreen account={account} initial="reset" notice="That reset link has expired. Request a new one." />)
  }
  const isApp = path === '/app' || path === '/account'
  if (path === '/signin' || path === '/signup' || (isApp && !session)) {
    if (session) return location.replace(q.get('plan') ? '/account' : '/app')
    const next = q.get('plan') ? '/account' : path === '/account' ? '/account' : '/app'
    return root.render(<AuthScreen account={account} initial={path === '/signup' ? 'up' : 'in'} notice={notice} next={next} />)
  }
  if (!isApp) {
    const { Site } = await import('./site/Site')
    return root.render(<Site signedIn={!!session} />)
  }
  const checkout = q.get('checkout')
  if (location.search || location.hash) history.replaceState(null, '', path)
  window.jarvis = webBridge(account)
  const [{ WebApp }, { openSettings, toast }] = await Promise.all([import('@renderer/WebApp'), import('@renderer/state/store')])
  root.render(
    <StrictMode>
      <WebApp />
    </StrictMode>
  )
  if (path === '/account') setTimeout(() => openSettings('account'), 600)
  if (checkout === 'success') setTimeout(() => toast('Thank you. Your subscription is being activated; it will show in Settings → Account within a few seconds.'), 900)
}

void boot()
