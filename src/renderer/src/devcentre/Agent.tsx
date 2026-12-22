// Right sidebar — JARVIS Engineering Intelligence: talk to Claude Code (in any engineering role), watch what
// it is doing live (status, current action, files it changes, commands it runs), approve or deny actions,
// and use quick actions on the current file or selection.
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Bot, Check, CircleStop, FileCode2, Loader2, PauseCircle, RotateCcw, Send, ShieldCheck, Terminal, X, Brain } from 'lucide-react'
import { AGENT_ROLES, type AgentItem, type AgentMode, type AgentRole, type AgentSession, type ClaudeInstall } from '@shared/devcentre'
import { call, errText } from '../lib/rpc'
import { editors, notify, openFile, openSpecial, useDev } from './state'

const MODES: { id: AgentMode; label: string; does: string }[] = [
  { id: 'read-only', label: 'Read-only', does: 'Reads and searches only. No edits, no commands that change anything.' },
  { id: 'approval', label: 'Approval', does: 'Every edit and command waits for your approval here.' },
  { id: 'autonomous', label: 'Autonomous', does: 'Edits files in this project and runs ordinary commands. Deleting, installing, pushing, publishing and anything outside the project still wait for you.' }
]
const BUSY = ['starting', 'thinking', 'running-tool', 'waiting-approval']

