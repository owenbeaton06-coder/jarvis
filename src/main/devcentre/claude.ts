// Claude Code inside JARVIS. Uses the Claude Code you already have installed (its own sign-in — your Claude
// subscription or whatever it is set up with); JARVIS adds no API key and no second account. Runs through
// the official Claude Agent SDK so every tool call passes JARVIS's permission gate first:
//   read-only  — reading and searching only; edits and non-read-only commands are refused
//   approval   — every edit and command waits for you in the Development Centre
//   autonomous — edits inside the project and ordinary commands run; destructive, publishing, network-
//                sending, out-of-project and unknown (MCP) actions still wait for you
// In every mode credentials (.env, keys, tokens) are kept out of the AI context, and git push / publish /
// deploy always need your approval.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { AGENT_ROLES, type AgentItem, type AgentMode, type AgentRole, type AgentSession, type ClaudeInstall, type DevEvent } from '@shared/devcentre'
import { analyzeCommand } from '../tools/desktop'
import { devEnv, which } from './env'
import { isSensitive } from './files'

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'TodoWrite', 'Task', 'Agent', 'BashOutput', 'TaskOutput', 'ToolSearch', 'ExitPlanMode', 'EnterPlanMode', 'WebSearch', 'WebFetch', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'Skill', 'TaskList', 'TaskGet'])
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const SAFE_SHELL = /^\s*(ls|pwd|cat|head|tail|wc|grep|rg|find(?!.*\s-(delete|exec|ok))|tree|which|file|stat|du|echo|date|env|printenv|node\s+(-v|--version)|npm\s+(ls|ll|view|outdated|-v)|python3?\s+--version|git\s+(status|log|diff|show|branch|blame|ls-files|rev-parse|remote\s+-v|shortlog|describe|grep))\b[^;&|`$()<>]*$/
const PUBLISH = /\bgit\s+push\b|\b(npm|pnpm|yarn)\s+publish\b|\bgh\s+(pr|release|repo|issue|gist|api)\b|\b(vercel|netlify|fly|flyctl|heroku|firebase|wrangler|railway|render)\b.*\b(deploy|publish|up)\b|\bdocker\s+push\b|\bcargo\s+publish\b|\btwine\s+upload\b|\bxcrun\s+altool\b/
const SECRET_REF = /(^|[\s'"=/])(\.env(?!\.(example|sample|template))(\.[\w.-]+)?|id_(rsa|ed25519|ecdsa)|[\w.-]+\.pem|\.npmrc|\.netrc|\.git-credentials|\.aws\/credentials|\.ssh\/)(\s|$|['"])|security\s+find-(generic|internet)-password|\bprintenv\b|^\s*env\s*$/

export interface ClaudeDeps {
  emit: (e: DevEvent) => void
  dataDir: string
  /** Short project brief from JARVIS's knowledge graph (frameworks, entry points, scripts …). */
  brief: (root: string) => string
  log: (m: string, e?: unknown) => void
  /** Called when a turn ends (for memory, workflow and activity logging). */
  onTurnEnd?: (s: AgentSession, finalText: string) => void
}

interface Live {
  s: AgentSession
  abort: AbortController | null
  query: { interrupt(): Promise<unknown> } | null
  approvals: Map<string, (allow: boolean, reason?: string) => void>
  stream: AgentItem | null
  emitTimer: NodeJS.Timeout | null
  finalText: string
  /** The mode the last turn ran with (the dropdown can change the session's mode in between). */
  turnMode?: AgentMode
}

const ROLE_PROMPT: Record<AgentRole, string> = {
  engineer: 'You are the primary engineering agent inside the JARVIS Development Centre.',
  architect: 'You are the Architect Agent in the JARVIS Development Centre. Understand the existing architecture before proposing anything. Produce a concrete, numbered implementation plan: the files to change or create, what changes in each, the risks, and the tests that should prove it works. Do not modify files.',
  frontend: 'You are the Frontend Agent in the JARVIS Development Centre: interfaces, components, styling, accessibility and user experience. Follow the project’s existing design system and conventions.',
  backend: 'You are the Backend Agent in the JARVIS Development Centre: server logic, APIs, background jobs and integrations. Validate input, handle errors explicitly and keep secrets out of code.',
  database: 'You are the Database Agent in the JARVIS Development Centre: schemas, migrations, queries and data integrity. Never write destructive migrations without saying so clearly; prefer additive changes.',
  debugger: 'You are the Debugging Agent in the JARVIS Development Centre. Reproduce the problem, trace it to its root cause with evidence (code, stack traces, logs), then fix the cause rather than the symptom, and verify the fix.',
  tester: 'You are the Testing Agent in the JARVIS Development Centre. Use the project’s existing test framework and conventions; write focused tests, run them, and explain failures precisely.',
  security: 'You are the Security Agent in the JARVIS Development Centre. Look for injection, unsafe input handling, secrets in code, broken authentication/authorisation, insecure dependencies and unsafe file or process access. Report findings by severity with file:line and a concrete fix. Do not modify files unless asked.',
  reviewer: 'You are the Code Review Agent in the JARVIS Development Centre. Review the changes (git diff) for correctness bugs, regressions, accidental edits, security problems and maintainability. Report findings by severity with file:line and a recommendation. Do not modify files.'
}

const now = () => new Date().toISOString()
let seq = 0
const itemId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`

export function findClaude(): ClaudeInstall {
  const candidates: { path: string; source: string }[] = []
  const onPath = which('claude')
  if (onPath) candidates.push({ path: onPath, source: 'PATH' })
  for (const p of [join(homedir(), '.claude/local/claude'), join(homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) candidates.push({ path: p, source: 'Claude Code install' })
  for (const [dir, label] of [[join(homedir(), '.vscode/extensions'), 'VS Code extension'], [join(homedir(), '.cursor/extensions'), 'Cursor extension']] as const) {
    try {
      const exts = readdirSync(dir)
        .filter((d) => d.startsWith('anthropic.claude-code-') && d.includes(`darwin-${process.arch}`))
        .sort((a, b) => cmpVer(b.split('-')[1] ?? '', a.split('-')[1] ?? ''))
      for (const e of exts) candidates.push({ path: join(dir, e, 'resources/native-binary/claude'), source: label })
    } catch {
      /* not installed */
    }
  }
  for (const c of candidates) {
    if (!existsSync(c.path)) continue
    try {
      const v = execFileSync(c.path, ['--version'], { timeout: 8000, encoding: 'utf8', env: devEnv() }).trim()
      return { found: true, path: c.path, version: v.split(/\s/)[0] ?? v, source: c.source }
    } catch {
      /* broken install: try the next */
    }
  }
  return { found: false, path: null, version: null, source: null }
}
function cmpVer(a: string, b: string): number {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

/** What a tool call would touch, for display and the gate. */
export function targetOf(tool: string, input: Record<string, unknown>): string {
  const v = input.file_path ?? input.notebook_path ?? input.path ?? input.command ?? input.pattern ?? input.url ?? input.query ?? input.description ?? ''
  return String(v).slice(0, 400)
}

/** JARVIS's permission decision for one tool call. */
export function gate(mode: AgentMode, root: string, tool: string, input: Record<string, unknown>): { decision: 'allow' | 'deny' | 'ask'; reason: string } {
  const file = String(input.file_path ?? input.notebook_path ?? input.path ?? '')
  const abs = file ? (isAbsolute(file) ? resolve(file) : resolve(root, file)) : ''
  const inside = !abs || abs === root || abs.startsWith(root + sep)
  if (abs && isSensitive(abs)) return { decision: 'deny', reason: 'JARVIS keeps credential and key files out of the AI context.' }
  if (tool === 'Bash') {
    const cmd = String(input.command ?? '')
    if (SECRET_REF.test(cmd)) return { decision: 'deny', reason: 'That command would read credentials or secrets; JARVIS keeps them out of the AI context.' }
    if (PUBLISH.test(cmd)) return mode === 'read-only' ? { decision: 'deny', reason: 'Read-only mode.' } : { decision: 'ask', reason: 'Publishes or pushes outside this Mac — always needs your approval.' }
    if (mode === 'read-only') return SAFE_SHELL.test(cmd) ? { decision: 'allow', reason: 'Read-only command.' } : { decision: 'deny', reason: 'Read-only mode: only commands that read are allowed.' }
    if (mode === 'approval') return { decision: 'ask', reason: 'Approval mode: every command waits for you.' }
    const a = analyzeCommand(cmd)
    return a.danger ? { decision: 'ask', reason: `Needs approval: ${a.reasons.join(', ')}.` } : { decision: 'allow', reason: 'Autonomous mode.' }
  }
  if (tool === 'AskUserQuestion') return { decision: 'deny', reason: 'Ask the question in your reply instead; the user will answer in the chat.' }
  if (READ_TOOLS.has(tool)) {
    const pattern = `${String(input.pattern ?? '')} ${String(input.glob ?? '')}`
    if (/\.env\b(?!\.example)|id_rsa|\.pem\b|credentials/.test(pattern)) return { decision: 'deny', reason: 'JARVIS keeps credential files out of the AI context.' }
    return { decision: 'allow', reason: 'Reads only.' }
  }
  if (EDIT_TOOLS.has(tool)) {
    if (mode === 'read-only') return { decision: 'deny', reason: 'Read-only mode: no file changes.' }
    if (mode === 'approval') return { decision: 'ask', reason: 'Approval mode: every change waits for you.' }
    return inside ? { decision: 'allow', reason: 'Autonomous mode (inside the project).' } : { decision: 'ask', reason: 'Changes a file outside the project.' }
  }
  // MCP and anything unknown: its effects aren't known, so it's never automatic.
  if (mode === 'read-only') return { decision: 'deny', reason: 'Read-only mode.' }
  return { decision: 'ask', reason: `${tool} is not a built-in read or edit tool.` }
}

const ACT: Record<string, string> = { Read: 'Reading', Grep: 'Searching', Glob: 'Finding files', Edit: 'Editing', MultiEdit: 'Editing', Write: 'Writing', NotebookEdit: 'Editing', Bash: 'Running', WebFetch: 'Fetching', WebSearch: 'Searching the web', Task: 'Delegating', Agent: 'Delegating', TodoWrite: 'Planning' }

export class ClaudeAgents {
  private live = new Map<string, Live>()
  private installCache: ClaudeInstall | null = null
  private file: string

  constructor(private d: ClaudeDeps) {
    this.file = join(d.dataDir, 'devcentre', 'agents.json')
    try {
      for (const s of JSON.parse(readFileSync(this.file, 'utf8')) as AgentSession[]) {
        const running = !['idle', 'done', 'error', 'interrupted'].includes(s.status)
        this.live.set(s.key, { s: { ...s, status: running ? 'interrupted' : s.status, activity: running ? 'Stopped when JARVIS closed' : s.activity }, abort: null, query: null, approvals: new Map(), stream: null, emitTimer: null, finalText: '' })
      }
    } catch {
      /* first run */
    }
  }

  install(refresh = false): ClaudeInstall {
    if (!this.installCache || refresh) this.installCache = findClaude()
    return this.installCache
  }

  list(root?: string): AgentSession[] {
    return [...this.live.values()].map((l) => l.s).filter((s) => !root || s.root === root)
  }
  get(key: string): AgentSession | null {
    return this.live.get(key)?.s ?? null
  }
  running(): number {
    return [...this.live.values()].filter((l) => l.abort).length
  }

  private session(key: string, root: string, role: AgentRole, mode: AgentMode): Live {
    let l = this.live.get(key)
    if (!l) {
      l = { s: { key, root, role, mode, status: 'idle', sessionId: null, activity: '', items: [], filesChanged: [], commands: [], costUsd: 0, turns: 0, error: null, startedAt: now() }, abort: null, query: null, approvals: new Map(), stream: null, emitTimer: null, finalText: '' }
      this.live.set(key, l)
    }
    return l
  }

  private push(l: Live, item: Omit<AgentItem, 'id' | 'at'>): AgentItem {
    const it = { id: itemId(), at: now(), ...item }
    l.s.items.push(it)
    if (l.s.items.length > 400) l.s.items.splice(0, l.s.items.length - 400)
    return it
  }

  private emit(l: Live, soon = false): void {
    if (soon) {
      l.emitTimer ??= setTimeout(() => {
        l.emitTimer = null
        this.d.emit({ kind: 'agent', session: l.s })
      }, 60)
      return
    }
    if (l.emitTimer) clearTimeout(l.emitTimer)
    l.emitTimer = null
    this.d.emit({ kind: 'agent', session: l.s })
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const keep = [...this.live.values()].map((l) => ({ ...l.s, items: l.s.items.slice(-150) })).filter((s) => !s.key.startsWith('task:') || Date.now() - Date.parse(s.startedAt) < 7 * 86400000)
      writeFileSync(this.file, JSON.stringify(keep.slice(-60)))
    } catch (e) {
      this.d.log('devcentre: could not save agent sessions', e)
    }
  }

  /** Change the permission mode (applies from the next tool call). */
  setMode(key: string, mode: AgentMode): void {
    const l = this.live.get(key)
    if (!l) return
    l.s.mode = mode
    this.emit(l)
  }

  /** Forget the conversation (Claude Code keeps its own transcript on disk). */
  reset(key: string): void {
    const l = this.live.get(key)
    if (!l) return
    if (l.abort) throw new Error('Stop the agent first.')
    this.live.delete(key)
    this.save()
    this.d.emit({ kind: 'agent', session: { ...l.s, items: [], sessionId: null, status: 'idle', filesChanged: [], commands: [], costUsd: 0, turns: 0, activity: '', error: null } })
  }

  answer(key: string, itemId: string, allow: boolean, reason?: string): void {
    const l = this.live.get(key)
    const fn = l?.approvals.get(itemId)
    if (!l || !fn) throw new Error('That request is no longer waiting.')
    fn(allow, reason)
  }

  /** Stop the current turn; the conversation can continue afterwards (pause). */
  async interrupt(key: string): Promise<void> {
    const l = this.live.get(key)
    if (!l?.query) return
    for (const fn of l.approvals.values()) fn(false, 'Interrupted.')
    await l.query.interrupt().catch(() => l.abort?.abort())
  }
  /** Kill the agent process now. */
  stop(key: string): void {
    const l = this.live.get(key)
    if (!l?.abort) return
    for (const fn of l.approvals.values()) fn(false, 'Stopped.')
    l.abort.abort()
  }
  stopAll(): void {
    for (const k of this.live.keys()) this.stop(k)
  }

  /** One turn: your message → Claude Code works until it answers. Resolves with its final reply. */
  async send(key: string, root: string, role: AgentRole, mode: AgentMode, prompt: string, o: { display?: string } = {}): Promise<string> {
    const inst = this.install()
    if (!inst.found || !inst.path) throw new Error('Claude Code was not found on this Mac. Install it (claude.ai/code) and sign in once in Terminal with `claude`, then try again.')
    const l = this.session(key, root, role, mode)
    if (l.abort) throw new Error('The agent is still working — wait, interrupt or stop it first.')
    // The conversation remembers earlier turns: say so when you changed the mode since the last one.
    const switched = l.s.items.some((i) => i.kind === 'user') && (l.turnMode ?? l.s.mode) !== mode
    l.turnMode = mode
    if (switched) prompt = `[JARVIS: the user changed the permission mode to ${mode}. ${mode === 'read-only' ? 'Do not modify files.' : mode === 'approval' ? 'You may now edit files and run commands; each action is shown to the user for approval before it runs.' : 'You may now edit files and run ordinary commands; risky actions still need the user’s approval.'}]\n\n${prompt}`
    l.s.role = role
    l.s.mode = mode
    l.s.status = 'starting'
    l.s.error = null
    l.s.activity = 'Starting Claude Code…'
    l.finalText = ''
    this.push(l, { kind: 'user', text: o.display ?? prompt })
    this.emit(l)
    const abort = new AbortController()
    l.abort = abort
    const brief = this.d.brief(root)
    const append = [ROLE_PROMPT[role], `Permission mode set by the user in JARVIS: ${mode}${mode === 'read-only' ? ' (do not try to modify files or run commands that change anything)' : ''}.`, 'Never read, print or copy credentials, API keys or .env files. Keep replies concise; the user sees your tool calls live.', brief ? `JARVIS project brief (from its knowledge graph):\n${brief}` : ''].filter(Boolean).join('\n\n')

    const decide = async (tool: string, input: Record<string, unknown>, signal: AbortSignal): Promise<{ allow: boolean; reason: string }> => {
      const g = gate(l.s.mode, root, tool, input)
      if (g.decision === 'allow') return { allow: true, reason: g.reason }
      if (g.decision === 'deny') {
        this.push(l, { kind: 'system', text: `Blocked ${tool}: ${g.reason}`, tool, target: targetOf(tool, input) })
        this.emit(l)
        return { allow: false, reason: g.reason }
      }
      const item = this.push(l, { kind: 'approval', text: describe(tool, input), tool, target: targetOf(tool, input), decision: 'pending', reason: g.reason })
      l.s.status = 'waiting-approval'
      l.s.activity = `Waiting for your approval: ${tool}`
      this.emit(l)
      const res = await new Promise<{ allow: boolean; reason: string }>((ok) => {
        const done = (allow: boolean, why?: string) => {
          l.approvals.delete(item.id)
          signal.removeEventListener('abort', onAbort)
          ok({ allow, reason: why ?? (allow ? 'Approved by you.' : 'Denied by you.') })
        }
        const onAbort = () => done(false, 'Cancelled.')
        signal.addEventListener('abort', onAbort, { once: true })
        l.approvals.set(item.id, done)
      })
      item.decision = res.allow ? 'allowed' : 'denied'
      l.s.status = 'running-tool'
      this.emit(l)
      return res
    }

    try {
      const { query } = await import('@anthropic-ai/claude-agent-sdk')
      const q = query({
        prompt,
        options: {
          cwd: root,
          pathToClaudeCodeExecutable: inst.path,
          abortController: abort,
          resume: l.s.sessionId ?? undefined,
          includePartialMessages: true,
          permissionMode: 'default',
          settingSources: ['user', 'project', 'local'],
          // Second layer: Claude Code's own deny rules (they also filter Grep/Glob results).
          disallowedTools: ['Read(**/.env)', 'Read(**/.env.local)', 'Read(**/.env.*.local)', 'Read(**/.env.production)', 'Read(**/.env.development)', 'Read(**/*.pem)', 'Read(**/*.key)', 'Read(**/*.p12)', 'Read(**/id_rsa*)', 'Read(**/id_ed25519*)', 'Read(**/.npmrc)', 'Read(**/.netrc)', 'Read(**/credentials.json)', 'Read(~/.ssh/**)', 'Read(~/.aws/**)'],
          systemPrompt: { type: 'preset', preset: 'claude_code', append },
          env: devEnv({ CLAUDE_AGENT_SDK_CLIENT_APP: 'jarvis-devcentre' }),
          hooks: {
            PreToolUse: [
              {
                timeout: 3600,
                onFailure: 'block',
                hooks: [
                  async (input, _id, { signal }) => {
                    const i = input as { tool_name?: string; tool_input?: Record<string, unknown> }
                    const r = await decide(i.tool_name ?? '', i.tool_input ?? {}, signal)
                    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: r.allow ? 'allow' : 'deny', permissionDecisionReason: r.reason } }
                  }
                ]
              }
            ]
          },
          // Anything Claude Code still wants to ask about comes through the same gate.
          canUseTool: async (tool, input, { signal }) => {
            const r = await decide(tool, input, signal)
            return r.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: r.reason }
          }
        }
      })
      l.query = q
      for await (const m of q) this.handle(l, m as unknown as Msg)
      if ((l.s.status as AgentSession['status']) !== 'error') l.s.status = 'done'
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (abort.signal.aborted) {
        l.s.status = 'interrupted'
        this.push(l, { kind: 'system', text: 'Stopped.' })
      } else {
        l.s.status = 'error'
        l.s.error = /not logged in|login|authenticat|401/i.test(msg) ? 'Claude Code is not signed in. Open Terminal, run `claude` once and sign in, then try again.' : msg.slice(0, 600)
        this.push(l, { kind: 'error', text: l.s.error })
      }
    } finally {
      l.abort = null
      l.query = null
      l.stream = null
      for (const fn of l.approvals.values()) fn(false, 'The turn ended.')
      l.s.activity = l.s.status === 'done' ? 'Finished' : l.s.status === 'interrupted' ? 'Interrupted' : l.s.activity
      this.emit(l)
      this.save()
      try {
        this.d.onTurnEnd?.(l.s, l.finalText)
      } catch (e) {
        this.d.log('devcentre: turn-end hook failed', e)
      }
    }
    if (l.s.status === 'error') throw new Error(l.s.error ?? 'Claude Code failed.')
    return l.finalText
  }

  private handle(l: Live, m: Msg): void {
    const s = l.s
    if (m.type === 'system' && m.subtype === 'init') {
      s.sessionId = m.session_id ?? s.sessionId
      s.status = 'thinking'
      s.activity = `Thinking (${m.model ?? 'Claude'})`
      this.emit(l)
      return
    }
    if (m.type === 'stream_event') {
      const ev = m.event
      if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
        if (!l.stream) l.stream = this.push(l, { kind: 'text', text: '' })
        l.stream.text += ev.delta.text
        s.status = 'thinking'
        this.emit(l, true)
      }
      return
    }
    if (m.type === 'assistant') {
      for (const b of m.message?.content ?? []) {
        if (b.type === 'text' && b.text) {
          if (l.stream) l.stream.text = b.text
          else this.push(l, { kind: 'text', text: b.text })
          l.stream = null
          l.finalText = b.text
        } else if (b.type === 'tool_use') {
          l.stream = null
          const input = (b.input ?? {}) as Record<string, unknown>
          const target = targetOf(b.name ?? '', input)
          const rel = target && isAbsolute(target) && target.startsWith(s.root) ? relative(s.root, target) : target
          this.push(l, { kind: 'tool', text: describe(b.name ?? '', input), tool: b.name, target: rel, reason: b.id })
          s.status = 'running-tool'
          s.activity = `${ACT[b.name ?? ''] ?? 'Using'} ${b.name === 'Bash' ? String(input.command ?? '').slice(0, 80) : rel || b.name}`
          if (EDIT_TOOLS.has(b.name ?? '') && rel && !s.filesChanged.includes(rel)) s.filesChanged.push(rel)
          if (b.name === 'Bash' && input.command) s.commands = [...s.commands, String(input.command)].slice(-100)
        }
      }
      this.emit(l)
      return
    }
    if (m.type === 'user') {
      const content = Array.isArray(m.message?.content) ? m.message.content : []
      for (const b of content) {
        if (b.type !== 'tool_result') continue
        const tool = [...s.items].reverse().find((i) => i.kind === 'tool' && i.reason === b.tool_use_id)
        if (tool) {
          tool.ok = !b.is_error
          const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c: { text?: string }) => c.text ?? '').join('\n') : ''
          if (b.is_error && text) tool.text += `\n⚠ ${text.slice(0, 300)}`
          // A refused edit is not a changed file.
          if (b.is_error && tool.target && EDIT_TOOLS.has(tool.tool ?? '')) s.filesChanged = s.filesChanged.filter((f) => f !== tool.target)
        }
      }
      s.status = 'thinking'
      this.emit(l, true)
      return
    }
    if (m.type === 'result') {
      s.turns += m.num_turns ?? 0
      s.costUsd += m.total_cost_usd ?? 0
      if (m.subtype === 'success') {
        if (m.result) l.finalText = m.result
        this.push(l, { kind: 'result', text: `Done in ${((m.duration_ms ?? 0) / 1000).toFixed(1)} s · ${m.num_turns ?? 0} step${m.num_turns === 1 ? '' : 's'}${s.filesChanged.length ? ` · ${s.filesChanged.length} file${s.filesChanged.length === 1 ? '' : 's'} changed` : ''}`, ok: true })
      } else {
        s.status = 'error'
        s.error = (m.errors ?? []).join('; ') || `Stopped: ${String(m.subtype).replace(/_/g, ' ')}`
        this.push(l, { kind: 'error', text: s.error })
      }
      this.emit(l)
    }
  }
}

