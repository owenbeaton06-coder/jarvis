// Puts the JARVIS server and web app online (Fly.io + your Supabase project), then checks the live site.
//   npm run deploy                 send secrets, build and deploy, check (Fly.io)
//   npm run deploy -- --check URL  only check a running site
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const ENV = 'server/.env.production'
const REQUIRED = ['FLY_APP', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL', 'OWEN_OWNER_EMAILS']

export function parseEnv(text) {
  return Object.fromEntries(text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2')]))
}
/** Problems with the settings, in words; empty when ready. Never prints a value. */
export function problems(env) {
  const out = REQUIRED.filter((k) => !env[k]).map((k) => `${k} is empty`)
  if (env.FLY_APP && !/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(env.FLY_APP)) out.push('FLY_APP may only use lowercase letters, numbers and dashes')
  if (env.SUPABASE_URL && !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(env.SUPABASE_URL)) out.push('SUPABASE_URL should look like https://abc.supabase.co')
  if (env.DATABASE_URL && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL)) out.push('DATABASE_URL should start with postgresql://')
  if (/\[YOUR-PASSWORD\]/i.test(env.DATABASE_URL ?? '')) out.push('DATABASE_URL still contains [YOUR-PASSWORD]: put your database password there')
  if (env.JARVIS_MASTER_KEY && Buffer.from(env.JARVIS_MASTER_KEY, 'base64').length !== 32) out.push('JARVIS_MASTER_KEY is not a 32-byte key; leave it empty to have one made')
  return out
}
/** What an iPhone needs from the live site. */
export async function check(site) {
  const results = []
  const test = async (name, f) => {
    try {
      const why = await f()
      results.push({ name, ok: !why, why })
    } catch (e) {
      results.push({ name, ok: false, why: e instanceof Error ? e.message : String(e) })
    }
  }
  const get = (p) => fetch(site + p, { signal: AbortSignal.timeout(20_000) })
  await test('secure address (HTTPS)', async () => (site.startsWith('https://') ? null : 'the microphone, installing and notifications need https'))
  await test('server is running', async () => ((await get('/api/health')).ok ? null : 'no healthy answer'))
  await test('sign-in service is set', async () => ((await (await get('/api/config')).json()).supabaseUrl ? null : 'missing'))
  await test('account data is refused without signing in', async () => ((await get('/api/account')).status === 401 ? null : 'expected 401'))
  await test('installs as JARVIS', async () => {
    const m = await (await get('/manifest.webmanifest')).json()
    return m.name === 'JARVIS' && m.display === 'standalone' && (await get(m.icons[0].src)).headers.get('content-type') === 'image/png' ? null : 'manifest or icons are wrong'
  })
  await test('iPhone icon', async () => ((await get('/icons/apple-touch-icon.png')).headers.get('content-type') === 'image/png' ? null : 'missing'))
  await test('updates reach devices', async () => {
    const r = await get('/sw.js')
    return r.ok && /javascript/.test(r.headers.get('content-type') ?? '') && r.headers.get('cache-control') === 'no-cache' ? null : 'the service worker is missing or would be cached'
  })
  await test('the app page and its security headers', async () => {
    const r = await get('/app')
    return r.ok && r.headers.get('content-security-policy') && r.headers.get('strict-transport-security') ? null : 'missing'
  })
  return results
}

async function main() {
  const at = process.argv.indexOf('--check')
  const report = async (site) => {
    const r = await check(site.replace(/\/$/, ''))
    for (const x of r) console.log(`${x.ok ? '✓' : '✗'} ${x.name}${x.why ? `: ${x.why}` : ''}`)
    return r.every((x) => x.ok)
  }
  if (at > 0) process.exit((await report(process.argv[at + 1])) ? 0 : 1)

  if (!existsSync(ENV)) return stop(`Copy ${ENV}.example to ${ENV} and fill it in first (docs/MOBILE.md, step 3).`)
  let env = parseEnv(readFileSync(ENV, 'utf8'))
  const bad = problems(env)
  if (bad.length) return stop(`${ENV} is not ready:\n  - ${bad.join('\n  - ')}`)
  if (spawnSync('fly', ['version']).error) return stop('The Fly.io command is not installed. See docs/MOBILE.md, step 2.')
  if (spawnSync('fly', ['auth', 'whoami']).status !== 0) return stop('Sign in to Fly.io first: fly auth login')
  if (!env.JARVIS_MASTER_KEY) {
    const key = randomBytes(32).toString('base64')
    const text = readFileSync(ENV, 'utf8')
    writeFileSync(ENV, /^JARVIS_MASTER_KEY=.*$/m.test(text) ? text.replace(/^JARVIS_MASTER_KEY=.*$/m, () => `JARVIS_MASTER_KEY=${key}`) : `${text}\nJARVIS_MASTER_KEY=${key}\n`, { mode: 0o600 })
    env = { ...env, JARVIS_MASTER_KEY: key }
    console.log(`Made your JARVIS_MASTER_KEY and saved it in ${ENV}. Back that file up somewhere safe.`)
  }
  const { FLY_APP: app, ...secrets } = env
  const site = (secrets.PUBLIC_URL ||= `https://${app}.fly.dev`)
  const run = (cmd, args, input) => execFileSync(cmd, args, { stdio: [input ? 'pipe' : 'inherit', 'inherit', 'inherit'], input })
  if (spawnSync('fly', ['status', '--app', app]).status !== 0) run('fly', ['apps', 'create', app])
  // Through standard input, so no secret appears in the process list or shell history.
  run('fly', ['secrets', 'import', '--stage', '--app', app], Object.entries(secrets).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('\n'))
  const version = `${JSON.parse(readFileSync('package.json', 'utf8')).version}+${execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim()}`
  run('fly', ['deploy', '--app', app, '--ha=false', '--env', `JARVIS_VERSION=${version}`])
  const host = new URL(site).hostname
  if (!host.endsWith('.fly.dev')) run('fly', ['certs', 'add', host, '--app', app]) // prints the DNS records to add
  console.log(`\nChecking ${site}`)
  const ok = await report(site)
  console.log(ok ? `\nJARVIS is live: ${site}\nOpen it in Safari on your iPhone, then Share → Add to Home Screen.` : '\nDeployed, but something above needs attention.')
  process.exit(ok ? 0 : 1)
}
function stop(msg) {
  console.error(msg)
  process.exit(1)
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
