// CYBERSECURITY CENTRE. It does not duplicate what JARVIS already has: threats, investigations, evidence history
// and the sealed audit log belong to Anomaly Detection, Mac readings to System Intelligence, keys to the vault.
// This adds accounts, exposed credentials, permissions, a posture score, the response agent and its approvals.
//   • Nothing here signs in anywhere, scans other computers, or changes an account by itself.
//   • Every change waits in sec_actions until you approve that exact change.
//   • Passwords are never stored. Keys found in code are kept as a fingerprint and a masked hint.
import type Database from 'better-sqlite3'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { z } from 'zod'
import type { Anomaly, Detection, Entity, Severity } from '@shared/anomaly'
import { SEVERITIES, sevRank } from '@shared/anomaly'
import * as S from '@shared/security'
import { suspiciousLocation } from '@shared/sysintel'
import type { AccountDetails, MailHeader, SecretName } from '@shared/types'
import type { AnomalyEngine } from '../anomaly/service'
import type { Cipher } from '../secrets'
import type { SysIntel } from '../sysintel/service'
import * as P from '../sysintel/probe'
import { currentPlatform, type SecurityPlatform } from './platform'
import * as Src from './providers'
import { FILE_LIMIT, scanSecrets } from './secrets'

const MIN = 60_000
const DAY = 86400_000
const SEC_CATS = new Set(['security', 'network', 'file', 'account'])
const TCC: Record<string, string> = { 'Screen Recording': 'ScreenCapture', Accessibility: 'Accessibility', 'Input Monitoring': 'ListenEvent', 'Control the computer': 'PostEvent', Camera: 'Camera', Microphone: 'Microphone', 'Full Disk Access': 'SystemPolicyAllFiles' }
const PANES: Record<string, string> = { 'Screen Recording': 'Privacy_ScreenCapture', Accessibility: 'Privacy_Accessibility', 'Input Monitoring': 'Privacy_ListenEvent', 'Control the computer': 'Privacy_Accessibility', Camera: 'Privacy_Camera', Microphone: 'Privacy_Microphone', 'Full Disk Access': 'Privacy_AllFiles' }
const paneUrl = (p: string) => `x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?${PANES[p] ?? 'Privacy'}`
const KEY_NAMES: Partial<Record<SecretName, string>> = { groq: 'Groq key', anthropic: 'Anthropic key', openai: 'OpenAI key', custom: 'Custom AI key', tavily: 'Tavily key', elevenlabs: 'ElevenLabs key', notion: 'Notion token', runway: 'Runway key', gemini: 'Gemini key', nasa_ads: 'NASA ADS token', twelvedata: 'Twelve Data key', alphavantage: 'Alpha Vantage key', github: 'GitHub token', hibp: 'Have I Been Pwned key' }

export type ActionKind = 'reset-permission' | 'disable-startup' | 'revoke-session' | 'revoke-device' | 'signout-others' | 'gitignore'
const ACTIONS = ['reset-permission', 'disable-startup', 'revoke-session', 'revoke-device', 'signout-others', 'gitignore'] as const
type TaskId = 'device' | 'startup' | 'extensions' | 'permissions' | 'feeds' | 'accounts' | 'emails' | 'folders' | 'mail' | 'rotation'
const TASKS: { id: TaskId; label: string }[] = [
  { id: 'device', label: 'Mac protections' }, { id: 'startup', label: 'Things that start by themselves' }, { id: 'extensions', label: 'Browser extensions' }, { id: 'permissions', label: 'App permissions' },
  { id: 'feeds', label: 'Breach and flaw lists' }, { id: 'accounts', label: 'Connected accounts' }, { id: 'emails', label: 'Email addresses' }, { id: 'folders', label: 'Code folders' }, { id: 'mail', label: 'Sign-in alerts' }, { id: 'rotation', label: 'Key ages' }
]
export interface SecurityDeps {
  db: Database.Database
  dataDir: string
  cipher: Cipher
  key: (name: SecretName) => string | null
  /** Names of stored keys and when each was saved. Never values. */
  keys: () => { name: SecretName; at: string }[]
  anomaly: Pick<AnomalyEngine, 'submit' | 'settle' | 'note' | 'list' | 'incidents' | 'incident' | 'networkView' | 'coverage' | 'auditLog'>
  sys: Pick<SysIntel, 'grants' | 'disableStartup'>
  account: { signedIn: () => boolean; email: () => string | null; device: () => string | null; details: () => Promise<AccountDetails>; revokeSession: (id: string) => Promise<void>; revokeDevice: (id: string) => Promise<void>; signOutOthers: () => Promise<number> }
  /** The mailbox already connected to JARVIS, if any. */
  mail: () => { kind: 'gmail' | 'mac'; search: (q: string, max: number) => Promise<{ messages: MailHeader[] }> } | null
  /** Services JARVIS may use, and what each is allowed to do. */
  grants: () => { name: string; can: string[]; manage: string | null }[]
  notify: (title: string, body: string, level: 'info' | 'warn' | 'error') => void
  changed: () => void
  trigger?: (data: Record<string, unknown>) => void
  open: (url: string) => void
  log: (m: string, e?: unknown) => void
  platform?: SecurityPlatform
  run?: typeof P.run
  fetch?: Src.Fetch
  bases?: Partial<Src.Bases>
}
const SETTINGS = z.object({ enabled: z.boolean(), daily: z.boolean(), dailyHour: z.number().int().min(0).max(23), weekly: z.boolean(), weekday: z.number().int().min(0).max(6), mailAlerts: z.boolean(), feeds: z.boolean(), fullAddress: z.boolean(), rotationDays: z.number().int().min(30).max(730), notify: z.object({ breach: z.boolean(), signin: z.boolean(), permission: z.boolean(), vulnerability: z.boolean(), secret: z.boolean() }) }).partial().strict()
type Row = Record<string, unknown>
const j = <T>(s: unknown): T => JSON.parse(String(s)) as T
const pl = (n: number, w: string) => `${n} ${n === 1 ? w : /(?:s|ch)$/.test(w) ? `${w}es` : w === 'key or password' ? 'keys or passwords' : `${w}s`}`
const E = (type: Entity['type'], id: string, label = id): Entity => ({ type, id, label })
const short = (p: string) => p.replace(homedir(), '~')
const dayOf = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
const iso = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const fmt = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const PENALTY: Record<Severity, number> = { info: 0, low: 3, medium: 10, high: 25, critical: 45 }

export interface Recommendation { id: string; severity: Severity; title: string; why: string; url?: string; section?: string; act?: { kind: ActionKind; target: string; label: string } }
export interface CaseStep { at: number; title: string; result: string }

export class SecurityCentre {
  private timer: NodeJS.Timeout | null = null
  private running: { step: string; done: number; total: number } | null = null
  private details: AccountDetails | null = null
  private kev: S.Kev[] = []
  private file: string
  private f: Src.Fetch
  private bases: Src.Bases
  private run: typeof P.run
  readonly platform: SecurityPlatform

  constructor(private d: SecurityDeps) {
    this.file = join(d.dataDir, 'security.json')
    this.f = d.fetch ?? ((...a) => fetch(...a))
    this.bases = { ...Src.BASES, ...d.bases }
    this.run = d.run ?? P.run
    this.platform = d.platform ?? currentPlatform()
  }
  private q = <T = Row>(sql: string, ...a: unknown[]) => this.d.db.prepare(sql).all(...a) as T[]
  private one = <T = Row>(sql: string, ...a: unknown[]) => this.d.db.prepare(sql).get(...a) as T | undefined
  private x = (sql: string, ...a: unknown[]) => this.d.db.prepare(sql).run(...a)
  private enc = (s: string): string | null => (this.d.cipher.isAvailable() ? this.d.cipher.encrypt(s).toString('base64') : null)
  private dec(s: unknown): string | null {
    try { return typeof s === 'string' ? this.d.cipher.decrypt(Buffer.from(s, 'base64')) : null } catch { return null }
  }

