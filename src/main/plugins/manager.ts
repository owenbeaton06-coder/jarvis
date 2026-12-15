// Plugin manager: one standard interface for every integration (identity, authentication, state,
// permissions, capabilities, test, sync, errors), modular adapters, and a persistent record of each
// plugin's last test and sync. Adding a plugin = adding an adapter to the list.
import { createHash } from 'node:crypto'
import type { PluginCapability, PluginField, PluginId, PluginInfo, PluginMethod, PluginState } from '@shared/plugins'
import type { GoogleStatus, Settings } from '@shared/types'
import type { Repos } from '../db'
import type { SecretVault } from '../secrets'
import type { GoogleAuth } from '../integrations/google/oauth'
import { GmailClient } from '../integrations/google/gmail'
import { GoogleCalendarClient } from '../integrations/google/calendar'
import type { NativeBridge } from '../integrations/native'
import { NotionAuth, NotionClient, type NotionPageRef } from '../integrations/notion'
import { MacMailClient } from '../integrations/macmail'
import { CANVA_SCOPES, CanvaAuth, CanvaClient } from '../integrations/canva'
import { mediaPlugins } from './media'
import { blandPlugin } from './comms'

/** What each adapter provides. */
export interface PluginAdapter {
  id: PluginId
  name: string
  vendor: string
  description: string
  auth: PluginInfo['auth']
  capabilities: PluginCapability[]
  syncMode: PluginInfo['sync']['mode']
  syncDescribe: string
  /** Current state from real checks (no network unless cheap and needed). */
  state(): Promise<{ state: PluginState; message: string | null; account: string | null; permissions: { label: string; granted: boolean }[]; setup: PluginInfo['setup']; methods?: PluginMethod[]; via?: string | null }>
  configure?(values: Record<string, string>): Promise<void>
  connect?(method?: string): Promise<void>
  cancel?(): void
  disconnect?(): Promise<void>
  /** A real API round trip; returns what it proved, throws on failure. */
  test(): Promise<string>
  sync?(): Promise<string>
}

export interface PluginDeps {
  repos: Repos
  vault: SecretVault
  settings: () => Settings
  updateSettings: (patch: Partial<Settings>) => void
  gmail: GoogleAuth
  calendar: GoogleAuth
  native: NativeBridge
  openExternal: (url: string) => Promise<void>
  log: (msg: string, err?: unknown) => void
  changed: (entity: 'mail' | 'calendar' | 'tasks') => void
  /** Ask macOS for Calendar access (the system prompt, attributed to JARVIS). */
  requestCalendar: () => Promise<{ calendar: string }>
}

type Row = { id: string; last_test_at: string | null; last_test_ok: number | null; last_test_detail: string | null; last_sync_at: string | null; last_sync_ok_at: string | null; last_sync_detail: string | null; last_error: string | null }

export class PluginManager {
  readonly adapters: PluginAdapter[]
  readonly notion: () => NotionClient | null
  readonly canva: { auth: CanvaAuth; client: CanvaClient }
  readonly notionAuth: NotionAuth
  readonly macMail = new MacMailClient()
  private busy = new Map<PluginId, string>()

  constructor(private d: PluginDeps) {
    this.notion = () => {
      const t = d.vault.get('notion')
      return t ? new NotionClient(t) : null
    }
    const auth = new CanvaAuth(d.vault, () => d.settings().plugins.canva, d.openExternal)
    this.canva = { auth, client: new CanvaClient(() => auth.accessToken()) }
    this.notionAuth = new NotionAuth(d.vault, () => d.settings().plugins.notion, d.openExternal)
    this.adapters = [googleCalendar(d), tasks(d), gmail(d, this.macMail), notion(d, this.notion, this.notionAuth), canva(d, this.canva), ...mediaPlugins(d), blandPlugin(d)]
  }

  private adapter(id: string): PluginAdapter {
    const a = this.adapters.find((x) => x.id === id)
    if (!a) throw new Error(`Unknown plugin “${id}”.`)
    return a
  }

  private row(id: string): Row | null {
    return (this.d.repos.db.$raw.prepare('SELECT * FROM plugin_state WHERE id = ?').get(id) as Row | undefined) ?? null
  }

