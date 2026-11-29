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
  // A recovery link signs the browser in temporarily, solely to set a new password.
  const recovering = location.pathname === '/reset' || location.hash.includes('type=recovery')
  const session = await account.init()
  const q = new URLSearchParams(location.search)
  const notice = q.has('deleted') ? 'Your account was deleted.' : q.has('password-changed') ? 'Password changed. You are signed in.' : q.has('confirmed') ? 'Email confirmed.' : undefined
  if (recovering) {
    if (session) return root.render(<AuthScreen account={account} initial="new-password" />)
    return root.render(<AuthScreen account={account} initial="reset" notice="That reset link has expired. Request a new one." />)
  }
  if (!session) return root.render(<AuthScreen account={account} notice={notice} />)
  if (location.search || location.hash) history.replaceState(null, '', '/')
  window.jarvis = webBridge(account)
  const { WebApp } = await import('@renderer/WebApp')
  root.render(
    <StrictMode>
      <WebApp />
    </StrictMode>
  )
}

void boot()