  // ======================================================== settings and schedule
  settings(): S.SecSettings {
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<S.SecSettings>
      return { ...S.SEC_DEFAULTS, ...s, notify: { ...S.SEC_DEFAULTS.notify, ...s.notify } }
    } catch {
      return S.SEC_DEFAULTS
    }
  }
  setSettings(p: Partial<S.SecSettings>, by = 'you'): S.SecSettings {
    const patch = SETTINGS.parse(p)
    const s = { ...this.settings(), ...patch }
    writeFileSync(this.file, JSON.stringify(s))
    this.d.anomaly.note(by, 'security settings', Object.keys(patch).join(', '), JSON.stringify(patch))
    this.d.changed()
    return s
  }
  start(): void {
    this.closing = false
    this.timer ??= setInterval(() => void this.tick().catch((e) => this.d.log('security tick failed', e)), 5 * MIN)
  }
  stop(): void {
    this.closing = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
  private last(task: string): number { return this.one<{ at: number }>('SELECT at FROM sec_runs WHERE task = ?', task)?.at ?? 0 }
  private ran(task: string, ok: boolean, note: string | null, t = Date.now()): void {
    this.x('INSERT INTO sec_runs (task, at, ok, note) VALUES (?,?,?,?) ON CONFLICT(task) DO UPDATE SET at = excluded.at, ok = excluded.ok, note = excluded.note', task, t, ok ? 1 : 0, note)
  }
  async tick(t = Date.now()): Promise<void> {
    const s = this.settings()
    if (!s.enabled || this.running) return
    const now = new Date(t)
    if (s.daily && now.getHours() >= s.dailyHour && dayOf(this.last('full')) < dayOf(t)) await this.check()
    else if (t - this.last('watch') >= 30 * MIN) {
      this.ran('watch', true, null, t)
      await this.task('accounts')
      if (s.mailAlerts) await this.task('mail')
    }
    this.agentPass()
    if (now.getHours() >= s.dailyHour) {
      if (s.weekly && now.getDay() === s.weekday && !this.one("SELECT 1 FROM sec_reports WHERE kind = 'weekly' AND period = ?", iso(t))) {
        const r = this.report('weekly', t)
        this.d.notify(r.title, r.body.split('\n')[0], 'info')
      }
    }
    this.x("DELETE FROM sec_events WHERE at < ?", t - 400 * DAY)
  }
  /** Every check, one after another. One that fails says why and the rest go on. */
  async check(only?: TaskId[]): Promise<{ ran: number; failed: number }> {
    if (this.running) return { ran: 0, failed: 0 }
    const list = TASKS.filter((x) => (!only || only.includes(x.id)) && (x.id !== 'mail' || this.settings().mailAlerts))
    let failed = 0
    try {
      for (const [i, x] of list.entries()) {
        if (this.closing) break
        this.running = { step: x.label, done: i, total: list.length }
        this.d.changed()
        if (!(await this.task(x.id))) failed++
      }
      if (!only) this.ran('full', failed === 0, failed ? `${pl(failed, 'check')} could not finish` : null)
    } finally {
      this.running = null
    }
    this.agentPass()
    this.saveScore()
    this.d.changed()
    return { ran: list.length, failed }
  }
  /** Set at shutdown so a long check stops at the next step. */
  closing = false
  private async task(id: TaskId): Promise<boolean> {
    try {
      const note = await ({ device: () => this.checkDevice(), startup: () => this.checkStartup(), extensions: () => this.checkExtensions(), permissions: () => this.checkPermissions(), feeds: () => this.checkFeeds(), accounts: () => this.checkAccounts(), emails: () => this.checkEmails(), folders: () => this.checkFolders(), mail: () => this.checkMail(), rotation: () => this.checkRotation() })[id]()
      this.ran(id, true, note)
      return true
    } catch (e) {
      this.ran(id, false, (e as Error).message.slice(0, 200))
      this.d.log(`security check ${id} failed: ${(e as Error).message}`)
      return false
    }
  }

  // ======================================================== shared recording
  /** Remembers a set of things. `first` is true on the very first look, which only learns. */
  private items(kind: string, xs: { key: string; label: string; detail: unknown; severity: Severity }[], t: number): { first: boolean; fresh: string[]; gone: string[] } {
    const have = new Map(this.q<{ key: string; gone_at: number | null }>('SELECT key, gone_at FROM sec_items WHERE kind = ?', kind).map((r) => [r.key, r.gone_at]))
    const first = !this.last(`first:${kind}`)
    const ids = new Set(xs.map((x) => x.key))
    const gone = [...have].filter(([k, g]) => g === null && !ids.has(k)).map(([k]) => k)
    this.d.db.transaction(() => {
      for (const x of xs) this.x('INSERT INTO sec_items (kind, key, label, detail, severity, first_seen, last_seen) VALUES (?,?,?,?,?,?,?) ON CONFLICT(kind, key) DO UPDATE SET label = excluded.label, detail = excluded.detail, severity = excluded.severity, last_seen = excluded.last_seen, gone_at = NULL', kind, x.key, x.label.slice(0, 200), JSON.stringify(x.detail), x.severity, t, t)
      for (const k of gone) this.x('UPDATE sec_items SET gone_at = ? WHERE kind = ? AND key = ?', t, kind, k)
      if (first) this.ran(`first:${kind}`, true, null, t)
    })()
    return { first, fresh: first ? [] : xs.filter((x) => !have.has(x.key) || have.get(x.key) !== null).map((x) => x.key), gone: first ? [] : gone }
  }
  private event(e: { key: string; at: number; source: string; kind: string; severity: Severity; basis: S.Standing; title: string; detail?: string; accountId?: number | null }): boolean {
    return this.x('INSERT OR IGNORE INTO sec_events (key, at, seen_at, source, kind, severity, basis, title, detail_enc, account_id) VALUES (?,?,?,?,?,?,?,?,?,?)', e.key, e.at, Date.now(), e.source, e.kind, e.severity, e.basis, e.title.slice(0, 300), e.detail ? this.enc(e.detail.slice(0, 1500)) : null, e.accountId ?? null).changes > 0
  }
  /** Hands findings to the threat engine and tells the user once, if that kind of alert is on. */
  private raise(kind: S.AlertKind, ds: Detection[]): void {
    if (!ds.length) return
    const on = this.settings().notify[kind]
    const fresh = this.d.anomaly.submit(ds, true)
    if (!fresh.length) return
    const mine = this.d.anomaly.list({ status: 'active', days: 3650, limit: 500 }).filter((a) => fresh.includes(a.id)).sort((a, b) => sevRank(b.severity) - sevRank(a.severity))
    for (const a of mine) this.d.trigger?.({ category: kind, severity: a.severity, title: a.title, detail: a.observed })
    const top = mine[0]
    if (on && top && sevRank(top.severity) >= 2) this.d.notify(mine.length > 1 ? `${mine.length} security findings` : S.standing(top) === 'suspected' ? 'Please check this' : 'Security finding', `${top.title}. ${top.observed}.${mine.length > 1 ? ' More in the Cybersecurity Centre.' : ''}`, sevRank(top.severity) >= 4 ? 'error' : 'warn')
  }
  private detection(o: Pick<Detection, 'key' | 'detector' | 'severity' | 'confidence' | 'title' | 'resource' | 'observed' | 'expected' | 'evidence' | 'explanations'> & Partial<Detection> & { next?: string[] }): Detection {
    const { next, ...r } = o
    return { category: 'account', method: 'rule', resourceType: 'account', value: null, beganAt: Date.now(), entities: [], actions: (next ?? ['Open the Cybersecurity Centre for the steps']).map((label, i) => ({ id: `step${i}`, label, permission: 'recommend' as const })), ...r }
  }

  // ======================================================== this Mac
  private async checkDevice(): Promise<string> {
    const t = Date.now()
    const f = await this.platform.device()
    this.items('check', f.checks.map((c) => ({ key: c.id, label: c.label, detail: c, severity: c.ok === false ? (c.weight >= 20 ? 'high' : 'medium') : 'info' })), t)
    this.x("DELETE FROM sec_items WHERE kind = 'check' AND gone_at IS NOT NULL")
    this.device('this', 'computer', f.name, { os: f.os, version: f.version }, t, 'trusted')
    return `${f.checks.filter((c) => c.ok).length} of ${f.checks.length} protections on`
  }
  private device(key: string, kind: string, name: string, detail: Record<string, unknown>, t: number, trust = 'new'): void {
    this.x('INSERT INTO sec_devices (key, kind, name, detail_enc, trust, first_seen, last_seen) VALUES (?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET name = excluded.name, detail_enc = excluded.detail_enc, last_seen = excluded.last_seen, gone_at = NULL', key, kind, name.slice(0, 200), this.enc(JSON.stringify(detail)), trust, t, t)
  }
  private async checkStartup(): Promise<string> {
    const t = Date.now()
    const xs = await this.platform.startup()
    const judged = xs.map((x) => ({ x, r: S.startupRisk(x, x.program ? suspiciousLocation(x.program) : null) }))
    const { first, fresh } = this.items('startup', judged.map(({ x, r }) => ({ key: x.key, label: x.label, detail: { ...x, ...r }, severity: r.severity })), t)
    for (const { x, r } of judged.filter((y) => fresh.includes(y.x.key))) this.event({ key: `startup:${x.key}:${t}`, at: t, source: 'This Mac', kind: 'startup', severity: r.severity, basis: 'fact', title: `New startup item: ${x.label}`, detail: x.program ?? x.args })
    // System Intelligence already reports ordinary startup items; only what it does not look at is raised here.
    this.raise('vulnerability', judged.filter(({ x, r }) => sevRank(r.severity) >= 3 || (x.kind === 'cron' && !first && fresh.includes(x.key))).map(({ x, r }) => this.detection({
      key: `persist:${x.key}`, category: 'security', detector: 'persistence', severity: r.severity === 'info' ? 'low' : r.severity, confidence: r.confidence, title: `Unusual startup item: ${x.label}`, resource: x.label, resourceType: x.path ? 'file' : 'event', observed: r.reasons.join('; '), expected: 'Signed programs in their usual place', beganAt: this.one<{ f: number }>("SELECT first_seen AS f FROM sec_items WHERE kind = 'startup' AND key = ?", x.key)?.f ?? t,
      evidence: [...r.reasons, x.program ? `Runs ${short(x.program)}.` : `Command: ${x.args.slice(0, 160)}`], explanations: ['A tool you installed on purpose', 'Something left behind by an old app', 'Software that wants to stay after a restart without being noticed'],
      actions: x.kind === 'launch' && x.editable && x.path ? [{ id: 'startup', label: `Stop ${x.label} from starting by itself`, permission: 'approval', type: 'disable-startup', target: x.path, undo: 'Restore it from System Intelligence → History.' }] : [{ id: 'look', label: 'Check what it is before removing it', permission: 'recommend' }],
      entities: [E('file', x.path ?? x.key, x.label), ...(x.program ? [E('app', basename(x.program))] : [])]
    })))
    return `${xs.length} found`
  }
  private async checkExtensions(): Promise<string> {
    const t = Date.now()
    const { list, browsers, blocked } = await this.platform.extensions()
    const judged = list.map((e) => ({ e, r: S.extensionRisk(e) }))
    const { fresh } = this.items('extension', judged.map(({ e, r }) => ({ key: `${e.browser}:${e.id}`, label: e.name, detail: { ...e, reasons: r.reasons }, severity: r.severity })), t)
    for (const { e, r } of judged.filter((x) => fresh.includes(`${x.e.browser}:${x.e.id}`))) this.event({ key: `ext:${e.browser}:${e.id}:${t}`, at: t, source: e.browser, kind: 'extension', severity: r.severity, basis: 'fact', title: `New browser extension: ${e.name}`, detail: r.reasons.join('; ') })
    this.raise('permission', judged.filter(({ e, r }) => fresh.includes(`${e.browser}:${e.id}`) && r.severity === 'medium').map(({ e, r }) => this.detection({
      key: `ext:${e.browser}:${e.id}`, category: 'security', detector: 'extension', severity: 'medium', confidence: 0.55, title: `New extension with wide access: ${e.name}`, resource: e.name, resourceType: 'app', observed: r.reasons.join('; '), expected: 'Not installed before', beganAt: t, evidence: [`Read from ${e.browser}’s own files.`, ...r.reasons], explanations: ['You installed it', 'Another program added it'], next: [`Remove it in ${e.browser} if you don’t use it`], entities: [E('app', e.browser), E('app', `ext:${e.id}`, e.name)]
    })))
    return `${list.length} in ${browsers.join(', ') || 'no browser'}${blocked.length ? `. macOS did not allow reading ${blocked.join(', ')}` : ''}`
  }
  private async checkPermissions(): Promise<string> {
    const t = Date.now()
    const g = this.d.sys.grants()
    if (g.restricted && !g.grants.length) return 'Hidden by macOS without Full Disk Access'
    const strong = /Screen|Accessibility|Input|Control|Full Disk/
    const { fresh, gone } = this.items('grant', g.grants.map((x) => ({ key: `${x.app}|${x.permission}`, label: x.app, detail: x, severity: strong.test(x.permission) ? 'low' as const : 'info' as const })), t)
    // Anomaly Detection raises new permissions; here they go into the history.
    for (const k of fresh) { const [app, p] = k.split('|'); this.event({ key: `grant:${k}:${t}`, at: t, source: 'This Mac', kind: 'permission', severity: strong.test(p) ? 'medium' : 'low', basis: 'fact', title: `${app} was given ${p}` }) }
    for (const k of gone) { const [app, p] = k.split('|'); this.event({ key: `grant-off:${k}:${t}`, at: t, source: 'This Mac', kind: 'permission', severity: 'info', basis: 'fact', title: `${app} no longer has ${p}` }) }
    return `${g.grants.length} permissions${g.restricted ? ' (part of the list is hidden without Full Disk Access)' : ''}`
  }

  // ======================================================== public lists: breaches, exploited flaws, Apple releases
  private async checkFeeds(): Promise<string> {
    if (!this.settings().feeds) return 'Off in Settings'
    const t = Date.now()
    const notes: string[] = []
    const errs: string[] = []
    const [bs, kev, rel] = await Promise.allSettled([Src.breachCatalogue(this.f, this.bases), Src.exploited(this.f, this.bases), this.platform.id === 'mac' ? Src.macReleases(this.f, this.bases) : Promise.resolve([])])
    if (bs.status === 'fulfilled' && bs.value.length) (this.saveBreaches(bs.value, t), notes.push(`${bs.value.length} breaches`))
    else errs.push('breaches')
    if (kev.status === 'fulfilled' && kev.value.length) ((this.kev = kev.value), notes.push(`${kev.value.length} exploited flaws`))
    else errs.push('exploited flaws')
    if (rel.status === 'fulfilled' && rel.value.length) this.judgeOs(rel.value, t)
    else if (this.platform.id === 'mac') errs.push('Apple releases')
    if (this.kev.length) {
      const old = S.outdatedApps(await this.platform.apps(), this.kev, iso(t - 180 * DAY))
      this.items('vuln', old.map(({ app, flaws }) => ({ key: app.name, label: app.name, detail: { app: { ...app, path: short(app.path) }, flaws: flaws.slice(0, 5).map((k) => ({ cve: k.cve, what: k.what, added: k.added })) }, severity: 'medium' })), t)
      this.raise('vulnerability', old.map(({ app, flaws }) => this.detection({
        key: `vuln:${app.name}`, category: 'security', detector: 'vuln-app', severity: flaws.some((f) => f.ransomware) ? 'high' : 'medium', confidence: 0.5, title: `${app.name} may need a security update`, resource: app.name, resourceType: 'app', observed: `This copy is from ${iso(app.updatedAt)}; ${pl(flaws.length, 'flaw')} used in real attacks ${flaws.length === 1 ? 'was' : 'were'} published after that`, expected: 'Updated since the flaw was published', beganAt: Date.parse(flaws[0].added),
        evidence: [...flaws.slice(0, 4).map((f) => `${f.cve}: ${f.name} (listed ${f.added}).`), 'Source: CISA’s list of flaws known to be used in attacks. It does not say which version is fixed, so this may already be safe.'], explanations: ['The app needs an update', 'The flaw does not affect the Mac version, or this copy already has the fix'], next: [`Open ${app.name} and check for updates`], entities: [E('app', app.name)]
      })))
      for (const r of this.q<{ key: string }>("SELECT key FROM sec_items WHERE kind = 'vuln' AND gone_at = ?", t)) this.d.anomaly.settle(`vuln:${r.key}`, 'The app was updated or removed.')
    }
    if (errs.length === (this.platform.id === 'mac' ? 3 : 2)) throw new Error('None of the public lists could be reached.')
    return `${notes.join(', ')}${errs.length ? `. Not reached: ${errs.join(', ')}` : ''}`
  }
  private judgeOs(rs: S.MacRelease[], t: number): void {
    const ver = (this.thisDevice()?.version as string | undefined) ?? ''
    if (!/^\d/.test(ver)) return
    const o = S.osState(ver, rs)
    const mine = rs.find((r) => r.version === ver)?.date ?? null
    const apple = o.state === 'behind' ? this.kev.filter((k) => /apple/i.test(k.vendor) && /mac ?os|multiple/i.test(k.product) && (!mine || k.added >= mine)).slice(0, 8) : []
    const known = mine ? apple : []
    this.items('os', [{ key: 'macos', label: 'macOS', detail: { ...o, flaws: known.map((k) => k.cve) }, severity: o.state === 'unsupported' ? 'high' : o.state === 'behind' ? 'medium' : 'info' }], t)
    if (o.state !== 'behind' && o.state !== 'unsupported') { if (o.state === 'current') for (const a of this.d.anomaly.list({ status: 'active', days: 3650, limit: 500 }).filter((a) => a.detector === 'os-update')) this.d.anomaly.settle(a.key, `macOS ${ver} is installed.`); return }
    this.raise('vulnerability', [this.detection({
      key: `os:${o.newest ?? 'old'}`, category: 'security', detector: 'os-update', severity: o.state === 'unsupported' || known.length ? 'high' : 'medium', confidence: 0.95, title: o.state === 'behind' ? `macOS ${o.newest} is available` : 'This macOS version no longer gets security fixes', resource: 'macOS', resourceType: 'event', observed: `This Mac has ${ver}`, expected: o.newest ?? `${o.latestOverall} or one of the two versions before it`, beganAt: o.releasedAt ? Date.parse(o.releasedAt) : t,
      evidence: [`Compared with Apple’s security releases page${o.releasedAt ? ` (${o.newest} came out ${o.releasedAt})` : ''}.`, ...(known.length ? [`${pl(known.length, 'Apple flaw')} used in real attacks listed since your version: ${known.map((k) => k.cve).join(', ')}.`] : [])], explanations: ['The update has not been installed yet'], next: ['System Settings → General → Software Update'], entities: [E('account', 'mac', 'This Mac')]
    })])
  }
  private saveBreaches(bs: S.Breach[], t: number): void {
    const first = !this.one('SELECT 1 FROM sec_breaches LIMIT 1')
    const have = new Set(this.q<{ name: string }>('SELECT name FROM sec_breaches').map((r) => r.name))
    const ins = this.d.db.prepare('INSERT INTO sec_breaches (name, title, domain, date, added, count, data, verified) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET title = excluded.title, domain = excluded.domain, date = excluded.date, count = excluded.count, data = excluded.data, verified = excluded.verified')
    this.d.db.transaction(() => { for (const b of bs) ins.run(b.name, b.title, b.domain, b.date, b.added, b.count, JSON.stringify(b.data), b.verified ? 1 : 0) })()
    if (first) return
    // A company you use was breached. That does not mean your account was in it, and the wording says so.
    const mine = new Map(this.q<{ provider: string; label: string }>('SELECT provider, label FROM sec_accounts').map((a) => [a.provider, a.label]))
    this.raise('breach', bs.filter((b) => !have.has(b.name)).flatMap((b) => {
      const p = S.PROVIDERS.find((x) => mine.has(x.id) && x.domains.includes(b.domain))
      return p ? [this.detection({ key: `company:${b.name}`, category: 'account', detector: 'company-breach', severity: 'medium', confidence: 0.4, title: `${b.title} had a data breach`, resource: p.name, observed: `${b.count.toLocaleString()} accounts, from ${b.date}. Not known whether yours is one of them`, expected: 'No breach', beganAt: t, evidence: [`Listed by Have I Been Pwned${b.verified ? '' : ' as unverified'}.`, `What leaked: ${b.data.slice(0, 8).join(', ')}.`], explanations: ['Your account may be included', 'Your account may not be affected'], next: [`Change your ${p.name} password if it was made before ${b.date}`], entities: [E('account', `svc:${p.id}`, p.name)] })] : []
    }))
  }

  // ======================================================== accounts
  private upsertAccount(provider: string, label: string, ident: string | null, hint: string | null, source: string, facts: unknown, t: number): number {
    const old = this.one<{ id: number }>('SELECT id FROM sec_accounts WHERE provider = ? AND ident_hint IS ?', provider, hint)
    if (old) { this.x('UPDATE sec_accounts SET label = ?, source = ?, facts = ?, read_at = ? WHERE id = ?', label, source, JSON.stringify(facts), t, old.id); return old.id }
    return Number(this.x('INSERT INTO sec_accounts (provider, label, ident_enc, ident_hint, source, facts, created_at, read_at) VALUES (?,?,?,?,?,?,?,?)', provider, label, ident ? this.enc(ident) : null, hint, source, JSON.stringify(facts), t, t).lastInsertRowid)
  }
  private setCheck(id: number, c: S.CheckId, ok: boolean | null, basis: S.Basis, t: number): void {
    if (ok === null) this.x('DELETE FROM sec_checks WHERE account_id = ? AND chk = ?', id, c)
    else this.x('INSERT INTO sec_checks (account_id, chk, ok, basis, at) VALUES (?,?,?,?,?) ON CONFLICT(account_id, chk) DO UPDATE SET ok = excluded.ok, basis = excluded.basis, at = excluded.at', id, c, ok ? 1 : 0, basis, t)
  }
  addAccount(o: { provider: string; name?: string; ident?: string }): number {
    const v = z.object({ provider: z.string().max(40), name: z.string().trim().max(60).optional(), ident: z.string().trim().max(200).optional() }).parse(o)
    const p = S.provider(v.provider)
    if (!p && !v.name) throw new Error('Give the account a name.')
    if (v.provider === 'jarvis') throw new Error('Your JARVIS account is added by itself when you sign in.')
    const hint = v.ident ? (v.ident.includes('@') ? S.maskEmail(v.ident) : `${v.ident.slice(0, 2)}••••`) : ''
    const id = this.upsertAccount(p ? p.id : `other:${v.name!.toLowerCase().slice(0, 40)}`, p ? p.name : v.name!, v.ident ?? null, hint, 'you', {}, Date.now())
    this.d.anomaly.note('you', 'added account to watch', p?.name ?? v.name!, 'saved')
    this.d.changed()
    return id
  }
  removeAccount(id: number): void {
    const a = this.one<{ label: string }>('SELECT label FROM sec_accounts WHERE id = ?', id)
    this.x('DELETE FROM sec_accounts WHERE id = ?', id)
    if (a) this.d.anomaly.note('you', 'removed account from watch list', a.label, 'JARVIS forgot it; the account itself was not touched')
    this.d.changed()
  }
  answer(id: number, c: S.CheckId, ok: boolean | null): void {
    const r = this.one<{ basis: string }>('SELECT basis FROM sec_checks WHERE account_id = ? AND chk = ?', id, c)
    if (r?.basis === 'verified') throw new Error('JARVIS read this from the service itself, so it can’t be changed by hand.')
    this.setCheck(id, c, ok, 'you', Date.now())
    this.saveScore()
    this.d.changed()
  }
  accounts() {
    const t = Date.now()
    const all = this.q<{ account_id: number; chk: S.CheckId; ok: number; basis: S.Basis; at: number }>('SELECT * FROM sec_checks')
    return this.q('SELECT * FROM sec_accounts ORDER BY source = \'you\', label').map((a) => {
      const p = S.provider(a.provider as string)
      const checks: S.Check[] = S.CHECKS.map((check) => { const c = all.find((x) => x.account_id === a.id && x.chk === check); return { check, ok: c ? !!c.ok : null, basis: c?.basis ?? 'unknown', at: c?.at ?? null, stale: !!c && c.basis === 'you' && t - c.at > (p?.recheckDays ?? 180) * DAY } })
      return { id: a.id as number, provider: a.provider as string, label: a.label as string, hint: (a.ident_hint as string) || null, source: a.source as string, readAt: a.source === 'you' ? null : (a.read_at as number | null), links: p?.links ?? {}, api: p?.api ?? 'JARVIS has no connection to this service. Check its own security page and tick the items here.', facts: j<Record<string, unknown>>(a.facts), checks, ...S.accountScore(checks) }
    })
  }
  private async checkAccounts(): Promise<string> {
    const t = Date.now()
    const notes: string[] = []
    const errs: string[] = []
    if (this.d.account.signedIn()) {
      try { (await this.readJarvis(t), notes.push('JARVIS account')) } catch (e) { errs.push(`JARVIS account: ${(e as Error).message}`) }
    } else this.x("DELETE FROM sec_accounts WHERE provider = 'jarvis'")
    const token = this.d.key('github')
    if (token) {
      // GitHub allows plenty of requests, but the full read is only needed a few times a day.
      if (t - this.last('github') > 6 * 3600_000) try { (await this.readGithub(token, t), this.ran('github', true, null), notes.push('GitHub')) } catch (e) { (this.ran('github', false, (e as Error).message, t - 5.5 * 3600_000), errs.push(`GitHub: ${(e as Error).message}`)) }
    } else this.x("UPDATE sec_accounts SET source = 'you' WHERE provider = 'github' AND source = 'connected'")
    if (errs.length) throw new Error(errs.join(' '))
    return notes.length ? `Read ${notes.join(' and ')}` : 'No account that JARVIS can read is connected'
  }
  private async readJarvis(t: number): Promise<void> {
    const d = (this.details = await this.d.account.details())
    const email = this.d.account.email() ?? d.email
    const id = this.upsertAccount('jarvis', 'JARVIS account', email, email ? S.maskEmail(email) : '', 'connected', { sessions: d.sessions.length, devices: d.devices.length }, t)
    const first = !this.last('first:session')
    const mine = this.d.account.device()
    const seen: string[] = []
    const add = (key: string, kind: string, name: string, detail: Record<string, unknown>, own: boolean) => {
      const old = this.one<{ trust: string }>('SELECT trust FROM sec_devices WHERE key = ?', key)
      this.device(key, kind, name, detail, t, own ? 'trusted' : 'new')
      seen.push(key)
      if (old || first || own) return
      const ip = detail.ip ? S.maskIp(String(detail.ip)) : null
      this.event({ key: `device:${key}`, at: t, source: 'JARVIS account', kind: 'device', severity: 'medium', basis: 'fact', title: `New ${kind === 'session' ? 'sign-in' : 'device'}: ${name}`, detail: ip ? `From ${ip}` : '', accountId: id })
      this.raise('signin', [this.detection({ key: `device:${key}`, detector: 'unknown-device', severity: 'medium', confidence: 0.45, title: `New ${kind === 'session' ? 'sign-in' : 'device'} on your JARVIS account: ${name}`, resource: 'JARVIS account', observed: `${name}${ip ? `, address ${ip}` : ''}`, expected: 'The devices seen before', beganAt: t, evidence: ['Read from the JARVIS server’s own list.'], explanations: ['You signed in on another device or browser', 'Someone else has your password'], next: ['If this wasn’t you, sign it out under Devices and change your password'], entities: [E('account', 'svc:jarvis', 'JARVIS account'), E('event', key, name)] })])
    }
    for (const x of d.devices) add(`jd:${x.id}`, 'device', x.name, { platform: x.platform, lastSeen: x.lastSeenAt, id: x.id }, x.name === mine)
    // One browser makes a new session at every sign-in, so what matters is a new kind of device or network.
    for (const s of d.sessions) {
      const name = agentName(s.userAgent)
      const net = (s.ip ?? '').includes(':') ? s.ip!.split(':').slice(0, 3).join(':') : (s.ip ?? '').split('.').slice(0, 2).join('.')
      add(`js:${createHash('sha256').update(`${name}|${net}`).digest('hex').slice(0, 24)}`, 'session', name, { ip: s.ip, id: s.id, at: s.refreshedAt ?? s.createdAt, current: s.id === d.sessionId }, s.id === d.sessionId)
    }
    for (const r of this.q<{ key: string }>("SELECT key FROM sec_devices WHERE gone_at IS NULL AND (key LIKE 'jd:%' OR key LIKE 'js:%')")) if (!seen.includes(r.key)) { this.x('UPDATE sec_devices SET gone_at = ? WHERE key = ?', t, r.key); this.d.anomaly.settle(`device:${r.key}`, 'It is no longer signed in.') }
    if (first) this.ran('first:session', true, null, t)
  }
  private async readGithub(token: string, t: number): Promise<void> {
    const g = await Src.githubFacts(this.f, this.bases, token, S.maskEmail)
    const over = g.scopes ? Src.tooMuch(g.scopes) : []
    this.x("DELETE FROM sec_accounts WHERE provider = 'github' AND ident_hint = '' AND source = 'you'")
    const id = this.upsertAccount('github', 'GitHub', g.login, `${g.login.slice(0, 2)}••••`, 'connected', { keys: g.keys, emails: g.emails?.map(({ raw: _r, ...e }) => e) ?? null, repos: g.repos, scopes: g.scopes, over, missing: g.missing }, t)
    if (g.mfa !== null) this.setCheck(id, 'mfa', g.mfa, 'verified', t)
    if (g.emails) this.setCheck(id, 'recovery', g.emails.filter((e) => e.verified && !/users\.noreply/.test(e.raw)).length > 1, 'verified', t)
    if (g.keys) {
      const { fresh } = this.items('sshkey', g.keys.map((k) => ({ key: k.id, label: k.title, detail: k, severity: 'info' })), t)
      this.raise('signin', g.keys.filter((k) => fresh.includes(k.id)).map((k) => this.detection({ key: `ghkey:${k.id}`, detector: 'signin-alert', severity: 'high', confidence: 0.5, title: `A new SSH key was added to GitHub: ${k.title}`, resource: 'GitHub', observed: `Added ${k.createdAt?.slice(0, 10) ?? 'recently'}`, expected: 'The keys that were there before', beganAt: t, evidence: ['Read from GitHub.'], explanations: ['You added it', 'Someone with access to your account added it'], next: ['If you did not add it, delete it on GitHub → Settings → SSH and GPG keys'], entities: [E('account', 'svc:github', 'GitHub')] })))
    }
    const keep = new Set(g.alerts.map((a) => a.key))
    if (!g.missing.some((m) => m.startsWith('Code alerts') || m.startsWith('Your repo'))) for (const e of this.q<{ id: number; key: string }>("SELECT id, key FROM sec_exposures WHERE kind = 'github' AND status = 'open'")) if (!keep.has(e.key)) this.fixed(e.id, e.key, 'GitHub closed the alert.')
    const news = g.alerts.filter((a) => this.expose({ key: a.key, kind: a.kind === 'secret' ? 'github' : 'flaw', title: a.title, detail: { repo: a.repo, url: a.url, at: a.at }, severity: a.severity }, t))
    this.raise('secret', news.filter((a) => a.kind === 'secret').slice(0, 10).map((a) => this.detection({ key: a.key, category: 'security', detector: 'github-alert', severity: a.severity, confidence: 0.9, title: `GitHub found ${a.title}`, resource: a.repo, resourceType: 'file', observed: 'The key is visible in the repository', expected: 'No keys in code', beganAt: t, evidence: ['Reported by GitHub secret scanning. JARVIS did not receive the key itself.'], explanations: ['A real key was saved in code', 'A test value that looks like a key'], next: ['Create a new key and switch the old one off'], entities: [E('file', `repo:${a.repo}`, a.repo), E('account', 'svc:github', 'GitHub')] })))
    const flaws = news.filter((a) => a.kind === 'dependency' && sevRank(a.severity) >= 3)
    if (flaws.length) this.raise('vulnerability', [this.detection({ key: `ghflaw:${iso(t)}`, category: 'security', detector: 'github-alert', severity: flaws.some((f) => f.severity === 'critical') ? 'high' : 'medium', confidence: 0.85, title: `${pl(flaws.length, 'serious flaw')} in packages your code uses`, resource: 'GitHub', observed: flaws.slice(0, 3).map((f) => f.title).join('; '), expected: 'Up-to-date packages', beganAt: t, evidence: ['Reported by GitHub Dependabot.'], explanations: ['The packages need an update'], next: ['Update the packages in that project'], entities: [E('account', 'svc:github', 'GitHub')] })])
  }

  // ======================================================== exposed credentials
  /** True when this is new (or came back after being fixed). */
  private expose(o: { key: string; kind: string; title: string; detail: unknown; severity: Severity; emailId?: number; folderId?: number }, t: number): boolean {
    const old = this.one<{ id: number; status: string }>('SELECT id, status FROM sec_exposures WHERE key = ?', o.key)
    if (old) { this.x("UPDATE sec_exposures SET last_seen = ?, title = ?, detail = ?, severity = ?, status = CASE WHEN status = 'gone' THEN 'open' ELSE status END, fixed_at = CASE WHEN status = 'gone' THEN NULL ELSE fixed_at END WHERE id = ?", t, o.title, JSON.stringify(o.detail), o.severity, old.id); return old.status === 'gone' }
    this.x('INSERT INTO sec_exposures (key, kind, title, detail, severity, email_id, folder_id, first_seen, last_seen) VALUES (?,?,?,?,?,?,?,?,?)', o.key, o.kind, o.title.slice(0, 300), JSON.stringify(o.detail), o.severity, o.emailId ?? null, o.folderId ?? null, t, t)
    return true
  }
  private fixed(id: number, key: string, note: string): void {
    this.x("UPDATE sec_exposures SET status = 'gone', fixed_at = ? WHERE id = ?", Date.now(), id)
    this.d.anomaly.settle(key, note)
  }
  /** Your decision about one exposure. */
  decide(id: number, status: 'open' | 'fixed' | 'ignored'): void {
    const e = this.one<{ key: string; title: string; kind: string; folder_id: number | null }>('SELECT key, title, kind, folder_id FROM sec_exposures WHERE id = ?', id)
    if (!e) throw new Error('That finding no longer exists.')
    this.x('UPDATE sec_exposures SET status = ?, fixed_at = ? WHERE id = ?', status, status === 'open' ? null : Date.now(), id)
    if (status !== 'open') {
      this.d.anomaly.settle(e.key, status === 'fixed' ? 'You marked it fixed.' : 'You chose to ignore it.')
      if (e.kind === 'secret' && !this.one("SELECT 1 FROM sec_exposures WHERE folder_id = ? AND kind = 'secret' AND status = 'open' AND severity IN ('medium','high','critical')", e.folder_id)) this.d.anomaly.settle(`folder-secrets:${e.folder_id}`, 'Every exposed key in this folder was dealt with.')
    }
    this.d.anomaly.note('you', `marked ${status}`, e.title, 'saved')
    this.saveScore()
    this.d.changed()
  }
  addEmail(email: string): number {
    const e = z.string().trim().toLowerCase().email().max(200).parse(email)
    const enc = this.enc(e)
    if (!enc) throw new Error('The Mac’s Keychain is not available, so JARVIS will not save the address.')
    const h = createHash('sha256').update(this.salt()).update(e).digest('hex')
    this.x('INSERT OR IGNORE INTO sec_emails (email_enc, hint, hash, added_at) VALUES (?,?,?,?)', enc, S.maskEmail(e), h, Date.now())
    this.d.anomaly.note('you', 'watching an address for breaches', S.maskEmail(e), 'saved, encrypted')
    this.d.changed()
    return this.one<{ id: number }>('SELECT id FROM sec_emails WHERE hash = ?', h)!.id
  }
  removeEmail(id: number): void {
    this.x('DELETE FROM sec_emails WHERE id = ?', id)
    this.d.changed()
  }
  private async checkEmails(): Promise<string> {
    const xs = this.q<{ id: number; email_enc: string; hint: string }>('SELECT id, email_enc, hint FROM sec_emails')
    if (!xs.length) return 'No address added'
    const key = this.d.key('hibp')
    if (!key) return 'Needs a Have I Been Pwned key to look up addresses'
    const all = new Map(this.q('SELECT * FROM sec_breaches').map((b) => [b.name as string, { ...b, data: j<string[]>(b.data) } as unknown as S.Breach]))
    let n = 0
    for (const [i, m] of xs.entries()) {
      const t = Date.now()
      const e = this.dec(m.email_enc)
      if (!e) { this.x('UPDATE sec_emails SET note = ? WHERE id = ?', 'The saved address can’t be unlocked. Add it again.', m.id); continue }
      if (i) await new Promise((r) => setTimeout(r, this.d.fetch ? 0 : 6500)) // the smallest plan allows 10 a minute
      let names: string[]
      try {
        names = await Src.breachesOf(this.f, this.bases, key, e, this.settings().fullAddress)
      } catch (err) {
        this.x('UPDATE sec_emails SET note = ? WHERE id = ?', (err as Error).message, m.id)
        throw err
      }
      const first = !this.one<{ c: number | null }>('SELECT checked_at AS c FROM sec_emails WHERE id = ?', m.id)?.c
      const fresh = names.map((name) => all.get(name) ?? { name, title: name, domain: '', date: '', added: '', count: 0, data: [], verified: true }).filter((b) => this.expose({ key: `breach:${m.id}:${b.name}`, kind: 'breach', title: `${b.title} leaked details of ${m.hint}`, detail: { service: b.title, domain: b.domain, date: b.date, data: b.data, verified: b.verified }, severity: S.breachSeverity(b), emailId: m.id }, t))
      n += names.length
      this.x('UPDATE sec_emails SET checked_at = ?, note = NULL WHERE id = ?', t, m.id)
      // The first look usually finds years of old leaks: one message for all of them, not one each.
      if (first && fresh.length) this.raise('breach', [this.detection({ key: `breaches:${m.id}`, detector: 'breach', severity: fresh.some((b) => S.breachSeverity(b) === 'high') ? 'high' : 'medium', confidence: 0.9, title: `${m.hint} is in ${pl(fresh.length, 'known data breach')}`, resource: m.hint, observed: fresh.slice(0, 5).map((b) => `${b.title}${b.date ? ` (${b.date.slice(0, 4)})` : ''}`).join(', '), expected: 'Not in any known breach', beganAt: t, evidence: ['From Have I Been Pwned.'], explanations: ['These companies lost their customers’ data. Your own devices were not involved'], next: ['Change the passwords used at those services, and anywhere else you used the same one'], entities: [E('account', `mail:${m.id}`, m.hint)] })])
      else this.raise('breach', fresh.map((b) => { const p = S.PROVIDERS.find((x) => x.domains.includes(b.domain)); return this.detection({ key: `breach:${m.id}:${b.name}`, detector: 'breach', severity: S.breachSeverity(b), confidence: b.verified ? 0.9 : 0.6, title: `New breach: ${b.title} leaked details of ${m.hint}`, resource: b.title, observed: `Leaked: ${b.data.slice(0, 6).join(', ') || 'not stated'}`, expected: 'Not in this breach', beganAt: t, evidence: [`From Have I Been Pwned${b.verified ? '' : ', marked unverified'}.`], explanations: ['The company lost its customers’ data'], next: [`Change your ${b.title} password`], entities: [E('account', `mail:${m.id}`, m.hint), ...(p ? [E('account', `svc:${p.id}`, p.name)] : [])] }) }))
    }
    return `${pl(xs.length, 'address')} checked, ${n} ${n === 1 ? 'breach' : 'breaches'}`
  }
  /** Counts how often a password appears in leaks. It is not saved, logged or passed on. */
  async checkPassword(p: string): Promise<{ leaks: number | null; advice: S.PasswordAdvice; error: string | null }> {
    const v = z.string().min(1).max(256).parse(p)
    const advice = S.passwordAdvice(v)
    try {
      const leaks = await Src.passwordLeaks(this.f, this.bases, v)
      return { leaks, advice: leaks ? { ...advice, score: 0, label: 'Leaked' } : advice, error: null }
    } catch (e) {
      return { leaks: null, advice, error: (e as Error).message }
    }
  }
  private salt(): Buffer {
    const p = join(this.d.dataDir, 'security.salt')
    if (existsSync(p)) {
      const raw = readFileSync(p, 'utf8')
      const v = raw.startsWith('k:') ? this.dec(raw.slice(2)) : raw.slice(2)
      if (v) return Buffer.from(v, 'hex')
    }
    const s = randomBytes(32).toString('hex')
    const e = this.enc(s)
    writeFileSync(p, e ? `k:${e}` : `p:${s}`)
    chmodSync(p, 0o600)
    return Buffer.from(s, 'hex')
  }
  folders() {
    return this.q('SELECT * FROM sec_folders ORDER BY path').map((f) => ({ id: f.id as number, path: f.path as string, scannedAt: f.scanned_at as number | null, files: f.files as number | null, skipped: f.skipped as number | null, note: f.note as string | null, open: this.one<{ n: number }>("SELECT COUNT(*) AS n FROM sec_exposures WHERE folder_id = ? AND status = 'open'", f.id)!.n }))
  }
  addFolder(path: string): number {
    if (path === '/' || path === homedir() || /^\/(?:System|Library|private|usr|bin|sbin|etc|var|Users)$/.test(path)) throw new Error('Choose a project folder, not the whole disk or home folder.')
    path = realpathSync(path) // one spelling, so places inside it read well
    this.x('INSERT OR IGNORE INTO sec_folders (path, added_at) VALUES (?,?)', path, Date.now())
    this.d.anomaly.note('you', 'allowed key scan', short(path), 'folder added')
    this.d.changed()
    return this.one<{ id: number }>('SELECT id FROM sec_folders WHERE path = ?', path)!.id
  }
  removeFolder(id: number): void {
    for (const e of this.q<{ key: string }>("SELECT key FROM sec_exposures WHERE folder_id = ? AND status = 'open'", id)) this.d.anomaly.settle(e.key, 'You stopped checking this folder.')
    this.d.anomaly.settle(`folder-secrets:${id}`, 'You stopped checking this folder.')
    this.x('DELETE FROM sec_exposures WHERE folder_id = ?', id)
    this.x('DELETE FROM sec_folders WHERE id = ?', id)
    this.d.changed()
  }
  private async checkFolders(): Promise<string> {
    const xs = this.q<{ id: number; path: string }>('SELECT id, path FROM sec_folders')
    if (!xs.length) return 'No folder chosen'
    let n = 0
    for (const f of xs) {
      if (!existsSync(f.path)) { this.x('UPDATE sec_folders SET note = ? WHERE id = ?', 'The folder can’t be found.', f.id); continue }
      const t = Date.now()
      const r = await scanSecrets(f.path, this.salt(), this.run, () => this.closing)
      const fresh = r.found.filter((s) => this.expose({ key: `f${f.id}:${s.key}`, kind: 'secret', title: `${s.label} in ${relative(f.path, s.file) || basename(s.file)}`, detail: { label: s.label, file: s.file, line: s.line, hint: s.hint, why: s.why, tracked: s.tracked, rotate: S.SECRET_RULES.find((x) => x.id === s.rule)?.rotate }, severity: s.severity, folderId: f.id }, t))
      // Only a complete scan can say that something is gone.
      if (r.complete) for (const e of this.q<{ id: number; key: string }>("SELECT id, key FROM sec_exposures WHERE folder_id = ? AND status = 'open' AND last_seen < ?", f.id, t)) this.fixed(e.id, e.key, 'The key is no longer in the file.')
      this.x('UPDATE sec_folders SET scanned_at = ?, files = ?, skipped = ?, note = ? WHERE id = ?', t, r.files, r.skipped, r.complete ? null : `Stopped after ${FILE_LIMIT.toLocaleString()} files. Choose a smaller folder.`, f.id)
      const bad = fresh.filter((s) => sevRank(s.severity) >= 2)
      const left = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM sec_exposures WHERE folder_id = ? AND status = 'open' AND severity IN ('medium','high','critical')", f.id)!.n
      if (!left) this.d.anomaly.settle(`folder-secrets:${f.id}`, 'No exposed key is left in this folder.')
      // One finding per folder, with every place listed, rather than an alarm for each key.
      if (bad.length) this.raise('secret', [this.detection({ key: `folder-secrets:${f.id}`, category: 'file', detector: 'secret', severity: bad.some((s) => s.severity === 'high') ? 'high' : 'medium', confidence: 0.75, title: `${pl(bad.length, 'key')} left in code in ${basename(f.path)}`, resource: basename(f.path), resourceType: 'file', observed: bad.slice(0, 4).map((s) => `${s.label} in ${relative(f.path, s.file)}, line ${s.line}`).join('; '), expected: 'Keys kept outside the code', beganAt: t, evidence: [...new Set(bad.map((s) => s.why)), 'Recognised by its shape. JARVIS did not try the key and does not keep it.'], explanations: ['A real key was saved in code', 'A test value that looks like a key'], next: ['Make a new key at the service and switch the old one off'], entities: [E('file', f.path, basename(f.path))] })])
      n += r.found.length
    }
    return `${pl(xs.length, 'folder')}, ${pl(n, 'possible key')}`
  }
  private async checkMail(): Promise<string> {
    const m = this.d.mail()
    if (!m) throw new Error('No mailbox is connected to JARVIS.')
    const since = this.last('mail-read')
    const t = Date.now()
    const days = since ? Math.min(30, Math.ceil((t - since) / DAY) + 1) : 30
    const { messages } = await m.search(m.kind === 'gmail' ? S.gmailQuery(days) : `newer_than:${days}d`, m.kind === 'gmail' ? 50 : 400)
    const acc = new Map(this.q<{ id: number; provider: string }>('SELECT id, provider FROM sec_accounts').map((a) => [a.provider, a.id]))
    const ds: Detection[] = []
    let n = 0
    for (const h of messages) {
      const a = S.mailAlert(h)
      if (!a) continue
      n++
      const at = Date.parse(h.date) || t
      const p = S.provider(a.provider)!
      const isNew = this.event({ key: `mail:${createHash('sha256').update(h.id).digest('hex').slice(0, 24)}`, at, source: 'Email', kind: a.kind, severity: a.severity, basis: 'suspected', title: a.title, detail: `From ${h.fromEmail}. Subject: ${h.subject}`, accountId: acc.get(a.provider) ?? null })
      // Old alerts belong in the history. Only recent ones need a decision.
      if (isNew && t - at < 3 * DAY) ds.push(this.detection({ key: `mail:${a.provider}:${a.kind}:${iso(at)}`, detector: a.kind === 'lookalike' ? 'lookalike' : 'signin-alert', severity: a.severity, confidence: a.confidence, title: a.title, resource: p.name, observed: a.kind === 'lookalike' ? `Sent from ${h.fromEmail.split('@').pop()}, which ${p.name} does not use` : `An alert email arrived ${fmt(at)}`, expected: a.kind === 'lookalike' ? `Mail from ${p.senders[0] ?? 'the company'}` : 'No security alerts', beganAt: at, evidence: ['Based on the sender and subject only. The email was not opened, and a sender can be forged.', a.why], explanations: a.kind === 'lookalike' ? ['A scam', 'A company that sends mail for them'] : ['This was you', 'Someone else got in or tried to'], next: [`Go to ${p.name} yourself to check. Don’t use the link in the email`], entities: [E('account', `svc:${p.id}`, p.name)] }))
    }
    this.ran('mail-read', true, null, t)
    this.raise('signin', [...new Map(ds.map((d) => [d.key, d])).values()])
    return `${pl(n, 'security email')} in ${days} days`
  }
  rotation() {
    const days = this.settings().rotationDays
    const auto = this.d.keys().filter((k) => KEY_NAMES[k.name]).map((k) => ({ id: null as number | null, label: KEY_NAMES[k.name]!, source: 'Saved in JARVIS', changedAt: Date.parse(k.at), everyDays: days }))
    const own = this.q('SELECT * FROM sec_rotation').map((r) => ({ id: r.id as number | null, label: r.label as string, source: 'Added by you', changedAt: r.changed_at as number, everyDays: r.every_days as number }))
    return [...auto, ...own].map((r) => ({ ...r, dueAt: r.changedAt + r.everyDays * DAY, due: r.changedAt + r.everyDays * DAY < Date.now() })).sort((a, b) => a.dueAt - b.dueAt)
  }
  saveRotation(o: { label: string; changedAt?: number; everyDays: number }): void {
    const v = z.object({ label: z.string().trim().min(1).max(80), changedAt: z.number().int().positive().optional(), everyDays: z.number().int().min(7).max(730) }).parse(o)
    // A label is a name. Refuse anything that is itself a key.
    if (S.scanText(v.label).length || (v.label.length > 24 && !/\s/.test(v.label) && S.entropy(v.label) > 3.8)) throw new Error('That looks like the key itself. Give it a name instead, such as “Netflix password”.')
    this.x('INSERT INTO sec_rotation (label, changed_at, every_days) VALUES (?,?,?) ON CONFLICT(label) DO UPDATE SET changed_at = excluded.changed_at, every_days = excluded.every_days, reminded_at = NULL', v.label, Math.min(v.changedAt ?? Date.now(), Date.now()), v.everyDays)
    this.d.changed()
  }
  removeRotation(id: number): void { (this.x('DELETE FROM sec_rotation WHERE id = ?', id), this.d.changed()) }
  private async checkRotation(): Promise<string> {
    const due = this.rotation().filter((r) => r.due)
    const t = Date.now()
    if (due.length && t - this.last('rotation-told') > 14 * DAY) {
      this.ran('rotation-told', true, null, t)
      this.d.notify('Time to change a key or password', `${due.slice(0, 3).map((d) => d.label).join(', ')}${due.length > 3 ? ` and ${due.length - 3} more` : ''}.`, 'info')
    }
    return `${due.length} due`
  }

  // ======================================================== score and recommendations
  private thisDevice(): Record<string, unknown> | null {
    const r = this.one<{ detail_enc: string | null }>("SELECT detail_enc FROM sec_devices WHERE key = 'this'")
    const s = this.dec(r?.detail_enc)
    return s ? j(s) : null
  }
  private list(kind: string) {
    return this.q('SELECT * FROM sec_items WHERE kind = ? AND gone_at IS NULL ORDER BY label COLLATE NOCASE', kind).map((r) => ({ key: r.key as string, label: r.label as string, severity: r.severity as Severity, ok: !!r.ok, firstSeen: r.first_seen as number, detail: j<any>(r.detail) })) // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  /** Security findings that are still open. The kind of doubt travels with each one. */
  threats(): (Anomaly & { standing: S.Standing })[] {
    return this.d.anomaly.list({ status: 'active', days: 3650, limit: 500 }).filter((a) => SEC_CATS.has(a.category)).map((a) => ({ ...a, standing: S.standing(a) })).sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || b.detectedAt - a.detectedAt)
  }
  private deviceChecks(): S.DeviceCheck[] {
    const cs = this.list('check').map((c) => c.detail as S.DeviceCheck)
    const os = this.list('os')[0]?.detail as (S.OsState & { flaws: string[] }) | undefined
    if (cs.length && this.platform.id === 'mac') cs.push({ id: 'osversion', label: 'Latest macOS fixes', ok: !os || os.state === 'unknown' ? null : os.state === 'current', weight: 20, detail: !os || os.state === 'unknown' ? 'Not compared with Apple’s list yet.' : os.state === 'current' ? `${os.installed} is the newest for this version.` : os.state === 'behind' ? `This Mac has ${os.installed}. Apple’s newest is ${os.newest}${os.releasedAt ? `, from ${os.releasedAt}` : ''}.` : `${os.installed} no longer gets fixes.`, fix: 'System Settings → General → Software Update.', pane: 'x-apple.systempreferences:com.apple.Software-Update-Settings.extension' })
    return cs
  }
  posture(): S.Posture {
    const checks = this.deviceChecks()
    const dev = S.deviceScore(checks)
    const threats = this.threats()
    const cov = this.d.anomaly.coverage()
    const see = (ids: string[]) => { const xs = cov.filter((c) => ids.includes(c.id)); return xs.length ? xs.filter((c) => c.state === 'on').length / xs.length : 0 }
    const minus = (xs: { severity: Severity }[]) => Math.max(0, 100 - xs.reduce((a, x) => a + PENALTY[x.severity], 0))
    const acc = this.accounts()
    const known = acc.filter((a) => a.score !== null)
    const exp = this.q<{ severity: Severity }>("SELECT severity FROM sec_exposures WHERE status = 'open' AND severity <> 'info'")
    const emails = this.one<{ n: number; c: number }>('SELECT COUNT(*) AS n, COUNT(checked_at) AS c FROM sec_emails')!
    const scanned = this.one<{ n: number }>('SELECT COUNT(*) AS n FROM sec_folders WHERE scanned_at IS NOT NULL')!.n
    const credSeen = (emails.c ? 0.5 : 0) + (scanned ? 0.5 : 0)
    const ext = this.list('extension').filter((e) => !e.ok)
    const grants = this.d.sys.grants()
    const extRun = this.one<{ note: string | null }>("SELECT note FROM sec_runs WHERE task = 'extensions' AND ok = 1")
    const permSeen = (extRun ? (/did not allow/.test(extRun.note ?? '') ? 0.2 : 0.5) : 0) + (grants.restricted || !this.last('permissions') ? 0 : 0.5)
    const old = this.list('vuln').length
    const net = threats.filter((t) => t.category === 'network')
    const rest = threats.filter((t) => t.category !== 'network' && !['breach', 'secret', 'github-alert', 'os-update', 'vuln-app', 'extension', 'posture'].includes(t.detector))
    const say = (xs: string[], none: string) => (xs.length ? xs.slice(0, 4) : [none])
    const parts: S.ScorePart[] = [
      { id: 'devices', label: 'This Mac', weight: 30, score: dev.score === null ? null : Math.max(0, dev.score - old * 5), seen: dev.seen, reasons: say([...checks.filter((c) => c.ok === false).map((c) => `${c.label}: ${c.detail}`), ...(old ? [`${pl(old, 'app')} may need an update.`] : [])], 'Every protection JARVIS can read is on.') },
      { id: 'accounts', label: 'Accounts', weight: 22, score: known.length ? Math.round(known.reduce((a, x) => a + x.score!, 0) / known.length) : null, seen: acc.length ? acc.reduce((a, x) => a + x.known, 0) / acc.length / 100 : 0, reasons: say(known.flatMap((a) => a.checks.filter((c) => c.ok === false).map((c) => `${a.label}: ${S.CHECK_INFO[c.check].label.toLowerCase()} is missing.`)), known.length ? 'Nothing is missing in what was checked.' : 'No account checked yet.') },
      { id: 'credentials', label: 'Credentials', weight: 20, score: credSeen || exp.length ? minus(exp) : null, seen: Math.max(credSeen, exp.length ? 0.5 : 0), reasons: say(exp.length ? [`${pl(exp.length, 'exposure')} to deal with.`] : [], credSeen ? 'No open exposure found.' : 'No address or folder checked yet.') },
      { id: 'permissions', label: 'Permissions', weight: 8, score: permSeen ? minus(ext) : null, seen: permSeen, reasons: say(ext.filter((e) => sevRank(e.severity) >= 2).map((e) => `${e.label}: ${e.detail.reasons[0]}.`), permSeen ? 'No extension with unusually wide access.' : 'Not checked yet.') },
      { id: 'network', label: 'Network', weight: 8, score: see(['network']) ? minus(net) : null, seen: see(['network']), reasons: say(net.map((t) => t.title), 'No connection to a listed address.') },
      { id: 'threats', label: 'Threat watch', weight: 12, score: see(['programs', 'findings', 'signins', 'macaccounts']) || rest.length ? minus(rest) : null, seen: Math.max(see(['programs', 'findings', 'signins', 'macaccounts']), rest.length ? 0.25 : 0), reasons: say(rest.map((t) => t.title), 'Nothing suspicious is open.') }
    ]
    return S.posture(parts, threats)
  }
  private saveScore(t = Date.now()): void {
    const p = this.posture()
    const e = this.counts()
    this.x('INSERT INTO sec_scores (day, at, score, coverage, threats, exposed, parts) VALUES (?,?,?,?,?,?,?) ON CONFLICT(day) DO UPDATE SET at = excluded.at, score = excluded.score, coverage = excluded.coverage, threats = excluded.threats, exposed = excluded.exposed, parts = excluded.parts', dayOf(t), t, p.score, p.coverage, e.threats, e.exposed, JSON.stringify(Object.fromEntries(p.parts.map((x) => [x.id, x.score]))))
  }
  private counts() {
    const th = this.threats().filter((t) => sevRank(t.severity) >= 2)
    return { threats: th.length, confirmed: th.filter((t) => t.standing === 'confirmed').length, suspected: th.filter((t) => t.standing === 'suspected').length, exposed: this.one<{ n: number }>("SELECT COUNT(*) AS n FROM sec_exposures WHERE status = 'open' AND severity <> 'info' AND kind <> 'flaw'")!.n, accounts: this.one<{ n: number }>('SELECT COUNT(*) AS n FROM sec_accounts')!.n, devices: this.one<{ n: number }>("SELECT COUNT(*) AS n FROM sec_devices WHERE gone_at IS NULL AND kind <> 'session'")!.n }
  }
  recommendations(): Recommendation[] {
    const out: Recommendation[] = []
    for (const c of this.deviceChecks()) if (c.ok === false) out.push({ id: `check:${c.id}`, severity: c.weight >= 20 ? 'high' : 'medium', title: `${c.id === 'osversion' ? 'Install the macOS update' : `Turn on: ${c.label}`}`, why: `${c.detail} ${c.fix}`, ...(c.pane ? { url: c.pane } : {}) })
    const exp = this.q<{ severity: Severity; kind: string }>("SELECT severity, kind FROM sec_exposures WHERE status = 'open' AND severity IN ('medium','high','critical')")
    const keys = exp.filter((e) => e.kind === 'secret' || e.kind === 'github').length
    const br = exp.filter((e) => e.kind === 'breach').length
    if (keys) out.push({ id: 'keys', severity: 'high', title: `Replace ${pl(keys, 'exposed key')}`, why: 'Anyone who sees the code can use them. Make new ones and switch the old ones off.', section: 'credentials' })
    if (br) out.push({ id: 'breaches', severity: 'high', title: `Change passwords after ${br === 1 ? 'a breach' : `${br} breaches`}`, why: 'Start with email, bank and any password you used twice.', section: 'credentials' })
    for (const a of this.accounts()) {
      const miss = a.checks.filter((c) => c.ok === false)
      const mfa = miss.find((c) => c.check === 'mfa')
      if (mfa) out.push({ id: `mfa:${a.id}`, severity: 'high', title: `Turn on two-step verification for ${a.label}`, why: S.CHECK_INFO.mfa.why, url: a.links.mfa ?? a.links.home, section: 'accounts' })
      else if (miss.length) out.push({ id: `acc:${a.id}`, severity: 'medium', title: `${a.label}: ${miss.map((c) => S.CHECK_INFO[c.check].label.toLowerCase()).join(', ')}`, why: S.CHECK_INFO[miss[0].check].why, url: a.links[miss[0].check] ?? a.links.home, section: 'accounts' })
      else if (a.known < 55) out.push({ id: `ask:${a.id}`, severity: 'low', title: `Check ${a.label}`, why: 'Some of its protections are still unknown.', section: 'accounts' })
      else if (a.checks.some((c) => c.stale)) out.push({ id: `stale:${a.id}`, severity: 'low', title: `Look at ${a.label} again`, why: 'It has been a while since you checked it.', section: 'accounts' })
      if (Array.isArray(a.facts.over) && a.facts.over.length) out.push({ id: `scope:${a.id}`, severity: 'medium', title: `Give JARVIS a smaller ${a.label} token`, why: `This one can also change things (${(a.facts.over as string[]).join(', ')}). JARVIS only reads.`, section: 'accounts' })
    }
    for (const v of this.list('vuln')) out.push({ id: `vuln:${v.key}`, severity: 'medium', title: `Update ${v.label}`, why: 'Your copy is older than a flaw used in real attacks.', section: 'devices' })
    for (const e of this.list('extension').filter((e) => !e.ok && e.severity === 'medium')) out.push({ id: `ext:${e.key}`, severity: 'medium', title: `Review the extension ${e.label}`, why: `${e.detail.reasons.join('. ')}.`, section: 'permissions' })
    const due = this.rotation().filter((r) => r.due).length
    if (due) out.push({ id: 'rotate', severity: 'low', title: `${pl(due, 'key or password')} due for a change`, why: 'Old keys may have been copied long ago.', section: 'credentials' })
    if (!this.accounts().some((a) => a.source === 'you' || a.provider === 'google' || a.provider === 'apple')) out.push({ id: 'add-accounts', severity: 'low', title: 'Add your main accounts', why: 'Start with the email account that resets all the others.', section: 'accounts' })
    if (!this.one('SELECT 1 FROM sec_emails')) out.push({ id: 'add-email', severity: 'low', title: 'Add an email address to watch', why: 'JARVIS can tell you when it appears in a data breach.', section: 'credentials' })
    return out.sort((a, b) => sevRank(b.severity) - sevRank(a.severity))
  }

  // ======================================================== changes: propose, approve, do
  /** Prepares a change. Nothing happens until you approve this exact one. */
  propose(kind: ActionKind, target: string, incidentId: number | null = null, by = 'you'): number {
    const k = z.enum(ACTIONS).parse(kind)
    const v = z.string().max(1000).parse(target)
    const no = () => { throw new Error('That is no longer there, so there is nothing to change.') }
    let r: { label: string; effect: string; undo: string }
    if (k === 'reset-permission') {
      const g = this.d.sys.grants().grants.find((x) => `${x.app}|${x.permission}` === v) ?? no()
      if (!TCC[g!.permission] || !/^[\w.-]+$/.test(g!.app)) throw new Error('macOS lets only you change this one, in System Settings.')
      r = { label: `Take ${g!.permission} away from ${g!.app}`, effect: `macOS forgets that ${g!.app} may use ${g!.permission}. The app may stop working properly until you allow it again.`, undo: 'The app asks again the next time it needs it, or you can turn it on in System Settings.' }
    } else if (k === 'disable-startup') {
      const x = this.list('startup').find((i) => i.key === v) ?? no()
      if (!x!.detail.editable) throw new Error('This one belongs to the whole Mac. Remove it with the app that installed it.')
      r = { label: `Stop ${x!.label} from starting by itself`, effect: `Moves ${basename(v)} out of your startup folder. The app itself stays.`, undo: 'Restore it from System Intelligence → History.' }
    } else if (k === 'revoke-session' || k === 'revoke-device') {
      const x = this.devices().find((d) => d.ref === v) ?? no()
      if (x!.current) throw new Error('That is the device you are using now.')
      r = { label: `Sign out ${x!.name}`, effect: 'That device is signed out of your JARVIS account at once.', undo: 'Sign in there again with your password.' }
    } else if (k === 'signout-others') r = { label: 'Sign out everywhere else', effect: 'Every device except this one is signed out of your JARVIS account.', undo: 'Sign in on each device again.' }
    else {
      const e = this.one<{ detail: string }>("SELECT detail FROM sec_exposures WHERE id = ? AND kind = 'secret'", Number(v)) ?? no()
      const x = j<{ file: string; tracked: boolean }>(e!.detail)
      if (x.tracked) throw new Error('The file is already saved in git, so ignoring it now would not help. Replace the key instead.')
      r = { label: `Keep ${basename(x.file)} out of git`, effect: `Adds one line to the project’s .gitignore file. ${basename(x.file)} itself is not changed.`, undo: 'Delete that line from .gitignore.' }
    }
    const key = `${k}:${v}`
    const old = this.one<{ id: number }>("SELECT id FROM sec_actions WHERE key = ? AND state = 'waiting'", key)
    if (old) return old.id
    const id = Number(this.x('INSERT INTO sec_actions (key, kind, target, label, effect, undo, incident_id, by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', key, k, v, r.label, r.effect, r.undo, incidentId, by, Date.now()).lastInsertRowid)
    this.d.anomaly.note(by, 'proposed change', r.label, 'waiting for approval')
    this.d.changed()
    return id
  }
  actions() {
    return this.q("SELECT * FROM sec_actions ORDER BY state = 'waiting' DESC, id DESC LIMIT 60").map((r) => ({ id: r.id as number, kind: r.kind as ActionKind, label: r.label as string, effect: r.effect as string, undo: r.undo as string, incidentId: r.incident_id as number | null, state: r.state as 'waiting' | 'done' | 'declined' | 'failed', by: r.by as string, createdAt: r.created_at as number, decidedAt: r.decided_at as number | null, result: r.result as string | null }))
  }
  async approve(id: number, confirmed: boolean): Promise<string> {
    if (confirmed !== true) throw new Error('This needs your explicit approval.')
    // Claimed first, so a double click can never do it twice.
    if (!this.x("UPDATE sec_actions SET state = 'running', decided_at = ? WHERE id = ? AND state = 'waiting'", Date.now(), id).changes) throw new Error('This was already decided.')
    const a = this.one<{ kind: ActionKind; target: string; label: string }>('SELECT kind, target, label FROM sec_actions WHERE id = ?', id)!
    const end = (state: string, result: string) => { this.x('UPDATE sec_actions SET state = ?, result = ? WHERE id = ?', state, result.slice(0, 500), id); this.d.anomaly.note('you', a.label, a.kind, state === 'done' ? result : `failed: ${result}`); this.d.changed() }
    try {
      const r = await this.perform(a.kind, a.target)
      end('done', r)
      return r
    } catch (e) {
      end('failed', (e as Error).message)
      throw e
    }
  }
  decline(id: number): void {
    const a = this.one<{ label: string }>('SELECT label FROM sec_actions WHERE id = ?', id)
    if (a && this.x("UPDATE sec_actions SET state = 'declined', decided_at = ? WHERE id = ? AND state = 'waiting'", Date.now(), id).changes) this.d.anomaly.note('you', a.label, 'declined', 'nothing was changed')
    this.d.changed()
  }
  private async perform(k: ActionKind, target: string): Promise<string> {
    if (k === 'reset-permission') {
      const [app, perm] = target.split('|')
      if (!/^[\w.-]+$/.test(app) || !TCC[perm]) throw new Error('That permission can’t be changed from here.')
      const r = await this.run('/usr/bin/tccutil', ['reset', TCC[perm], app])
      if (r.code !== 0) throw new Error('macOS refused. Turn it off in System Settings → Privacy & Security.')
      await this.task('permissions')
      this.d.anomaly.settle(`grant:${target}`, 'You took the permission away.')
      return `${app} no longer has ${perm}.`
    }
    if (k === 'disable-startup') { const r = await this.d.sys.disableStartup(target, true); await this.task('startup'); this.d.anomaly.settle(`persist:${target}`, 'You stopped it from starting.'); return r }
    if (k === 'revoke-session' || k === 'revoke-device') { await (k === 'revoke-session' ? this.d.account.revokeSession(target) : this.d.account.revokeDevice(target)); await this.task('accounts'); return 'It is signed out.' }
    if (k === 'signout-others') { const n = await this.d.account.signOutOthers(); await this.task('accounts'); return `${pl(n, 'other session')} signed out.` }
    const x = j<{ file: string; tracked: boolean }>(this.one<{ detail: string }>("SELECT detail FROM sec_exposures WHERE id = ? AND kind = 'secret'", Number(target))?.detail ?? '{}')
    if (!x.file || x.tracked) throw new Error('That file can’t be ignored any more.')
    const top = await this.run('/usr/bin/git', ['-C', x.file.slice(0, x.file.lastIndexOf('/')), 'rev-parse', '--show-toplevel'], 5000)
    if (top.code !== 0) throw new Error('This folder is not a git project, so there is nothing to ignore.')
    const root = top.out.trim()
    const gi = join(root, '.gitignore')
    const line = `/${relative(root, x.file)}`.replace(/([\\*?[\]#! ])/g, '\\$1')
    const had = existsSync(gi) ? readFileSync(gi, 'utf8') : ''
    if (!had.split('\n').includes(line)) appendFileSync(gi, `${had && !had.endsWith('\n') ? '\n' : ''}${line}\n`)
    await this.task('folders')
    return `Added ${line} to .gitignore.`
  }

  // ======================================================== security agent
  /** Investigates anything serious that has not been looked at. It reads and advises; it never changes anything. */
  private agentPass(): void {
    for (const i of this.d.anomaly.incidents({ open: true, limit: 100 })) {
      if (sevRank(i.severity) < 2) continue
      const c = this.one<{ at: number }>('SELECT at FROM sec_cases WHERE incident_id = ?', i.id)
      if (c && c.at >= i.updatedAt) continue
      try { if (this.isMine(i.id)) this.investigate(i.id) } catch (e) { this.d.log('security agent failed', e) }
    }
  }
  private isMine(id: number): boolean { return this.d.anomaly.incident(id).anomalies.some((a) => SEC_CATS.has(a.category)) }
  incidents() {
    const cases = new Map(this.q<{ incident_id: number; plan: string; done: string }>('SELECT incident_id, plan, done FROM sec_cases').map((c) => [c.incident_id, c]))
    const cat = new Map(this.d.anomaly.list({ days: 3650, limit: 1000 }).filter((a) => a.incidentId).map((a) => [a.incidentId!, SEC_CATS.has(a.category)]))
    return this.d.anomaly.incidents({ limit: 100 }).filter((i) => cat.get(i.id)).map((i) => { const c = cases.get(i.id); return { ...i, steps: c ? j<unknown[]>(c.plan).length : 0, done: c ? j<unknown[]>(c.done).length : 0 } })
  }
  investigate(id: number) {
    const t = Date.now()
    const i = this.d.anomaly.incident(id)
    const xs = i.anomalies
    const steps: CaseStep[] = []
    const say = (title: string, result: string) => steps.push({ at: Date.now(), title, result })
    const ents = xs.flatMap((a) => a.entities)
    say('Read the signals', `${pl(xs.length, 'signal')}: ${xs.slice(0, 5).map((a) => a.title).join('; ')}.`)
    const facts = xs.filter((a) => S.standing(a) !== 'suspected')
    say('Separated facts from suspicion', facts.length ? `Read directly: ${facts.slice(0, 4).map((a) => a.observed).join('; ')}.` : 'None of this is proven. It is based on patterns or on messages that can be forged.')
    const again = xs.map((a) => ({ a, n: this.d.anomaly.list({ days: 3650, limit: 1000 }).filter((x) => x.key === a.key && x.id !== a.id).length })).filter((x) => x.n)
    say('Looked for the same thing before', again.length ? again.map((x) => `${x.a.title}: ${pl(x.n, 'time')}`).join('; ') : 'This has not happened before.')
    const provs = [...new Set(ents.flatMap((e) => (e.type === 'account' && e.id.startsWith('svc:') ? [e.id.slice(4)] : [])))]
    if (provs.length) {
      const acc = this.accounts().filter((a) => provs.includes(a.provider))
      const near = this.q<{ title: string; at: number }>(`SELECT e.title, e.at FROM sec_events e JOIN sec_accounts a ON a.id = e.account_id WHERE a.provider IN (${provs.map(() => '?').join(',')}) AND e.at BETWEEN ? AND ? ORDER BY e.at LIMIT 8`, ...provs, i.openedAt - 7 * DAY, t)
      say('Checked the account’s history', near.length ? near.map((e) => `${fmt(e.at)}: ${e.title}`).join('; ') : 'No other events on this account in the week around it.')
      say('Checked the account’s protection', acc.length ? acc.map((a) => { const m = a.checks.find((c) => c.check === 'mfa')!; return `${a.label}: two-step verification ${m.ok === null ? 'unknown' : m.ok ? `on (${m.basis === 'verified' ? 'read from the service' : 'you said so'})` : 'OFF'}` }).join('; ') : 'This account is not in your list, so its protections are unknown.')
      const br = provs.flatMap((p) => S.breachesFor(S.provider(p)?.domains ?? [], this.breachRows()))
      say('Compared with known breaches', br.length ? `${br.map((b) => `${b.title} (${b.date.slice(0, 4)})`).join(', ')}. This does not show that your account was included.` : 'No listed breach of this company.')
    }
    const apps = [...new Set(ents.filter((e) => e.type === 'app').map((e) => e.label))]
    if (apps.length) {
      const net = this.d.anomaly.networkView().apps.filter((n) => apps.includes(n.app))
      say('Checked its connections', net.length ? net.map((n) => `${n.app}: ${pl(n.remotes.length, 'address')}` + (n.remotes.some((r) => r.listed) ? `, ${n.remotes.filter((r) => r.listed).map((r) => `${r.ip} is on ${r.listed}`).join(', ')}` : ', none on a threat list')).join('; ') : 'No connections right now.')
      const g = this.list('grant').filter((x) => apps.some((a) => x.label.toLowerCase().includes(a.toLowerCase())))
      say('Checked what it may do', g.length ? g.map((x) => `${x.label}: ${x.detail.permission}`).join('; ') : 'No special permission found for it.')
    }
    const wk = this.threats().filter((a) => a.incidentId !== id && Math.abs(a.beganAt - i.openedAt) < DAY)
    say('Looked for other findings the same day', wk.length ? `${wk.slice(0, 4).map((a) => a.title).join('; ')}. Being close in time does not prove a link.` : 'Nothing else was found that day.')
    const conf = xs.some((a) => a.status === 'confirmed')
    const strong = i.links.some((l) => l.strong) && new Set(xs.map((a) => a.category)).size > 1
    const verdict = conf ? 'You confirmed this as a real problem. Work through the steps below.' : facts.length === xs.length ? 'What JARVIS read is a fact. Whether it is a danger depends on whether you expected it.' : strong ? 'Several independent signals point at the same thing. That makes it more worrying, but it is still not proof.' : 'There is not enough evidence to call this an attack. Checking whether it was you settles it.'
    say('Reached a view', verdict)
    const plan = S.playbook(xs.map((a) => a.detector), provs[0])
    this.x("INSERT INTO sec_cases (incident_id, at, steps, verdict, plan) VALUES (?,?,?,?,?) ON CONFLICT(incident_id) DO UPDATE SET at = excluded.at, steps = excluded.steps, verdict = excluded.verdict, plan = excluded.plan", id, t, JSON.stringify(steps), verdict, JSON.stringify(plan))
    this.d.anomaly.note('Security agent', 'investigated', i.uid, verdict.replace(/\.$/, ''))
    return this.case(id)
  }
  case(id: number) {
    const i = this.d.anomaly.incident(id)
    const c = this.one('SELECT * FROM sec_cases WHERE incident_id = ?', id)
    return { id, uid: i.uid, title: i.title, severity: i.severity, status: i.status, agent: c ? { at: c.at as number, steps: j<CaseStep[]>(c.steps), verdict: c.verdict as string, plan: j<S.PlanStep[]>(c.plan), done: j<string[]>(c.done) } : null, standings: i.anomalies.map((a) => ({ id: a.id, title: a.title, standing: S.standing(a) })), actions: this.actions().filter((a) => a.incidentId === id) }
  }
  stepDone(id: number, step: string, done: boolean): void {
    const c = this.one<{ done: string; plan: string }>('SELECT done, plan FROM sec_cases WHERE incident_id = ?', id)
    if (!c || !j<S.PlanStep[]>(c.plan).some((s) => s.id === step)) throw new Error('That step no longer exists.')
    const xs = new Set(j<string[]>(c.done))
    if (done) xs.add(step); else xs.delete(step)
    this.x('UPDATE sec_cases SET done = ? WHERE incident_id = ?', JSON.stringify([...xs]), id)
    this.d.anomaly.note('you', done ? 'finished step' : 'reopened step', step, `investigation ${id}`)
    this.d.changed()
  }
  incidentReport(id: number): { title: string; body: string } {
    if (!this.one('SELECT 1 FROM sec_cases WHERE incident_id = ?', id)) this.investigate(id)
    const i = this.d.anomaly.incident(id)
    const c = this.case(id).agent!
    const L = (h: string, xs: string[]) => (xs.length ? `${h}\n${xs.map((x) => `• ${x}`).join('\n')}` : '')
    const by = (s: S.Standing) => i.anomalies.filter((a) => S.standing(a) === s).map((a) => `${a.title}. ${a.observed}. (${a.severity}, ${Math.round(a.confidence * 100)}% sure)`)
    const title = `Incident report ${i.uid}: ${i.title}`
    const body = [`Severity ${i.severity}. Confidence ${Math.round(i.confidence * 100)}%. Status: ${i.status.replace('_', ' ')}. Opened ${fmt(i.openedAt)}.`, c.verdict, L('Verified facts', [...by('fact'), ...by('confirmed')]), L('Suspected, not proven', by('suspected')), L('Evidence', [...new Set(i.anomalies.flatMap((a) => a.evidence))].slice(0, 15)), L('How the signals connect', i.links.map((l) => `${l.why}${l.strong ? '' : ' (timing only)'}`)), L('Timeline', i.timeline.slice(0, 20).map((e) => `${fmt(e.at)}: ${e.text}`)), L('What the agent checked', c.steps.map((s) => `${s.title}: ${s.result}`)), L('Response', c.plan.map((s) => `[${c.done.includes(s.id) ? 'done' : 'to do'}] ${s.text}`)), L('Changes', this.actions().filter((a) => a.incidentId === id).map((a) => `${a.label}: ${a.state}${a.result ? `. ${a.result}` : ''}`))].filter(Boolean).join('\n\n')
    this.saveReport('incident', i.uid, title, body, id)
    return { title, body }
  }
  private saveReport(kind: string, period: string, title: string, body: string, incident: number | null = null): void {
    this.x('INSERT INTO sec_reports (kind, period, title, body, incident_id, at) VALUES (?,?,?,?,?,?) ON CONFLICT(kind, period) DO UPDATE SET title = excluded.title, body = excluded.body, at = excluded.at', kind, period, title, body, incident, Date.now())
    this.d.changed()
  }
  report(kind: 'daily' | 'weekly', t = Date.now()): { title: string; body: string } {
    const days = kind === 'daily' ? 1 : 7
    const p = this.posture()
    const n = this.counts()
    const L = (h: string, xs: string[]) => (xs.length ? `${h}\n${xs.map((x) => `• ${x}`).join('\n')}` : '')
    const before = this.one<{ score: number | null }>('SELECT score FROM sec_scores WHERE day <= ? ORDER BY day DESC LIMIT 1', dayOf(t - days * DAY))?.score ?? null
    const ev = this.events({ days, limit: 12 })
    const blind = this.coverage().filter((c) => c.state !== 'on').map((c) => `${c.label}: ${c.why}`)
    const title = kind === 'daily' ? 'Daily security check' : 'Weekly security report'
    const body = [p.score === null ? 'Security has not been checked yet.' : `Security score ${p.score}/100 (${p.label.toLowerCase()})${before !== null && before !== p.score ? `, ${p.score > before ? 'up' : 'down'} from ${before}` : ''}. JARVIS can see ${Math.round(p.coverage * 100)}% of what it should.`, `${pl(n.threats, 'open finding')} (${n.confirmed} confirmed, ${n.suspected} only suspected) and ${pl(n.exposed, 'exposed credential')}.`, L('Open findings', this.threats().filter((x) => sevRank(x.severity) >= 2).slice(0, 8).map((x) => `${x.title}: ${S.STANDING_LABEL[x.standing].toLowerCase()}`)), L('What happened', ev.map((e) => `${fmt(e.at)}: ${e.title}`)), L('What to do', this.recommendations().slice(0, 6).map((r) => `${r.title}. ${r.why}`)), L('What JARVIS could not see', blind.slice(0, 8))].filter(Boolean).join('\n\n')
    this.saveReport(kind, iso(t), title, body)
    return { title, body }
  }
  reports() { return this.q('SELECT id, kind, title, body, incident_id, at FROM sec_reports ORDER BY at DESC LIMIT 60').map((r) => ({ id: r.id as number, kind: r.kind as string, title: r.title as string, body: r.body as string, incidentId: r.incident_id as number | null, at: r.at as number })) }

  // ======================================================== views
  devices() {
    return this.q("SELECT * FROM sec_devices WHERE gone_at IS NULL ORDER BY key <> 'this', kind, last_seen DESC").map((d) => {
      const x = j<Record<string, any>>(this.dec(d.detail_enc) ?? '{}') // eslint-disable-line @typescript-eslint/no-explicit-any
      return { key: d.key as string, kind: d.kind as string, name: d.name as string, trust: d.trust as string, firstSeen: d.first_seen as number, lastSeen: x.at || x.lastSeen ? Date.parse(x.at ?? x.lastSeen) : (d.last_seen as number), where: x.ip ? S.maskIp(String(x.ip)) : null, os: x.os ? `${x.os} ${x.version}` : (x.platform ?? null), current: d.key === 'this' || x.current === true || (d.kind === 'device' && d.name === this.d.account.device()), ref: d.kind === 'computer' ? null : ((x.id as string) ?? null) }
    })
  }
  trust(key: string, ok: boolean): void {
    this.x('UPDATE sec_devices SET trust = ? WHERE key = ?', ok ? 'trusted' : 'unknown', key)
    if (ok) this.d.anomaly.settle(`device:${key}`, 'You said this device is yours.')
    this.d.anomaly.note('you', ok ? 'trusted device' : 'does not recognise device', key.slice(0, 12), 'saved')
    this.d.changed()
  }
  /** "I looked at this and it is fine." It comes back only if it changes. */
  review(kind: string, key: string, ok: boolean): void {
    this.x('UPDATE sec_items SET ok = ? WHERE kind = ? AND key = ?', ok ? 1 : 0, z.enum(['extension', 'grant', 'startup', 'vuln']).parse(kind), key)
    this.saveScore()
    this.d.changed()
  }
  events(f: { days?: number; limit?: number } = {}) {
    return this.q('SELECT e.*, a.label AS account FROM sec_events e LEFT JOIN sec_accounts a ON a.id = e.account_id WHERE e.at > ? ORDER BY e.at DESC LIMIT ?', Date.now() - (f.days ?? 90) * DAY, f.limit ?? 200).map((e) => ({ id: e.id as number, at: e.at as number, source: e.source as string, kind: e.kind as string, severity: e.severity as Severity, basis: e.basis as S.Standing, title: e.title as string, detail: this.dec(e.detail_enc), account: (e.account as string) ?? null }))
  }
  private breachRows(): S.Breach[] { return this.q('SELECT * FROM sec_breaches').map((b) => ({ ...b, data: j<string[]>(b.data), verified: !!b.verified }) as unknown as S.Breach) }
  credentials() {
    const acc = this.q<{ provider: string }>('SELECT provider FROM sec_accounts').map((a) => a.provider)
    const all = this.breachRows()
    return {
      hibp: !!this.d.key('hibp'), catalogue: all.length,
      emails: this.q('SELECT id, hint, checked_at, note FROM sec_emails').map((e) => ({ id: e.id as number, hint: e.hint as string, checkedAt: e.checked_at as number | null, note: e.note as string | null })),
      exposures: this.q("SELECT * FROM sec_exposures ORDER BY status = 'open' DESC, first_seen DESC LIMIT 300").map((e) => ({ id: e.id as number, kind: e.kind as string, title: e.title as string, severity: e.severity as Severity, status: e.status as string, firstSeen: e.first_seen as number, detail: j<Record<string, any>>(e.detail) })), // eslint-disable-line @typescript-eslint/no-explicit-any
      company: S.PROVIDERS.filter((p) => acc.includes(p.id)).flatMap((p) => S.breachesFor(p.domains, all).map((b) => ({ provider: p.name, title: b.title, date: b.date, count: b.count, data: b.data }))),
      folders: this.folders(), rotation: this.rotation()
    }
  }
  permissions() {
    const g = this.d.sys.grants()
    return { restricted: g.restricted, fullDisk: paneUrl('Full Disk Access'), grants: this.list('grant').map((x) => ({ ...x, pane: paneUrl(x.detail.permission) })), extensions: this.list('extension'), note: this.one<{ note: string }>("SELECT note FROM sec_runs WHERE task = 'extensions'")?.note ?? null, connected: this.d.grants(), pages: S.PROVIDERS.filter((p) => p.links.apps).map((p) => ({ name: p.name, url: p.links.apps! })) }
  }
  deviceView() {
    return { devices: this.devices(), checks: this.deviceChecks(), startup: this.list('startup'), vuln: this.list('vuln'), signedIn: this.d.account.signedIn(), untested: this.platform.untested }
  }
  /** What JARVIS can and cannot see, and what would let it see more. */
  coverage(): { id: string; label: string; state: 'on' | 'starting' | 'needs' | 'off' | 'error' | 'impossible'; why: string; at: number | null }[] {
    const s = this.settings()
    const r = new Map(this.q<{ task: string; at: number; ok: number; note: string | null }>('SELECT * FROM sec_runs').map((x) => [x.task, x]))
    const from = (id: string, label: string, need: string | null, off = false) => { const x = r.get(id); return { id, label, at: x?.at ?? null, ...(off ? { state: 'off' as const, why: 'Switched off in Settings.' } : need ? { state: 'needs' as const, why: need } : !x ? { state: 'starting' as const, why: 'Not checked yet. Press “Check now”.' } : x.ok ? { state: 'on' as const, why: x.note ?? 'Working' } : { state: 'error' as const, why: x.note ?? 'It could not finish.' }) } }
    const has = (t: string) => !!this.one(`SELECT 1 FROM ${t} LIMIT 1`)
    return [
      from('device', 'Mac protections', null), from('startup', 'Startup items', null), from('extensions', 'Browser extensions', /did not allow/.test(r.get('extensions')?.note ?? '') ? `${r.get('extensions')!.note}. Allow JARVIS under System Settings → Privacy & Security → Full Disk Access to include it.` : null),
      from('permissions', 'App permissions', this.d.sys.grants().restricted ? 'macOS shows this list only when you give JARVIS Full Disk Access.' : null),
      from('feeds', 'Breach, flaw and Apple lists', null, !s.feeds),
      { ...from('emails', 'Your addresses in breaches', !has('sec_emails') ? 'Add an address under Credentials.' : !this.d.key('hibp') ? 'Needs your own Have I Been Pwned key (a paid subscription).' : null) },
      from('folders', 'Keys left in code', has('sec_folders') ? null : 'Choose a project folder under Credentials.'),
      { ...from('accounts', 'JARVIS account devices', this.d.account.signedIn() ? null : 'Sign in to your JARVIS account.') },
      { ...from('github', 'GitHub', this.d.key('github') ? null : 'Add a read-only GitHub token under Accounts.') },
      from('mail', 'Sign-in alerts by email', this.d.mail() ? null : 'Connect a mailbox in Settings → Plugins & Integrations.', !s.mailAlerts && !!this.d.mail()),
      { id: 'consumer', label: 'Google, Apple and Microsoft sign-in history', state: 'impossible', why: 'These companies don’t let any app read it for personal accounts. JARVIS links to their own pages and can read their alert emails instead.', at: null },
      ...this.d.anomaly.coverage().filter((c) => ['network', 'programs', 'findings', 'signins', 'macaccounts'].includes(c.id)).map((c) => ({ id: `an:${c.id}`, label: c.label, state: (c.state === 'on' ? 'on' : c.state === 'off' ? 'off' : c.state === 'error' ? 'error' : c.state === 'unavailable' ? 'impossible' : c.state === 'starting' ? 'starting' : 'needs') as 'on', why: c.why ?? (c.state === 'starting' ? 'Anomaly Detection checks this soon.' : 'Watched by Anomaly Detection'), at: c.lastAt }))
    ]
  }
  overview() {
    const th = this.threats()
    return {
      posture: this.posture(), counts: this.counts(), running: this.running, checkedAt: this.last('full') || null, enabled: this.settings().enabled,
      severity: SEVERITIES.map((s) => ({ severity: s, confirmed: th.filter((t) => t.severity === s && t.standing === 'confirmed').length, fact: th.filter((t) => t.severity === s && t.standing === 'fact').length, suspected: th.filter((t) => t.severity === s && t.standing === 'suspected').length })),
      events: this.history(20), recommendations: this.recommendations(), trend: this.trend(90), waiting: this.actions().filter((a) => a.state === 'waiting').length, coverage: this.coverage()
    }
  }
  /** Security events and findings in one line of time. */
  history(limit = 200) {
    const an = this.d.anomaly.list({ days: 90, limit: 500 }).filter((a) => SEC_CATS.has(a.category)).map((a) => ({ id: `a${a.id}`, at: a.beganAt, title: a.title, source: a.resource, severity: a.severity, basis: S.standing(a), detail: a.observed, incidentId: a.incidentId, status: a.status as string | null }))
    const titles = new Set(an.map((a) => a.title))
    const ev = this.events({ days: 90, limit: 500 }).filter((e) => !titles.has(e.title)).map((e) => ({ id: `e${e.id}`, at: e.at, title: e.title, source: e.source, severity: e.severity, basis: e.basis, detail: e.detail ?? '', incidentId: null as number | null, status: null as string | null }))
    return [...an, ...ev].sort((a, b) => b.at - a.at).slice(0, limit)
  }
  trend(days: number) { return this.q<{ day: number; score: number | null; coverage: number; threats: number; exposed: number }>('SELECT day, score, coverage, threats, exposed FROM sec_scores WHERE day > ? ORDER BY day', Date.now() - days * DAY) }
  graph(): { nodes: S.GNode[]; edges: S.GEdge[] } {
    const nodes = new Map<string, S.GNode>()
    const edges = new Map<string, S.GEdge>()
    const add = (id: string, type: S.GNode['type'], label: string, severity: Severity | null = null, ref: number | null = null) => { if (!nodes.has(id)) nodes.set(id, { id, type, label, severity, ref }) }
    const link = (a: string, b: string, why: string) => { if (a !== b && nodes.has(a) && nodes.has(b)) edges.set(`${a}|${b}`, { a, b, why }) }
    add('device:this', 'device', this.devices().find((d) => d.key === 'this')?.name ?? 'This Mac')
    for (const a of this.accounts()) add(`account:svc:${a.provider}`, 'account', a.label)
    for (const e of this.q<{ id: number; hint: string }>('SELECT id, hint FROM sec_emails')) add(`account:mail:${e.id}`, 'account', e.hint)
    for (const d of this.devices().filter((d) => d.key !== 'this').slice(0, 12)) { add(`device:${d.key}`, 'device', d.name); link('account:svc:jarvis', `device:${d.key}`, 'Signed in to this account.'); if (d.where) { add(`ip:${d.where}`, 'ip', d.where); link(`device:${d.key}`, `ip:${d.where}`, 'Last seen from this address.') } }
    for (const x of this.q("SELECT * FROM sec_exposures WHERE status = 'open' AND severity <> 'info' ORDER BY first_seen DESC LIMIT 20")) {
      const id = `cred:${x.id}`
      add(id, 'credential', x.title as string, x.severity as Severity)
      if (x.email_id) link(`account:mail:${x.email_id}`, id, 'This address was in the leak.')
      const p = S.PROVIDERS.find((y) => y.domains.includes(j<{ domain?: string }>(x.detail).domain ?? '-'))
      if (p) link(`account:svc:${p.id}`, id, 'The leak came from this company.')
      if (x.kind === 'github' || x.kind === 'flaw') link('account:svc:github', id, 'Reported by GitHub for your repository.')
      if (x.kind === 'secret') link('device:this', id, 'The file is on this Mac.')
    }
    const shown = this.threats().slice(0, 30)
    for (const t of shown) {
      const id = `threat:${t.id}`
      add(id, 'threat', t.title, t.severity, t.incidentId)
      // An investigation of one finding is that finding; it gets its own box only when it joins several.
      if (t.incidentId && shown.filter((x) => x.incidentId === t.incidentId).length > 1) { const i = `incident:${t.incidentId}`; if (!nodes.has(i)) { const r = this.d.anomaly.incidents({ limit: 200 }).find((x) => x.id === t.incidentId); add(i, 'incident', r?.title ?? `Investigation ${t.incidentId}`, r?.severity ?? t.severity, t.incidentId) } link(i, id, 'Part of this investigation.') }
      for (const e of t.entities) {
        if (e.type === 'account') { const a = e.id === 'mac' ? 'device:this' : `account:${e.id}`; if (!nodes.has(a)) add(a, 'account', e.label); link(id, a, 'The finding is about this.') }
        else if (e.type === 'app') (add(`app:${e.id}`, 'app', e.label), link(id, `app:${e.id}`, 'The finding is about this app.'), link(`app:${e.id}`, 'device:this', 'Runs on this Mac.'))
        else if (e.type === 'connection') (add(`ip:${e.id}`, 'ip', e.label), link(id, `ip:${e.id}`, 'The finding is about this address.'))
        else if (e.type === 'file') link(id, 'device:this', 'The file is on this Mac.')
      }
      if (t.detector === 'secret') for (const c of this.q<{ id: number }>("SELECT id FROM sec_exposures WHERE kind = 'secret' AND status = 'open' AND 'folder-secrets:' || folder_id = ? LIMIT 20", t.key)) link(id, `cred:${c.id}`, 'One of the keys in this finding.')
      const b = t.detector === 'breach' && /^breach(?:es)?:(\d+)/.exec(t.key)
      if (b) for (const c of this.q<{ id: number }>("SELECT id FROM sec_exposures WHERE kind = 'breach' AND status = 'open' AND email_id = ? LIMIT 20", Number(b[1]))) link(id, `cred:${c.id}`, 'One of the leaks in this finding.')
    }
    for (const n of this.d.anomaly.networkView().apps.filter((n) => n.remotes.some((r) => r.listed))) { add(`app:${n.app}`, 'app', n.app); for (const r of n.remotes.filter((r) => r.listed)) (add(`ip:${r.ip}`, 'ip', r.ip, 'high'), link(`app:${n.app}`, `ip:${r.ip}`, `Connected now. The address is on ${r.listed}.`)) }
    for (const e of this.events({ days: 14, limit: 12 })) { const id = `event:${e.id}`; add(id, 'event', e.title, e.severity); const a = e.account && this.accounts().find((x) => x.label === e.account); link(id, a ? `account:svc:${a.provider}` : 'device:this', a ? 'Happened on this account.' : 'Noticed on this Mac.') }
    return { nodes: [...nodes.values()], edges: [...edges.values()] }
  }
  explain(from: string, to: string): string[] | null { const g = this.graph(); return S.explainPath(g.nodes, g.edges, from, to) }
  briefing(): { level: 'info' | 'warn' | 'critical'; text: string }[] {
    const e = this.q<{ severity: Severity }>("SELECT severity FROM sec_exposures WHERE status = 'open' AND severity IN ('high','critical')").length
    return e ? [{ level: 'warn', text: `Cybersecurity: ${pl(e, 'exposed credential')} to replace.` }] : []
  }
  private openUrl(u: string): void {
    // Only the pages this module itself offers.
    if (!/^https:\/\//.test(u) && !/^(?:x-apple\.systempreferences|ms-settings|windowsdefender):/.test(u)) throw new Error('That link can’t be opened.')
    this.d.open(u)
  }
  handlers() {
    const n = (v: unknown) => z.number().int().positive().parse(v)
    const s = (v: unknown, max = 500) => z.string().max(max).parse(v)
    return {
      'sec.overview': () => this.overview(),
      'sec.check': (only?: string[]) => this.check(only?.length ? z.array(z.enum(TASKS.map((t) => t.id) as [TaskId, ...TaskId[]])).parse(only) : undefined),
      'sec.accounts': () => this.accounts(),
      'sec.addAccount': (o: { provider: string; name?: string; ident?: string }) => this.addAccount(o),
      'sec.removeAccount': (id: number) => this.removeAccount(n(id)),
      'sec.answer': (id: number, c: S.CheckId, ok: boolean | null) => this.answer(n(id), z.enum(S.CHECKS).parse(c), z.boolean().nullable().parse(ok)),
      'sec.credentials': () => this.credentials(),
      'sec.addEmail': (e: string) => this.addEmail(e),
      'sec.removeEmail': (id: number) => this.removeEmail(n(id)),
      'sec.checkPassword': (p: string) => this.checkPassword(p),
      'sec.decide': (id: number, status: 'open' | 'fixed' | 'ignored') => this.decide(n(id), z.enum(['open', 'fixed', 'ignored']).parse(status)),
      'sec.removeFolder': (id: number) => this.removeFolder(n(id)),
      'sec.saveRotation': (o: { label: string; changedAt?: number; everyDays: number }) => this.saveRotation(o),
      'sec.removeRotation': (id: number) => this.removeRotation(n(id)),
      'sec.devices': () => this.deviceView(),
      'sec.trust': (key: string, ok: boolean) => this.trust(s(key, 100), z.boolean().parse(ok)),
      'sec.permissions': () => this.permissions(),
      'sec.review': (kind: string, key: string, ok: boolean) => this.review(s(kind, 20), s(key, 600), z.boolean().parse(ok)),
      'sec.network': () => this.d.anomaly.networkView(),
      'sec.threats': () => ({ open: this.threats(), history: this.history(200) }),
      'sec.incidents': () => this.incidents(),
      'sec.case': (id: number) => this.case(n(id)),
      'sec.investigate': (id: number) => this.investigate(n(id)),
      'sec.stepDone': (id: number, step: string, done: boolean) => this.stepDone(n(id), s(step, 40), z.boolean().parse(done)),
      'sec.incidentReport': (id: number) => this.incidentReport(n(id)),
      'sec.report': (kind: 'daily' | 'weekly') => this.report(z.enum(['daily', 'weekly']).parse(kind)),
      'sec.reports': () => this.reports(),
      'sec.actions': () => this.actions(),
      'sec.propose': (kind: ActionKind, target: string, incidentId?: number | null) => this.propose(kind, target, incidentId ? n(incidentId) : null),
      'sec.approve': (id: number, confirmed: boolean) => this.approve(n(id), confirmed === true),
      'sec.decline': (id: number) => this.decline(n(id)),
      'sec.graph': () => this.graph(),
      'sec.explain': (a: string, b: string) => this.explain(s(a, 600), s(b, 600)),
      'sec.settings': () => this.settings(),
      'sec.setSettings': (p: Partial<S.SecSettings>) => this.setSettings(p),
      'sec.audit': () => this.d.anomaly.auditLog(),
      'sec.open': (url: string) => this.openUrl(s(url, 500))
    }
  }
}
/** "Chrome on Windows": enough to recognise a device, and stable across browser updates. */
export function agentName(ua: string | null): string {
  if (!ua) return 'Unknown device'
  if (/Electron|JARVIS/i.test(ua)) return `JARVIS app${/Mac/.test(ua) ? ' on Mac' : ''}`
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null
  const o = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh|Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null
  return b && o ? `${b} on ${o}` : b ?? o ?? (ua.split(/[/\s]/)[0].slice(0, 30) || 'Unknown device')
}