export function AgentPanel() {
  const project = useDev((s) => s.project)
  const agentKey = useDev((s) => s.agentKey)
  const isTask = agentKey.startsWith('task:')
  const role = (isTask ? null : agentKey.slice(5)) as AgentRole | null
  const key = project ? (isTask ? agentKey : `${agentKey}@${project.root}`) : ''
  const session = useDev((s) => s.agents[key]) as AgentSession | undefined
  const [mode, setMode] = useState<AgentMode>(() => (localStorage.getItem('jarvis.devcentre.mode') as AgentMode) || 'approval')
  const [text, setText] = useState('')
  const [install, setInstall] = useState<ClaudeInstall | null>(null)
  const [withContext, setWithContext] = useState(true)
  const end = useRef<HTMLDivElement>(null)
  const busy = !!session && BUSY.includes(session.status)

  useEffect(() => {
    void call('dev.agent.install').then(setInstall, () => undefined)
  }, [])
  useEffect(() => {
    const onPrefill = (e: Event) => setText((e as CustomEvent<{ text: string }>).detail.text)
    window.addEventListener('dev-agent-prefill', onPrefill)
    return () => window.removeEventListener('dev-agent-prefill', onPrefill)
  }, [])
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [session?.items.length, session?.items.at(-1)?.text.length])
  useEffect(() => {
    if (isTask && !session) void call('dev.agent.get', agentKey).then((s) => s && useDev.setState((st) => ({ agents: { ...st.agents, [s.key]: s } })), () => undefined)
  }, [agentKey, isTask, session])

  const context = (): string => {
    const st = useDev.getState()
    const g = st.groups[st.activeGroup]
    const path = g?.tabs.find((t) => t.id === g.active)?.path
    if (!path) return ''
    const ed = editors.get(st.activeGroup)
    const sel = ed?.getSelection()
    const selected = sel && !sel.isEmpty() ? ed!.getModel()?.getValueInRange(sel) : ''
    return selected ? `\n\n(Context: ${path}, lines ${sel!.startLineNumber}–${sel!.endLineNumber} selected:\n\`\`\`\n${selected.slice(0, 8000)}\n\`\`\`)` : `\n\n(Context: the file open in my editor is ${path}${st.cursor ? `, cursor at line ${st.cursor.line}` : ''}.)`
  }

  const send = async (prompt: string, r: AgentRole = role ?? 'engineer', m: AgentMode = mode) => {
    if (!project || !prompt.trim() || isTask) return
    try {
      await call('dev.agent.send', `chat:${r}@${project.root}`, project.root, r, m, prompt.trim() + (withContext ? context() : ''))
      if (r !== role) useDev.setState({ agentKey: `chat:${r}` })
      setText('')
    } catch (e) {
      notify(errText(e), 'bad')
    }
  }

  const quick = useMemo(
    () => [
      { label: 'Explain this', role: 'engineer' as AgentRole, mode: 'read-only' as AgentMode, prompt: 'Explain what this code does, how it fits into the project, and anything surprising about it.' },
      { label: 'Suggest improvements', role: 'reviewer' as AgentRole, mode: 'read-only' as AgentMode, prompt: 'Suggest concrete improvements to this code (correctness, clarity, performance), most important first. Do not change files.' },
      { label: 'Review my changes', role: 'reviewer' as AgentRole, mode: 'read-only' as AgentMode, prompt: 'Review my uncommitted changes (git diff, staged and unstaged): explain them, flag bugs, accidental edits and risks, and summarise them as a commit message.' },
      { label: 'Security check', role: 'security' as AgentRole, mode: 'read-only' as AgentMode, prompt: 'Check this project (start with the file I have open) for security weaknesses. Report findings by severity with file:line and fixes. Do not change files.' },
      { label: 'Architecture insights', role: 'architect' as AgentRole, mode: 'read-only' as AgentMode, prompt: 'Give me an architecture overview of this project: purpose, main modules and how they connect, entry points, data storage, APIs, authentication, external integrations, technical debt, and what should be improved next.' },
      { label: 'Outdated dependencies', role: 'engineer' as AgentRole, mode: 'read-only' as AgentMode, prompt: 'Which dependencies in this project are outdated or risky? Use the package manager’s read-only commands (e.g. npm outdated). Do not install anything.' }
    ],
    []
  )

  if (!project) return <Header title="Engineering Intelligence" />
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="dev-agent">
      <Header title="Engineering Intelligence">
        {busy && (
          <>
            <button className="rounded p-1 text-faint hover:text-amber" title="Interrupt (the conversation can continue)" data-testid="dev-agent-interrupt" onClick={() => void call('dev.agent.interrupt', key)}>
              <PauseCircle size={14} />
            </button>
            <button className="rounded p-1 text-faint hover:text-crimson" title="Stop now" onClick={() => void call('dev.agent.stop', key)}>
              <CircleStop size={14} />
            </button>
          </>
        )}
        {!busy && session && !isTask && (
          <button className="rounded p-1 text-faint hover:text-ink" title="New conversation" data-testid="dev-agent-reset" onClick={() => void call('dev.agent.reset', key).then(() => useDev.setState((s) => ({ agents: Object.fromEntries(Object.entries(s.agents).filter(([k]) => k !== key)) })))}>
            <RotateCcw size={13} />
          </button>
        )}
      </Header>

      <div className="space-y-1.5 border-b border-white/10 p-2">
        {isTask ? (
          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-muted">Watching task agent</span>
            <button className="ml-auto text-[11px] text-accent hover:underline" onClick={() => useDev.setState({ agentKey: 'chat:engineer' })}>
              Back to chat
            </button>
          </div>
        ) : (
          <div className="flex gap-1">
            <select value={role ?? 'engineer'} onChange={(e) => useDev.setState({ agentKey: `chat:${e.target.value}` })} className="min-w-0 flex-1 rounded border border-white/10 bg-black/40 px-1 py-0.5 text-[12px] text-ink" data-testid="dev-agent-role" title={AGENT_ROLES.find((r) => r.id === role)?.does}>
              {AGENT_ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              value={mode}
              onChange={(e) => {
                const m = e.target.value as AgentMode
                setMode(m)
                localStorage.setItem('jarvis.devcentre.mode', m)
                if (session) void call('dev.agent.setMode', key, m)
              }}
              className={`rounded border bg-black/40 px-1 py-0.5 text-[12px] ${mode === 'autonomous' ? 'border-amber/50 text-amber' : mode === 'read-only' ? 'border-white/10 text-ok' : 'border-white/10 text-ink'}`}
              data-testid="dev-agent-mode"
              title={MODES.find((m) => m.id === mode)?.does}
            >
              {MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <StatusLine s={session} install={install} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 scroll-thin" data-testid="dev-agent-log">
        {!session?.items.length && !isTask && (
          <div className="space-y-2 text-[12px] text-muted">
            <p>
              <Bot size={13} className="mr-1 inline text-accent" />
              Claude Code works in <span className="text-ink">{project.name}</span> with your existing Claude Code sign-in. {MODES.find((m) => m.id === mode)?.does} Credentials and .env files are always kept out of its context.
            </p>
            <div className="flex flex-wrap gap-1">
              {quick.map((q) => (
                <button key={q.label} className="hud-btn !py-0.5 text-[11px]" onClick={() => void send(q.prompt, q.role, q.mode)}>
                  {q.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {session?.items.map((it) => <Item key={it.id} it={it} s={session} />)}
        <div ref={end} />
      </div>

      {session && (session.filesChanged.length > 0 || session.commands.length > 0) && (
        <details className="border-t border-white/10 px-2 py-1 text-[11.5px]">
          <summary className="cursor-pointer text-muted">
            {session.filesChanged.length} file(s) changed · {session.commands.length} command(s) run
            {session.costUsd > 0 ? ` · ≈$${session.costUsd.toFixed(2)} API-equivalent` : ''}
          </summary>
          {session.filesChanged.map((f) => (
            <button key={f} className="block truncate text-accent hover:underline" onClick={() => openSpecial({ id: `diff:w:${f}`, kind: 'diff', path: f, title: f.split('/').pop()!, dirty: false })}>
              <FileCode2 size={10} className="mr-1 inline" />
              {f}
            </button>
          ))}
          {session.commands.slice(-15).map((c, i) => (
            <div key={i} className="truncate font-mono text-faint">
              $ {c}
            </div>
          ))}
        </details>
      )}

      {!isTask && (
        <div className="border-t border-white/10 p-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (!busy) void send(text)
              }
            }}
            rows={3}
            disabled={!install?.found}
            placeholder={busy ? 'Working… (interrupt to redirect it)' : `Ask the ${AGENT_ROLES.find((r) => r.id === role)?.name ?? 'agent'}… (Enter to send)`}
            className="w-full resize-none rounded border border-white/10 bg-black/40 px-2 py-1 text-[12.5px] text-ink outline-none focus:border-accent/50"
            data-testid="dev-agent-input"
          />
          <div className="flex items-center gap-2 text-[11px] text-faint">
            <label className="flex items-center gap-1" title="Adds the open file (and your selection) to the message">
              <input type="checkbox" checked={withContext} onChange={(e) => setWithContext(e.target.checked)} /> Include open file / selection
            </label>
            {session?.items.some((i) => i.kind === 'text') && !busy && (
              <button
                className="flex items-center gap-1 hover:text-ink"
                title="Save the last answer to JARVIS memory for this project"
                onClick={async () => {
                  const last = [...session.items].reverse().find((i) => i.kind === 'text')
                  if (!last) return
                  try {
                    await call('dev.remember', project.root, last.text.slice(0, 1800))
                    notify('Saved to JARVIS memory.')
                  } catch (e) {
                    notify(errText(e), 'bad')
                  }
                }}
              >
                <Brain size={11} /> Remember
              </button>
            )}
            <button className="ml-auto rounded bg-accent/20 px-2 py-0.5 text-ink hover:bg-accent/30 disabled:opacity-40" disabled={busy || !text.trim() || !install?.found} onClick={() => void send(text)} data-testid="dev-agent-send">
              <Send size={11} className="inline" /> Send
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Header({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-1 border-b border-white/10 px-3">
      <ShieldCheck size={12} className="text-accent" />
      <span className="font-display text-[10px] tracking-[0.25em] text-muted uppercase">{title}</span>
      <span className="ml-auto flex items-center">{children}</span>
    </div>
  )
}

function StatusLine({ s, install }: { s: AgentSession | undefined; install: ClaudeInstall | null }) {
  if (install && !install.found) return <div className="text-[11.5px] text-amber">Claude Code isn’t installed. Install it from claude.ai/code, run “claude” once in Terminal to sign in, then reopen this panel.</div>
  const st = s?.status ?? 'idle'
  const tone = st === 'error' ? 'text-crimson' : st === 'waiting-approval' ? 'text-amber' : BUSY.includes(st) ? 'text-accent' : 'text-faint'
  return (
    <div className={`flex items-center gap-1.5 text-[11.5px] ${tone}`} data-testid="dev-agent-status">
      {BUSY.includes(st) && st !== 'waiting-approval' ? <Loader2 size={11} className="animate-spin" /> : st === 'waiting-approval' ? <AlertTriangle size={11} /> : <span className={`h-1.5 w-1.5 rounded-full ${st === 'error' ? 'bg-crimson' : 'bg-white/30'}`} />}
      <span className="truncate">{s?.activity || (install ? `Ready · Claude Code ${install.version ?? ''}` : 'Checking Claude Code…')}</span>
    </div>
  )
}

function Item({ it, s }: { it: AgentItem; s: AgentSession }) {
  if (it.kind === 'user')
    return (
      <div className="my-2 ml-6 whitespace-pre-wrap rounded border border-accent/20 bg-accent/10 px-2 py-1 text-[12.5px] text-ink">
        {it.text.replace(/\n\n\(Context:[\s\S]*$/, '')}
        {/\(Context:/.test(it.text) && <div className="mt-0.5 text-[10.5px] text-faint">+ editor context</div>}
      </div>
    )
  if (it.kind === 'text') return <div className="my-1.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink/90">{it.text}</div>
  if (it.kind === 'tool') {
    const file = it.target && !it.target.startsWith('/') && it.tool !== 'Bash' && !/[*?]/.test(it.target) ? it.target : null
    return (
      <div className="my-0.5 flex items-start gap-1.5 rounded bg-white/[0.03] px-1.5 py-0.5 text-[11.5px]" title={it.text}>
        {it.tool === 'Bash' ? <Terminal size={11} className="mt-0.5 shrink-0 text-accent/70" /> : <FileCode2 size={11} className="mt-0.5 shrink-0 text-accent/70" />}
        <span className="min-w-0 flex-1">
          <span className="text-muted">{it.tool}</span>{' '}
          {file ? (
            <button className="text-ink/90 hover:underline" onClick={() => void openFile(file)}>
              {file}
            </button>
          ) : (
            <span className="break-all font-mono text-[11px] text-ink/80">{(it.tool === 'Bash' ? it.text.split('\n')[0] : it.target || '').slice(0, 200)}</span>
          )}
          {it.text.includes('\n⚠') && <span className="block text-crimson">{it.text.split('\n⚠')[1].slice(0, 200)}</span>}
        </span>
        {it.ok === true && <Check size={11} className="mt-0.5 shrink-0 text-ok" />}
        {it.ok === false && <X size={11} className="mt-0.5 shrink-0 text-crimson" />}
      </div>
    )
  }
  if (it.kind === 'approval')
    return (
      <div className={`my-1.5 rounded border p-2 text-[12px] ${it.decision === 'pending' ? 'border-amber/50 bg-amber/10' : 'border-white/10 bg-white/[0.02] opacity-70'}`} data-testid="dev-approval">
        <div className="flex items-center gap-1 text-amber">
          <AlertTriangle size={12} /> {it.decision === 'pending' ? 'Approval needed' : it.decision === 'allowed' ? 'Approved' : 'Denied'} · {it.tool}
        </div>
        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-ink/90 scroll-thin">{it.text}</pre>
        <div className="mt-0.5 text-[11px] text-faint">{it.reason}</div>
        {it.decision === 'pending' && (
          <div className="mt-1.5 flex gap-1">
            <button className="hud-btn primary !py-0.5" data-testid="dev-approve" onClick={() => void call('dev.agent.answer', s.key, it.id, true).catch((e) => notify(errText(e), 'bad'))}>
              Allow
            </button>
            <button className="hud-btn danger !py-0.5" data-testid="dev-deny" onClick={() => void call('dev.agent.answer', s.key, it.id, false).catch((e) => notify(errText(e), 'bad'))}>
              Deny
            </button>
          </div>
        )}
      </div>
    )
  if (it.kind === 'result') return <div className="my-1 text-[11px] text-ok/80">✓ {it.text}</div>
  if (it.kind === 'error') return <div className="my-1 rounded border border-crimson/40 bg-crimson/10 px-2 py-1 text-[12px] text-crimson">{it.text}</div>
  return <div className="my-0.5 text-[11px] text-faint">{it.text}</div>
}
