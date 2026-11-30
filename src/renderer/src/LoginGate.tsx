// The Mac app opens to this screen until you sign in to your JARVIS account. The main process
// enforces the same rule: while signed out it refuses every request except signing in.
import { useEffect, type ReactNode } from 'react'
import { AccountChoice, SignedOut } from './settings/Account'
import { Toasts } from './components/Toasts'
import { handleEvent, load, useStore } from './state/store'

export function LoginGate({ children }: { children: ReactNode }) {
  const account = useStore((s) => s.account)
  const locked = !account || account.locked
  useEffect(() => {
    if (!locked) return
    // While locked only account events matter; the full app subscribes to everything once it mounts.
    const off = window.jarvis.on((e) => (e.type === 'account-status' || e.type === 'toast') && handleEvent(e))
    void load.account()
    return off
  }, [locked])
  if (!account) return <div className="backdrop h-full" />
  if (!locked) return <>{children}</>
  return (
    <div className="backdrop relative flex h-full items-center justify-center overflow-y-auto p-6">
      {/* Only this strip moves the window: a drag region swallows real mouse clicks on macOS. */}
      <div className="drag fixed inset-x-0 top-0 h-10" />
      <div className="hud-panel selectable w-full max-w-[520px] p-7">
        <h1 className="mb-1 text-center font-display text-[20px] font-bold tracking-[0.42em] text-accent glow-text">J.A.R.V.I.S.</h1>
        <p className="mb-6 text-center text-[13.5px] text-muted">Sign in to your JARVIS account to continue.</p>
        {account.signedIn && account.accountChoice ? (
          <AccountChoice a={account} />
        ) : (
          <>
            <SignedOut />
            {account.sync.error && <p className="mt-4 text-[13px] text-amber">{account.sync.error}</p>}
          </>
        )}
      </div>
      <Toasts />
    </div>
  )
}
