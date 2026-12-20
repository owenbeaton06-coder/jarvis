// window.jarvis for the browser: the same typed RPC surface as the Mac app's preload bridge, sent
// to the user's workspace on the JARVIS server over HTTPS, with live events over a WebSocket.
import { RPC_METHODS, type JarvisBridge } from '@shared/api'
import type { MainEvent } from '@shared/types'
import type { WebAccount } from './account'
import type { Location, Settings } from '@shared/types'
import { placeKey, savedPlaces } from '@shared/weather'
import { fetchWeather, geocode } from '@shared/openMeteo'

const allowed = new Set<string>(RPC_METHODS)

export function webBridge(account: WebAccount): JarvisBridge {
  const listeners = new Set<(e: MainEvent) => void>()
  const dispatch = (e: MainEvent) => listeners.forEach((l) => l(e))
  account.onStatus((status) => dispatch({ type: 'account-status', status }))

  // Live events: chat streaming, approvals, and data changes made on other devices.
  let retry = 0
  let live: WebSocket | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let away = false
  let reconnect = false
  const connect = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (live || away) return
    const ws = (live = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`))
    ws.onopen = async () => {
      try {
        ws.send(JSON.stringify({ type: 'auth', token: await account.token(), web: true, app: 'jarvis' }))
      } catch {
        ws.close()
      }
    }
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as { type: string; event?: MainEvent }
      if (msg.type === 'ready') {
        retry = 0
        account.connected = true
        // An answer may have finished while this device was away: start from what the server has now.
        if (reconnect) dispatch({ type: 'assistant-state', state: 'idle' })
        reconnect = true
        account.changed()
        // Anything missed while disconnected: refresh the lists.
        for (const entity of ['conversations', 'tasks', 'notes', 'memories', 'projects', 'notifications', 'reports'] as const) dispatch({ type: 'data-changed', entity })
      } else if (msg.type === 'event' && msg.event) dispatch(msg.event)
      else if (msg.type === 'mirror') for (const entity of ['finance', 'performance', 'branches', 'autonomy'] as const) dispatch({ type: 'data-changed', entity })
      else if (msg.type === 'account-deleted') void account.signOut()
    }
    ws.onclose = (e) => {
      if (live !== ws) return
      live = null
      account.connected = false
      account.changed()
      if (e.code === 4401 || e.code === 4403) return void account.signOut()
      retry = Math.min(retry + 1, 6)
      if (!away) timer = setTimeout(connect, 1000 * 2 ** retry)
    }
  }
  connect()
  // A phone freezes an app in the background but leaves its connection looking open. Close it properly,
  // so the server knows to send a notification instead, and come back at once when the app is opened.
  const back = () => {
    away = false
    retry = 0
    connect()
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return back()
    if (!matchMedia('(pointer: coarse)').matches) return
    away = true
    live?.close()
  })
  addEventListener('online', back)

  // Weather comes straight from Open-Meteo to this browser: shared hosting addresses are rate-limited by it.
  const settings = async () => (await account.api<{ result: Settings }>('POST', '/api/rpc', { method: 'settings.get', args: [] })).result
  const weatherFor = async (l: Location) => fetchWeather(l)
  const copies = new Set<string>()
  const local: Record<string, (...a: never[]) => unknown> = {
    'weather.places': async () =>
      Promise.all(
        savedPlaces(await settings()).map((l) =>
          weatherFor(l).then(
            (weather) => ({ key: placeKey(l), weather, error: null }),
            (e: unknown) => ({ key: placeKey(l), weather: null, error: e instanceof Error ? e.message : String(e) })
          )
        )
      ),
    'weather.current': async () => {
      const l = (await settings()).location
      return l ? weatherFor(l) : null
    },
    'weather.geocode': (q: string) => geocode(q),
    'weather.suggest': (q: string) => (String(q).trim().length < 2 ? [] : geocode(String(q).trim())),
    'account.status': () => account.status(),
    'account.signIn': (e: string, p: string) => account.signIn(e, p),
    'account.signUp': (e: string, p: string, n: string) => account.signUp(e, p, n),
    'account.resetPassword': (e: string) => account.resetPassword(e),
    'account.signOut': () => account.signOut(),
    'account.resolveChoice': () => account.status(),
    'account.syncNow': () => account.status(),
    'account.details': () => account.details(),
    'account.updateProfile': (n: string) => account.updateProfile(n),
    'account.changePassword': (c: string, n: string) => account.changePassword(c, n),
    'account.changeEmail': (e: string) => account.changeEmail(e),
    'account.revokeSession': (id: string) => account.revokeSession(id),
    'account.revokeDevice': (id: string) => account.revokeDevice(id),
    'account.signOutOthers': () => account.signOutOthers(),
    'account.deleteAccount': (p: string) => account.deleteAccount(p),
    'billing.status': () => account.billing(),
    'billing.checkout': (plan: string) => account.goToStripe('/api/billing/checkout', { plan }),
    'billing.portal': () => account.goToStripe('/api/billing/portal', {}),
    'app.openExternal': (url: string) => {
      const u = new URL(url)
      if (u.protocol === 'https:' || u.protocol === 'http:') window.open(u.toString(), '_blank', 'noopener,noreferrer')
    },
    'app.pickFile': () => Promise.reject(new Error('Choosing files from disk is available in the JARVIS Mac app.')),
    'app.exportPdf': () => Promise.reject(new Error('Use the browser’s print dialog to save a PDF.')),
    'app.pickFolder': () => Promise.reject(new Error('Choosing folders is available in the JARVIS Mac app.'))
  }

  return {
    platform: 'web',
    call: async (method, ...args) => {
      if (!allowed.has(method)) throw new Error(`Unknown method ${method}`)
      const l = local[method]
      if (l) return (await (l as (...a: unknown[]) => unknown)(...args)) as never
      const { result, from } = await account.api<{ result: unknown; from?: string }>('POST', '/api/rpc', { method, args })
      if (from && !copies.has(method.split('.')[0])) {
        copies.add(method.split('.')[0])
        void import('@renderer/state/store').then(({ toast }) => toast(`Your Mac isn't reachable, so this is its copy from ${new Date(from).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`, 'info'))
      }
      return result as never
    },
    on: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    pathForFile: () => ''
  }
}
