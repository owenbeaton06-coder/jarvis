// Desktop control. Everything here is permission-gated; destructive or external actions
// always require an explicit approval card, and every call is in the activity log.
import { readAny } from '../files/readers'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync, renameSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { defineTool, type Tool, type ToolContext } from './registry'

// ---------- paths & permissions ----------

export function expandPath(p: string, home: string): string {
  const t = p.trim()
  if (t === '~') return home
  if (t.startsWith('~/')) return join(home, t.slice(2))
  return isAbsolute(t) ? resolve(t) : resolve(home, t)
}

const within = (child: string, parent: string) => {
  const r = relative(parent, child)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** True when the user has pre-approved this path: an allowed folder or a file they picked/dropped. */
export function isPreApproved(path: string, ctx: Pick<ToolContext, 'settings' | 'grantedPaths' | 'homeDir'>): boolean {
  if (ctx.grantedPaths.has(path)) return true
  return ctx.settings().allowedFolders.some((f) => within(path, expandPath(f, ctx.homeDir)))
}

const SENSITIVE = [/\/\.ssh(\/|$)/, /\/\.gnupg(\/|$)/, /\/\.aws(\/|$)/, /\/Library\/Keychains(\/|$)/, /\/\.config\/gh(\/|$)/, /\/\.netrc$/, /\/\.env(\.|$)/, /\/Library\/Application Support\/JARVIS(\/|$)/i]
const isSensitive = (p: string) => SENSITIVE.some((r) => r.test(p))

// ---------- shell safety ----------

const DANGER: [RegExp, string][] = [
  [/(^|[;&|\s])sudo\b/, 'runs with administrator privileges'],
  [/(^|[;&|\s])rm\s/, 'deletes files'],
  [/(^|[;&|\s])(rmdir|unlink|shred|srm)\b/, 'deletes files'],
  [/(^|[;&|\s])(dd|mkfs|diskutil|fdisk|newfs\w*)\b/, 'modifies disks'],
  [/(^|[;&|\s])(chmod|chown|chflags)\s+(-R|.*\s\/)/, 'changes permissions recursively or on system paths'],
  [/(^|[^>])>(?!&|>)\s*[^\s|&;]/, 'overwrites a file via redirection'],
  [/(curl|wget)[^|]*\|\s*(ba|z|da)?sh\b/, 'pipes a download straight into a shell'],
  [/(^|[;&|\s])(kill|killall|pkill)\b/, 'terminates processes'],
  [/(^|[;&|\s])(shutdown|reboot|halt)\b/, 'shuts down or restarts the machine'],
  [/git\s+(push\s+.*--force|push\s+-f|reset\s+--hard|clean\s+-[a-z]*f)/, 'rewrites or discards git history/changes'],
  [/(^|[;&|\s])(launchctl|defaults\s+write|osascript|csrutil|spctl|security)\b/, 'changes system configuration'],
  [/(^|[;&|\s])mv\s/, 'moves/renames files (may overwrite)'],
  [/(^|[;&|\s])(npm|pnpm|yarn|pip3?|brew|gem|cargo)\s+(install|uninstall|remove|add|publish)\b/, 'installs/removes software or publishes packages'],
  [/(^|[;&|\s])(ssh|scp|rsync|sftp|ftp|nc|telnet)\b/, 'connects to another machine'],
  [/(^|[;&|\s])(curl|wget)\b.*(-X\s*(POST|PUT|DELETE|PATCH)|--data|-d\s)/i, 'sends data to an external service'],
  [/:\(\)\s*\{\s*:\|:&\s*\};:/, 'fork bomb']
]

export function analyzeCommand(cmd: string): { danger: boolean; reasons: string[] } {
  const reasons = [...new Set(DANGER.filter(([r]) => r.test(cmd)).map(([, why]) => why))]
  return { danger: reasons.length > 0, reasons }
}

// ---------- applications ----------

const APP_DIRS = ['/Applications', '/System/Applications', '/System/Applications/Utilities', '/Applications/Utilities']
export function installedApps(home: string): { name: string; path: string }[] {
  const out: { name: string; path: string }[] = []
  for (const dir of [...APP_DIRS, join(home, 'Applications')]) {
    try {
      for (const f of readdirSync(dir)) if (f.endsWith('.app')) out.push({ name: f.slice(0, -4), path: join(dir, f) })
    } catch {
      /* directory may not exist */
    }
  }
  return out
}

export function findApp(query: string, home: string): { name: string; path: string } | { suggestions: string[] } {
  const apps = installedApps(home)
  const q = query.toLowerCase().replace(/\.app$/, '').trim()
  const exact = apps.find((a) => a.name.toLowerCase() === q)
  if (exact) return exact
  const starts = apps.filter((a) => a.name.toLowerCase().startsWith(q))
  if (starts.length === 1) return starts[0]
  const contains = apps.filter((a) => a.name.toLowerCase().includes(q))
  if (contains.length === 1) return contains[0]
  const pool = starts.length ? starts : contains
  return { suggestions: pool.slice(0, 6).map((a) => a.name) }
}

const run = (cmd: string, args: string[], timeout = 15000) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { timeout, maxBuffer: 32 * 1024 * 1024 }, (e, out, err) => (e ? rej(new Error((err || e.message).toString().trim())) : res(out.toString()))))

