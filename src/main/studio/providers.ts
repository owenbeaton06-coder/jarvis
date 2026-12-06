// VIDEO CREATION CENTRE provider adapters. One contract; each adapter does its own authentication,
// capabilities, submission, status polling, cancellation and output retrieval, written to the provider's
// published API (verified December 2026). Keys come from the Keychain vault and never leave the main
// process. Nothing here retries a paid request on its own or falls back to another paid provider.
//
// Not included because the APIs no longer exist: OpenAI Sora (Videos API shut down 24 Sep 2026) and
// Veo on the Gemini API (shut down 22 Oct 2026; Veo 3.1 remains available through Runway).
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Aspect, Capability, JobKind, ProviderModel } from '@shared/studio'

export interface GenRequest {
  kind: JobKind
  model: string
  prompt: string
  negativePrompt?: string
  seconds?: number
  aspect: Aspect
  /** Image-to-video / reference images (already read from the Archive). */
  images?: { bytes: Buffer; mime: string }[]
  /** Voice id (TTS). */
  voice?: string
  audio?: boolean
}
export interface Output {
  bytes: Buffer
  ext: string
}
export interface Submitted {
  /** Provider task id for asynchronous providers (persisted before polling). */
  id: string | null
  /** Synchronous providers return the media directly. */
  outputs?: Output[]
  /** Provider-reported estimate (e.g. Runway credits → USD). */
  estimateUsd?: number | null
}
export interface Polled {
  status: 'running' | 'succeeded' | 'failed' | 'cancelled'
  progress?: number | null
  error?: string
  /** On success: where to fetch the outputs (or the outputs themselves). */
  urls?: string[]
  outputs?: Output[]
  costUsd?: number | null
}

export interface MediaProvider {
  id: string
  name: string
  kind: 'video' | 'image' | 'audio' | 'mixed'
  local: boolean
  docs: string
  /** Secret holding the key (null for local providers). */
  secret: string | null
  verified: string
  models: ProviderModel[]
  configured(): boolean
  /** A real authenticated round trip; returns what it proved. */
  test(signal?: AbortSignal): Promise<string>
  submit(r: GenRequest, signal?: AbortSignal): Promise<Submitted>
  poll?(id: string, signal?: AbortSignal): Promise<Polled>
  cancel?(id: string): Promise<void>
  /** Voices for TTS providers. */
  voices?(): Promise<{ id: string; name: string; detail?: string }[]>
}

export type KeyGetter = (name: string) => string | null

async function checked(res: Response, who: string): Promise<Response> {
  if (res.ok) return res
  let detail = ''
  try {
    detail = (await res.text()).slice(0, 300)
  } catch {
    /* ignore */
  }
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`${who} rejected the API key (${res.status}).`), { status: res.status })
  if (res.status === 429) throw Object.assign(new Error(`${who} is rate-limiting or out of credit (429). ${detail}`), { status: 429 })
  throw Object.assign(new Error(`${who} error ${res.status}: ${detail}`), { status: res.status })
}

async function fetchBytes(url: string, signal?: AbortSignal): Promise<Buffer> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error(`Download failed (${r.status}).`)
  return Buffer.from(await r.arrayBuffer())
}

const extOf = (url: string, fallback: string) => url.split('?')[0].match(/\.(mp4|mov|webm|png|jpe?g|webp|mp3|wav|m4a)$/i)?.[1].toLowerCase() ?? fallback
const dataUri = (i: { bytes: Buffer; mime: string }) => `data:${i.mime};base64,${i.bytes.toString('base64')}`

// ---------------------------------------------------------------- Runway

