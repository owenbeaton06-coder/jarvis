// Sign-in, sign-up, password reset and the "choose a new password" page reached from the reset email.
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { WebAccount } from './account'

type Mode = 'in' | 'up' | 'reset' | 'new-password'

export function AuthScreen({ account, initial, notice, next = '/app' }: { account: WebAccount; initial?: Mode; notice?: string; next?: string }) {
  const [mode, setMode] = useState<Mode>(initial ?? 'in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(notice ? { tone: 'ok', text: notice } : null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setMsg(null)
    if (mode !== 'new-password' && !email.includes('@')) return setMsg({ tone: 'bad', text: 'Enter your email address.' })
    if ((mode === 'up' || mode === 'new-password') && password.length < 10) return setMsg({ tone: 'bad', text: 'Use at least 10 characters for your password.' })
    if (mode === 'new-password' && password !== again) return setMsg({ tone: 'bad', text: 'The passwords do not match.' })
    setBusy(true)
    try {
      if (mode === 'in') {
        await account.signIn(email.trim(), password)
        location.replace(next)
      } else if (mode === 'up') {
        const r = await account.signUp(email.trim(), password, name)
        if (r.confirmEmail) setMsg({ tone: 'ok', text: `Account created. Confirm it with the link we sent to ${email}, then sign in.` })
        else location.replace(next)
      } else if (mode === 'reset') {
        await account.resetPassword(email.trim())
        setMsg({ tone: 'ok', text: 'If that address has an account, a reset link is on its way.' })
      } else {
        await account.setNewPassword(password)
        location.replace('/app?password-changed=1')
      }
    } catch (err) {
      setMsg({ tone: 'bad', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const tab = (m: Mode, label: string) => (
    <button type="button" className={`hud-btn flex-1 ${mode === m ? 'primary' : ''}`} onClick={() => (setMode(m), setMsg(null))}>
      {label}
    </button>
  )
  const field = (label: string, value: string, set: (v: string) => void, type: string, auto: string) => (
    <label className="mb-3 block">
      <span className="hud-label mb-1 block">{label}</span>
      <input className="hud-input w-full" type={type} value={value} autoComplete={auto} onChange={(e) => set(e.target.value)} />
    </label>
  )

  return (
    <div className="backdrop flex h-[100dvh] items-center justify-center overflow-y-auto p-4">
      <form onSubmit={submit} className="hud-panel selectable w-full max-w-[400px] p-6">
        <a href="/" className="mb-1 block text-center font-display text-[20px] font-bold tracking-[0.42em] text-accent glow-text">J.A.R.V.I.S.</a>
        <p className="mb-6 text-center text-[13px] text-muted">{mode === 'new-password' ? 'Choose a new password' : 'Your personal AI, on any device'}</p>
        {mode !== 'new-password' && (
          <div className="mb-5 flex gap-1.5">
            {tab('in', 'Sign in')}
            {tab('up', 'Create')}
            {tab('reset', 'Reset')}
          </div>
        )}
        {mode === 'up' && field('Name', name, setName, 'text', 'name')}
        {mode !== 'new-password' && field('Email', email, setEmail, 'email', 'email')}
        {(mode === 'in' || mode === 'up' || mode === 'new-password') && field(mode === 'new-password' ? 'New password' : 'Password', password, setPassword, 'password', mode === 'in' ? 'current-password' : 'new-password')}
        {mode === 'new-password' && field('Repeat new password', again, setAgain, 'password', 'new-password')}
        <button type="submit" className="hud-btn primary mt-1 w-full justify-center" disabled={busy}>
          {busy && <Loader2 size={14} className="mr-1.5 inline animate-spin" />}
          {{ in: 'Sign in', up: 'Create account', reset: 'Send reset link', 'new-password': 'Save new password' }[mode]}
        </button>
        {msg && <p className={`mt-4 text-[13px] ${msg.tone === 'ok' ? 'text-accent' : 'text-crimson'}`}>{msg.text}</p>}
        <p className="mt-6 text-center text-[11.5px] text-faint">The same account signs in to the JARVIS Mac app (Settings → Account).</p>
      </form>
    </div>
  )
}
