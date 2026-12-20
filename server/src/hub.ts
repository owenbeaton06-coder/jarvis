// The account hub: the single source of truth for every user's synced records, keys and devices.
// Every method takes the verified user id and scopes every statement by it.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { RECORD_SCHEMAS, SHARED_SECRETS, type PullResponse, type PushRequest, type PushResponse, type SharedSecret, type SyncRecord } from '../../src/shared/sync'
import type { SecretBox } from './crypto'
import { NOTIFY, describeConflict, mergeChange, type HubRecord } from './merge'
import type { Query, Sql } from './sql'

interface RecordRow {
  entity: string
  uid: string
  data: Record<string, unknown> | null
  deleted: boolean
  rev: string | number
  updated_at: string
}

const toRecord = (r: RecordRow): SyncRecord => ({ entity: r.entity as SyncRecord['entity'], uid: r.uid, data: r.data, deleted: r.deleted, rev: Number(r.rev), updatedAt: r.updated_at })

export interface Device {
  id: string
  name: string
  platform: string
  createdAt: string
  lastSeenAt: string | null
}

export class Hub {
  /** A notification was created on any device or by the server (used for push). */
  onNotification: ((userId: string, n: { kind: string; title: string; body: string }) => void) | null = null
  constructor(
    private sql: Sql,
    private box: SecretBox
  ) {}

  // ---------------- records ----------------