  private record(id: string, patch: Partial<Omit<Row, 'id'>>): void {
    const cur = this.row(id) ?? ({ id } as Row)
    const next = { ...cur, ...patch }
    this.d.repos.db.$raw
      .prepare('INSERT OR REPLACE INTO plugin_state (id, last_test_at, last_test_ok, last_test_detail, last_sync_at, last_sync_ok_at, last_sync_detail, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, next.last_test_at ?? null, next.last_test_ok ?? null, next.last_test_detail ?? null, next.last_sync_at ?? null, next.last_sync_ok_at ?? null, next.last_sync_detail ?? null, next.last_error ?? null)
  }

  async info(id: string): Promise<PluginInfo> {
    const a = this.adapter(id)
    let st: Awaited<ReturnType<PluginAdapter['state']>>
    try {
      st = await a.state()
    } catch (e) {
      st = { state: 'error', message: e instanceof Error ? e.message : String(e), account: null, permissions: [], setup: null, methods: [], via: null }
    }
    if (this.busy.get(a.id) === 'connect') st = { ...st, state: 'connecting', message: st.message ?? 'Waiting for you to finish signing in in your browser…' }
    const r = this.row(a.id)
    const connected = st.state === 'connected'
    return {
      id: a.id,
      name: a.name,
      vendor: a.vendor,
      description: a.description,
      auth: a.auth,
      ...st,
      capabilities: a.capabilities,
      sync: { mode: a.syncMode, describe: a.syncDescribe, lastAt: r?.last_sync_at ?? null, lastOkAt: r?.last_sync_ok_at ?? null, detail: r?.last_sync_detail ?? null },
      lastTest: r?.last_test_at ? { at: r.last_test_at, ok: !!r.last_test_ok, detail: r.last_test_detail ?? '' } : null,
      lastError: r?.last_error ?? null,
      methods: st.methods ?? [],
      via: st.via ?? null,
      actions: {
        connect: !!a.connect && !connected && st.state !== 'connecting' && (st.methods ?? []).some((m) => m.available),
        reconnect: !!a.connect && (connected || st.state === 'error'),
        disconnect: !!a.disconnect && (connected || st.state === 'error'),
        cancel: !!a.cancel && st.state === 'connecting',
        sync: !!a.sync && connected,
        test: st.state === 'connected' || st.state === 'error' || a.id === 'tasks'
      }
    }
  }

  async list(): Promise<PluginInfo[]> {
    return Promise.all(this.adapters.map((a) => this.info(a.id)))
  }

  async configure(id: string, values: Record<string, string>): Promise<PluginInfo> {
    const a = this.adapter(id)
    if (!a.configure) throw new Error(`${a.name} has nothing to configure.`)
    await a.configure(values)
    return this.info(id)
  }

  async connect(id: string, method?: string): Promise<PluginInfo> {
    const a = this.adapter(id)
    if (!a.connect) throw new Error(`${a.name} does not need connecting.`)
    this.busy.set(a.id, 'connect')
    try {
      await a.connect(method)
      this.record(a.id, { last_error: null })
      await this.test(id).catch(() => undefined) // prove it works right away
    } catch (e) {
      this.record(a.id, { last_error: e instanceof Error ? e.message : String(e) })
      throw e
    } finally {
      this.busy.delete(a.id)
    }
    return this.info(id)
  }

  cancel(id: string): void {
    this.adapter(id).cancel?.()
    this.busy.delete(id as PluginId)
  }

  async disconnect(id: string): Promise<PluginInfo> {
    const a = this.adapter(id)
    if (!a.disconnect) throw new Error(`${a.name} cannot be disconnected.`)
    await a.disconnect()
    this.record(a.id, { last_error: null, last_test_at: null, last_test_ok: null, last_test_detail: null })
    return this.info(id)
  }

  async test(id: string): Promise<PluginInfo> {
    const a = this.adapter(id)
    const at = new Date().toISOString()
    const t0 = Date.now()
    try {
      const detail = await a.test()
      this.record(a.id, { last_test_at: at, last_test_ok: 1, last_test_detail: `${detail} (${Date.now() - t0} ms)`, last_error: null })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.record(a.id, { last_test_at: at, last_test_ok: 0, last_test_detail: msg, last_error: msg })
    }
    return this.info(id)
  }

