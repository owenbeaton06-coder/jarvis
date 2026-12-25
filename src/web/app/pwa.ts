// Installing, updating and notifications for the JARVIS web app.
import { useSyncExternalStore } from 'react'
import { DEFAULT_PUSH, type PushCategory, type PushStatus } from '@shared/mobile'
import type { WebAccount } from '../account'

interface InstallPrompt extends Event { prompt(): Promise<{ outcome: string }> }
interface Pwa { update: boolean; install: InstallPrompt | null; online: boolean; installed: boolean }
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

let state: Pwa = { update: false, install: null, online: navigator.onLine, installed: standalone() }
const subs = new Set<() => void>()
const set = (p: Partial<Pwa>) => {
  state = { ...state, ...p }
  subs.forEach((f) => f())
}
export const usePwa = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state)

let reg: ServiceWorkerRegistration | null = null
export function startPwa(open: (target: string | null) => void): void {
  addEventListener('online', () => set({ online: true }))
  addEventListener('offline', () => set({ online: false }))
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    set({ install: e as InstallPrompt })
  })
  addEventListener('appinstalled', () => set({ install: null, installed: true }))
  const clearBadge = () => !document.hidden && void (navigator as { clearAppBadge?: () => Promise<void> }).clearAppBadge?.().catch(() => undefined)
  clearBadge()
  document.addEventListener('visibilitychange', () => {
    clearBadge()
    if (!document.hidden) void reg?.update().catch(() => undefined)
  })
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  navigator.serviceWorker.addEventListener('message', (e) => e.data?.type === 'open' && open(e.data.target))
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(
    (r) => {
      reg = r
      const watch = (w: ServiceWorker | null) => w?.addEventListener('statechange', () => w.state === 'installed' && navigator.serviceWorker.controller && set({ update: true }))
      if (r.waiting && navigator.serviceWorker.controller) set({ update: true })
      r.addEventListener('updatefound', () => watch(r.installing))
    },
    () => undefined
  )
}
export function applyUpdate(): void {
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
  if (reg?.waiting) reg.waiting.postMessage('update')
  else location.reload()
}

// ---------------- errors ----------------
/** Unexpected errors go to your own JARVIS server (grouped, with personal details removed there). */
export function watchErrors(): void {
  let sent = 0
  const report = (message: string, stack?: string) => {
    if (sent++ >= 5 || !navigator.onLine || /ResizeObserver loop|Script error/.test(message)) return
    void fetch('/api/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: message.slice(0, 2000), stack: stack?.slice(0, 6000), where: location.pathname }), keepalive: true }).catch(() => undefined)
  }
  addEventListener('error', (e) => e.message && report(e.message, e.error?.stack))
  addEventListener('unhandledrejection', (e) => report(e.reason instanceof Error ? e.reason.message : String(e.reason), e.reason?.stack))
}

// ---------------- push ----------------
export type PushState = 'install-first' | 'unsupported' | 'blocked' | 'off' | 'on'
const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
const current = async () => (reg ?? (await navigator.serviceWorker?.getRegistration()) ?? null)?.pushManager?.getSubscription() ?? null

export class Push {
  constructor(private account: WebAccount) {}
  async status(): Promise<{ state: PushState; categories: PushCategory[] }> {
    const none = { categories: DEFAULT_PUSH }
    if (isIOS() && !standalone()) return { state: 'install-first', ...none }
    if (!('PushManager' in window) || !('Notification' in window) || !navigator.serviceWorker) return { state: 'unsupported', ...none }
    if (Notification.permission === 'denied') return { state: 'blocked', ...none }
    const sub = await current()
    const s = await this.account.api<PushStatus>('POST', '/api/push/status', { endpoint: sub?.endpoint ?? null })
    return sub && s.subscribed ? { state: 'on', categories: s.categories } : { state: 'off', ...none }
  }
  /** Must be called from a tap: that is when the permission question may appear. */
  async enable(categories: PushCategory[]): Promise<void> {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed.')
    const r = await navigator.serviceWorker.ready
    const { publicKey } = await this.account.api<PushStatus>('POST', '/api/push/status', { endpoint: null })
    let sub = await r.pushManager.getSubscription()
    // A subscription made for another server's key can never receive ours.
    const key = sub?.options.applicationServerKey
    if (sub && key && String(new Uint8Array(key)) !== String(bytes(publicKey))) {
      await sub.unsubscribe()
      sub = null
    }
    sub ??= await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) })
    await this.save(sub, categories)
  }
  async setCategories(categories: PushCategory[]): Promise<void> {
    const sub = await current()
    if (sub) await this.save(sub, categories)
  }
  private save(sub: PushSubscription, categories: PushCategory[]) {
    const { endpoint, keys } = sub.toJSON()
    return this.account.api('PUT', '/api/push', { subscription: { endpoint, keys }, categories })
  }
  async disable(): Promise<void> {
    const sub = await current()
    if (!sub) return
    await this.account.api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint })
    await sub.unsubscribe()
  }
  async test(): Promise<boolean> {
    const sub = await current()
    return !!sub && (await this.account.api<{ sent: number }>('POST', '/api/push/test', { endpoint: sub.endpoint })).sent > 0
  }
}