const RW = 'https://api.dev.runwayml.com'
export function runway(key: KeyGetter): MediaProvider {
  const headers = () => {
    const k = key('runway')
    if (!k) throw new Error('No Runway API key. Add it in Settings → Plugins & Integrations → Runway.')
    return { Authorization: `Bearer ${k}`, 'X-Runway-Version': '2024-11-06', 'Content-Type': 'application/json' }
  }
  const credits = (c: unknown) => (typeof c === 'number' ? Math.round(c) / 100 : null) // $0.01 per credit
  const v16 = { '16:9': '1280:720', '9:16': '720:1280' } as const
  const veoR = { '16:9': '1920:1080', '9:16': '1080:1920' } as const
  return {
    id: 'runway',
    name: 'Runway',
    kind: 'mixed',
    local: false,
    docs: 'https://docs.dev.runwayml.com/api/',
    secret: 'runway',
    verified: 'API reference read Dec 2026 (version 2024-11-06).',
    models: [
      { id: 'gen4.5', label: 'Gen-4.5', capabilities: ['text-to-video', 'image-to-video'], durations: [2, 3, 4, 5, 6, 7, 8, 9, 10], ratios: { ...v16, '1:1': '960:960', '21:9': '1584:672' }, usdPerSecond: 0.12, note: 'Square and 21:9 need a start image.' },
      { id: 'gen4_turbo', label: 'Gen-4 Turbo', capabilities: ['image-to-video'], durations: [2, 3, 4, 5, 6, 7, 8, 9, 10], ratios: { ...v16, '1:1': '960:960', '21:9': '1584:672' }, usdPerSecond: 0.05 },
      { id: 'veo3.1', label: 'Veo 3.1 (via Runway)', capabilities: ['text-to-video', 'image-to-video'], durations: [4, 6, 8], ratios: veoR, negativePrompt: true, audio: true, usdPerSecond: 0.4, note: '$0.20/s without generated audio.' },
      { id: 'veo3.1_fast', label: 'Veo 3.1 Fast (via Runway)', capabilities: ['text-to-video', 'image-to-video'], durations: [4, 6, 8], ratios: veoR, negativePrompt: true, audio: true, usdPerSecond: 0.15, note: '$0.10/s without generated audio.' },
      { id: 'gen4_image', label: 'Gen-4 Image', capabilities: ['text-to-image', 'reference-image'], ratios: { '16:9': '1920:1080', '9:16': '1080:1920', '1:1': '1080:1080', '4:5': '1080:1440', '21:9': '2112:912' }, usdPerImage: 0.08 }
    ],
    configured: () => !!key('runway'),
    test: async (signal) => {
      const r = await checked(await fetch(`${RW}/v1/organization`, { headers: headers(), signal }), 'Runway')
      const o = (await r.json()) as { creditBalance?: number; tier?: { maxMonthlyCreditSpend?: number } }
      return `Runway key works: ${o.creditBalance ?? '?'} credits (≈ $${((o.creditBalance ?? 0) / 100).toFixed(2)})${o.tier?.maxMonthlyCreditSpend ? `, monthly cap ${o.tier.maxMonthlyCreditSpend} credits` : ''}.`
    },
    submit: async (q, signal) => {
      const m = q.model
      const model = (runway(key).models.find((x) => x.id === m) ?? null)!
      if (!model) throw new Error(`Unknown Runway model ${m}.`)
      const ratio = model.ratios?.[q.aspect]
      if (!ratio) throw new Error(`${model.label} does not support ${q.aspect}. Supported: ${Object.keys(model.ratios ?? {}).join(', ')}.`)
      let path: string
      let body: Record<string, unknown>
      if (q.kind === 'image') {
        path = '/v1/text_to_image'
        body = { model: m, promptText: q.prompt.slice(0, 1000), ratio, ...(q.images?.length ? { referenceImages: q.images.slice(0, 3).map((im, i) => ({ uri: dataUri(im), tag: `ref${i + 1}` })) } : {}) }
      } else {
        const dur = model.durations?.includes(q.seconds ?? 0) ? q.seconds : model.durations?.[Math.floor((model.durations.length - 1) / 2)]
        const isVeo = m.startsWith('veo')
        const common = { model: m, ratio, duration: dur, ...(q.prompt ? { promptText: q.prompt.slice(0, 1000) } : {}), ...(isVeo ? { audio: q.audio ?? false, ...(q.negativePrompt ? { negativePrompt: q.negativePrompt.slice(0, 1000) } : {}) } : {}) }
        if (q.images?.length) {
          path = '/v1/image_to_video'
          body = { ...common, promptImage: dataUri(q.images[0]) }
        } else {
          if (!model.capabilities.includes('text-to-video')) throw new Error(`${model.label} needs a start image (image-to-video).`)
          path = '/v1/text_to_video'
          body = common
        }
      }
      for (const im of q.images ?? []) if (dataUri(im).length > 5_000_000) throw new Error('A reference image is too large for Runway (over 5 MB as data). Use a smaller image.')
      const r = await checked(await fetch(`${RW}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal }), 'Runway')
      const o = (await r.json()) as { id: string; estimatedCost?: { credits?: number } }
      return { id: o.id, estimateUsd: credits(o.estimatedCost?.credits) }
    },
    poll: async (id, signal) => {
      const r = await checked(await fetch(`${RW}/v1/tasks/${encodeURIComponent(id)}`, { headers: headers(), signal }), 'Runway')
      const t = (await r.json()) as { status: string; progress?: number; output?: string[]; failure?: string; failureCode?: string; cost?: { credits?: number } }
      if (t.status === 'SUCCEEDED') return { status: 'succeeded', urls: t.output ?? [], costUsd: credits(t.cost?.credits) }
      if (t.status === 'FAILED') return { status: 'failed', error: `${t.failure ?? 'Generation failed'}${t.failureCode ? ` (${t.failureCode})` : ''}` }
      if (t.status === 'CANCELLED') return { status: 'cancelled' }
      return { status: 'running', progress: typeof t.progress === 'number' ? t.progress : null }
    },
    cancel: async (id) => {
      await fetch(`${RW}/v1/tasks/${encodeURIComponent(id)}`, { method: 'DELETE', headers: headers() })
    }
  }
}

// ---------------------------------------------------------------- Gemini Omni Flash (Google)

const GM = 'https://generativelanguage.googleapis.com/v1beta'
export function geminiOmni(key: KeyGetter): MediaProvider {
  const k = () => {
    const v = key('gemini')
    if (!v) throw new Error('No Gemini API key. Add it in Settings → Plugins & Integrations → Google Gemini.')
    return v
  }
  const findVideo = (o: unknown): Output | null => {
    // The finished interaction carries the video in a model_output step: {type:"video", mime_type, data}.
    const stack = [o]
    while (stack.length) {
      const x = stack.pop()
      if (!x || typeof x !== 'object') continue
      const r = x as Record<string, unknown>
      if (r.type === 'video' && typeof r.data === 'string') return { bytes: Buffer.from(r.data, 'base64'), ext: 'mp4' }
      for (const v of Object.values(r)) if (v && typeof v === 'object') stack.push(v)
    }
    return null
  }
  return {
    id: 'gemini-omni',
    name: 'Google Gemini Omni Flash',
    kind: 'video',
    local: false,
    docs: 'https://aistudio.google.com/docs/omni',
    secret: 'gemini',
    verified: 'Docs read Dec 2026. Status reporting is only partly documented; not yet tested against the live service.',
    models: [{ id: 'gemini-omni-1.2-flash', label: 'Gemini Omni 1.2 Flash (720p)', capabilities: ['text-to-video', 'image-to-video'], durations: [4, 6, 8, 10, 12, 15], ratios: { '16:9': '16:9', '9:16': '9:16' }, usdPerSecond: 0.07, note: 'Token-priced; about $0.07/s at 720p per Google’s estimate.' }],
    configured: () => !!key('gemini'),
    test: async (signal) => {
      const r = await checked(await fetch(`${GM}/models?pageSize=50`, { headers: { 'x-goog-api-key': k() }, signal }), 'Gemini')
      const o = (await r.json()) as { models?: { name: string }[] }
      const omni = (o.models ?? []).filter((m) => /omni/i.test(m.name))
      return `Gemini key works; ${o.models?.length ?? 0} models visible${omni.length ? ` including ${omni.map((m) => m.name.replace('models/', '')).join(', ')}` : ' (no Omni video model listed for this key)'}.`
    },
    submit: async (q, signal) => {
      const ratio = q.aspect === '9:16' ? '9:16' : q.aspect === '16:9' ? '16:9' : null
      if (!ratio) throw new Error('Gemini Omni only makes 16:9 or 9:16 video.')
      const input: unknown[] = [...(q.images ?? []).slice(0, 3).map((im) => ({ type: 'image', data: im.bytes.toString('base64'), mime_type: im.mime })), { type: 'text', text: q.prompt }]
      const body = { model: q.model, input, response_format: { type: 'video', aspect_ratio: ratio, resolution: '720p', duration: `${Math.min(15, Math.max(3, q.seconds ?? 8))}s` } }
      const r = await checked(await fetch(`${GM}/interactions?key=${encodeURIComponent(k())}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }), 'Gemini')
      const o = (await r.json()) as { id?: string; status?: string }
      const v = findVideo(o)
      if (v) return { id: o.id ?? null, outputs: [v] }
      if (!o.id) throw new Error('Gemini returned neither a video nor an interaction id.')
      return { id: o.id }
    },
    poll: async (id, signal) => {
      const r = await checked(await fetch(`${GM}/interactions/${encodeURIComponent(id)}?key=${encodeURIComponent(k())}`, { signal }), 'Gemini')
      const o = (await r.json()) as { status?: string; error?: { message?: string } }
      const v = findVideo(o)
      if (v) return { status: 'succeeded', outputs: [v] }
      if (o.error || /fail|error|cancel/i.test(o.status ?? '')) return { status: /cancel/i.test(o.status ?? '') ? 'cancelled' : 'failed', error: o.error?.message ?? `Gemini status ${o.status}` }
      if (o.status === 'completed') return { status: 'failed', error: 'Gemini finished without returning a video.' }
      return { status: 'running' }
    }
  }
}