  /** Merge a batch of changes from one device. Writes for a user are serialized, so revisions never interleave. */
  async push(userId: string, req: PushRequest): Promise<PushResponse> {
    const fresh: { kind: string; title: string; body: string }[] = []
    const out = await this.sql.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [userId])
      const [cur] = await q<{ rev: string }>('INSERT INTO jarvis.cursors (user_id, rev) VALUES ($1, 0) ON CONFLICT (user_id) DO UPDATE SET rev = jarvis.cursors.rev RETURNING rev', [userId])
      let rev = Number(cur.rev)
      const results: PushResponse['results'] = []
      const extra: SyncRecord[] = []
      const write = async (entity: string, uid: string, data: unknown, deleted: boolean, updatedAt: string): Promise<SyncRecord> => {
        rev += 1
        const [row] = await q<RecordRow>(
          `INSERT INTO jarvis.records (user_id, entity, uid, data, deleted, rev, updated_at, device_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (user_id, entity, uid) DO UPDATE SET data = excluded.data, deleted = excluded.deleted, rev = excluded.rev, updated_at = excluded.updated_at, device_id = excluded.device_id
           RETURNING entity, uid, data, deleted, rev, updated_at`,
          [userId, entity, uid, data === null ? null : JSON.stringify(data), deleted, rev, updatedAt, req.deviceId]
        )
        return toRecord(row)
      }
      for (const c of req.changes) {
        if (!c.deleted) {
          const v = RECORD_SCHEMAS[c.entity].safeParse(c.data)
          if (!v.success) {
            results.push({ rejected: v.error.issues[0]?.message ?? 'invalid record' })
            continue
          }
        }
        const [row] = await q<RecordRow>('SELECT entity, uid, data, deleted, rev, updated_at FROM jarvis.records WHERE user_id = $1 AND entity = $2 AND uid = $3 FOR UPDATE', [userId, c.entity, c.uid])
        const existing: HubRecord | null = row ? toRecord(row) : null
        const out = mergeChange(existing, c)
        const result = out.next ? await write(c.entity, c.uid, out.next.data, out.next.deleted, out.next.updatedAt) : existing!
        results.push(result)
        // New, unread and recent: a first sync of old notifications stays quiet.
        if (c.entity === 'notification' && !existing && !c.deleted && c.data && !c.data.readAt && Date.now() - Date.parse(String(c.data.createdAt)) < 10 * 60_000) fresh.push({ kind: String(c.data.kind), title: String(c.data.title), body: String(c.data.body) })
        if (out.next?.deleted && c.entity === 'conversation') rev = await this.cascade(q, userId, c.uid, rev, c.changedAt)
        if (out.conflicts.length) {
          for (const x of out.conflicts) {
            await q('INSERT INTO jarvis.conflicts (user_id, entity, uid, field, kept, discarded, device_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [userId, c.entity, c.uid, x.field, JSON.stringify(x.kept ?? null), JSON.stringify(x.discarded ?? null), req.deviceId])
          }
          const now = new Date().toISOString()
          if (out.copy) {
            const title = `${String(out.copy.title ?? 'Note')} (conflict copy)`.slice(0, 500)
            extra.push(await write('note', randomUUID().replace(/-/g, ''), { ...out.copy, title, createdAt: now, updatedAt: now }, false, now))
          }
          if (NOTIFY.has(c.entity)) {
            const d = describeConflict(c.entity, existing?.data ?? c.data, out.conflicts, !!out.copy)
            extra.push(await write('notification', randomUUID().replace(/-/g, ''), { kind: 'sync-conflict', title: d.title, body: d.body, level: 'warn', readAt: null, createdAt: now }, false, now))
          }
        }
      }
      await q('UPDATE jarvis.cursors SET rev = $2 WHERE user_id = $1', [userId, rev])
      return { results, extra, rev }
    })
    // Only after the change is safely stored; more than three at once become one line.
    if (fresh.length > 3) this.onNotification?.(userId, { kind: 'alert', title: `${fresh.length} new alerts`, body: fresh.map((n) => n.title).join(' · ') })
    else for (const n of fresh) this.onNotification?.(userId, n)
    return out
  }

  /** A deleted conversation takes its messages and summary with it. */
  private async cascade(q: Query, userId: string, conversationUid: string, rev: number, at: string): Promise<number> {
    const rows = await q<{ entity: string; uid: string }>(
      "SELECT entity, uid FROM jarvis.records WHERE user_id = $1 AND entity IN ('message', 'episode') AND NOT deleted AND data->>'conversationId' = $2 ORDER BY entity, uid",
      [userId, conversationUid]
    )
    for (const r of rows) {
      rev += 1
      await q('UPDATE jarvis.records SET deleted = true, data = NULL, rev = $4, updated_at = $5 WHERE user_id = $1 AND entity = $2 AND uid = $3', [userId, r.entity, r.uid, rev, at])
    }
    return rev
  }

  async pull(userId: string, since: number, limit: number): Promise<PullResponse> {
    const lim = Math.min(Math.max(limit, 1), 1000)
    const rows = await this.sql.query<RecordRow>('SELECT entity, uid, data, deleted, rev, updated_at FROM jarvis.records WHERE user_id = $1 AND rev > $2 ORDER BY rev LIMIT $3', [userId, since, lim])
    const more = rows.length === lim
    const [cur] = await this.sql.query<{ rev: string }>('SELECT rev FROM jarvis.cursors WHERE user_id = $1', [userId])
    const records = rows.map(toRecord)
    return { records, more, rev: more ? records[records.length - 1].rev : Math.max(Number(cur?.rev ?? 0), since) }
  }

  async revision(userId: string): Promise<number> {
    const [cur] = await this.sql.query<{ rev: string }>('SELECT rev FROM jarvis.cursors WHERE user_id = $1', [userId])
    return Number(cur?.rev ?? 0)
  }

  /** Add a notification to the user's synced list (shown on every device). */
  async notify(userId: string, n: { kind: string; title: string; body: string; level: 'info' | 'warn' | 'error' }): Promise<void> {
    const now = new Date().toISOString()
    await this.push(userId, {
      deviceId: 'jarvis-server',
      changes: [{ entity: 'notification', uid: randomUUID().replace(/-/g, ''), data: { ...n, readAt: null, createdAt: now }, deleted: false, baseRev: 0, base: null, changedAt: now }]
    })
  }

  // ---------------- the Mac's panels ----------------

  async setMirror(userId: string, items: { key: string; data: unknown }[]): Promise<void> {
    for (const i of items) await this.sql.query('INSERT INTO jarvis.mirror (user_id, key, data, at) VALUES ($1, $2, $3, now()) ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data, at = now()', [userId, i.key, JSON.stringify(i.data ?? null)])
  }
  /** Keep the newest copies only (each Mac screen the phone opened). */
  async keepMirror(userId: string, max = 400): Promise<void> {
    await this.sql.query('DELETE FROM jarvis.mirror WHERE user_id = $1 AND key NOT IN (SELECT key FROM jarvis.mirror WHERE user_id = $1 ORDER BY at DESC LIMIT $2)', [userId, max])
  }
  async mirror(userId: string, key: string): Promise<{ data: unknown; at: string } | null> {
    const [r] = await this.sql.query<{ data: unknown; at: Date }>('SELECT data, at FROM jarvis.mirror WHERE user_id = $1 AND key = $2', [userId, key])
    return r ? { data: r.data, at: new Date(r.at).toISOString() } : null
  }
  async mirrorAt(userId: string): Promise<string | null> {
    const [r] = await this.sql.query<{ at: Date | null }>('SELECT max(at) AS at FROM jarvis.mirror WHERE user_id = $1', [userId])
    return r?.at ? new Date(r.at).toISOString() : null
  }

  // ---------------- keys ----------------

  async secretStatus(userId: string): Promise<{ name: SharedSecret; configured: boolean; hint: string | null; updatedAt: string | null }[]> {
    const rows = await this.sql.query<{ name: string; hint: string | null; updated_at: Date }>('SELECT name, hint, updated_at FROM jarvis.secrets WHERE user_id = $1', [userId])
    return SHARED_SECRETS.map((name) => {
      const r = rows.find((x) => x.name === name)
      return { name, configured: !!r, hint: r?.hint ?? null, updatedAt: r ? new Date(r.updated_at).toISOString() : null }
    })
  }

  async setSecret(userId: string, name: SharedSecret, value: string): Promise<void> {
    const v = value.trim()
    if (!v) return this.clearSecret(userId, name)
    const hint = v.length > 8 ? v.slice(-4) : null
    await this.sql.query(
      'INSERT INTO jarvis.secrets (user_id, name, ciphertext, hint, updated_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (user_id, name) DO UPDATE SET ciphertext = excluded.ciphertext, hint = excluded.hint, updated_at = now()',
      [userId, name, this.box.seal(v, `${userId}/${name}`), hint]
    )
  }

  async clearSecret(userId: string, name: SharedSecret): Promise<void> {
    await this.sql.query('DELETE FROM jarvis.secrets WHERE user_id = $1 AND name = $2', [userId, name])
  }

  /** Server-side use only (AI calls on the user's behalf), or a verified desktop device. Never a browser. */
  async secrets(userId: string): Promise<Partial<Record<SharedSecret, string>>> {
    const rows = await this.sql.query<{ name: SharedSecret; ciphertext: string }>('SELECT name, ciphertext FROM jarvis.secrets WHERE user_id = $1', [userId])
    const out: Partial<Record<SharedSecret, string>> = {}
    for (const r of rows) {
      try {
        out[r.name] = this.box.open(r.ciphertext, `${userId}/${r.name}`)
      } catch {
        /* undecryptable (rotated master key): treated as missing, never as an error message containing data */
      }
    }
    return out
  }

  // ---------------- devices ----------------

  /** A desktop device credential: returned once, stored only as a hash. */
  async registerDevice(userId: string, name: string, platform: string): Promise<{ id: string; secret: string }> {
    const id = randomUUID()
    const secret = randomBytes(32).toString('base64url')
    await this.sql.query('INSERT INTO jarvis.devices (id, user_id, name, platform, secret_hash, last_seen_at) VALUES ($1, $2, $3, $4, $5, now())', [id, userId, name.slice(0, 100), platform.slice(0, 20), hash(secret)])
    return { id, secret }
  }

  async verifyDevice(userId: string, id: string, secret: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return false
    const [row] = await this.sql.query<{ secret_hash: string }>('SELECT secret_hash FROM jarvis.devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [id, userId])
    if (!row) return false
    const a = Buffer.from(row.secret_hash)
    const b = Buffer.from(hash(secret))
    const ok = a.length === b.length && timingSafeEqual(a, b)
    if (ok) await this.sql.query('UPDATE jarvis.devices SET last_seen_at = now() WHERE id = $1', [id])
    return ok
  }

  async devices(userId: string): Promise<Device[]> {
    const rows = await this.sql.query<{ id: string; name: string; platform: string; created_at: Date; last_seen_at: Date | null }>(
      'SELECT id, name, platform, created_at, last_seen_at FROM jarvis.devices WHERE user_id = $1 AND revoked_at IS NULL ORDER BY last_seen_at DESC NULLS LAST',
      [userId]
    )
    return rows.map((r) => ({ id: r.id, name: r.name, platform: r.platform, createdAt: new Date(r.created_at).toISOString(), lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null }))
  }

  async revokeDevice(userId: string, id: string): Promise<boolean> {
    const rows = await this.sql.query('UPDATE jarvis.devices SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id', [id, userId])
    return rows.length > 0
  }

  // ---------------- account ----------------

  /** Erase everything the hub holds for a user (account deletion). */
  async deleteUser(userId: string): Promise<void> {
    await this.sql.tx(async (q) => {
      for (const t of ['records', 'secrets', 'devices', 'conflicts', 'cursors', 'usage', 'subscriptions', 'push_subscriptions', 'mirror']) await q(`DELETE FROM jarvis.${t} WHERE user_id = $1`, [userId])
    })
  }

  async counts(userId: string): Promise<Record<string, number>> {
    const rows = await this.sql.query<{ entity: string; n: string }>('SELECT entity, count(*) AS n FROM jarvis.records WHERE user_id = $1 AND NOT deleted GROUP BY entity', [userId])
    return Object.fromEntries(rows.map((r) => [r.entity, Number(r.n)]))
  }
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
