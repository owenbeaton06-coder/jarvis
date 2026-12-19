// Offline-first sync between a local SQLite store and the account hub. The same engine runs on
// the Mac (over HTTPS) and in the server's per-user workspaces (in-process). Local changes are
// found through trigger-maintained dirty flags and tombstones; incoming changes are applied with
// a three-way merge against the last synced version, so an edit made while a request was in
// flight is never overwritten.
import type Database from 'better-sqlite3'
import { APPLY_ORDER, IMMUTABLE, POINTERS, RECORD_SCHEMAS, flattenSettings, isSharedSettingKey, same, type SyncChange, type SyncEntity, type SyncRecord, type SyncTransport } from '@shared/sync'
import { parseSettings } from '../db/repos/settings'
import { DEF_BY_ENTITY, LOCAL_DEFS, type LocalDef } from './entities'

type Data = Record<string, unknown>
type Row = Record<string, unknown> & { id: number; uid: string; dirty: number; changed_at: string | null }

const PULL_PAGE = 500
const PUSH_BYTES = 3_000_000
const PUSH_MAX = 200
const nowIso = () => new Date().toISOString()

export interface SyncSummary {
  pushed: number
  pulled: number
  conflicts: number
}

interface Local {
  read(uid: string): { data: Data; dirty: boolean } | null
  /** Insert or update from wire data; returns false when the row cannot exist here (missing parent). */
  write(uid: string, data: Data, dirty: boolean, changedAt: string): boolean
  remove(uid: string): void
}

export class SyncEngine {
  private running: Promise<SyncSummary> | null = null
  private queued = false
  private deferred: { table: string; uid: string; column: string; entity: SyncEntity; target: string }[] = []

  constructor(
    private db: Database.Database,
    private transport: SyncTransport,
    private opts: { onApplied?: (entities: Set<SyncEntity>) => void; log?: (msg: string, err?: unknown) => void } = {}
  ) {}

  // ---------------- state ----------------

