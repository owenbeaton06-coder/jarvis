// CYBERSECURITY CENTRE: the rules, free of any system access so every one can be tested with known answers.
// Two ideas run through all of it. A fact JARVIS read itself is "verified", something you ticked is "you said
// so", and anything else is unknown, never assumed. And a finding is "suspected" until you confirm it.
import type { Severity } from './anomaly'

export const SECTIONS = ['accounts', 'credentials', 'devices', 'permissions', 'network', 'threats', 'incidents'] as const
export type Basis = 'verified' | 'you' | 'unknown'
export type Standing = 'fact' | 'suspected' | 'confirmed'
export type AlertKind = 'breach' | 'signin' | 'permission' | 'vulnerability' | 'secret'

export interface SecSettings {
  enabled: boolean
  daily: boolean
  dailyHour: number
  weekly: boolean
  /** 0 = Sunday. */
  weekday: number
  /** Reads the headers of security emails in the mailbox already connected to JARVIS. Off until you allow it. */
  mailAlerts: boolean
  /** Downloads public lists (breaches, exploited flaws, Apple releases). Nothing about you is sent. */
  feeds: boolean
  /** Sends the whole address instead of a fragment of its fingerprint, for plans that need it. */
  fullAddress: boolean
  rotationDays: number
  notify: Record<AlertKind, boolean>
}
export const SEC_DEFAULTS: SecSettings = { enabled: true, daily: true, dailyHour: 9, weekly: true, weekday: 1, mailAlerts: false, feeds: true, fullAddress: false, rotationDays: 180, notify: { breach: true, signin: true, permission: true, vulnerability: true, secret: true } }

// ---------------------------------------------------------------- hiding things
/** "al••••@mail.test": enough to recognise, not enough to use. */
export function maskEmail(e: string): string {
  const [u, d] = e.trim().split('@')
  if (!d) return '••••'
  return `${u.slice(0, u.length > 3 ? 2 : 1)}••••@${d}`
}
export const maskIp = (ip: string): string => (ip.includes(':') ? `${ip.split(':').slice(0, 2).join(':')}:••••` : ip.replace(/\.\d+\.\d+$/, '.•.•'))

