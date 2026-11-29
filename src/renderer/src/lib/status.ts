// Derived status for every indicator, from the single sources of truth in the store.
import type { ProviderStatus } from '@shared/types'

const PROVIDER_NAME = { anthropic: 'Claude', openai: 'OpenAI', custom: 'Custom' } as const

export function modelLabel(p: ProviderStatus | null): string {
  if (!p?.model) return ''
  return p.model.replace(/^claude-/, '').replace(/-(\d)-(\d)$/, ' $1.$2').replace(/-(\d)$/, ' $1')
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
