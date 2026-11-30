// Run the JARVIS account server and website on this Mac (development), with a persistent local
// sign-in service standing in for Supabase. Data lives in server/data. Usage: npm run local
// Accounts listed in server/data/local.env as JARVIS_COMPED_EMAILS=you@example.com get Ultra.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const data = join(root, 'server', 'data')
mkdirSync(data, { recursive: true })
const keyFile = join(data, 'dev-master.key')
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('base64'), { mode: 0o600 })
const extra = existsSync(join(data, 'local.env'))
  ? Object.fromEntries(readFileSync(join(data, 'local.env'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  : {}
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const auth = spawn('node', ['server/scripts/dev-auth.mjs'], { cwd: root, env: { ...env, PORT: '9999', DEV_AUTH_FILE: join(data, 'dev-auth.json') }, stdio: 'inherit' })
const server = spawn('node', ['server/dist/index.js'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...env, SUPABASE_URL: 'http://localhost:9999', SUPABASE_ANON_KEY: 'dev', JARVIS_MASTER_KEY: readFileSync(keyFile, 'utf8').trim(), DATABASE_URL: `pglite:${join(data, 'hub')}`, DATA_DIR: data, PORT: '8787', WEB_ROOT: join(root, 'out', 'web'), RELEASES_DIR: join(root, 'server', 'releases'), MODELS_DIR: join(root, 'resources', 'models'), ...extra }
})
const stop = () => (auth.kill(), server.kill(), process.exit(0))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
auth.on('exit', (c) => (console.error(`[local] sign-in service exited (${c})`), server.kill(), process.exit(c ?? 1)))
server.on('exit', (c) => (console.error(`[local] server exited (${c})`), auth.kill(), process.exit(c ?? 1)))