// ---------------------------------------------------------------- secrets in code
export interface SecretRule { id: string; label: string; re: RegExp; severity: Severity; rotate: string; generic?: boolean }
const R = (id: string, label: string, re: RegExp, severity: Severity, rotate: string, generic = false): SecretRule => ({ id, label, re, severity, rotate, generic })
export const SECRET_RULES: SecretRule[] = [
  R('private-key', 'Private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g, 'high', 'Create a new key pair and remove the old public key wherever it was added.'),
  R('aws', 'AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, 'high', 'AWS Console → IAM → Users → Security credentials: create a new key, then deactivate this one.'),
  R('github', 'GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g, 'high', 'GitHub → Settings → Developer settings → Personal access tokens: delete it and make a new one.'),
  R('anthropic', 'Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{24,}/g, 'high', 'Anthropic Console → API keys: disable it and create a new one.'),
  R('openai', 'OpenAI API key', /\bsk-(?:proj-|svcacct-)?(?!ant-)[A-Za-z0-9_-]{32,}/g, 'high', 'OpenAI dashboard → API keys: revoke it and create a new one.'),
  R('groq', 'Groq API key', /\bgsk_[A-Za-z0-9]{40,}\b/g, 'high', 'Groq Console → API Keys: delete it and create a new one.'),
  R('google', 'Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/g, 'medium', 'Google Cloud Console → APIs & Services → Credentials: regenerate it and restrict where it can be used.'),
  R('stripe', 'Stripe live key', /\b[sr]k_live_[0-9A-Za-z]{20,}\b/g, 'high', 'Stripe Dashboard → Developers → API keys: roll the key.'),
  R('slack', 'Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/g, 'high', 'Slack → your app → OAuth & Permissions: revoke the token.'),
  R('npm', 'npm token', /\bnpm_[A-Za-z0-9]{36}\b/g, 'high', 'npmjs.com → Access Tokens: delete it and create a new one.'),
  R('telegram', 'Telegram bot token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g, 'medium', 'Ask @BotFather to revoke the token.'),
  R('sendgrid', 'SendGrid key', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g, 'high', 'SendGrid → Settings → API Keys: delete it.'),
  R('notion', 'Notion token', /\b(?:ntn_|secret_)[A-Za-z0-9]{40,}\b/g, 'medium', 'Notion → Settings → Connections → your integration: refresh the secret.'),
  R('db-url', 'Database address with a password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:/@'"`]+:([^\s@'"`]{6,})@[^\s'"`]+/g, 'high', 'Change the database password, then update the apps that use it.'),
  R('assigned', 'Password or key written in a file', /(?:^|[\s,{;"'])(?:[A-Za-z0-9_.-]*(?:api[_-]?key|secret|token|passwd|password|private[_-]?key|access[_-]?key)[A-Za-z0-9_]*)["']?\s*[:=]\s*["'`]?([A-Za-z0-9_\-+/=.!@#$%^&*]{12,})/gi, 'medium', 'Change this value at the service it belongs to.', true)
]
/** Bits of unpredictability per character. Random keys score above 3.5, ordinary words well below. */
export function entropy(s: string): number {
  const n = new Map<string, number>()
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1)
  return -[...n.values()].reduce((a, k) => a + (k / s.length) * Math.log2(k / s.length), 0)
}
const FAKE = /example|sample|placeholder|dummy|changeme|change[_-]me|your[_-]?|xxxx|\*{4}|<[^>]+>|\.{3}|redacted|fake|test[_-]?(?:key|token|secret|password)|not[_-]?a[_-]?real|process\.env|import\.meta|os\.environ|getenv|\$\{|localhost|0123456789|123456789|abcdefgh/i
export interface SecretHit { rule: string; label: string; severity: Severity; line: number; hint: string; /** Only for making a fingerprint. Never stored, shown or logged. */ raw: string }
/** The start of a known prefix and the length: nothing that helps anyone use it. */
export const hintOf = (rule: string, raw: string): string => (rule === 'private-key' ? 'a private key block' : `${/^(?:AKIA|ASIA|gh[pousr]_|github_pat_|sk-ant-|sk-proj-|sk-|gsk_|AIza|[sr]k_live_|xox[a-z]-|npm_|SG\.|ntn_|secret_)/.exec(raw)?.[0] ?? ''}•••• (${raw.length} characters)`)
export function scanText(text: string): SecretHit[] {
  const out: SecretHit[] = []
  const taken: [number, number][] = []
  for (const r of SECRET_RULES) {
    r.re.lastIndex = 0
    for (const m of text.matchAll(r.re)) {
      const raw = m[1] ?? m[0]
      const at = m.index + m[0].lastIndexOf(raw)
      if (taken.some(([a, b]) => at < b && at + raw.length > a)) continue
      if (r.id !== 'private-key' && FAKE.test(raw)) continue
      if (r.id === 'db-url' && FAKE.test(m[0])) continue
      // "password = something" is only worth raising when the something looks random.
      if (r.generic && (entropy(raw) < 3.6 || !/\d/.test(raw) || !/[A-Za-z]/.test(raw) || /^[\w$]+(?:\.[\w$]+)+$/.test(raw) || /[(){}]/.test(text[at + raw.length] ?? ''))) continue
      // A key header with nothing under it is documentation or a pattern, not a key.
      if (r.id === 'private-key' && !/^[\s\\nr]*(?:[A-Za-z-]+: [^\n]*\n)*[\s\\nr]*[A-Za-z0-9+/=]{40,}/.test(text.slice(at + raw.length, at + raw.length + 400))) continue
      taken.push([at, at + raw.length])
      out.push({ rule: r.id, label: r.label, severity: r.severity, line: text.slice(0, at).split('\n').length, hint: hintOf(r.id, raw), raw: r.id === 'private-key' ? text.slice(at, at + 200) : raw })
    }
  }
  return out.sort((a, b) => a.line - b.line)
}
/** Where a key sits decides how bad it is: in git it is likely already copied elsewhere. */
export function secretSeverity(base: Severity, where: { tracked: boolean; ignored: boolean; envFile: boolean; test?: boolean }): { severity: Severity; why: string } {
  if (where.test && !where.ignored) return { severity: 'low', why: 'It is in a test file, where keys are usually made up. If this one is real, replace it.' }
  if (where.tracked) return { severity: base === 'medium' ? 'medium' : 'high', why: 'The file is saved in git, so the key is in the project’s history and in every copy of it, even if you delete it now.' }
  if (where.ignored || where.envFile) return { severity: 'info', why: where.ignored ? 'Git ignores this file, so the key stays on this Mac. That is the usual place for it.' : 'A settings file outside git. Make sure it never gets shared.' }
  return { severity: 'low', why: 'The file is not in git, but nothing stops it from being added later.' }
}

// ---------------------------------------------------------------- passwords
export interface PasswordAdvice { score: 0 | 1 | 2 | 3 | 4; label: string; tips: string[] }
const COMMON = /^(?:password|qwerty|letmein|welcome|admin|iloveyou|dragon|monkey|abc123|football|baseball|master|sunshine|princess|jarvis)/i
export function passwordAdvice(p: string): PasswordAdvice {
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length
  const pool = (/[a-z]/.test(p) ? 26 : 0) + (/[A-Z]/.test(p) ? 26 : 0) + (/\d/.test(p) ? 10 : 0) + (/[^A-Za-z0-9]/.test(p) ? 30 : 0)
  let bits = p.length * Math.log2(Math.max(2, pool))
  const tips: string[] = []
  if (COMMON.test(p)) ((bits = Math.min(bits, 20)), tips.push('It starts with one of the first words attackers try.'))
  if (/(.)\1{2,}/.test(p)) ((bits *= 0.7), tips.push('Repeated characters add length but little strength.'))
  if (/(?:0123|1234|2345|3456|4567|5678|6789|abcd|qwer|asdf)/i.test(p)) ((bits *= 0.7), tips.push('Runs like 1234 or qwer are guessed first.'))
  if (/(?:19|20)\d\d/.test(p)) ((bits *= 0.9), tips.push('A year is easy to guess.'))
  if (p.length < 12) tips.push('Use at least 12 characters. Four random words work well.')
  if (kinds === 1 && p.length < 20) tips.push('Mix in other kinds of characters, or make it longer.')
  const score = (bits < 28 ? 0 : bits < 45 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4) as PasswordAdvice['score']
  return { score, label: ['Very weak', 'Weak', 'Fair', 'Good', 'Strong'][score], tips }
}
/** Finds one suffix in a Pwned Passwords answer. Padding rows count as zero. */
export function pwnedCount(body: string, suffix: string): number {
  for (const l of body.split('\n')) {
    const [s, n] = l.trim().split(':')
    if (s?.toUpperCase() === suffix.toUpperCase()) return Number(n) || 0
  }
  return 0
}

// ---------------------------------------------------------------- accounts
export const CHECKS = ['mfa', 'passkey', 'recovery', 'unique', 'apps', 'sessions'] as const
export type CheckId = (typeof CHECKS)[number]
export const CHECK_INFO: Record<CheckId, { label: string; why: string; weight: number }> = {
  mfa: { label: 'Two-step verification', why: 'Stops someone who has your password.', weight: 35 },
  passkey: { label: 'Passkey', why: 'Can’t be typed into a fake website.', weight: 10 },
  recovery: { label: 'Recovery email and phone', why: 'Lets you back in, and an old one lets someone else in.', weight: 20 },
  unique: { label: 'Password used nowhere else', why: 'One leaked website can’t open this account.', weight: 20 },
  apps: { label: 'Connected apps reviewed', why: 'Old apps can keep access for years.', weight: 8 },
  sessions: { label: 'Signed-in devices reviewed', why: 'Shows anyone else who is signed in.', weight: 7 }
}
export interface ProviderInfo {
  id: string
  name: string
  domains: string[]
  /** Addresses this company really sends security mail from. */
  senders: string[]
  links: Partial<Record<CheckId | 'home', string>>
  /** What its public service lets an app like JARVIS read. */
  api: string
  recheckDays: number
}
const NOAPI = 'does not let apps read sign-in history, two-step status, passkeys or recovery details of personal accounts. Check them on its own page and tick them here.'
export const PROVIDERS: ProviderInfo[] = [
  { id: 'google', name: 'Google', domains: ['google.com', 'gmail.com', 'youtube.com'], senders: ['accounts.google.com'], links: { home: 'https://myaccount.google.com/security', mfa: 'https://myaccount.google.com/signinoptions/two-step-verification', passkey: 'https://myaccount.google.com/signinoptions/passkeys', recovery: 'https://myaccount.google.com/security', apps: 'https://myaccount.google.com/connections', sessions: 'https://myaccount.google.com/device-activity' }, api: `Google ${NOAPI}`, recheckDays: 90 },
  { id: 'apple', name: 'Apple', domains: ['apple.com', 'icloud.com'], senders: ['id.apple.com', 'email.apple.com'], links: { home: 'https://account.apple.com', mfa: 'https://account.apple.com', recovery: 'https://account.apple.com', apps: 'https://account.apple.com', sessions: 'https://account.apple.com' }, api: `Apple ${NOAPI}`, recheckDays: 90 },
  { id: 'microsoft', name: 'Microsoft', domains: ['microsoft.com', 'hotmail.com', 'hotmail.ca', 'outlook.com', 'live.com', 'live.ca', 'xbox.com'], senders: ['accountprotection.microsoft.com'], links: { home: 'https://account.microsoft.com/security', mfa: 'https://account.live.com/proofs/manage/additional', passkey: 'https://account.live.com/proofs/manage/additional', recovery: 'https://account.live.com/proofs/manage/additional', apps: 'https://account.live.com/consent/Manage', sessions: 'https://account.live.com/Activity' }, api: `Microsoft ${NOAPI}`, recheckDays: 90 },
  { id: 'github', name: 'GitHub', domains: ['github.com'], senders: ['github.com'], links: { home: 'https://github.com/settings/security', mfa: 'https://github.com/settings/security', passkey: 'https://github.com/settings/security', recovery: 'https://github.com/settings/emails', apps: 'https://github.com/settings/applications', sessions: 'https://github.com/settings/sessions' }, api: 'GitHub shares two-step status, keys, email addresses and code alerts with a read-only token. Its sign-in log, passkeys and connected apps are only on its website.', recheckDays: 90 },
  { id: 'facebook', name: 'Facebook', domains: ['facebook.com', 'meta.com'], senders: ['facebookmail.com'], links: { home: 'https://accountscenter.facebook.com/password_and_security' }, api: `Facebook ${NOAPI}`, recheckDays: 180 },
  { id: 'instagram', name: 'Instagram', domains: ['instagram.com'], senders: ['mail.instagram.com'], links: { home: 'https://accountscenter.instagram.com/password_and_security' }, api: `Instagram ${NOAPI}`, recheckDays: 180 },
  { id: 'discord', name: 'Discord', domains: ['discord.com', 'discordapp.com'], senders: ['discord.com', 'discordapp.com'], links: { home: 'https://discord.com/channels/@me' }, api: `Discord ${NOAPI}`, recheckDays: 180 },
  { id: 'amazon', name: 'Amazon', domains: ['amazon.com', 'amazon.ca'], senders: ['amazon.com', 'amazon.ca'], links: { home: 'https://www.amazon.com/gp/css/homepage.html' }, api: `Amazon ${NOAPI}`, recheckDays: 180 },
  { id: 'paypal', name: 'PayPal', domains: ['paypal.com'], senders: ['paypal.com', 'paypal.ca'], links: { home: 'https://www.paypal.com/myaccount/security' }, api: `PayPal ${NOAPI}`, recheckDays: 90 },
  { id: 'linkedin', name: 'LinkedIn', domains: ['linkedin.com'], senders: ['linkedin.com'], links: { home: 'https://www.linkedin.com/mypreferences/d/categories/sign-in-and-security' }, api: `LinkedIn ${NOAPI}`, recheckDays: 180 },
  { id: 'x', name: 'X', domains: ['x.com', 'twitter.com'], senders: ['x.com', 'twitter.com'], links: { home: 'https://x.com/settings/security' }, api: `X ${NOAPI}`, recheckDays: 180 },
  { id: 'steam', name: 'Steam', domains: ['steampowered.com', 'steamcommunity.com'], senders: ['steampowered.com'], links: { home: 'https://store.steampowered.com/account' }, api: `Steam ${NOAPI}`, recheckDays: 180 },
  { id: 'chess', name: 'Chess.com', domains: ['chess.com'], senders: ['chess.com'], links: { home: 'https://www.chess.com/settings' }, api: `Chess.com ${NOAPI}`, recheckDays: 180 },
  { id: 'jarvis', name: 'JARVIS account', domains: [], senders: [], links: {}, api: 'JARVIS reads its own signed-in devices and sessions directly.', recheckDays: 90 }
]
export const provider = (id: string): ProviderInfo | undefined => PROVIDERS.find((p) => p.id === id)
export interface Check { check: CheckId; ok: boolean | null; basis: Basis; at: number | null; /** Your tick is old enough to look again. */ stale: boolean }
export function accountScore(cs: Pick<Check, 'check' | 'ok'>[]): { score: number | null; known: number } {
  const seen = cs.filter((c) => c.ok !== null)
  const w = (xs: typeof cs) => xs.reduce((a, c) => a + CHECK_INFO[c.check].weight, 0)
  return { score: seen.length ? Math.round((w(seen.filter((c) => c.ok)) / w(seen)) * 100) : null, known: Math.round((w(seen) / w(CHECKS.map((check) => ({ check, ok: null })))) * 100) }
}

// ---------------------------------------------------------------- sign-in alerts that arrive by email
export type MailAlertKind = 'signin' | 'blocked' | 'password' | 'recovery' | 'mfa' | 'app' | 'key' | 'lookalike'
export interface MailAlert { provider: string; kind: MailAlertKind; severity: Severity; confidence: number; title: string; why: string }
const SUBJECT: [MailAlertKind, RegExp][] = [
  ['blocked', /suspicious (?:sign[- ]?in|login|activity)|(?:sign[- ]?in|login) (?:attempt )?(?:was )?(?:blocked|prevented)|critical security alert|unusual (?:sign[- ]?in|login) activity/i],
  ['recovery', /recovery (?:email|phone|information)|security info(?:rmation)? (?:was|has been)? ?(?:added|changed|removed|replaced)|(?:email address|phone number) (?:was |has been )?(?:changed|added|removed)/i],
  ['mfa', /(?:two|2)[- ](?:step|factor)[^.]{0,40}(?:off|disabled|removed|on|enabled|added|changed)|passkey (?:was )?(?:added|created|removed)|authenticator/i],
  ['password', /password (?:was |has been )?(?:changed|reset|updated)|changed your password/i],
  ['key', /(?:ssh|public|access|personal access) (?:key|token)[^.]{0,40}(?:added|created|regenerated)|new (?:ssh|public) key/i],
  ['app', /(?:third[- ]party|oauth|new) (?:github |oauth )?(?:app|application)[^.]{0,60}(?:added|access|authori[sz]ed|connected)|(?:was granted|granted) access|app password/i],
  ['signin', /new (?:sign[- ]?in|login|device)|(?:sign[- ]?in|login|logged in|signed in) (?:from|on|to|was)|(?:was|is being) used to sign in|security alert|verify your device|did you (?:just )?(?:sign|log) in/i]
]
const KIND: Record<MailAlertKind, { t: (p: string) => string; severity: Severity; confidence: number; why: string }> = {
  signin: { t: (p) => `${p} reported a sign-in`, severity: 'medium', confidence: 0.35, why: 'Most of these are you, on a new phone, browser or network.' },
  blocked: { t: (p) => `${p} reported a suspicious sign-in`, severity: 'high', confidence: 0.6, why: 'The company itself thought this looked wrong.' },
  password: { t: (p) => `${p} says a password was changed`, severity: 'high', confidence: 0.35, why: 'Harmless if you changed it, serious if you didn’t.' },
  recovery: { t: (p) => `${p} says recovery details changed`, severity: 'high', confidence: 0.4, why: 'Changing these is how a thief keeps an account.' },
  mfa: { t: (p) => `${p} says two-step verification or a passkey changed`, severity: 'medium', confidence: 0.4, why: 'Harmless if you did it.' },
  app: { t: (p) => `${p} says an app was given access`, severity: 'medium', confidence: 0.35, why: 'An app can keep reading your account until you remove it.' },
  key: { t: (p) => `${p} says an access key was added`, severity: 'high', confidence: 0.4, why: 'A key works without your password.' },
  lookalike: { t: (p) => `An email pretends to be from ${p}`, severity: 'medium', confidence: 0.6, why: 'It uses the company’s name but comes from an address the company does not use. Don’t open its links.' }
}
const inDomain = (host: string, d: string) => host === d || host.endsWith(`.${d}`)
const SCARE = /security|suspicious|unusual|verif(?:y|ication)|locked|suspended|sign[- ]?in|log[- ]?in|password|unauthori[sz]ed/i
/** Reads only the sender and the subject. The sender's address can be forged, so nothing here is called proof. */
export function mailAlert(m: { from: string; fromEmail: string; subject: string }): MailAlert | null {
  const host = m.fromEmail.toLowerCase().split('@').pop() ?? ''
  const p = PROVIDERS.find((x) => x.senders.some((s) => inDomain(host, s)))
  if (p) {
    const k = SUBJECT.find(([, re]) => re.test(m.subject))?.[0]
    if (!k) return null
    const i = KIND[k]
    return { provider: p.id, kind: k, severity: i.severity, confidence: i.confidence, title: i.t(p.name), why: i.why }
  }
  // A company's name in the sender, a frightening subject, and an address that is not theirs.
  const name = m.from.replace(/<[^>]*>/, '').replace(/["']/g, '').trim()
  const claimed = PROVIDERS.find((x) => x.id !== 'x' && x.id !== 'jarvis' && new RegExp(`^${x.name.replace('.', '\\.')}(?:\\s|$)`, 'i').test(name))
  if (!claimed || !SCARE.test(m.subject) || claimed.domains.some((d) => inDomain(host, d))) return null
  const i = KIND.lookalike
  return { provider: claimed.id, kind: 'lookalike', severity: i.severity, confidence: i.confidence, title: i.t(claimed.name), why: i.why }
}
/** One Gmail search that returns only security mail, so nothing else is read. */
export const gmailQuery = (days: number): string => `newer_than:${days}d {${PROVIDERS.flatMap((p) => p.senders).map((s) => `from:${s}`).join(' ')} subject:"security alert" subject:"unusual sign-in" subject:"verify your account" subject:"suspicious sign"}`

// ---------------------------------------------------------------- breaches
export interface Breach { name: string; title: string; domain: string; date: string; added: string; count: number; data: string[]; verified: boolean }
export function parseBreaches(j: unknown): Breach[] {
  if (!Array.isArray(j)) return []
  return j.flatMap((b) => {
    const o = b as Record<string, unknown>
    if (typeof o.Name !== 'string' || o.IsFabricated === true || o.IsRetired === true || o.IsSpamList === true) return []
    return [{ name: o.Name, title: String(o.Title ?? o.Name), domain: String(o.Domain ?? '').toLowerCase(), date: String(o.BreachDate ?? ''), added: String(o.AddedDate ?? ''), count: Number(o.PwnCount) || 0, data: Array.isArray(o.DataClasses) ? o.DataClasses.map(String) : [], verified: o.IsVerified === true }]
  })
}
export const breachSeverity = (b: Pick<Breach, 'data'>): Severity => (b.data.some((d) => /password|credit card|bank|security question|government|social security/i.test(d)) ? 'high' : 'medium')
export const breachesFor = (domains: string[], all: Breach[]): Breach[] => all.filter((b) => b.domain && domains.includes(b.domain))

// ---------------------------------------------------------------- browser extensions
export interface ExtFacts { id: string; name: string; version: string; browser: string; permissions: string[]; hosts: string[]; store: boolean | null; enabled: boolean | null }
export function extensionRisk(e: Pick<ExtFacts, 'permissions' | 'hosts' | 'store'>): { severity: Severity; reasons: string[] } {
  const all = [...e.permissions, ...e.hosts]
  const every = all.some((p) => p === '<all_urls>' || /^(?:\*|https?):\/\/\*\/\*?$/.test(p))
  const has = (p: string) => e.permissions.includes(p)
  const reasons: string[] = []
  if (every) reasons.push('Can read and change every website you visit')
  if (has('debugger')) reasons.push('Can control the browser like a developer tool')
  if (has('nativeMessaging')) reasons.push('Can talk to a program on this computer')
  if (has('cookies') && every) reasons.push('Can read the cookies that keep you signed in')
  if (has('proxy')) reasons.push('Can send your traffic through another server')
  if (has('history')) reasons.push('Can read your browsing history')
  if (has('clipboardRead')) reasons.push('Can read what you copy')
  if (has('management')) reasons.push('Can switch other extensions on and off')
  if (e.store === false) reasons.push('Was not installed from the browser’s store')
  const strong = has('debugger') || (every && (has('cookies') || has('proxy') || e.store === false))
  return { severity: strong ? 'medium' : reasons.length ? 'low' : 'info', reasons }
}

// ---------------------------------------------------------------- things that start by themselves
export interface StartupFact { key: string; kind: 'launch' | 'cron' | 'profile' | 'extension' | 'login'; label: string; path: string | null; program: string | null; args: string; signed: 'apple' | 'developer' | 'adhoc' | 'unsigned' | 'unknown' | null; by: string | null; exists: boolean | null; editable: boolean; system: boolean }
const FETCH_RUN = /(?:curl|wget)[^|;&]*\|\s*(?:ba|z)?sh|base64\s+(?:-d|--decode|-D)|osascript\s+-e|python3?\s+-c|\bnc\s+-|\/dev\/tcp\//i
/** Never says "malicious": it lists what is unusual, and how many independent signs agree. */
export function startupRisk(f: StartupFact, oddPlace: string | null): { severity: Severity; confidence: number; reasons: string[] } {
  const reasons: string[] = []
  let n = 0
  const cmd = `${f.program ?? ''} ${f.args}`
  if (FETCH_RUN.test(cmd)) ((n += 3), reasons.push('Downloads or decodes something and runs it straight away'))
  if (oddPlace) ((n += 2), reasons.push(`Its program ${oddPlace}`))
  if (f.signed === 'unsigned') ((n += 1), reasons.push('Its program has no signature'))
  if (f.system && /^com\.apple\./.test(f.label) && f.signed && f.signed !== 'apple' && f.signed !== 'unknown') ((n += 3), reasons.push('Uses Apple’s name but is not signed by Apple'))
  if (f.exists === false) reasons.push('Its program is gone, probably left over from an app you removed')
  if (f.kind === 'cron') ((n += 1), reasons.push('A scheduled command. Few Mac apps use these today'))
  return { severity: n >= 4 ? 'high' : n >= 2 ? 'medium' : reasons.length ? 'low' : 'info', confidence: Math.min(0.85, 0.35 + n * 0.12), reasons }
}

// ---------------------------------------------------------------- versions and known flaws
export const cmpVersion = (a: string, b: string): number => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}
export interface MacRelease { version: string; name: string; date: string | null }
/** The macOS rows of Apple's "security releases" page, newest first. */
export function parseAppleReleases(html: string): MacRelease[] {
  const text = html.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ')
  const out: MacRelease[] = []
  for (const m of text.matchAll(/macOS ((?:[A-Z][a-z]+ ){1,3})(\d+(?:\.\d+){0,2})(?![\d.])(?! (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))(?=([\s\S]{0,260}))/g)) {
    const d = /(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{4})/.exec(m[3])
    if (!d || out.some((r) => r.version === m[2])) continue
    out.push({ version: m[2], name: m[1].trim(), date: new Date(`${d[1]} ${d[2]} ${d[3]} UTC`).toISOString().slice(0, 10) })
  }
  return out
}
export interface OsState { installed: string; newest: string | null; latestOverall: string | null; state: 'current' | 'behind' | 'unsupported' | 'unknown'; releasedAt: string | null }
export function osState(installed: string, rs: MacRelease[]): OsState {
  const major = (v: string) => Number(v.split('.')[0])
  const top = (xs: MacRelease[]) => [...xs].sort((a, b) => cmpVersion(b.version, a.version))[0]
  const same = top(rs.filter((r) => major(r.version) === major(installed)))
  const all = top(rs)
  if (!all) return { installed, newest: null, latestOverall: null, state: 'unknown', releasedAt: null }
  if (!same) return { installed, newest: null, latestOverall: all.version, state: major(installed) < major(all.version) - 2 ? 'unsupported' : 'unknown', releasedAt: null }
  return { installed, newest: same.version, latestOverall: all.version, state: cmpVersion(installed, same.version) < 0 ? 'behind' : 'current', releasedAt: same.date }
}
export interface Kev { cve: string; vendor: string; product: string; name: string; added: string; what: string; todo: string; ransomware: boolean }
export function parseKev(j: unknown): Kev[] {
  const v = (j as { vulnerabilities?: unknown })?.vulnerabilities
  if (!Array.isArray(v)) return []
  return (v as Record<string, unknown>[]).filter((x) => typeof x.cveID === 'string' && typeof x.dateAdded === 'string').map((x) => ({ cve: x.cveID as string, vendor: String(x.vendorProject ?? ''), product: String(x.product ?? ''), name: String(x.vulnerabilityName ?? ''), added: x.dateAdded as string, what: String(x.shortDescription ?? ''), todo: String(x.requiredAction ?? ''), ransomware: x.knownRansomwareCampaignUse === 'Known' }))
}
const APP_RULES: { app: RegExp; kev: (k: Kev) => boolean }[] = [
  { app: /^(?:Google Chrome|Brave Browser|Microsoft Edge|Arc|Vivaldi|Opera|Chromium)$/, kev: (k) => /google/i.test(k.vendor) && /chrom/i.test(k.product) },
  { app: /^Firefox/, kev: (k) => /mozilla/i.test(k.vendor) },
  { app: /^zoom\.us$/, kev: (k) => /^zoom/i.test(k.vendor) },
  { app: /^Microsoft (?:Word|Excel|PowerPoint|Outlook)$/, kev: (k) => /microsoft/i.test(k.vendor) && /office|word|excel|powerpoint|outlook/i.test(k.product) },
  { app: /^Adobe Acrobat/, kev: (k) => /adobe/i.test(k.vendor) && /acrobat|reader/i.test(k.product) },
  { app: /^WhatsApp$/, kev: (k) => /whatsapp|meta/i.test(k.vendor) && /whatsapp/i.test(k.product) },
  { app: /^VLC$/, kev: (k) => /videolan/i.test(k.vendor) },
  { app: /^(?:TeamViewer|AnyDesk)$/, kev: (k) => /teamviewer|anydesk/i.test(k.vendor) }
]
export interface AppCopy { name: string; version: string; updatedAt: number; path: string }
/** Old flaws are sometimes listed years later; a copy newer than the flaw's own year already has that fix.
 *  Apps whose copy on this Mac is older than a flaw attackers are known to use. The list has no fixed version, so this is a suspicion. */
export function outdatedApps(apps: AppCopy[], kev: Kev[], since: string): { app: AppCopy; flaws: Kev[] }[] {
  return apps.flatMap((app) => {
    const r = APP_RULES.find((x) => x.app.test(app.name))
    const flaws = r ? kev.filter((k) => k.added >= since && Date.parse(k.added) > app.updatedAt && Number(k.cve.slice(4, 8)) >= new Date(app.updatedAt).getFullYear() && r.kev(k)) : []
    return flaws.length ? [{ app, flaws }] : []
  })
}

// ---------------------------------------------------------------- posture
export interface DeviceCheck { id: string; label: string; ok: boolean | null; weight: number; detail: string; fix: string; pane: string | null }
export interface ScorePart { id: string; label: string; score: number | null; /** 0–1: how much of this area JARVIS can see. */ seen: number; weight: number; reasons: string[] }
export interface Posture { score: number | null; coverage: number; label: string; parts: ScorePart[]; cap: string | null }
export function deviceScore(cs: DeviceCheck[]): { score: number | null; seen: number } {
  const t = cs.reduce((a, c) => a + c.weight, 0)
  const k = cs.filter((c) => c.ok !== null)
  const kw = k.reduce((a, c) => a + c.weight, 0)
  return { score: kw ? Math.round((k.filter((c) => c.ok).reduce((a, c) => a + c.weight, 0) / kw) * 100) : null, seen: t ? kw / t : 0 }
}
/** Unknown areas lower coverage, not the score. An open critical problem limits the score whatever else is fine. */
export function posture(parts: ScorePart[], open: { severity: Severity; standing: Standing }[]): Posture {
  const seen = parts.filter((p) => p.score !== null)
  const w = seen.reduce((a, p) => a + p.weight * p.seen, 0)
  const total = parts.reduce((a, p) => a + p.weight, 0)
  const coverage = total ? parts.reduce((a, p) => a + p.weight * (p.score === null ? 0 : p.seen), 0) / total : 0
  if (!w) return { score: null, coverage, label: 'Not checked yet', parts, cap: null }
  let score = Math.round(seen.reduce((a, p) => a + p.score! * p.weight * p.seen, 0) / w)
  let cap: string | null = null
  const lim = (n: number, why: string) => { if (score > n) ((score = n), (cap = why)) }
  if (open.some((o) => o.severity === 'critical' && o.standing !== 'suspected')) lim(35, 'Held at 35 while a critical problem is open.')
  else if (open.some((o) => o.severity === 'critical')) lim(55, 'Held at 55 until a possible critical threat is checked.')
  else if (open.some((o) => o.severity === 'high')) lim(75, 'Held at 75 while something serious is open.')
  return { score, coverage, label: score >= 85 ? 'Strong' : score >= 70 ? 'Good' : score >= 50 ? 'Needs work' : 'At risk', parts, cap }
}

// ---------------------------------------------------------------- how sure, and what to do
/** Detectors that report something JARVIS read directly. The reading is a fact; what it means may not be. */
const FACTS = new Set(['posture', 'sharing', 'mac-account', 'admin', 'permission', 'protected-file', 'connected-service', 'breach', 'secret', 'os-update', 'pwned-key', 'github-alert', 'extension', 'folder-gone', 'custom'])
export function standing(a: { detector: string; status: string }): Standing {
  return a.status === 'confirmed' ? 'confirmed' : FACTS.has(a.detector) ? 'fact' : 'suspected'
}
export const STANDING_LABEL: Record<Standing, string> = { fact: 'Verified fact', suspected: 'Suspected, not proven', confirmed: 'Confirmed by you' }
export interface PlanStep { id: string; text: string; /** contain first, then fix, then prevent */ phase: 'check' | 'contain' | 'fix' | 'prevent'; url?: string }
const step = (id: string, phase: PlanStep['phase'], text: string, url?: string): PlanStep => ({ id, phase, text, ...(url ? { url } : {}) })
export function playbook(detectors: string[], providerId?: string): PlanStep[] {
  const has = (r: RegExp) => detectors.some((d) => r.test(d))
  const p = provider(providerId ?? '')
  const out: PlanStep[] = []
  if (has(/^(?:signin-alert|unknown-device|remote-login|failed-logins|auth-rate)$/)) out.push(
    step('was-it-you', 'check', 'Decide whether this was you: a new phone, browser, VPN or trip explains most of these.'),
    step('sessions', 'contain', p ? `If it wasn’t you, open ${p.name} yourself (not from the email) and sign out devices you don’t know.` : 'If it wasn’t you, sign out devices you don’t know.', p?.links.sessions ?? p?.links.home),
    step('password', 'fix', 'Change the password to a new one you use nowhere else.', p?.links.home),
    step('recovery', 'fix', 'Check that the recovery email and phone are still yours.', p?.links.recovery ?? p?.links.home),
    step('mfa', 'prevent', 'Turn on two-step verification or a passkey.', p?.links.mfa ?? p?.links.home))
  if (has(/^lookalike$/)) out.push(step('dont-click', 'contain', 'Don’t open the links or reply. Report it as phishing in your mail app.'), step('typed', 'check', 'If you already typed a password there, change it on the real site now.', p?.links.home))
  if (has(/^breach$/)) out.push(step('change', 'fix', 'Change that password, and any other account that uses the same one.', p?.links.home), step('mfa', 'prevent', 'Turn on two-step verification for the account.', p?.links.mfa), step('watch', 'check', 'Expect convincing scam emails that quote your real details.'))
  if (has(/^(?:secret|github-alert|pwned-key)$/)) out.push(step('rotate', 'contain', 'Make a new key at the service and switch the old one off. Deleting it from the file is not enough.'), step('remove', 'fix', 'Take it out of the code and keep it in a file git ignores.'), step('usage', 'check', 'Look at the service’s usage page for activity you don’t recognise.'))
  if (has(/^(?:threat-ip|upload|new-network-app)$/)) out.push(step('app', 'check', 'Do you know this app, and did you open it?'), step('quit', 'contain', 'If not, quit the app and see whether the connection stops.'), step('remove-app', 'fix', 'Remove an app you don’t recognise.'))
  if (has(/^(?:finding|new-program|new-executable|persistence)$/)) out.push(step('know', 'check', 'Do you recognise the program? Developer tools you built yourself are often unsigned.'), step('stop', 'contain', 'If not, stop it from starting or move it to quarantine. JARVIS asks first and can undo it.'), step('since', 'check', 'Think about what you installed around the time it appeared.'))
  if (has(/^(?:permission|extension)$/)) out.push(step('need', 'check', 'Does it need this access to do its job?'), step('take', 'fix', 'If not, take the permission away or remove it.'))
  if (has(/^(?:posture|sharing|mac-account|admin|protected-file)$/)) out.push(step('you-changed', 'check', 'Did you, or an installer you ran, change this?'), step('back', 'fix', 'If not, change it back in System Settings and change your Mac’s password.'))
  if (has(/^(?:os-update|vuln-app)$/)) out.push(step('update', 'fix', 'Install the update.'), step('auto', 'prevent', 'Turn on automatic updates.'))
  if (!out.length) out.push(step('look', 'check', 'Read the evidence and decide whether you recognise it.'))
  const order = ['check', 'contain', 'fix', 'prevent']
  return [...new Map(out.map((s) => [s.id, s])).values()].sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase))
}

// ---------------------------------------------------------------- relationships
export interface GNode { id: string; type: 'incident' | 'threat' | 'event' | 'account' | 'credential' | 'device' | 'app' | 'ip'; label: string; severity: Severity | null; ref: number | null }
export interface GEdge { a: string; b: string; why: string }
/** The shortest chain between two things, with the reason for every link. Null when nothing connects them. */
export function explainPath(nodes: GNode[], edges: GEdge[], from: string, to: string): string[] | null {
  const name = new Map(nodes.map((n) => [n.id, n.label]))
  const prev = new Map<string, { at: string; why: string } | null>([[from, null]])
  const q = [from]
  while (q.length) {
    const x = q.shift()!
    if (x === to) {
      const out: string[] = []
      for (let c = to, p = prev.get(c); p; c = p.at, p = prev.get(c)) out.unshift(`${name.get(p.at)} → ${name.get(c)}: ${p.why}`)
      return out
    }
    for (const e of edges) {
      const o = e.a === x ? e.b : e.b === x ? e.a : null
      if (o && !prev.has(o)) (prev.set(o, { at: x, why: e.why }), q.push(o))
    }
  }
  return null
}
