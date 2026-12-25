// Opens whatever a search result, timeline entry or command points to. One place, so every screen links the same way.
import type { Target } from '@shared/ops/intent'
import { allFeatures, searchFeatures } from '@shared/features'
import { useStore } from '../state/store'
import { openMemoryUniverse } from '../memory/MemoryUniverse'
import { openFeature } from '../features/FeatureHub'

export type OpsTab = 'today' | 'ops' | 'timeline' | 'flows' | 'health'
export const openOps = (focus: string): void => useStore.setState({ centerView: 'command', workspace: null, financeOverlay: false, featureHub: false, palette: false, commandFocus: { tab: focus, at: Date.now() } })
export function go(t: Target): void {
  const base = { workspace: null, financeOverlay: false, featureHub: false, palette: false }
  const at = Date.now()
  if ('deck' in t) return useStore.setState({ ...base, centerView: null, deckTab: t.deck as never })
  if ('workspace' in t) return useStore.setState({ ...base, workspace: t.workspace as never })
  if ('universe' in t) { useStore.setState({ palette: false }); return openMemoryUniverse() }
  if ('url' in t) return
  const f = t.focus
  if (t.view === 'command') return openOps(f ?? 'today')
  const extra: Record<string, unknown> = t.view === 'research' ? { researchFocus: f ? { id: Number(f), at } : null }
    : t.view === 'centre' ? { centreFocus: f ? { page: f.split(':')[0], id: f.split(':')[1], at } : { page: 'command', at } }
    : t.view === 'knowledge' && f ? { knowledgeFocus: { id: Number(f), at } }
    : t.view === 'workforce' && f ? { workforceFocus: { missionId: f.replace(/^mission:/, ''), at } }
    : {}
  useStore.setState({ ...base, centerView: t.view as never, ...extra })
}
/** Opens the feature whose name fits best. Answers its name, or null when nothing fits. */
export function openByName(what: string): string | null {
  const q = what.toLowerCase().replace(/^(the|my)\s+/, '')
  const all = allFeatures().filter((f) => f.status === 'live')
  const f = all.find((x) => x.name.toLowerCase() === q) ?? searchFeatures(all, q)[0]
  return f && openFeature(f) ? f.name : null
}
