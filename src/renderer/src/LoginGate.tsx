// The Mac app opens to this screen until you sign in to your JARVIS account. The main process
// enforces the same rule: while signed out it refuses every request except signing in.
import { useEffect, useState, type ReactNode } from 'react'
import type { Settings } from '@shared/types'
import { call } from './lib/rpc'
import { AccountChoice, ServerRow, SignedOut } from './settings/Account'
import { Toasts } from './components/Toasts'
import { handleEvent, load, useStore } from './state/store'

export function LoginGate({ children }: { children: ReactNode }) {
  const account = useStore((s) => s.account)
  const [settings, setSettings] = useState<Settings | null>(null)
  const locked = !account || account.locked
  useEffect(() => {
    if (!locked) return
    // While locked only account events matter; the full app subscribes to everything once it mounts.
    const off = window.jarvis.on((e) => (e.type === 'account-status' || e.type === 'toast') && handleEvent(e))
    void load.account()
    return off
  }, [locked])
  useEffect(() => void call('settings.get').then(setSettings), [account?.serverUrl, account?.configured])
  if (!account || !settings) return <div className="backdrop h-full" />
  if (!locked) return <>{children}</>
  return (
    <div className="backdrop drag flex h-full items-center justify-center overflow-y-auto p-6">
      <div className="hud-panel no-drag selectable w-full max-w-[520px] p-7">
        <h1 className="mb-1 text-center font-display text-[20px] font-bold tracking-[0.42em] text-accent glow-text">J.A.R.V.I.S.</h1>
        <p className="mb-6 text-center text-[13.5px] text-muted">Sign in to your JARVIS account to continue.</p>
        {account.signedIn && account.accountChoice ? (
          <AccountChoice a={account} />
        ) : (
          <>
            <ServerRow key={settings.account.serverUrl} s={settings} a={account} />
            {account.configured ? <SignedOut /> : <p className="text-[13px] text-muted">Enter your JARVIS server address above and save it to sign in.</p>}
            {account.sync.error && <p className="mt-4 text-[13px] text-amber">{account.sync.error}</p>}
          </>
        )}
      </div>
      <Toasts />
    </div>
  )
}
