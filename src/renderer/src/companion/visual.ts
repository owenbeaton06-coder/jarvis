// What the companion shows, derived from the shared JARVIS state (the same events the main window gets).
import { useEffect, useState } from 'react'
import type { CompanionSuggestion, CompanionVisual } from '@shared/types'
import { useStore } from '../state/store'
import { call } from '../lib/rpc'

/** Audio levels pushed by the main process (mic while listening, JARVIS's voice while speaking). */
export const live = { mic: 0, tts: 0 }

export function useLiveLevels(): void {
  useEffect(
    () =>
      window.jarvis.on((e) => {
        if (e.type === 'voice-level') live.mic = e.level
        else if (e.type === 'tts-level') live.tts = e.level
      }),
    []
  )
}

export function useVisual(): CompanionVisual {
  const assistant = useStore((s) => s.assistant)
  const pending = useStore((s) => s.approvals.length)
  const generating = useStore((s) => s.ttsGenerating)
  const [flash, setFlash] = useState<{ kind: 'success' | 'error'; until: number } | null>(null)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = window.jarvis.on((e) => {
      if (e.type !== 'chat-done' && e.type !== 'chat-error') return
      const kind = e.type === 'chat-done' ? 'success' : 'error'
      const ms = kind === 'success' ? 1400 : 4000
      setFlash({ kind, until: Date.now() + ms })
      if (t) clearTimeout(t)
      t = setTimeout(() => setFlash(null), ms)
    })
    return () => {
      off()
      if (t) clearTimeout(t)
    }
  }, [])
  if (assistant === 'error' || flash?.kind === 'error') return 'error'
  if (pending) return 'attention'
  if (assistant === 'listening') return 'listening'
  if (assistant === 'speaking') return 'speaking'
  if (assistant === 'executing') return 'working'
  if (assistant === 'processing' || generating) return 'thinking'
  if (flash?.kind === 'success') return 'success'
  return 'idle'
}

export const VISUAL_LABEL: Record<CompanionVisual, string> = {
  idle: 'Standing by',
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Speaking',
  working: 'Working…',
  success: 'Done',
  error: 'Something went wrong',
  attention: 'Needs your approval'
}

/** The current suggestion (rule-based, from Desktop Awareness) and the screen-capture flash. */
export function useAwarenessSignals(): { suggestion: CompanionSuggestion | null; captured: string | null } {
  const [suggestion, setSuggestion] = useState<CompanionSuggestion | null>(null)
  const [captured, setCaptured] = useState<string | null>(null)
  useEffect(() => {
    void call('companion.suggestion').then(setSuggestion, () => undefined)
    let t: ReturnType<typeof setTimeout> | undefined
    const off = window.jarvis.on((e) => {
      if (e.type === 'companion-suggestion') setSuggestion(e.suggestion)
      if (e.type === 'screen-capture') {
        setCaptured(`${e.app} window → ${e.destination}`)
        if (t) clearTimeout(t)
        t = setTimeout(() => setCaptured(null), 4000)
      }
    })
    return () => {
      off()
      if (t) clearTimeout(t)
    }
  }, [])
  return { suggestion, captured }
}

/** Boot a companion window: shared events, settings, and the data it shows. */
export async function bootCompanion(extra: (() => Promise<unknown>)[] = []): Promise<void> {
  const { load } = await import('../state/store')
  await load.settings().catch(() => undefined)
  useStore.setState({ ready: true })
  await Promise.all(extra.map((f) => f().catch(() => undefined)))
  const [voice, approvals] = await Promise.all([call('voice.status').catch(() => null), call('approval.pending').catch(() => [])])
  if (voice) useStore.setState({ voice })
  useStore.setState({ approvals })
}