interface Msg {
  type: string
  subtype?: string
  session_id?: string
  model?: string
  event?: { type?: string; delta?: { type?: string; text?: string } }
  message?: { content?: any } // eslint-disable-line @typescript-eslint/no-explicit-any
  result?: string
  num_turns?: number
  total_cost_usd?: number
  duration_ms?: number
  errors?: string[]
}

function describe(tool: string, input: Record<string, unknown>): string {
  switch (tool) {
    case 'Bash':
      return `$ ${String(input.command ?? '')}${input.description ? `\n${String(input.description)}` : ''}`
    case 'Edit':
    case 'MultiEdit':
      return `Edit ${String(input.file_path ?? '')}${input.old_string !== undefined ? `\n− ${String(input.old_string).slice(0, 500)}\n+ ${String(input.new_string ?? '').slice(0, 500)}` : ''}`
    case 'Write':
      return `Write ${String(input.file_path ?? '')} (${String(input.content ?? '').split('\n').length} lines)`
    case 'Read':
      return `Read ${String(input.file_path ?? '')}`
    case 'Grep':
      return `Search “${String(input.pattern ?? '')}”${input.path ? ` in ${String(input.path)}` : ''}`
    case 'Glob':
      return `Find ${String(input.pattern ?? '')}`
    default:
      return `${tool} ${JSON.stringify(input).slice(0, 300)}`
  }
}

export const ROLE_IDS = AGENT_ROLES.map((r) => r.id)
