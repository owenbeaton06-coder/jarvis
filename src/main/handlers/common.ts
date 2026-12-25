// Small pieces that several handler files share.
import { z } from 'zod'
import { shell } from 'electron'

/** Original sample lines for the voice test, one per delivery profile. */
export const VOICE_SAMPLES = {
  conversation: 'Good evening. I have gone through the afternoon’s messages, and nothing needs you before dinner. Shall I keep an eye on things?',
  briefing: 'Your morning briefing. Three meetings today, the first at nine thirty. Markets opened flat. Two packages arrive this afternoon.',
  critical: 'Attention. The backup drive is nearly full. I have paused the overnight archive until there is space.',
  casual: 'All quiet on my end. The coffee machine, however, appears to have strong opinions about its descaling schedule.',
  research: 'Here is the short version. The study followed four hundred patients for two years. The effect was real, but smaller than the headlines suggest.'
} as const
export const PERMISSION_IDS = z.enum(['accessibility', 'automation', 'camera', 'microphone', 'screen', 'calendars', 'reminders', 'bluetooth', 'location', 'files'])
export const SETTINGS_PANES = z.enum(['wifi', 'bluetooth', 'network', 'sound', 'displays', 'appearance', 'focus', 'notifications', 'battery', 'storage', 'general', 'privacy', 'accessibility', 'automation', 'camera', 'microphone', 'screen', 'calendars', 'reminders', 'location', 'files'])
export const dir = z.enum(['output', 'input'])
export const SYSTEM_CONTROL = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('volume'), direction: dir, level: z.number().int().min(0).max(100).optional(), mute: z.boolean().optional() }),
  z.object({ kind: z.literal('audio-device'), direction: dir, device: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('appearance'), mode: z.enum(['light', 'dark']) }),
  z.object({ kind: z.literal('wifi-power'), on: z.boolean() }),
  z.object({ kind: z.literal('bluetooth'), device: z.string().min(1).max(200), connect: z.boolean() }),
  z.object({ kind: z.literal('bluetooth-scan') }),
  z.object({ kind: z.literal('activate'), app: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('quit'), app: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('focus'), name: z.string().min(1).max(200) })
])
export interface Paths {
  dataDir: string
  models: string
  nativeBin: string
}
/** Only Stripe's own checkout and billing pages are opened from billing responses. */
export async function openStripe(url: string): Promise<void> {
  const u = new URL(url)
  if (u.protocol !== 'https:' || !/(^|\.)stripe\.com$/.test(u.hostname)) throw new Error('Unexpected billing address.')
  await shell.openExternal(u.toString())
}
export const arcFilter = z.object({ q: z.string().max(300).optional(), category: z.enum(['Memory', 'Project', 'Activity', 'Media', 'Research', 'System']).nullable().optional(), project: z.string().max(80).nullable().optional(), from: z.string().max(10).nullable().optional(), to: z.string().max(10).nullable().optional(), page: z.number().int().min(0).optional(), oldestFirst: z.boolean().optional() })
export const HISTORY_INPUT = z.object({
  name: z.string().min(1).max(120),
  question: z.string().max(300).optional(),
  countries: z.array(z.string().length(3)).min(1).max(8),
  start: z.number().int().min(1).max(2020),
  end: z.number().int().min(2).max(2025),
  change: z.discriminatedUnion('kind', [z.object({ kind: z.literal('earlier'), years: z.number().min(-100).max(100) }), z.object({ kind: z.literal('growth'), pp: z.number().min(-10).max(10), years: z.number().min(1).max(200) }), z.object({ kind: z.literal('level'), pct: z.number().min(-80).max(300), phase: z.number().min(1).max(100) })])
})