// ---------------------------------------------------------------- OpenAI images

export function openaiImages(key: KeyGetter): MediaProvider {
  const SIZE: Record<Aspect, string> = { '16:9': '1536x864', '9:16': '864x1536', '1:1': '1024x1024', '4:5': '1024x1280', '21:9': '1792x768' }
  const h = () => {
    const k = key('openai')
    if (!k) throw new Error('No OpenAI API key. Add it in Settings → AI Providers or Plugins → OpenAI Images.')
    return { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }
  }
  return {
    id: 'openai-images',
    name: 'OpenAI Images',
    kind: 'image',
    local: false,
    docs: 'https://developers.openai.com/api/reference/resources/images',
    secret: 'openai',
    verified: 'Images API reference read Dec 2026 (gpt-image-1 retired; gpt-image-2 family current).',
    models: [
      { id: 'gpt-image-2', label: 'GPT Image 2', capabilities: ['text-to-image'], ratios: { '16:9': '16:9', '9:16': '9:16', '1:1': '1:1', '4:5': '4:5', '21:9': '21:9' }, note: 'Token-priced (image output $30 per 1M tokens); OpenAI publishes no per-image price, so no estimate is shown.' },
      { id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare', capabilities: ['text-to-image'], ratios: { '16:9': '16:9', '9:16': '9:16', '1:1': '1:1', '4:5': '4:5', '21:9': '21:9' }, note: 'Token-priced; no per-image estimate.' }
    ],
    configured: () => !!key('openai'),
    test: async (signal) => {
      const r = await checked(await fetch('https://api.openai.com/v1/models', { headers: h(), signal }), 'OpenAI')
      const o = (await r.json()) as { data?: { id: string }[] }
      const img = (o.data ?? []).filter((m) => /image/.test(m.id)).map((m) => m.id)
      return `OpenAI key works; image models available: ${img.slice(0, 6).join(', ') || 'none listed'}.`
    },
    submit: async (q, signal) => {
      const r = await checked(await fetch('https://api.openai.com/v1/images/generations', { method: 'POST', headers: h(), body: JSON.stringify({ model: q.model, prompt: q.prompt.slice(0, 32000), size: SIZE[q.aspect], quality: 'high', n: 1, output_format: 'png' }), signal }), 'OpenAI')
      const o = (await r.json()) as { data?: { b64_json?: string }[] }
      const b = o.data?.[0]?.b64_json
      if (!b) throw new Error('OpenAI returned no image.')
      return { id: null, outputs: [{ bytes: Buffer.from(b, 'base64'), ext: 'png' }] }
    }
  }
}

// ---------------------------------------------------------------- ElevenLabs (voice, sound effects, music)

const EL = 'https://api.elevenlabs.io'
export function elevenlabs(key: KeyGetter): MediaProvider {
  const h = () => {
    const k = key('elevenlabs')
    if (!k) throw new Error('No ElevenLabs key. Add it in Settings → Plugins & Integrations → ElevenLabs.')
    return { 'xi-api-key': k, 'Content-Type': 'application/json' }
  }
  const audio = async (path: string, body: unknown, signal?: AbortSignal) => {
    const r = await checked(await fetch(`${EL}${path}`, { method: 'POST', headers: h(), body: JSON.stringify(body), signal }), 'ElevenLabs')
    return { id: null, outputs: [{ bytes: Buffer.from(await r.arrayBuffer()), ext: 'mp3' }] }
  }
  return {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    kind: 'audio',
    local: false,
    docs: 'https://elevenlabs.io/docs/api-reference',
    secret: 'elevenlabs',
    verified: 'API reference read Dec 2026.',
    models: [
      { id: 'eleven_multilingual_v2', label: 'Voiceover (Multilingual v2)', capabilities: ['voice'], note: 'Billed in characters against your ElevenLabs plan.' },
      { id: 'eleven_text_to_sound_v2', label: 'Sound effects', capabilities: ['sfx'], note: '0.5–30 seconds per effect.' },
      { id: 'music_v1', label: 'Music', capabilities: ['music'], note: '3 s to 10 min; check that your plan licenses music for your intended use.' }
    ],
    configured: () => !!key('elevenlabs'),
    test: async (signal) => {
      const r = await checked(await fetch(`${EL}/v1/user/subscription`, { headers: h(), signal }), 'ElevenLabs')
      const o = (await r.json()) as { tier?: string; character_count?: number; character_limit?: number; status?: string }
      return `ElevenLabs key works: ${o.tier ?? 'plan'} (${o.status ?? 'status unknown'}), ${o.character_count ?? 0} of ${o.character_limit ?? '?'} characters used.`
    },
    submit: async (q, signal) => {
      if (q.kind === 'voice') {
        if (!q.voice) throw new Error('Choose an ElevenLabs voice.')
        return audio(`/v1/text-to-speech/${encodeURIComponent(q.voice)}?output_format=mp3_44100_128`, { text: q.prompt, model_id: q.model || 'eleven_multilingual_v2' }, signal)
      }
      if (q.kind === 'sfx') return audio('/v1/sound-generation?output_format=mp3_44100_128', { text: q.prompt, duration_seconds: q.seconds ? Math.min(30, Math.max(0.5, q.seconds)) : null, model_id: 'eleven_text_to_sound_v2' }, signal)
      if (q.kind === 'music') return audio('/v1/music', { prompt: q.prompt, music_length_ms: Math.round(Math.min(600, Math.max(3, q.seconds ?? 30)) * 1000), model_id: 'music_v1', force_instrumental: true }, signal)
      throw new Error('ElevenLabs makes voice, sound effects and music only.')
    },
    voices: async () => {
      const r = await checked(await fetch(`${EL}/v2/voices?page_size=100`, { headers: h() }), 'ElevenLabs')
      const o = (await r.json()) as { voices?: { voice_id: string; name: string; category?: string; labels?: Record<string, string> }[] }
      return (o.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name, detail: [v.category, ...Object.values(v.labels ?? {})].filter(Boolean).join(' · ') }))
    }
  }
}

