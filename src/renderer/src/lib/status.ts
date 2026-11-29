// Derived status for every indicator, from the single sources of truth in the store.
import type { ProviderStatus } from '@shared/types'

const PROVIDER_NAME = { groq: 'Groq', anthropic: 'Claude', openai: 'OpenAI', custom: 'Custom' } as const

export function modelLabel(p: ProviderStatus | null): string {
  if (!p?.model) return ''
  return p.model.replace(/^openai\//, '').replace(/^claude-/, '').replace(/-(\d)-(\d)$/, ' $1.$2').replace(/-(\d)$/, ' $1')
}

export function providerChip(p: ProviderStatus | null): { label: string; tone: 'ok' | 'warn' | 'bad' | 'off' | 'busy'; title: string } {
  if (!p) return { label: 'AI', tone: 'off', title: 'Loading…' }
  const name = PROVIDER_NAME[p.provider]
  switch (p.state) {
    case 'online':
      return { label: modelLabel(p) || name, tone: 'ok', title: `${name} connected (${p.model})${p.latencyMs ? ` · ${p.latencyMs} ms` : ''} · verified ${p.checkedAt ? new Date(p.checkedAt).toLocaleTimeString() : ''}` }
    case 'testing':
      return { label: 'Verifying', tone: 'busy', title: `Testing the ${name} connection…` }
    case 'untested':
      return { label: 'AI unverified', tone: 'warn', title: 'Configured but not yet verified' }
    case 'offline':
      return { label: 'AI offline', tone: 'warn', title: p.message ?? 'Cannot reach the AI service' }
    case 'unconfigured':
      return { label: 'AI not connected', tone: 'bad', title: p.message ?? 'No AI provider configured' }
    default:
      return { label: 'AI error', tone: 'bad', title: p.message ?? 'The AI provider returned an error' }
  }
}

import type { ServiceStatus } from '@shared/types'

/** Chip for a voice/transcription service: honest about fallbacks. */
export function serviceChip(s: ServiceStatus | null | undefined, short: string): { label: string; tone: 'ok' | 'warn' | 'bad' | 'off' | 'busy'; title: string } {
  if (!s) return { label: short, tone: 'off', title: 'Loading…' }
  if (s.state === 'online') return { label: short, tone: 'ok', title: `${s.label} connected${s.latencyMs ? ` · ${s.latencyMs} ms` : ''}${s.detail ? ` · ${s.detail}` : ''}` }
  if (s.state === 'testing') return { label: short, tone: 'busy', title: `Testing ${s.label}…` }
  if (s.state === 'untested') return { label: short, tone: 'warn', title: `${s.label} configured — not yet verified (it will be on first use)` }
  const fb = s.fallback ? ` Using ${s.fallback} instead.` : ''
  return { label: `${short}${s.fallback ? ' ⇢ local' : ''}`, tone: s.state === 'unconfigured' ? 'off' : 'warn', title: `${s.label}: ${s.message ?? s.state}.${fb}` }
}
