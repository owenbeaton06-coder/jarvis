// How the hub folds one device's change into the account's copy of a record. Pure: no I/O.
//   - A field changed on one side only keeps that change.
//   - The same field changed on both sides: the newer edit (by edit time) wins; the other value is
//     recorded as a conflict, and for a note's title or body it is kept as a "conflict copy" note.
//   - Edit vs delete: whichever happened later wins; a discarded note edit is kept as a copy.
import { IMMUTABLE, same, type SyncChange, type SyncEntity } from '../../src/shared/sync'

type Data = Record<string, unknown>

export interface HubRecord {
  entity: SyncEntity
  uid: string
  data: Data | null
  deleted: boolean
  rev: number
  updatedAt: string
}

export interface Conflict {
  field: string
  kept: unknown
  discarded: unknown
}

export interface MergeOutcome {
  /** null: the account's copy is unchanged. */
  next: { data: Data | null; deleted: boolean; updatedAt: string } | null
  conflicts: Conflict[]
  /** Note content that lost a conflict, to be saved as a separate note. */
  copy: Data | null
}

/** Bookkeeping fields: they always differ between two edits, and simply take the latest value. */
const QUIET = new Set(['updatedAt', 'changedAt'])
/** Entities whose conflicts are worth telling the user about (the rest are recorded only). */
export const NOTIFY = new Set<SyncEntity>(['note', 'task', 'memory', 'project', 'conversation'])

const later = (a: string, b: string) => (a > b ? a : b)

export function mergeChange(existing: HubRecord | null, c: SyncChange): MergeOutcome {
  const none: MergeOutcome = { next: null, conflicts: [], copy: null }
  if (!existing) return { ...none, next: { data: c.deleted ? null : c.data, deleted: c.deleted, updatedAt: c.changedAt } }

  if (c.deleted) {
    if (existing.deleted) return none
    // Edited elsewhere after this device deleted it: the edit is newer, keep the record.
    if (existing.rev > c.baseRev && existing.updatedAt > c.changedAt) return { ...none, conflicts: [{ field: '*', kept: 'edited version', discarded: 'deletion' }] }
    return { ...none, next: { data: null, deleted: true, updatedAt: c.changedAt } }
  }

  if (existing.deleted) {
    if (c.changedAt > existing.updatedAt) return { next: { data: c.data, deleted: false, updatedAt: c.changedAt }, conflicts: [{ field: '*', kept: 'edited version', discarded: 'deletion' }], copy: null }
    return { ...none, conflicts: [{ field: '*', kept: 'deletion', discarded: 'edited version' }], copy: c.entity === 'note' ? c.data : null }
  }

  if (IMMUTABLE.has(c.entity)) return none

  const theirs = existing.data ?? {}
  const mine = c.data ?? {}
  if (existing.rev === c.baseRev) {
    return same(theirs, mine) ? none : { ...none, next: { data: mine, deleted: false, updatedAt: later(existing.updatedAt, c.changedAt) } }
  }

  // Someone else changed the record since this device last synced it: merge field by field.
  const next: Data = { ...theirs }
  const conflicts: Conflict[] = []
  const mineWins = c.changedAt >= existing.updatedAt
  for (const f of Object.keys(mine)) {
    const base = c.base ? c.base[f] : undefined
    const iChanged = !c.base || !same(mine[f], base)
    const theyChanged = !c.base || !same(theirs[f], base)
    if (!iChanged || same(mine[f], theirs[f])) continue
    if (!theyChanged || QUIET.has(f)) {
      next[f] = QUIET.has(f) && typeof mine[f] === 'string' && typeof theirs[f] === 'string' ? later(mine[f] as string, theirs[f] as string) : mine[f]
      continue
    }
    if (mineWins) next[f] = mine[f]
    conflicts.push({ field: f, kept: mineWins ? mine[f] : theirs[f], discarded: mineWins ? theirs[f] : mine[f] })
  }
  let copy: Data | null = null
  if (c.entity === 'note' && conflicts.some((x) => x.field === 'title' || x.field === 'body')) copy = mineWins ? { ...theirs } : { ...mine }
  if (same(next, theirs)) return { ...none, conflicts, copy }
  return { next: { data: next, deleted: false, updatedAt: later(existing.updatedAt, c.changedAt) }, conflicts, copy }
}

/** A short, content-free description of a conflict for the notification list. */
export function describeConflict(entity: SyncEntity, data: Data | null, conflicts: Conflict[], copied: boolean): { title: string; body: string } {
  const label = String(data?.title ?? data?.name ?? data?.content ?? 'an item').slice(0, 80)
  const kind = { note: 'note', task: 'task', memory: 'memory', project: 'project', conversation: 'conversation' }[entity as string] ?? entity
  if (conflicts.some((c) => c.field === '*')) {
    const c = conflicts[0]
    return { title: `Sync: ${kind} kept as ${c.kept}`, body: `“${label}” was edited on one device and deleted on another. JARVIS kept the ${c.kept}${copied ? ' and saved the edit as a separate note' : ''}.` }
  }
  const fields = [...new Set(conflicts.map((c) => c.field))].join(', ')
  return { title: `Sync: ${kind} changed on two devices`, body: `“${label}” had different ${fields} on two devices. The most recent edit was kept${copied ? '; the other version was saved as a conflict copy' : ''}.` }
}
