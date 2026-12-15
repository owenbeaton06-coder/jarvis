// Bland AI as a plugin (Settings → Plugins & Integrations): an API key checked with Bland before it is
// stored, account balance on test, and the call capability (every call needs your approval).
import { BlandClient } from '../comms/bland'
import type { PluginAdapter, PluginDeps } from './manager'

export function blandPlugin(d: PluginDeps): PluginAdapter {
  const base = process.env.JARVIS_USER_DATA ? process.env.JARVIS_BLAND_URL : undefined
  const key = () => d.vault.get('bland')
  const client = (k?: string) => new BlandClient(() => k ?? key(), base)
  return {
    id: 'bland',
    name: 'Bland AI',
    vendor: 'Bland',
    description: 'AI phone calls: an AI voice agent calls a number for you with a goal you give it, discloses that it is an AI, and reports the transcript, summary, recording and cost. Billed per minute by Bland.',
    auth: 'token',
    syncMode: 'live',
    syncDescribe: 'Used live when you ask JARVIS to make a call. Each call asks you first.',
    capabilities: [{ id: 'call', label: 'Place AI phone calls', description: 'One call at a time, with a daily limit; emergency and service numbers are refused.', tools: ['call_ai', 'call_status', 'call_stop'], confirm: true }],
    state: async () => {
      const has = !!key()
      return {
        state: has ? 'connected' : 'unconfigured',
        message: has ? null : 'Add your Bland API key below to let JARVIS place AI phone calls.',
        account: has ? 'API key stored in the Keychain' : null,
        permissions: has ? [{ label: 'Place phone calls (each one needs your approval)', granted: true }] : [],
        via: has ? 'token' : null,
        methods: [{ id: 'token', label: 'API key', description: 'Stored in the macOS Keychain; sent only to Bland.', available: false, needs: 'Paste the key in the form below.', primary: true }],
        setup: {
          fields: [{ id: 'token', label: 'Bland API key', secret: true, placeholder: 'Paste the key', stored: has }],
          steps: ['Sign in at app.bland.ai and add credits (calls are billed per minute).', 'Copy your API key from the dashboard (link below).', 'Paste it below. JARVIS checks it with Bland before saving it.'],
          links: [
            { label: 'Bland dashboard', url: 'https://app.bland.ai' },
            { label: 'API documentation', url: 'https://docs.bland.ai' }
          ]
        }
      }
    },
    configure: async (v) => {
      const token = v.token?.trim()
      if (!token) return
      await client(token).me(token)
      d.vault.set('bland', token)
    },
    disconnect: async () => {
      d.vault.clear('bland')
    },
    test: async () => {
      const m = await client().me()
      return `Bland key works: account ${m.status}${m.balance !== null ? `, balance ${m.balance.toFixed(2)} credits` : ''}${m.totalCalls !== null ? `, ${m.totalCalls} calls so far` : ''}.`
    }
  }
}
