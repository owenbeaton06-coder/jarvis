// Video Creation Centre providers as plugins (Settings → Plugins & Integrations): API keys, a real
// connection test, capabilities with published prices, and disconnect. A key is stored only after the
// provider accepted it.
import type { PluginId } from '@shared/plugins'
import { allProviders, CAPABILITY_LABEL, type MediaProvider } from '../studio/providers'
import type { PluginAdapter, PluginDeps } from './manager'

const MEDIA: { id: PluginId; provider: string; secret: string; shared?: string; link: string; steps: string[] }[] = [
  { id: 'runway', provider: 'runway', secret: 'runway', link: 'https://dev.runwayml.com/', steps: ['Open the Runway developer portal (link below) and sign in.', 'Create an API key for your organization and add credits (Runway bills per second of video).', 'Paste the key below. JARVIS checks it with Runway before saving it.'] },
  { id: 'gemini', provider: 'gemini-omni', secret: 'gemini', link: 'https://aistudio.google.com/apikey', steps: ['Open Google AI Studio (link below) and create an API key on a project with billing enabled.', 'Paste it below. JARVIS checks it with Google before saving it.', 'Veo on the Gemini API was shut down in October 2026; this uses Gemini Omni Flash. For Veo 3.1, use Runway.'] },
  { id: 'openai-images', provider: 'openai-images', secret: 'openai', shared: 'This is the same OpenAI key used in AI Providers and Voice.', link: 'https://platform.openai.com/api-keys', steps: ['Create an API key at OpenAI (link below).', 'Paste it below (it is shared with AI Providers and Voice).', 'OpenAI’s Sora video API was shut down in September 2026; OpenAI is used for images only.'] },
  { id: 'elevenlabs', provider: 'elevenlabs', secret: 'elevenlabs', shared: 'This is the same ElevenLabs key used for JARVIS’s voice.', link: 'https://elevenlabs.io/app/settings/api-keys', steps: ['Create an API key in ElevenLabs (link below).', 'Paste it below (it is shared with Settings → Voice).', 'Check that your ElevenLabs plan licenses voices, sound effects and music for how you will use the video.'] }
]

export function mediaPlugins(d: PluginDeps): PluginAdapter[] {
  const key = (name: string) => d.vault.get(name as never)
  const prov = (id: string, k: (n: string) => string | null = key): MediaProvider => allProviders(k).find((p) => p.id === id)!
  return MEDIA.map((m) => {
    const p = prov(m.provider)
    const caps = [...new Set(p.models.flatMap((x) => x.capabilities))]
    const adapter: PluginAdapter = {
      id: m.id,
      name: p.name,
      vendor: p.name.split(' ')[0],
      description: `Video Creation Centre: ${caps.map((c) => CAPABILITY_LABEL[c].toLowerCase()).join(', ')}. ${p.verified}`,
      auth: 'token',
      syncMode: 'live',
      syncDescribe: 'Used live when you generate in the Video Creation Centre. Each paid generation asks you first, with its estimated cost.',
      capabilities: p.models.map((x) => ({
        id: x.id,
        label: x.label,
        description: `${x.capabilities.map((c) => CAPABILITY_LABEL[c]).join(', ')}${x.usdPerSecond !== undefined ? ` · $${x.usdPerSecond.toFixed(2)}/s` : x.usdPerImage !== undefined ? ` · $${x.usdPerImage.toFixed(2)}/image` : ''}${x.note ? ` · ${x.note}` : ''}`,
        tools: ['studio_generate'],
        confirm: true
      })),
      state: async () => {
        const has = !!key(m.secret)
        return {
          state: has ? 'connected' : 'unconfigured',
          message: has ? null : 'Add your API key below to use it in the Video Creation Centre.',
          account: has ? 'API key stored in the Keychain' : null,
          permissions: has ? [{ label: 'Generate media (each paid job needs your approval)', granted: true }] : [],
          via: has ? 'token' : null,
          methods: [{ id: 'token', label: 'API key', description: m.shared ?? 'Stored in the macOS Keychain; never shown again or sent anywhere but the provider.', available: false, needs: 'Paste the key in the form below.', primary: true }],
          setup: { fields: [{ id: 'token', label: `${p.name} API key`, secret: true, placeholder: 'Paste the key', stored: has, hint: m.shared }], steps: m.steps, links: [{ label: `${p.name} keys`, url: m.link }, { label: 'API documentation', url: p.docs }] }
        }
      },
      configure: async (v) => {
        const token = v.token?.trim()
        if (!token) return
        // Prove the key works before storing it: no fake "connected".
        await prov(m.provider, (n) => (n === m.secret ? token : key(n))).test()
        d.vault.set(m.secret as never, token)
      },
      disconnect: async () => {
        d.vault.clear(m.secret as never)
      },
      test: async () => prov(m.provider).test()
    }
    return adapter
  })
}