// ---------- file reading ----------

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.yaml', '.yml', '.xml', '.toml', '.ini', '.log', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.sh', '.zsh', '.sql', '.css', '.scss', '.html', '.htm', '.tex', '.srt', '.vtt'])
const TEXTUTIL_EXT = new Set(['.docx', '.doc', '.rtf', '.rtfd', '.odt', '.webarchive', '.pages'])
const MAX_CHARS = 180_000

export async function readDocument(path: string, ctx: Pick<ToolContext, 'native'>): Promise<{ text: string; kind: string }> {
  const ext = extname(path).toLowerCase()
  const st = statSync(path)
  if (st.isDirectory()) throw new Error('That is a folder; use file_list.')
  if (ext === '.pdf') {
    const r = await ctx.native.pdfText(path)
    if (!r.text.trim()) throw new Error('This PDF has no extractable text (it may be a scan).')
    return { text: r.text, kind: `PDF, ${r.pages} pages` }
  }
  if (/^\.(xlsx|xlsm|pptx|pptm|ods|odp|epub)$/.test(ext)) return { text: (await readAny(path, { native: ctx.native, ocr: true })).text, kind: ext.slice(1).toUpperCase() }
  if (TEXTUTIL_EXT.has(ext)) return { text: await run('/usr/bin/textutil', ['-convert', 'txt', '-stdout', path], 60000), kind: ext.slice(1).toUpperCase() }
  if (TEXT_EXT.has(ext) || st.size < 2_000_000) {
    const buf = await readFile(path)
    if (buf.subarray(0, 8000).includes(0)) throw new Error(`Binary file (${ext || 'no extension'}) — I can read text, Markdown, code, PDF, Word, RTF and Pages documents.`)
    return { text: buf.toString('utf8'), kind: ext ? ext.slice(1) : 'text' }
  }
  throw new Error('File is too large or not a readable document type.')
}

// ---------- tools ----------