// ---------------------------------------------------------------- macOS voices (local, free)

export function macVoice(): MediaProvider {
  return {
    id: 'mac-voice',
    name: 'macOS voices (on this Mac)',
    kind: 'audio',
    local: true,
    docs: 'https://support.apple.com/guide/mac-help/change-the-voice-your-mac-uses-to-speak-text-mchlp2290/mac',
    secret: null,
    verified: 'Uses /usr/bin/say and afconvert on this Mac.',
    models: [{ id: 'say', label: 'System voices', capabilities: ['voice'], usdPer1kChars: 0, note: 'Free and private; download Enhanced/Premium voices in System Settings → Accessibility → Spoken Content for better quality.' }],
    configured: () => process.platform === 'darwin',
    test: async () => {
      const v = await macVoice().voices!()
      return `${v.length} voices installed on this Mac.`
    },
    submit: async (q, signal) => {
      if (q.kind !== 'voice') throw new Error('macOS voices make voiceovers only.')
      const dir = mkdtempSync(join(tmpdir(), 'jarvis-vo-'))
      try {
        const aiff = join(dir, 'vo.aiff')
        const m4a = join(dir, 'vo.m4a')
        // Generous for long scripts, but a hung `say` cannot hold the job for long.
        await run('/usr/bin/say', [...(q.voice ? ['-v', q.voice] : []), '-o', aiff, '--', q.prompt.slice(0, 20000)], signal, 30_000 + q.prompt.length * 100)
        // AAC at the encoder's default bitrate for the voice's own sample rate (a fixed bitrate can be invalid for 22 kHz mono).
        await run('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', aiff, m4a], signal)
        return { id: null, outputs: [{ bytes: readFileSync(m4a), ext: 'm4a' }] }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
    voices: () =>
      new Promise((resolve) =>
        execFile('/usr/bin/say', ['-v', '?'], (err, out) => {
          if (err) return resolve([])
          resolve(
            out
              .toString()
              .split('\n')
              .map((l) => l.match(/^(.+?)\s+([a-z]{2,3}_[A-Za-z0-9]{2,4})\s+#/))
              .filter((m): m is RegExpMatchArray => !!m && /^en_/.test(m[2]))
              .map((m) => ({ id: m[1].trim(), name: m[1].trim(), detail: m[2] }))
          )
        })
      )
  }
}

function run(cmd: string, args: string[], signal?: AbortSignal, timeout = 120_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const c = execFile(cmd, args, { timeout }, (err) => (err ? reject(err) : resolve()))
    signal?.addEventListener('abort', () => c.kill(), { once: true })
  })
}

export const CAPABILITY_LABEL: Record<Capability, string> = {
  'text-to-video': 'Text to video',
  'image-to-video': 'Image to video',
  'video-to-video': 'Video to video',
  'text-to-image': 'Text to image',
  'reference-image': 'Reference images',
  voice: 'Voiceover',
  sfx: 'Sound effects',
  music: 'Music'
}

export function allProviders(key: KeyGetter): MediaProvider[] {
  return [runway(key), geminiOmni(key), openaiImages(key), elevenlabs(key), macVoice()]
}

export { extOf, fetchBytes }