  private state(key: string): string | null {
    return (this.db.prepare('SELECT value FROM sync_state WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }
  private setState(key: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM sync_state WHERE key = ?').run(key)
    else this.db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  get deviceId(): string {
    let id = this.state('deviceId')
    if (!id) this.setState('deviceId', (id = crypto.randomUUID()))
    return id
  }
  get cursor(): number {
    return Number(this.state('cursor') ?? 0)
  }
  get lastSyncAt(): string | null {
    return this.state('lastSyncAt')
  }
  get account(): string | null {
    return this.state('account')
  }
  setAccount(userId: string | null, email?: string | null): void {
    this.setState('account', userId)
    this.setState('accountEmail', email ?? null)
  }
  get accountEmail(): string | null {
    return this.state('accountEmail')
  }

  pending(): number {
    let n = (this.db.prepare('SELECT count(*) AS n FROM sync_tombstones').get() as { n: number }).n
    for (const d of LOCAL_DEFS) n += (this.db.prepare(`SELECT count(*) AS n FROM ${d.table} WHERE dirty = 1 AND uid IS NOT NULL`).get() as { n: number }).n
    n += (this.db.prepare("SELECT count(*) AS n FROM settings WHERE key = 'app' AND dirty = 1").get() as { n: number }).n
    return n
  }

  /** Forget sync history (signing in to a different account, or signing out): everything local is re-uploaded next time. */
  resetHistory(): void {
    this.applying(() => {
      this.db.exec('DELETE FROM sync_meta; DELETE FROM sync_tombstones;')
      for (const d of LOCAL_DEFS) this.db.prepare(`UPDATE ${d.table} SET dirty = 1 WHERE uid IS NOT NULL`).run()
      this.db.prepare("UPDATE settings SET dirty = 1 WHERE key = 'app'").run()
    })
    this.setState('cursor', '0')
  }

  /** Remove every synced record from this device (the account's copy is untouched). */
  wipeLocal(): void {
    this.applying(() => {
      for (const d of [...LOCAL_DEFS].reverse()) this.db.prepare(`DELETE FROM ${d.table}`).run()
      this.db.exec('DELETE FROM sync_meta; DELETE FROM sync_tombstones;')
      // Archive history and caches hold copies of the wiped records (including what the deletes above captured).
      this.db.exec('DELETE FROM arc_versions; DELETE FROM arc_records; DELETE FROM arc_state; DELETE FROM arc_log;')
    })
    this.setState('cursor', '0')
  }

  /** Push local changes, then pull everything newer than the cursor. Concurrent calls coalesce. */
  sync(): Promise<SyncSummary> {
    if (this.running) {
      this.queued = true
      return this.running
    }
    this.running = (async () => {
      const total: SyncSummary = { pushed: 0, pulled: 0, conflicts: 0 }
      try {
        do {
          this.queued = false
          const p = await this.push()
          const q = await this.pull()
          total.pushed += p.pushed
          total.conflicts += p.conflicts
          total.pulled += q
        } while (this.queued)
        this.setState('lastSyncAt', nowIso())
        return total
      } finally {
        this.running = null
      }
    })()
    return this.running
  }

  // ---------------- push ----------------

  private async push(): Promise<{ pushed: number; conflicts: number }> {
    let pushed = 0
    let conflicts = 0
    const sent = new Map<string, Data | null>()
    // A row edited while its push was in flight is dirty again afterwards: send it in another
    // round, but never the same content twice (bounded, so a disagreement cannot loop forever).
    for (let round = 0; round < 5; round++) {
      const changes = this.collect().filter((c) => !sent.has(`${c.entity}/${c.uid}`) || !same(sent.get(`${c.entity}/${c.uid}`), c.data))
      if (!changes.length) break
      for (const batch of chunk(changes)) {
        const res = await this.transport.push({ deviceId: this.deviceId, changes: batch })
        const touched = new Set<SyncEntity>()
        this.applying(() => {
          batch.forEach((c, i) => {
            sent.set(`${c.entity}/${c.uid}`, c.data)
            const r = res.results[i]
            if (!r) return
            if ('rejected' in r) return this.refused(c, r.rejected)
            if (this.afterPush(c, r)) touched.add(c.entity)
          })
          for (const x of res.extra) if (this.applyRecord(x, true)) touched.add(x.entity)
          this.resolveDeferred()
        })
        conflicts += res.extra.filter((x) => x.entity === 'notification').length
        pushed += batch.length
        if (touched.size) this.opts.onApplied?.(touched)
      }
    }
    return { pushed, conflicts }
  }

  /** The hub refused a change (e.g. too large): keep the local row, stop retrying it until it changes again. */
  private refused(c: SyncChange, reason: string): void {
    this.opts.log?.(`sync: the account refused a ${c.entity} change`, reason)
    if (c.deleted) this.db.prepare('DELETE FROM sync_tombstones WHERE entity = ? AND uid = ?').run(c.entity, c.uid)
    else if (c.entity === 'setting') this.db.prepare("UPDATE settings SET dirty = 0 WHERE key = 'app'").run()
    else this.db.prepare(`UPDATE ${DEF_BY_ENTITY.get(c.entity)!.table} SET dirty = 0 WHERE uid = ?`).run(c.uid)
  }

  /** Dirty rows and tombstones as wire changes. Rows identical to their synced base are just marked clean. */
  private collect(): SyncChange[] {
    const out: SyncChange[] = []
    for (const def of LOCAL_DEFS) {
      const rows = this.db.prepare(`SELECT * FROM ${def.table} WHERE dirty = 1 AND uid IS NOT NULL ORDER BY id LIMIT 2000`).all() as Row[]
      for (const row of rows) {
        const data = this.toWire(def, row)
        const meta = this.meta(def.entity, row.uid)
        if (meta?.base && same(data, meta.base)) {
          this.applying(() => this.db.prepare(`UPDATE ${def.table} SET dirty = 0 WHERE id = ?`).run(row.id))
          continue
        }
        const valid = RECORD_SCHEMAS[def.entity].safeParse(data)
        if (!valid.success) {
          this.opts.log?.(`sync: a local ${def.entity} cannot be synced`, valid.error.issues[0]?.message)
          this.applying(() => this.db.prepare(`UPDATE ${def.table} SET dirty = 0 WHERE id = ?`).run(row.id))
          continue
        }
        out.push({ entity: def.entity, uid: row.uid, data, deleted: false, baseRev: meta?.rev ?? 0, base: meta?.base ?? null, changedAt: row.changed_at ?? nowIso() })
      }
    }
    const s = this.db.prepare("SELECT value, changed_at FROM settings WHERE key = 'app' AND dirty = 1").get() as { value: string; changed_at: string | null } | undefined
    if (s) {
      const data = flattenSettings(parseSettings(s.value) as unknown as Data)
      const meta = this.meta('setting', 'app')
      if (meta?.base && same(data, meta.base)) this.applying(() => this.db.prepare("UPDATE settings SET dirty = 0 WHERE key = 'app'").run())
      else out.push({ entity: 'setting', uid: 'app', data, deleted: false, baseRev: meta?.rev ?? 0, base: meta?.base ?? null, changedAt: s.changed_at ?? nowIso() })
    }
    for (const t of this.db.prepare('SELECT * FROM sync_tombstones LIMIT 2000').all() as { entity: SyncEntity; uid: string; deleted_at: string }[]) {
      out.push({ entity: t.entity, uid: t.uid, data: null, deleted: true, baseRev: this.meta(t.entity, t.uid)?.rev ?? 0, base: null, changedAt: t.deleted_at })
    }
    return out
  }

  /** Fold the hub's merged record back in, keeping any field edited locally while the request was in flight. */
  private afterPush(sent: SyncChange, merged: SyncRecord): boolean {
    if (sent.deleted) {
      this.db.prepare('DELETE FROM sync_tombstones WHERE entity = ? AND uid = ? AND deleted_at = ?').run(sent.entity, sent.uid, sent.changedAt)
      if (merged.deleted) {
        this.dropMeta(sent.entity, sent.uid)
        return false
      }
      // The delete lost to a newer edit elsewhere: the record comes back.
      return this.applyRecord(merged, true)
    }
    const local = this.local(sent.entity)
    const cur = local.read(sent.uid)
    if (!cur) {
      // Deleted here mid-flight: keep the rev so the tombstone carries the right base.
      this.setMeta(sent.entity, sent.uid, merged.rev, merged.data)
      return false
    }
    if (merged.deleted) {
      local.remove(sent.uid)
      this.dropMeta(sent.entity, sent.uid)
      return true
    }
    const incoming = merged.data ?? {}
    const next: Data = {}
    let dirty = false
    for (const k of new Set([...Object.keys(incoming), ...Object.keys(cur.data)])) {
      const editedInFlight = !same(cur.data[k], sent.data?.[k])
      next[k] = editedInFlight ? cur.data[k] : incoming[k]
      if (editedInFlight && !same(cur.data[k], incoming[k])) dirty = true
    }
    local.write(sent.uid, next, dirty, merged.updatedAt)
    this.setMeta(sent.entity, sent.uid, merged.rev, incoming)
    return !same(next, cur.data)
  }

  // ---------------- pull ----------------

  private async pull(): Promise<number> {
    const records: SyncRecord[] = []
    let since = this.cursor
    let rev = since
    for (;;) {
      const page = await this.transport.pull(since, PULL_PAGE)
      records.push(...page.records)
      rev = Math.max(rev, page.rev)
      if (!page.more || !page.records.length) break
      since = page.records[page.records.length - 1].rev
    }
    if (!records.length) {
      if (rev !== this.cursor) this.setState('cursor', String(rev))
      return 0
    }
    // Parent-first, then in revision order, so pointers resolve within one batch.
    const order = new Map(APPLY_ORDER.map((e, i) => [e, i]))
    records.sort((a, b) => order.get(a.entity)! - order.get(b.entity)! || a.rev - b.rev)
    const touched = new Set<SyncEntity>()
    this.applying(() => {
      for (const r of records) if (this.applyRecord(r, false)) touched.add(r.entity)
      this.resolveDeferred()
    })
    this.setState('cursor', String(rev))
    if (touched.size) this.opts.onApplied?.(touched)
    return records.length
  }

  /** Apply one hub record. Local edits that have not been pushed yet win field by field (the hub merges them on push). */
  private applyRecord(rec: SyncRecord, force: boolean): boolean {
    if (!DEF_BY_ENTITY.has(rec.entity) && rec.entity !== 'setting') return false
    const meta = this.meta(rec.entity, rec.uid)
    if (!force && meta && meta.rev >= rec.rev) return false
    const local = this.local(rec.entity)
    const cur = local.read(rec.uid)
    if (rec.deleted) {
      this.dropMeta(rec.entity, rec.uid)
      this.db.prepare('DELETE FROM sync_tombstones WHERE entity = ? AND uid = ?').run(rec.entity, rec.uid)
      if (!cur) return false
      local.remove(rec.uid)
      return true
    }
    const parsed = RECORD_SCHEMAS[rec.entity].safeParse(rec.data)
    if (!parsed.success) {
      this.opts.log?.(`sync: ignored an invalid ${rec.entity} record`, parsed.error.issues[0]?.message)
      return false
    }
    const incoming = parsed.data
    if (cur && IMMUTABLE.has(rec.entity)) {
      this.setMeta(rec.entity, rec.uid, rec.rev, incoming)
      return false
    }
    let next = incoming
    let dirty = false
    if (cur?.dirty) {
      next = {}
      for (const k of new Set([...Object.keys(incoming), ...Object.keys(cur.data)])) {
        const localEdit = !meta?.base || !same(cur.data[k], meta.base[k])
        next[k] = localEdit && k in cur.data ? cur.data[k] : incoming[k]
        if (localEdit && !same(cur.data[k], incoming[k])) dirty = true
      }
    }
    if (!local.write(rec.uid, next, dirty, rec.updatedAt)) return false
    this.setMeta(rec.entity, rec.uid, rec.rev, incoming)
    return !cur || !same(cur.data, next)
  }

  // ---------------- local stores ----------------

  private local(entity: SyncEntity): Local {
    return entity === 'setting' ? this.settingsLocal() : this.tableLocal(DEF_BY_ENTITY.get(entity)!)
  }

  private tableLocal(def: LocalDef): Local {
    return {
      read: (uid) => {
        const row = this.db.prepare(`SELECT * FROM ${def.table} WHERE uid = ?`).get(uid) as Row | undefined
        return row ? { data: this.toWire(def, row), dirty: !!row.dirty } : null
      },
      write: (uid, data, dirty, changedAt) => {
        const cols = this.fromWire(def, uid, data)
        if (!cols) return false
        const existing = this.db.prepare(`SELECT * FROM ${def.table} WHERE uid = ?`).get(uid) as Row | undefined
        if (def.invalidate && existing && def.invalidate.fields.some((f) => !same(cols[def.columns[f]], existing[def.columns[f]]))) cols[def.invalidate.column] = null
        cols.dirty = dirty ? 1 : 0
        cols.changed_at = changedAt
        const keys = Object.keys(cols)
        if (existing) this.db.prepare(`UPDATE ${def.table} SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE uid = @__uid`).run({ ...cols, __uid: uid })
        else this.db.prepare(`INSERT INTO ${def.table} (uid, ${keys.join(', ')}) VALUES (@__uid, ${keys.map((k) => `@${k}`).join(', ')})`).run({ ...cols, __uid: uid })
        return true
      },
      remove: (uid) => void this.db.prepare(`DELETE FROM ${def.table} WHERE uid = ?`).run(uid)
    }
  }

  /** Settings are one JSON document; only the shared preferences are read or written here. */
  private settingsLocal(): Local {
    const row = () => this.db.prepare("SELECT value, dirty FROM settings WHERE key = 'app'").get() as { value: string; dirty: number } | undefined
    return {
      read: () => {
        const r = row()
        return r ? { data: flattenSettings(parseSettings(r.value) as unknown as Data), dirty: !!r.dirty } : null
      },
      write: (_uid, data, dirty, changedAt) => {
        const full = JSON.parse(row()?.value ?? '{}') as Record<string, Record<string, unknown> | unknown>
        for (const [key, v] of Object.entries(data)) {
          if (!isSharedSettingKey(key)) continue
          const [top, sub] = key.split('.', 2)
          if (sub === undefined) full[top] = v
          else full[top] = { ...((full[top] as Record<string, unknown>) ?? {}), [sub]: v }
        }
        this.db
          .prepare("INSERT INTO settings (key, value, dirty, changed_at) VALUES ('app', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, dirty = excluded.dirty, changed_at = excluded.changed_at")
          .run(JSON.stringify(full), dirty ? 1 : 0, changedAt)
        return true
      },
      remove: () => undefined
    }
  }

  private toWire(def: LocalDef, row: Row): Data {
    const out: Data = {}
    const ptrs = POINTERS[def.entity] ?? {}
    for (const [field, col] of Object.entries(def.columns)) {
      let v = row[col]
      if (ptrs[field]) v = v ? this.uidOf(ptrs[field], v as number) : null
      else if (def.bools?.includes(field)) v = !!v
      out[field] = v ?? null
    }
    if (def.entity === 'message') out.content = stripImages(out.content as string)
    return out
  }

  /** Wire data -> column values, translating uids to local ids; null when a required parent is missing. */
  private fromWire(def: LocalDef, uid: string, data: Data): Record<string, unknown> | null {
    const out: Record<string, unknown> = {}
    const ptrs = POINTERS[def.entity] ?? {}
    for (const [field, col] of Object.entries(def.columns)) {
      if (!(field in data)) continue
      let v = data[field]
      if (ptrs[field]) {
        const none = def.pointerNone?.[field] ?? null
        const id = typeof v === 'string' ? this.idOf(ptrs[field], v) : null
        if (id === null && typeof v === 'string') {
          if (def.required?.includes(field)) return null
          // The target may arrive later in this batch (e.g. a conversation's last summarized message).
          this.deferred.push({ table: def.table, uid, column: col, entity: ptrs[field], target: v })
        }
        v = id ?? none
      } else if (def.bools?.includes(field)) v = v ? 1 : 0
      out[col] = v ?? null
    }
    return out
  }

  private resolveDeferred(): void {
    for (const d of this.deferred.splice(0)) {
      const id = this.idOf(d.entity, d.target)
      if (id !== null) this.db.prepare(`UPDATE ${d.table} SET ${d.column} = ? WHERE uid = ?`).run(id, d.uid)
    }
  }

  private uidOf(entity: SyncEntity, id: number): string | null {
    const def = DEF_BY_ENTITY.get(entity)!
    return (this.db.prepare(`SELECT uid FROM ${def.table} WHERE id = ?`).get(id) as { uid: string } | undefined)?.uid ?? null
  }

  private idOf(entity: SyncEntity, uid: string): number | null {
    const def = DEF_BY_ENTITY.get(entity)!
    return (this.db.prepare(`SELECT id FROM ${def.table} WHERE uid = ?`).get(uid) as { id: number } | undefined)?.id ?? null
  }

  private meta(entity: SyncEntity, uid: string): { rev: number; base: Data | null } | null {
    const r = this.db.prepare('SELECT rev, base FROM sync_meta WHERE entity = ? AND uid = ?').get(entity, uid) as { rev: number; base: string | null } | undefined
    return r ? { rev: r.rev, base: r.base ? (JSON.parse(r.base) as Data) : null } : null
  }
  private setMeta(entity: SyncEntity, uid: string, rev: number, base: Data | null): void {
    this.db.prepare('INSERT INTO sync_meta (entity, uid, rev, base) VALUES (?, ?, ?, ?) ON CONFLICT(entity, uid) DO UPDATE SET rev = excluded.rev, base = excluded.base').run(entity, uid, rev, base ? JSON.stringify(base) : null)
  }
  private dropMeta(entity: SyncEntity, uid: string): void {
    this.db.prepare('DELETE FROM sync_meta WHERE entity = ? AND uid = ?').run(entity, uid)
  }

  /** Run writes with the triggers' "applying" flag raised, so they are not mistaken for local edits. */
  private applying(fn: () => void): void {
    this.db.transaction(() => {
      this.db.prepare('UPDATE sync_flags SET applying = 1').run()
      try {
        fn()
      } finally {
        this.db.prepare('UPDATE sync_flags SET applying = 0').run()
      }
    })()
  }
}

/** Image data stays on the device it was attached on; other devices see a placeholder. */
function stripImages(content: string): string {
  if (!content.includes('"image"')) return content
  try {
    const blocks = JSON.parse(content) as { type: string }[]
    if (!Array.isArray(blocks)) return content
    return JSON.stringify(blocks.map((b) => (b?.type === 'image' ? { type: 'text', text: '[An image was attached on another device.]' } : b)))
  } catch {
    return content
  }
}

function chunk(changes: SyncChange[]): SyncChange[][] {
  const out: SyncChange[][] = []
  let cur: SyncChange[] = []
  let bytes = 0
  for (const c of changes) {
    const size = JSON.stringify(c).length
    if (cur.length && (cur.length >= PUSH_MAX || bytes + size > PUSH_BYTES)) {
      out.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(c)
    bytes += size
  }
  if (cur.length) out.push(cur)
  return out
}