export const desktopTools: Tool[] = [
  defineTool({
    name: 'open_app',
    description: 'Launch (or bring forward) an installed macOS application by name, e.g. "Spotify", "Safari", "Calendar". Optionally open a file or folder with it.',
    schema: z.object({ name: z.string().min(1), open: z.string().optional().describe('file/folder path to open with the app') }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Open application', detail: `${i.name}${i.open ? `\n${i.open}` : ''}` }),
    run: async (i, ctx) => {
      const app = findApp(i.name, ctx.homeDir)
      if ('suggestions' in app) throw new Error(app.suggestions.length ? `No unique app named "${i.name}". Did you mean: ${app.suggestions.join(', ')}?` : `No installed app matches "${i.name}".`)
      await run('/usr/bin/open', ['-a', app.path, ...(i.open ? [expandPath(i.open, ctx.homeDir)] : [])])
      return { text: `Opened ${app.name}.`, summary: `Opened ${app.name}` }
    }
  }),
  defineTool({
    name: 'list_apps',
    description: 'List installed applications (to find the exact name).',
    schema: z.object({ filter: z.string().default('') }),
    risk: 'safe',
    describe: () => ({ title: 'List apps', detail: '' }),
    run: async (i, ctx) => {
      const f = i.filter.toLowerCase()
      return installedApps(ctx.homeDir).map((a) => a.name).filter((n) => n.toLowerCase().includes(f)).sort().join(', ') || 'None found.'
    }
  }),
  defineTool({
    name: 'open_url',
    description: 'Open a web page in the default browser. Only http(s) URLs. For searches, build a search-engine URL.',
    schema: z.object({ url: z.url() }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Open web page', detail: i.url }),
    run: async (i, ctx) => {
      const u = new URL(i.url)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http and https links can be opened.')
      await ctx.openExternal(u.toString())
      return { text: `Opened ${u.host}.`, summary: `Opened ${u.host}` }
    }
  }),
  defineTool({
    name: 'launch_dev_environment',
    description: "Open the user's development environment: their configured editor on their project folder (Settings > Desktop), or a specific folder.",
    schema: z.object({ path: z.string().optional().describe('project folder; omit to use the configured default') }),
    risk: 'confirm',
    describe: (i, ctx) => {
      const d = ctx.settings().devEnv
      return { title: 'Launch development environment', detail: `${d.app || 'Editor'} → ${i.path ?? (d.path || '(not configured)')}` }
    },
    run: async (i, ctx) => {
      const d = ctx.settings().devEnv
      const folder = i.path ? expandPath(i.path, ctx.homeDir) : d.path ? expandPath(d.path, ctx.homeDir) : null
      if (!folder) throw new Error('No project folder is configured. Set one in Settings > Desktop, or tell me which folder.')
      if (!existsSync(folder)) throw new Error(`Folder not found: ${folder}`)
      const app = findApp(d.app || 'Cursor', ctx.homeDir)
      if ('suggestions' in app) throw new Error(`Editor "${d.app}" is not installed.`)
      await run('/usr/bin/open', ['-a', app.path, folder])
      return { text: `Opened ${basename(folder)} in ${app.name}.`, summary: `${app.name}: ${basename(folder)}` }
    }
  }),

  defineTool({
    name: 'pick_file',
    description: 'Ask the user to choose a file in a standard Open dialog (for "summarize this document" when no path was given). Grants read access to the chosen file.',
    schema: z.object({ purpose: z.string().default('') }),
    risk: 'safe',
    describe: () => ({ title: 'Choose a file', detail: '' }),
    run: async (_i, ctx) => {
      const p = await ctx.pickFile()
      if (!p) return 'The user cancelled the file dialog.'
      ctx.grantedPaths.add(p)
      return `User selected: ${p}`
    }
  }),
  defineTool({
    name: 'file_read',
    description: 'Read a document: text, Markdown, code, CSV/JSON, PDF, Word (.docx/.doc), RTF or Pages. Files outside the folders the user allowed need their approval.',
    schema: z.object({ path: z.string().min(1) }),
    risk: 'safe',
    escalate: (i, ctx) => !isPreApproved(expandPath(i.path, ctx.homeDir), ctx) || isSensitive(expandPath(i.path, ctx.homeDir)),
    describe: (i, ctx) => {
      const p = expandPath(i.path, ctx.homeDir)
      return { title: 'Read file', detail: p, danger: isSensitive(p) }
    },
    run: async (i, ctx) => {
      const p = expandPath(i.path, ctx.homeDir)
      if (!existsSync(p)) throw new Error(`File not found: ${p}`)
      const { text, kind } = await readDocument(p, ctx)
      const truncated = text.length > MAX_CHARS
      return { text: `File: ${p} (${kind}, ${text.length.toLocaleString()} chars${truncated ? ', truncated' : ''})\n\n${text.slice(0, MAX_CHARS)}`, summary: `Read ${basename(p)}` }
    }
  }),
  defineTool({
    name: 'file_list',
    description: 'List the contents of a folder (names, sizes, modified dates). Outside allowed folders requires approval.',
    schema: z.object({ path: z.string().min(1), showHidden: z.boolean().default(false) }),
    risk: 'safe',
    escalate: (i, ctx) => !isPreApproved(expandPath(i.path, ctx.homeDir), ctx),
    describe: (i, ctx) => ({ title: 'List folder', detail: expandPath(i.path, ctx.homeDir) }),
    run: async (i, ctx) => {
      const p = expandPath(i.path, ctx.homeDir)
      const entries = readdirSync(p, { withFileTypes: true }).filter((e) => i.showHidden || !e.name.startsWith('.'))
      const rows = entries.slice(0, 400).map((e) => {
        try {
          const st = statSync(join(p, e.name))
          return `${e.isDirectory() ? '📁' : '  '} ${e.name}${e.isDirectory() ? '/' : ` (${(st.size / 1024).toFixed(1)} KB)`} — ${st.mtime.toISOString().slice(0, 10)}`
        } catch {
          return `   ${e.name}`
        }
      })
      return `${p} (${entries.length} items)\n${rows.join('\n')}${entries.length > 400 ? '\n…' : ''}`
    }
  }),
  defineTool({
    name: 'file_create',
    description: 'Create a new text document (e.g. .md, .txt, .csv, code). Relative paths go in ~/Documents/JARVIS. Never overwrites unless overwrite=true, which always requires approval.',
    schema: z.object({ path: z.string().min(1), content: z.string(), overwrite: z.boolean().default(false) }),
    risk: 'confirm',
    escalate: (i, ctx) => {
      const p = resolveCreatePath(i.path, ctx.homeDir)
      return i.overwrite || !isPreApproved(dirname(p), ctx) && !within(p, join(ctx.homeDir, 'Documents', 'JARVIS'))
    },
    describe: (i, ctx) => {
      const p = resolveCreatePath(i.path, ctx.homeDir)
      return { title: i.overwrite && existsSync(p) ? 'Overwrite file' : 'Create file', detail: `${p}\n${i.content.length.toLocaleString()} characters`, danger: i.overwrite && existsSync(p) }
    },
    run: async (i, ctx) => {
      const p = resolveCreatePath(i.path, ctx.homeDir)
      if (existsSync(p) && !i.overwrite) throw new Error(`${p} already exists. Choose another name or ask the user to approve overwriting.`)
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, i.content, 'utf8')
      ctx.grantedPaths.add(p)
      return { text: `Created ${p}.`, summary: `Created ${basename(p)}` }
    }
  }),
  defineTool({
    name: 'file_move',
    description: 'Move or rename a file/folder (for organizing). Will not overwrite an existing destination. Always asks the user first.',
    schema: z.object({ from: z.string().min(1), to: z.string().min(1) }),
    risk: 'always-confirm',
    describe: (i, ctx) => ({ title: 'Move file', detail: `${expandPath(i.from, ctx.homeDir)}\n→ ${expandPath(i.to, ctx.homeDir)}` }),
    run: async (i, ctx) => {
      const from = expandPath(i.from, ctx.homeDir)
      let to = expandPath(i.to, ctx.homeDir)
      if (!existsSync(from)) throw new Error(`Not found: ${from}`)
      if (existsSync(to) && statSync(to).isDirectory()) to = join(to, basename(from))
      if (existsSync(to)) throw new Error(`Destination already exists: ${to}`)
      mkdirSync(dirname(to), { recursive: true })
      renameSync(from, to)
      return { text: `Moved to ${to}.`, summary: `Moved ${basename(from)}` }
    }
  }),
  defineTool({
    name: 'file_trash',
    description: 'Move a file or folder to the macOS Trash (recoverable). JARVIS never permanently deletes files. Always asks the user first.',
    schema: z.object({ path: z.string().min(1) }),
    risk: 'always-confirm',
    describe: (i, ctx) => ({ title: 'Move to Trash', detail: expandPath(i.path, ctx.homeDir), danger: true }),
    run: async (i, ctx) => {
      const p = expandPath(i.path, ctx.homeDir)
      if (!existsSync(p)) throw new Error(`Not found: ${p}`)
      await ctx.trashItem(p)
      return { text: `Moved ${p} to the Trash.`, summary: `Trashed ${basename(p)}` }
    }
  }),
  defineTool({
    name: 'shell_run',
    description:
      'Run a terminal command (zsh) on the user\'s Mac. The user sees the exact command and must approve every run. Prefer dedicated tools when one exists. Explain why in "reason".',
    schema: z.object({ command: z.string().min(1), cwd: z.string().optional(), reason: z.string().min(3) }),
    risk: 'always-confirm',
    describe: (i, ctx) => {
      const a = analyzeCommand(i.command)
      return {
        title: a.danger ? 'Run command — CAUTION' : 'Run command',
        detail: `$ ${i.command}${i.cwd ? `\n(in ${expandPath(i.cwd, ctx.homeDir)})` : ''}\n\nWhy: ${i.reason}${a.danger ? `\n\n⚠ This command ${a.reasons.join('; ')}.` : ''}`,
        danger: a.danger
      }
    },
    run: (i, ctx) =>
      new Promise((res, rej) => {
        const cwd = i.cwd ? expandPath(i.cwd, ctx.homeDir) : ctx.homeDir
        const child = spawn('/bin/zsh', ['-lc', i.command], { cwd, env: scrubEnv(process.env) })
        let out = ''
        const cap = (d: Buffer) => {
          if (out.length < 40000) out += d.toString()
        }
        child.stdout.on('data', cap)
        child.stderr.on('data', cap)
        const timer = setTimeout(() => child.kill('SIGTERM'), 120000)
        ctx.signal?.addEventListener('abort', () => child.kill('SIGTERM'), { once: true })
        child.on('error', (e) => {
          clearTimeout(timer)
          rej(e)
        })
        child.on('close', (code, sig) => {
          clearTimeout(timer)
          const text = `exit ${code ?? sig}\n${out.slice(0, 40000)}${out.length >= 40000 ? '\n…(truncated)' : ''}`
          res({ text, summary: `exit ${code ?? sig}` })
        })
      })
  })
]

function resolveCreatePath(p: string, home: string): string {
  const t = p.trim()
  if (t.startsWith('~') || isAbsolute(t)) return expandPath(t, home)
  return join(home, 'Documents', 'JARVIS', t)
}

/** Child processes never inherit JARVIS's API keys or tokens. */
export function scrubEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(env)) if (!/KEY|TOKEN|SECRET|PASSWORD|ANTHROPIC|OPENAI|TAVILY|ELEVEN/i.test(k)) out[k] = v
  return out
}