  async sync(id: string): Promise<PluginInfo> {
    const a = this.adapter(id)
    if (!a.sync) throw new Error(`${a.name} reads live; there is nothing to synchronise.`)
    const at = new Date().toISOString()
    try {
      const detail = await a.sync()
      this.record(a.id, { last_sync_at: at, last_sync_ok_at: at, last_sync_detail: detail, last_error: null })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.record(a.id, { last_sync_at: at, last_sync_detail: `Failed: ${msg}`, last_error: msg })
    }
    return this.info(id)
  }
}

// ---------------------------------------------------------------- adapters

function googleFields(d: PluginDeps): PluginField[] {
  return [
    { id: 'clientId', label: 'OAuth client ID', secret: false, placeholder: '1234567890-abc.apps.googleusercontent.com', value: d.settings().google.clientId },
    { id: 'clientSecret', label: 'OAuth client secret', secret: true, placeholder: 'GOCSPX-…', stored: !!d.vault.get('google_client_secret') },
    { id: 'json', label: 'Or import the downloaded client JSON', secret: true, placeholder: 'client_secret_….json', hint: 'Pick the file Google gave you; JARVIS reads the ID and secret from it.' }
  ]
}
const GOOGLE_STEPS = [
  'Open Google Cloud Console and create (or pick) a project.',
  'Enable the Gmail API and the Google Calendar API for it.',
  'OAuth consent screen: choose External, testing mode is fine, and add your own Google address as a test user.',
  'Credentials → Create credentials → OAuth client ID → Application type “Desktop app”.',
  'Download the JSON (or copy the client ID and secret) and add it here, then press Connect.'
]
const GOOGLE_LINKS = [
  { label: 'Credentials', url: 'https://console.cloud.google.com/apis/credentials' },
  { label: 'Enable Gmail API', url: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com' },
  { label: 'Enable Calendar API', url: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com' },
  { label: 'Consent screen', url: 'https://console.cloud.google.com/apis/credentials/consent' }
]

async function configureGoogle(d: PluginDeps, v: Record<string, string>): Promise<void> {
  let id = v.clientId?.trim() ?? ''
  let secret = v.clientSecret?.trim() ?? ''
  if (v.json?.trim()) {
    let j: { installed?: { client_id?: string; client_secret?: string }; web?: { client_id?: string; client_secret?: string } }
    try {
      j = JSON.parse(v.json)
    } catch {
      throw new Error('That file is not the JSON Google provides for an OAuth client.')
    }
    const c = j.installed ?? j.web
    if (!c?.client_id || !c.client_secret) throw new Error('The JSON has no client_id/client_secret. Download it from the OAuth client (Desktop app) in Google Cloud.')
    if (j.web && !j.installed) throw new Error('This is a “Web application” client. Create a “Desktop app” OAuth client instead (it allows the loopback sign-in JARVIS uses).')
    id = c.client_id
    secret = c.client_secret
  }
  if (!/\.apps\.googleusercontent\.com$/.test(id)) throw new Error('A Google OAuth client ID ends in .apps.googleusercontent.com.')
  d.updateSettings({ google: { clientId: id } })
  if (secret) d.vault.set('google_client_secret', secret)
  else if (!d.vault.get('google_client_secret')) throw new Error('Add the client secret too.')
  d.gmail.refreshStatus()
  d.calendar.refreshStatus()
}

function googleState(s: GoogleStatus, d: PluginDeps, service: string): Awaited<ReturnType<PluginAdapter['state']>> {
  const state: PluginState = !s.clientConfigured ? 'unconfigured' : s.state === 'connecting' ? 'connecting' : s.state === 'error' ? 'error' : s.connected ? 'connected' : 'disconnected'
  const scopeLabel = (sc: string) => sc.split('/').pop()!.replace(/^gmail\./, 'Gmail ').replace(/^calendar/, 'Calendar').replace(/\./g, ' ')
  return {
    state,
    message: !s.clientConfigured ? `Add your Google OAuth client to connect ${service}.` : s.message,
    account: s.email,
    permissions: [...s.scopes.map((sc) => ({ label: scopeLabel(sc), granted: true })), ...s.missingScopes.map((sc) => ({ label: scopeLabel(sc), granted: false }))],
    setup: { fields: googleFields(d), steps: GOOGLE_STEPS, links: GOOGLE_LINKS }
  }
}

function googleMethods(d: PluginDeps, api: GoogleStatus): PluginMethod[] {
  return [
    { id: 'mac', label: 'Use my Mac’s Google account', description: 'Uses the Google account you added in System Settings → Internet Accounts. No developer setup; macOS asks once for permission.', available: true, needs: null, primary: true },
    { id: 'api', label: 'Sign in with Google directly', description: 'Google’s own sign-in page and the Google APIs (full Gmail search, sending from JARVIS). Needs a one-time Google Cloud registration.', available: api.clientConfigured, needs: api.clientConfigured ? null : 'Register JARVIS with Google once (below).', primary: false }
  ]
}

function googleCalendar(d: PluginDeps): PluginAdapter {
  const macCalendars = async () => {
    if (!d.native.available) return null
    const acc = await d.native.access().catch(() => null)
    if (acc?.calendar !== 'granted') return { granted: false, google: [] as string[], total: 0 }
    const c = await d.native.calendars().catch(() => null)
    const google = [...new Set((c?.eventCalendars ?? []).filter((x) => /google|gmail/i.test(x.source)).map((x) => x.source))]
    return { granted: true, google, total: c?.eventCalendars.length ?? 0 }
  }
  return {
    id: 'google-calendar',
    name: 'Google Calendar',
    vendor: 'Google',
    description: 'Your Google calendars: upcoming events, availability, creating and changing events.',
    auth: 'oauth',
    syncMode: 'live',
    syncDescribe: 'Read live on every request (through macOS Calendar or Google’s API); no copy is kept, so it is always current.',
    capabilities: [
      { id: 'read', label: 'Read events', description: 'Upcoming events and event details', tools: ['calendar_list', 'get_calendar_event', 'search_calendar_events', 'list_calendars'], confirm: false },
      { id: 'availability', label: 'Check availability', description: 'Conflicts and free time', tools: ['calendar_conflicts'], confirm: false },
      { id: 'write', label: 'Create and change events', description: 'New events, edits, deletions', tools: ['calendar_create', 'update_calendar_event', 'delete_calendar_event'], confirm: true }
    ],
    state: async () => {
      const api = d.calendar.refreshStatus()
      if (api.connected) return { ...googleState(api, d, 'Google Calendar'), methods: googleMethods(d, api), via: 'api' }
      const mac = await macCalendars()
      const base = googleState(api, d, 'Google Calendar')
      if (mac?.granted && d.settings().calendarSource !== 'google')
        return {
          ...base,
          state: 'connected',
          message: mac.google.length ? null : 'macOS Calendar works, but no Google account is in it yet. Add Google in System Settings → Internet Accounts (turn Calendars on).',
          account: mac.google.length ? `Through your Mac: ${mac.google.join(', ')}` : `Through your Mac (${mac.total} calendar(s))`,
          permissions: [{ label: 'macOS Calendar access', granted: true }],
          methods: googleMethods(d, api),
          via: 'mac'
        }
      return { ...base, state: mac && !mac.granted && mac.total === 0 ? 'disconnected' : base.state === 'unconfigured' ? 'disconnected' : base.state, message: 'Choose how to sign in below.', methods: googleMethods(d, api), via: null }
    },
    configure: (v) => configureGoogle(d, v),
    connect: async (method) => {
      if (method === 'api') {
        const st = await d.calendar.connect()
        d.changed('calendar')
        if (!st.connected) throw new Error(st.message ?? 'Google Calendar did not connect.')
        return
      }
      const r = await d.requestCalendar()
      if (r.calendar !== 'granted') throw new Error('macOS Calendar access was not granted. Allow JARVIS in System Settings → Privacy & Security → Calendars.')
      if (d.settings().calendarSource === 'google') d.updateSettings({ calendarSource: 'auto' } as never)
      d.changed('calendar')
    },
    cancel: () => void d.calendar.cancel(),
    disconnect: async () => {
      // Only the direct Google sign-in can be revoked here; macOS Calendar access is managed by macOS.
      if (!d.calendar.refreshStatus().connected) throw new Error('JARVIS reads your calendars through macOS here. To stop, remove its access in System Settings → Privacy & Security → Calendars.')
      await d.calendar.disconnect()
      d.changed('calendar')
    },
    test: async () => {
      if (d.calendar.refreshStatus().connected) {
        const c = new GoogleCalendarClient((f) => d.calendar.accessToken(f))
        const cals = await c.calendars()
        const ev = await c.events(new Date(), new Date(Date.now() + 7 * 86400_000))
        return `Google API: ${cals.length} calendar(s), ${ev.length} event(s) in the next 7 days`
      }
      const mac = await macCalendars()
      if (!mac?.granted) throw new Error('Not connected: macOS Calendar access is not granted.')
      const ev = await d.native.events(new Date(), new Date(Date.now() + 7 * 86400_000))
      return `macOS Calendar: ${mac.total} calendar(s)${mac.google.length ? ` incl. Google (${mac.google.join(', ')})` : ', no Google account yet'}; ${ev.length} event(s) in the next 7 days`
    }
  }
}

function gmail(d: PluginDeps, mac: MacMailClient): PluginAdapter {
  return {
    id: 'gmail',
    name: 'Gmail',
    vendor: 'Google',
    description: 'Search and read mail, find what needs attention, and draft replies. Sending always asks you first.',
    auth: 'oauth',
    syncMode: 'live',
    syncDescribe: 'Read live when asked (through Mail on your Mac or Google’s API); message contents are not stored by JARVIS.',
    capabilities: [
      { id: 'read', label: 'Read and search', description: 'Inbox overview, search, messages and threads', tools: ['gmail_overview', 'gmail_search', 'gmail_read', 'gmail_thread'], confirm: false },
      { id: 'priority', label: 'Important mail and deadlines', description: 'Ranks mail that likely needs you', tools: ['gmail_priority'], confirm: false },
      { id: 'drafts', label: 'Drafts', description: 'Create drafts (through your Mac: opened in Mail for you to send)', tools: ['gmail_list_drafts', 'gmail_create_draft', 'gmail_update_draft', 'gmail_delete_draft'], confirm: true },
      { id: 'send', label: 'Send', description: 'Direct Google sign-in only: sends a draft after you approve it', tools: ['gmail_send_draft'], confirm: true }
    ],
    state: async () => {
      const api = d.gmail.refreshStatus()
      const base = googleState(api, d, 'Gmail')
      if (api.connected) return { ...base, methods: googleMethods(d, api), via: 'api' }
      if (d.settings().plugins.gmailVia === 'mac') return { ...base, state: 'connected', message: null, account: 'Through Mail on your Mac', permissions: [{ label: 'Control Mail (macOS Automation)', granted: true }], methods: googleMethods(d, api), via: 'mac' }
      return { ...base, state: 'disconnected', message: 'Choose how to sign in below.', methods: googleMethods(d, api), via: null }
    },
    configure: (v) => configureGoogle(d, v),
    connect: async (method) => {
      if (method === 'api') {
        const st = await d.gmail.connect()
        d.changed('mail')
        if (!st.connected) throw new Error(st.message ?? 'Gmail did not connect.')
        return
      }
      const accts = await mac.accounts() // macOS asks once whether JARVIS may control Mail
      if (!accts.length) throw new Error('Mail has no Google account. Add Google in System Settings → Internet Accounts (turn Mail on), then try again.')
      d.updateSettings({ plugins: { ...d.settings().plugins, gmailVia: 'mac' } })
      d.changed('mail')
    },
    cancel: () => void d.gmail.cancel(),
    disconnect: async () => {
      if (d.gmail.refreshStatus().connected) await d.gmail.disconnect()
      d.updateSettings({ plugins: { ...d.settings().plugins, gmailVia: null } })
      d.changed('mail')
    },
    test: async () => {
      if (d.gmail.refreshStatus().connected) {
        const p = await new GmailClient((f) => d.gmail.accessToken(f)).profile()
        return `Google API: signed in as ${p.emailAddress}; ${p.messagesTotal.toLocaleString()} messages`
      }
      const o = await mac.overview()
      return `Mail on your Mac: ${o.email}; ${o.unreadInbox} unread of ${o.totalInbox.toLocaleString()} in the inbox`
    }
  }
}

function tasks(d: PluginDeps): PluginAdapter {
  return {
    id: 'tasks',
    name: 'Tasks',
    vendor: 'JARVIS',
    description: 'JARVIS’s task list (deadlines, priorities, projects) plus Apple Reminders when you allow it. JARVIS can add tasks from conversations.',
    auth: 'local',
    syncMode: 'local',
    syncDescribe: 'Tasks live in JARVIS (and sync to your account). Apple Reminders are read live through macOS.',
    capabilities: [
      { id: 'tasks', label: 'Manage tasks', description: 'Create, edit, complete and delete tasks with deadlines and priorities', tools: ['tasks_list', 'tasks_add', 'tasks_update', 'tasks_complete', 'tasks_delete'], confirm: false },
      { id: 'reminders', label: 'Apple Reminders', description: 'List, create and complete reminders (macOS permission)', tools: ['reminders_list', 'reminders_create', 'reminders_complete'], confirm: false }
    ],
    state: async () => {
      const open = d.repos.tasks.list('open', 1000).length
      const acc = d.native.available ? await d.native.access().catch(() => null) : null
      const rem = acc?.reminders ?? 'unavailable'
      return {
        state: 'connected',
        message: rem === 'granted' ? null : rem === 'denied' ? 'Apple Reminders access is denied in System Settings → Privacy & Security → Reminders.' : 'Apple Reminders not connected yet (macOS asks the first time).',
        account: `${open} open task(s)`,
        permissions: [
          { label: 'JARVIS tasks', granted: true },
          { label: 'Apple Reminders', granted: rem === 'granted' }
        ],
        setup: null
      }
    },
    test: async () => {
      const open = d.repos.tasks.list('open', 1000).length
      let rem = 'Apple Reminders not readable'
      if (d.native.available) {
        const r = await d.native.reminders?.().catch(() => null)
        if (Array.isArray(r)) rem = `${r.length} open Apple Reminder(s)`
      }
      return `${open} open JARVIS task(s); ${rem}`
    }
  }
}

function notion(d: PluginDeps, client: () => NotionClient | null, auth: NotionAuth): PluginAdapter {
  return {
    id: 'notion',
    name: 'Notion',
    vendor: 'Notion',
    description: 'Search and read the pages and databases you choose, create pages and database entries, and keep a local mirror for JARVIS’s knowledge.',
    auth: 'oauth',
    syncMode: 'mirror',
    syncDescribe: 'The pages you shared are mirrored locally (title, link, text) so JARVIS can find them quickly; Sync refreshes only pages edited since last time.',
    capabilities: [
      { id: 'search', label: 'Search workspace', description: 'Pages and databases you shared with JARVIS', tools: ['notion_search'], confirm: false },
      { id: 'read', label: 'Read pages and databases', description: 'Page text and database rows', tools: ['notion_read', 'notion_query_database'], confirm: false },
      { id: 'write', label: 'Create and update', description: 'New pages, database entries, appending to pages', tools: ['notion_create_page', 'notion_append'], confirm: true }
    ],
    state: async () => {
      const has = !!d.vault.get('notion')
      const info = auth.info()
      const mirrored = (d.repos.db.$raw.prepare('SELECT count(*) AS n FROM notion_pages').get() as { n: number }).n
      const cfg = d.settings().plugins.notion
      const registered = auth.configured()
      return {
        state: has ? 'connected' : 'disconnected',
        message: has ? null : registered ? 'Ready: press “Sign in with Notion”.' : 'Register JARVIS with Notion once (below), then sign in.',
        account: has ? `${info?.workspace ? `${info.workspace}${info.owner ? ` · ${info.owner}` : ''} · ` : ''}${mirrored} page(s) mirrored` : null,
        permissions: has ? [{ label: 'Pages and databases you selected in Notion', granted: true }] : [],
        via: has ? (info ? 'oauth' : 'token') : null,
        methods: [
          { id: 'oauth', label: 'Sign in with Notion', description: 'Opens Notion, where you choose which pages JARVIS may use.', available: registered, needs: registered ? null : 'Register JARVIS with Notion once (below).', primary: true },
          { id: 'token', label: 'Use an integration token (advanced)', description: 'Paste an internal integration secret in the form below instead of signing in.', available: false, needs: 'Paste the token in the form below.', primary: false }
        ],
        setup: {
          fields: [
            { id: 'clientId', label: 'OAuth client ID (public integration)', secret: false, placeholder: 'e.g. 1a2b3c4d-…', value: cfg.clientId },
            { id: 'clientSecret', label: 'OAuth client secret', secret: true, placeholder: 'secret_…', stored: !!d.vault.get('notion_client_secret') },
            { id: 'redirect', label: 'Redirect URI (register exactly this)', secret: false, placeholder: 'http://localhost:3002/notion/callback', value: cfg.redirect },
            { id: 'token', label: 'Or: internal integration token (advanced)', secret: true, placeholder: 'ntn_… or secret_…', stored: has && !info }
          ],
          steps: [
            'One time: open Notion’s integrations page (link below) → New integration → type Public.',
            'Add the redirect URI shown below exactly, fill in the required company/website fields (anything describing your own use is fine).',
            'Copy the OAuth client ID and secret into the form below and save.',
            'Then press “Sign in with Notion” and pick the pages JARVIS may use. Next time it’s just the sign-in.'
          ],
          links: [{ label: 'Notion integrations', url: 'https://www.notion.so/profile/integrations' }]
        }
      }
    },
    configure: async (v) => {
      const token = v.token?.trim()
      if (token) {
        const me = await new NotionClient(token).me() // verify before storing: no fake "connected"
        d.vault.set('notion', token)
        d.vault.clear('notion_oauth')
        d.log(`notion connected with a token (${me.workspace ?? 'workspace'})`)
      }
      const cur = d.settings().plugins.notion
      if (v.clientId !== undefined || v.redirect !== undefined || v.clientSecret) {
        const redirect = v.redirect?.trim() || cur.redirect
        try {
          const u = new URL(redirect)
          if (u.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(u.hostname) || !u.port) throw new Error()
        } catch {
          throw new Error('The redirect URI must look like http://localhost:3002/notion/callback (with a port).')
        }
        d.updateSettings({ plugins: { ...d.settings().plugins, notion: { clientId: (v.clientId ?? cur.clientId).trim(), redirect } } })
        if (v.clientSecret?.trim()) d.vault.set('notion_client_secret', v.clientSecret.trim())
      }
    },
    connect: async () => {
      await auth.connect()
    },
    cancel: () => auth.cancel(),
    disconnect: async () => {
      auth.disconnect()
      d.repos.db.$raw.prepare('DELETE FROM notion_pages').run()
    },
    test: async () => {
      let c = client()
      if (!c) throw new Error('Notion is not connected.')
      let me
      try {
        me = await c.me()
      } catch (e) {
        // An expired sign-in: refresh once (rotating refresh token), then retry.
        if ((e as { status?: number }).status === 401 && (await auth.refresh().catch(() => false))) {
          c = client()!
          me = await c.me()
        } else throw e
      }
      const s = await c.search('', { limit: 5 })
      return `Connected to ${me.workspace ?? 'the workspace'} as ${me.name ?? 'JARVIS'}; ${s.items.length ? `${s.items.length}+ page(s) visible` : 'no pages shared with JARVIS yet'}`
    },
    sync: async () => syncNotion(d, client())
  }
}

/** Mirror pages shared with the integration: list everything, fetch text only for pages edited since last sync. */
export async function syncNotion(d: Pick<PluginDeps, 'repos'>, c: NotionClient | null, opts: { maxFetch?: number; pause?: number } = {}): Promise<string> {
  if (!c) throw new Error('Notion is not connected.')
  const db = d.repos.db.$raw
  const seen: NotionPageRef[] = []
  let cursor: string | undefined
  do {
    const r = await c.search('', { limit: 100, cursor })
    seen.push(...r.items)
    cursor = r.next ?? undefined
  } while (cursor && seen.length < 1000)
  const known = new Map((db.prepare('SELECT id, last_edited FROM notion_pages').all() as { id: string; last_edited: string }[]).map((r) => [r.id, r.last_edited]))
  const now = new Date().toISOString()
  let fetched = 0
  let unchanged = 0
  let deferred = 0
  for (const p of seen) {
    if (known.get(p.id) === p.lastEdited) {
      unchanged++
      continue
    }
    if (fetched >= (opts.maxFetch ?? 60)) {
      deferred++
      continue
    }
    let text = ''
    if (p.object === 'page') {
      text = (await c.pageText(p.id, 8000)).text
      fetched++
      await new Promise((r) => setTimeout(r, opts.pause ?? 350)) // stay under Notion's ~3 requests/second
    }
    const hash = createHash('sha256').update(`${p.title}\n${text}`).digest('hex').slice(0, 16)
    db.prepare('INSERT INTO notion_pages (id, object, title, url, parent, last_edited, text, hash, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET object = excluded.object, title = excluded.title, url = excluded.url, parent = excluded.parent, last_edited = excluded.last_edited, text = excluded.text, hash = excluded.hash, synced_at = excluded.synced_at').run(p.id, p.object, p.title, p.url, p.parent, p.lastEdited, text, hash, now)
  }
  // Pages no longer shared (complete listing only) leave the mirror.
  let removed = 0
  if (!cursor) {
    const ids = new Set(seen.map((p) => p.id))
    for (const id of known.keys()) if (!ids.has(id)) removed += db.prepare('DELETE FROM notion_pages WHERE id = ?').run(id).changes
  }
  return `${seen.length} shared item(s): ${fetched} updated, ${unchanged} unchanged${deferred ? `, ${deferred} left for the next sync` : ''}${removed ? `, ${removed} removed (no longer shared)` : ''}`
}

function canva(d: PluginDeps, cv: { auth: CanvaAuth; client: CanvaClient }): PluginAdapter {
  return {
    id: 'canva',
    name: 'Canva',
    vendor: 'Canva',
    description: 'Browse your designs and start new presentations, docs, whiteboards or custom-size designs that open in Canva for editing.',
    auth: 'oauth',
    syncMode: 'live',
    syncDescribe: 'Read live from Canva when asked (design links from Canva expire after 30 days).',
    capabilities: [
      { id: 'browse', label: 'Browse designs', description: 'Search your designs and see their details', tools: ['canva_designs'], confirm: false },
      { id: 'create', label: 'Create designs', description: 'New presentation, doc, whiteboard, email or custom size, opened in Canva to edit', tools: ['canva_create_design'], confirm: true }
    ],
    state: async () => {
      const cfg = d.settings().plugins.canva
      const configured = cv.auth.configured()
      const t = cv.auth.tokens()
      const granted = new Set((t?.scope ?? '').split(/\s+/).filter(Boolean))
      return {
        via: t ? 'oauth' : null,
        methods: [{ id: 'oauth', label: 'Sign in with Canva', description: 'Opens Canva to approve access to your designs.', available: configured, needs: configured ? null : 'Register JARVIS with Canva once (below).', primary: true }],
        state: t ? 'connected' : 'disconnected',
        message: !configured ? 'Register JARVIS with Canva once (below), then sign in.' : t ? null : 'Ready: press “Sign in with Canva”.',
        account: t ? 'Canva account (connected)' : null,
        permissions: t ? CANVA_SCOPES.map((s) => ({ label: s, granted: granted.size ? granted.has(s) : true })) : [],
        setup: {
          fields: [
            { id: 'clientId', label: 'Client ID', secret: false, placeholder: 'OC-…', value: cfg.clientId },
            { id: 'clientSecret', label: 'Client secret', secret: true, placeholder: 'cnvca…', stored: !!d.vault.get('canva_client_secret') },
            { id: 'redirect', label: 'Redirect URL (register exactly this in Canva)', secret: false, placeholder: 'http://127.0.0.1:3001/oauth/redirect', value: cfg.redirect }
          ],
          steps: [
            'Open the Canva Developer Portal → Your integrations → Create an integration (private).',
            `Scopes: enable ${CANVA_SCOPES.join(', ')}.`,
            'Authentication → Add the redirect URL shown below (exactly).',
            'Copy the Client ID, generate a Client secret, and add both here; then press Connect.'
          ],
          links: [{ label: 'Canva Developer Portal', url: 'https://www.canva.com/developers/integrations/connect-api' }]
        }
      }
    },
    configure: async (v) => {
      const cur = d.settings().plugins.canva
      const clientId = v.clientId?.trim() ?? cur.clientId
      const redirect = v.redirect?.trim() || cur.redirect
      try {
        const u = new URL(redirect)
        if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname) || !u.port) throw new Error()
      } catch {
        throw new Error('The redirect URL must look like http://127.0.0.1:3001/oauth/redirect (with a port).')
      }
      if (!clientId) throw new Error('Add the client ID.')
      d.updateSettings({ plugins: { ...d.settings().plugins, canva: { clientId, redirect } } })
      if (v.clientSecret?.trim()) d.vault.set('canva_client_secret', v.clientSecret.trim())
    },
    connect: async () => {
      await cv.auth.connect()
    },
    cancel: () => cv.auth.cancel(),
    disconnect: () => cv.auth.disconnect(),
    test: async () => {
      const me = await cv.client.me()
      const designs = await cv.client.designs('', 1)
      return `Canva user ${me.userId.slice(0, 6)}…; designs readable (${designs.length ? 'at least one found' : 'none yet'})`
    }
  }
}
