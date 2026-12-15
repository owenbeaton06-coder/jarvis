// Plugins & Integrations: the shape every integration reports to Settings → Plugins. States come from
// real checks (stored credentials, token validity, the last real API call), never assumed.

export const PLUGIN_IDS = ['google-calendar', 'tasks', 'gmail', 'notion', 'canva', 'runway', 'gemini', 'openai-images', 'elevenlabs', 'bland'] as const
export type PluginId = (typeof PLUGIN_IDS)[number]

export type PluginState = 'connected' | 'disconnected' | 'unconfigured' | 'connecting' | 'error'

export interface PluginField {
  id: string
  label: string
  secret: boolean
  placeholder: string
  /** Current value for non-secret fields; secrets are never sent to the window. */
  value?: string
  /** For secrets: whether one is stored. */
  stored?: boolean
  hint?: string
}

export interface PluginMethod {
  id: string
  label: string
  description: string
  available: boolean
  /** Why it cannot be used yet (e.g. needs the one-time registration below). */
  needs: string | null
  primary: boolean
}

export interface PluginCapability {
  id: string
  label: string
  description: string
  /** Tools the JARVIS brain uses for it. */
  tools: string[]
  /** Needs your approval each time (sending, creating, changing). */
  confirm: boolean
}

export interface PluginInfo {
  id: PluginId
  name: string
  vendor: string
  description: string
  auth: 'oauth' | 'token' | 'local'
  state: PluginState
  message: string | null
  account: string | null
  permissions: { label: string; granted: boolean }[]
  capabilities: PluginCapability[]
  sync: { mode: 'live' | 'mirror' | 'local'; describe: string; lastAt: string | null; lastOkAt: string | null; detail: string | null }
  lastTest: { at: string; ok: boolean; detail: string } | null
  lastError: string | null
  setup: { fields: PluginField[]; steps: string[]; links: { label: string; url: string }[] } | null
  /** Ways to sign in (e.g. "Use my Mac's account" or "Sign in with Notion"); unavailable ones say why. */
  methods: PluginMethod[]
  /** The method the current connection uses, if connected. */
  via: string | null
  actions: { connect: boolean; disconnect: boolean; reconnect: boolean; sync: boolean; test: boolean; cancel: boolean }
}
