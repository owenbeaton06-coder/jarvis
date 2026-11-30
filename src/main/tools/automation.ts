// Native desktop automation: Spotlight search, user-registered scripts, media and volume
// control, Finder reveal, running applications. All permission-gated and logged.
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { z } from 'zod'
import { defineTool, type Tool } from './registry'
import { expandPath, isPreApproved, scrubEnv } from './desktop'

const run = (cmd: string, args: string[], timeout = 15000) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (e, out, err) => (e ? rej(new Error((err || e.message).toString().trim())) : res(out.toString()))))

const osa = (script: string) => run('/usr/bin/osascript', ['-e', script]).then((s) => s.trim())

/** Escape a user string for a Spotlight query literal. */
const mdq = (s: string) => s.replace(/["\\*]/g, ' ').trim()

const KIND: Record<string, string> = {
  document: 'kMDItemContentTypeTree == "public.content"',
  pdf: 'kMDItemContentType == "com.adobe.pdf"',
  image: 'kMDItemContentTypeTree == "public.image"',
  folder: 'kMDItemContentType == "public.folder"',
  code: 'kMDItemContentTypeTree == "public.source-code"',
  presentation: 'kMDItemContentTypeTree == "public.presentation"',
  spreadsheet: 'kMDItemContentTypeTree == "public.spreadsheet"'
}

export const automationTools: Tool[] = [
  defineTool({
    name: 'library_search',
    description:
      'Search the user\'s Second Brain: the documents in their authorized folders (PDF, Word, text, code, notes files), by meaning and keywords. scope "everything" also searches notes, memories, projects, tasks, past conversations and research — use it for "find everything about X". Returns passages with file paths; read a file with file_read for more. Cite file names.',
    schema: z.object({ query: z.string().min(1), scope: z.enum(['documents', 'everything']).default('documents'), limit: z.number().int().min(1).max(15).default(8) }),
    risk: 'safe',
    category: 'files',
    describe: (i) => ({ title: 'Search Second Brain', detail: `${i.query}${i.scope === 'everything' ? ' (everything)' : ''}` }),
    run: async (i, ctx) => {
      const lib = ctx.library
      const parts: string[] = []
      if (lib) {
        const st = lib.status()
        if (!st.folders.length) parts.push('DOCUMENTS: no folders are authorized yet (Settings → System → Desktop access, or the Library workspace).')
        else {
          const hits = await lib.search(i.query, i.limit)
          parts.push(hits.length ? `DOCUMENTS (${st.files} indexed):\n${hits.map((h, n) => `[${n + 1}] ${h.name} — ${h.path}\n${h.passage}`).join('\n\n')}` : `DOCUMENTS: nothing relevant in ${st.files} indexed files.`)
        }
      } else parts.push('DOCUMENTS: the document index is only available in the JARVIS Mac app.')
      if (i.scope === 'everything') {
        const r = ctx.repos
        const q = i.query.toLowerCase()
        const notes = r.notes.search(i.query, 8)
        const mem = (await ctx.memory.recall(i.query, { limit: 8, episodes: 4, touch: false }))
        const projects = r.projects.list(true).filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(q) || q.includes(p.name.toLowerCase()))
        const tasks = r.tasks.search(i.query, 10)
        const reports = r.reports.list(200).filter((x) => x.status === 'done' && `${x.title} ${x.query}`.toLowerCase().includes(q)).slice(0, 5)
        if (projects.length) parts.push(`PROJECTS:\n${projects.map((p) => `- ${p.name} (${p.status}; ${p.openTasks} open tasks)${p.description ? `: ${p.description}` : ''}`).join('\n')}`)
        if (tasks.length) parts.push(`TASKS:\n${tasks.map((t) => `- ${t.title}${t.completedAt ? ' (done)' : t.dueAt ? ` (due ${t.dueAt})` : ''}`).join('\n')}`)
        if (notes.length) parts.push(`NOTES:\n${notes.map((n) => `- ${n.title}: ${n.body.slice(0, 200)}`).join('\n')}`)
        if (mem.memories.length) parts.push(`MEMORIES:\n${mem.memories.map((m) => `- ${m.content}`).join('\n')}`)
        if (mem.episodes?.length) parts.push(`PAST CONVERSATIONS:\n${mem.episodes.map((e) => `- ${e.title}: ${e.summary.slice(0, 200)}`).join('\n')}`)
        if (reports.length) parts.push(`RESEARCH:\n${reports.map((x) => `- ${x.title}`).join('\n')}`)
      }
      return { text: parts.join('\n\n'), summary: `Second Brain: “${i.query}”` }
    }
  }),
  defineTool({
    name: 'file_search',
    description:
      'Search the user\'s files with Spotlight by name and content (e.g. "the Q3 budget spreadsheet"). Searches inside allowed folders without asking; searching the whole home folder asks first. Returns paths, newest first.',
    schema: z.object({
      query: z.string().min(2),
      kind: z.enum(['any', 'document', 'pdf', 'image', 'folder', 'code', 'presentation', 'spreadsheet']).default('any'),
      within: z.string().optional().describe('folder to search; omit for the allowed folders (or the home folder, with approval)'),
      nameOnly: z.boolean().default(false)
    }),
    risk: 'safe',
    escalate: (i, ctx) => {
      if (i.within) return !isPreApproved(expandPath(i.within, ctx.homeDir), ctx)
      return ctx.settings().allowedFolders.length === 0
    },
    describe: (i, ctx) => ({ title: 'Search files', detail: `“${i.query}” in ${i.within ? expandPath(i.within, ctx.homeDir) : ctx.settings().allowedFolders.length ? 'allowed folders' : 'your home folder'}` }),
    run: async (i, ctx) => {
      const dirs = i.within ? [expandPath(i.within, ctx.homeDir)] : ctx.settings().allowedFolders.length ? ctx.settings().allowedFolders.map((f) => expandPath(f, ctx.homeDir)) : [ctx.homeDir]
      const q = mdq(i.query)
      const nameClause = `kMDItemDisplayName == "*${q}*"cd`
      const expr = i.nameOnly ? nameClause : `(${nameClause} || kMDItemTextContent == "${q}"cdw)`
      const full = i.kind === 'any' ? expr : `${expr} && ${KIND[i.kind]}`
      const results = new Set<string>()
      for (const d of dirs) {
        const out = await run('/usr/bin/mdfind', ['-onlyin', d, full], 20000).catch(() => '')
        out.split('\n').filter(Boolean).forEach((p) => results.add(p))
      }
      const list = [...results].filter((p) => !/\/(node_modules|\.git|Library\/Caches)\//.test(p)).slice(0, 40)
      for (const p of list) ctx.grantedPaths.add(p) // found via an approved search: readable on request
      return { text: list.length ? `${list.length} result(s):\n${list.join('\n')}` : 'No matching files found.', summary: `${list.length} file(s) for “${i.query}”` }
    }
  }),
  defineTool({
    name: 'reveal_in_finder',
    description: 'Show a file or folder in Finder (selects it in a Finder window).',
    schema: z.object({ path: z.string().min(1) }),
    risk: 'confirm',
    describe: (i, ctx) => ({ title: 'Reveal in Finder', detail: expandPath(i.path, ctx.homeDir) }),
    run: async (i, ctx) => {
      const p = expandPath(i.path, ctx.homeDir)
      if (!existsSync(p)) throw new Error(`Not found: ${p}`)
      await run('/usr/bin/open', ['-R', p])
      return { text: `Revealed ${p} in Finder.`, summary: `Revealed ${basename(p)}` }
    }
  }),
  defineTool({
    name: 'running_apps',
    description: 'List the applications currently open on the Mac (and which one is frontmost).',
    schema: z.object({}),
    risk: 'safe',
    describe: () => ({ title: 'Running applications', detail: '' }),
    run: async (_i, ctx) => {
      const apps = await ctx.native.runningApps()
      return apps.map((a) => `${a.name}${a.active ? ' (frontmost)' : ''}${a.hidden ? ' (hidden)' : ''}`).join('\n') || 'No regular applications running.'
    }
  }),
  defineTool({
    name: 'run_script',
    description: 'Run one of the scripts the user registered in Settings → System → Scripts, by name. Only registered scripts can run; list them by calling with name "?".',
    schema: z.object({ name: z.string().min(1) }),
    risk: 'confirm',
    defaultMode: 'ask',
    describe: (i, ctx) => {
      const sc = ctx.settings().scripts.find((x) => x.name.toLowerCase() === i.name.toLowerCase())
      return { title: `Run script “${i.name}”`, detail: sc ? `$ ${sc.command}${sc.cwd ? `\n(in ${sc.cwd})` : ''}` : 'Unknown script' }
    },
    run: (i, ctx) =>
      new Promise((res, rej) => {
        const scripts = ctx.settings().scripts
        if (i.name === '?') return res(scripts.length ? scripts.map((x) => `• ${x.name}: ${x.description || x.command}`).join('\n') : 'No scripts are registered. The user can add them in Settings → System → Scripts.')
        const sc = scripts.find((x) => x.name.toLowerCase() === i.name.toLowerCase())
        if (!sc) return rej(new Error(`No registered script named "${i.name}". Registered: ${scripts.map((x) => x.name).join(', ') || 'none'}.`))
        const child = spawn('/bin/zsh', ['-lc', sc.command], { cwd: sc.cwd ? expandPath(sc.cwd, ctx.homeDir) : ctx.homeDir, env: scrubEnv(process.env) })
        let out = ''
        const cap = (d: Buffer) => {
          if (out.length < 40000) out += d.toString()
        }
        child.stdout.on('data', cap)
        child.stderr.on('data', cap)
        const timer = setTimeout(() => child.kill('SIGTERM'), 10 * 60 * 1000)
        ctx.signal?.addEventListener('abort', () => child.kill('SIGTERM'), { once: true })
        child.on('error', (e) => (clearTimeout(timer), rej(e)))
        child.on('close', (code, sig) => {
          clearTimeout(timer)
          res({ text: `exit ${code ?? sig}\n${out.slice(0, 40000)}`, summary: `${sc.name}: exit ${code ?? sig}` })
        })
      })
  }),
  defineTool({
    name: 'media_control',
    description: 'Control music playback in Spotify or Apple Music: play, pause, toggle, next, previous, or report what is playing. macOS asks once for permission to control the app.',
    schema: z.object({ app: z.enum(['Spotify', 'Music']).default('Spotify'), action: z.enum(['play', 'pause', 'playpause', 'next', 'previous', 'status']) }),
    risk: 'confirm',
    describe: (i) => ({ title: `${i.app}: ${i.action}`, detail: '' }),
    run: async (i) => {
      const running = (await osa(`application "${i.app}" is running`)) === 'true'
      if (!running && i.action === 'status') return `${i.app} is not running.`
      const cmd = { play: 'play', pause: 'pause', playpause: 'playpause', next: 'next track', previous: 'previous track', status: '' }[i.action]
      if (cmd) await osa(`tell application "${i.app}" to ${cmd}`)
      const now = await osa(`tell application "${i.app}" to if player state is playing then return (name of current track) & " — " & (artist of current track) else return "paused"`).catch(() => 'unknown')
      return { text: `${i.app}: ${i.action === 'status' ? '' : `${i.action} done. `}Now: ${now}`, summary: `${i.app}: ${now}` }
    }
  }),
  defineTool({
    name: 'system_volume',
    description: 'Get or set the Mac\'s output volume (0–100) or mute/unmute.',
    schema: z.object({ level: z.number().int().min(0).max(100).optional(), mute: z.boolean().optional() }),
    risk: 'confirm',
    describe: (i) => ({ title: 'System volume', detail: i.level !== undefined ? `Set to ${i.level}%` : i.mute !== undefined ? (i.mute ? 'Mute' : 'Unmute') : 'Read' }),
    run: async (i) => {
      if (i.level !== undefined) await osa(`set volume output volume ${i.level}`)
      if (i.mute !== undefined) await osa(`set volume output muted ${i.mute}`)
      const st = await osa('get volume settings')
      const vol = st.match(/output volume:(\d+)/)?.[1]
      const muted = /output muted:true/.test(st)
      return { text: `Output volume ${vol ?? '?'}%${muted ? ' (muted)' : ''}.`, summary: `Volume ${vol}%${muted ? ' muted' : ''}` }
    }
  })
]
