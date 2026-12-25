// Website entry: read the server's public config, restore or establish a Supabase session, then
// install the web bridge and start the same interface the Mac app uses.
import { lazy, StrictMode, Suspense, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import '@renderer/styles.css'
import { WebAccount, type WebConfig } from './account'
import { AuthScreen } from './Auth'
import { webBridge } from './bridge'
import { applyUpdate, Push, startPwa, usePwa, watchErrors } from './app/pwa'

const root = createRoot(document.getElementById('root')!)

// Phones (upright or sideways) get their own interface; each is only downloaded where it is used.
const PHONE = matchMedia('(max-width: 767px), (max-height: 500px) and (pointer: coarse)')
// The desktop website is the Mac app's own screen; parts that need the Mac show what they can.
const Desktop = lazy(() => import('./DesktopApp').then((m) => ({ default: m.DesktopApp })))
const Phone = lazy(() => import('./mobile/MobileApp').then((m) => ({ default: m.MobileApp })))
const Boot = () => <div className="boot" role="status" aria-label="Starting JARVIS"><img src="/favicon.svg" alt="" /></div>

// What to open first: from a notification, a Home Screen shortcut, or a tap on a notification while running.
let opening = { target: new URLSearchParams(location.search).get('open'), at: Date.now() }
const openers = new Set<() => void>()
const openTarget = (target: string | null) => {
  opening = { target, at: Date.now() }
  openers.forEach((f) => f())
}

function Root({ push }: { push: Push }) {
  const phone = useSyncExternalStore((f) => (PHONE.addEventListener('change', f), () => PHONE.removeEventListener('change', f)), () => PHONE.matches)
  const open = useSyncExternalStore((f) => (openers.add(f), () => openers.delete(f)), () => opening)
  return <Suspense fallback={<Boot />}>{phone ? <Phone push={push} open={open} /> : <Desktop />}</Suspense>
}
function UpdateBar() {
  const { update } = usePwa()
  if (!update) return null
  return (
    <div className="fixed inset-x-0 top-[calc(env(safe-area-inset-top)+8px)] z-[300] mx-auto flex w-fit items-center gap-3 rounded-full border border-[rgba(var(--accent-rgb),0.5)] bg-[#06101d] py-1.5 pr-1.5 pl-4 text-[14px] text-ink shadow-2xl" role="status" data-testid="pwa-update">
      A new version of JARVIS is ready
      <button className="hud-btn primary !rounded-full" onClick={applyUpdate}>Update</button>
    </div>
  )
}
const Offline = () => (
  <div className="backdrop flex h-[100dvh] flex-col items-center justify-center gap-4 p-8 text-center" data-testid="offline">
    <img src="/favicon.svg" alt="" className="h-28 w-28 opacity-70" />
    <p className="text-[17px] text-ink">{navigator.onLine ? 'The JARVIS server is not reachable right now.' : 'You’re offline.'}</p>
    <p className="max-w-xs text-[14px] text-muted">JARVIS needs a connection. Nothing from your account is stored on this device.</p>
    <button className="hud-btn primary" onClick={() => location.reload()}>Try again</button>
  </div>
)

async function boot() {
  let config: WebConfig
  // A free server sleeps when nobody uses it and takes up to a minute to start.
  const slow = setTimeout(() => root.render(<><Boot /><p className="fixed inset-x-0 bottom-[18%] text-center text-[15px] text-muted" role="status">Waking JARVIS… this can take a minute.</p></>), 4000)
  try {
    const res = await fetch('/api/config')
    if (!res.ok) throw new Error(String(res.status))
    config = (await res.json()) as WebConfig
  } catch {
    clearTimeout(slow)
    root.render(<Offline />)
    addEventListener('online', () => location.reload(), { once: true })
    return
  }
  clearTimeout(slow)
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
  // Offline with an expired session is not the same as signed out.
  if (isApp && !session && !navigator.onLine) {
    addEventListener('online', () => location.reload(), { once: true })
    return root.render(<Offline />)
  }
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
  const { openSettings, toast } = await import('@renderer/state/store')
  root.render(
    <StrictMode>
      <Root push={new Push(account)} />
      <UpdateBar />
    </StrictMode>
  )
  if (path === '/account') setTimeout(() => openSettings('account'), 600)
  if (checkout === 'success') setTimeout(() => toast('Thank you. Your subscription is being activated; it will show in Settings → Account within a few seconds.'), 900)
}

watchErrors()
startPwa(openTarget)
void boot()
