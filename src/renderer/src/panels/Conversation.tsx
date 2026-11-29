import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertTriangle, Check, CircleSlash, ExternalLink, Loader2, Mic, Plus, Send, Square, Wrench } from 'lucide-react'
import type { ToolCallView } from '@shared/types'
import { Panel } from '../components/Panel'
import { Approvals } from './Approvals'
import { load, openSettings, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { fmtTime } from '../lib/format'

const TOOL_LABEL: Record<string, string> = {
  web_search: 'Searching the web',
  web_read: 'Reading pages',
  news_headlines: 'Scanning headlines',
  weather_get: 'Checking weather',
  system_status: 'Running diagnostics',
  calendar_list: 'Reading calendar',
  calendar_create: 'Creating event',
  reminders_list: 'Reading reminders',
  reminders_create: 'Creating reminder',
  reminders_complete: 'Completing reminder',
  daily_briefing: 'Compiling briefing',
  memory_save: 'Committing to memory',
  memory_search: 'Searching memory',
  memory_forget: 'Forgetting',
  tasks_add: 'Adding task',
  tasks_list: 'Reviewing tasks',
  tasks_update: 'Updating task',
  tasks_complete: 'Completing task',
  tasks_delete: 'Deleting task',
  notes_create: 'Writing note',
  notes_search: 'Searching notes',
  notes_get: 'Reading note',
  notes_update: 'Updating note',
  notes_delete: 'Deleting note',
  open_app: 'Launching application',
  list_apps: 'Listing applications',
  open_url: 'Opening page',
  launch_dev_environment: 'Launching dev environment',
  pick_file: 'Waiting for file selection',
  file_read: 'Reading file',
  file_list: 'Listing folder',
  file_create: 'Creating file',
  file_move: 'Moving file',
  file_trash: 'Moving to Trash',
  shell_run: 'Terminal command'
}

function ToolChip({ t }: { t: ToolCallView }) {
  const icon =
    t.status === 'running' ? <Loader2 size={11} className="animate-spin" /> : t.status === 'ok' ? <Check size={11} /> : t.status === 'denied' ? <CircleSlash size={11} /> : <AlertTriangle size={11} />
  const tone = t.status === 'error' ? 'text-crimson border-crimson/40' : t.status === 'denied' ? 'text-amber border-amber/40' : 'text-accent border-[rgba(var(--accent-rgb),0.3)]'
  return (
    <div className={`flex max-w-full items-center gap-1.5 rounded-sm border px-1.5 py-0.5 text-[11.5px] ${tone}`} title={t.summary ?? JSON.stringify(t.input)}>
      {icon}
      <span className="truncate">{TOOL_LABEL[t.name] ?? t.name}{t.summary ? ` — ${t.summary}` : ''}</span>
    </div>
  )
}

export function Conversation() {
  const messages = useStore((s) => s.messages)
  const assistant = useStore((s) => s.assistant)
  const focusTick = useStore((s) => s.inputFocusTick)
  const draft = useStore((s) => s.draft)
  const voice = useStore((s) => s.voice)
  const [text, setText] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const busy = assistant === 'processing' || messages.some((m) => m.role === 'assistant' && (m as { streaming?: boolean }).streaming)

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [messages])
  useEffect(() => {
    input.current?.focus()
  }, [focusTick])
  useEffect(() => {
    if (draft) {
      setText(draft)
      useStore.setState({ draft: '' })
      input.current?.focus()
    }
  }, [draft])

  const send = async () => {
    const t = text.trim()
    if (!t) return
    setText('')
    try {
      await call('chat.send', t)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const newSession = async () => {
    await call('chat.new')
    useStore.setState({ messages: [] })
    await load.chat()
  }

  const ptt = async () => {
    try {
      if (!voice.micOn) await call('voice.start')
      await call('voice.pushToTalk', true)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  return (
    <Panel
      title="Comms"
      code="05"
      className="h-full"
      bodyClass="flex flex-col min-h-0"
      right={
        <button className="flex items-center gap-1 text-[11px] tracking-wider text-muted uppercase hover:text-accent" onClick={newSession} title="Start a new session (memories are kept)">
          <Plus size={12} /> New session
        </button>
      }
    >
      <div ref={scroller} className="selectable min-h-0 flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3 scroll-thin">
        {messages.length === 0 && (
          <div className="mt-8 space-y-3 px-2 text-center text-[14px] text-muted">
            <p className="font-display text-[11px] tracking-[0.2em] text-accent uppercase">At your service</p>
            <p>Say “Hey JARVIS”, press the mic, or type below.</p>
            <div className="mx-auto grid max-w-xs gap-1.5 pt-2 text-left text-[13px]">
              {['Good morning — brief me.', "What's on my schedule today?", 'Research the latest on solid-state batteries.', 'Remember that I prefer flat whites.', 'Create a reminder for tomorrow at 9 to call Pepper.'].map((q) => (
                <button key={q} onClick={() => useStore.setState({ draft: q })} className="rounded-sm border border-[rgba(var(--accent-rgb),0.12)] px-2.5 py-1.5 text-ink/80 transition hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-ink">
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex flex-col items-end">
              <div className="max-w-[88%] rounded-sm border border-[rgba(var(--accent-rgb),0.22)] bg-[rgba(var(--accent-rgb),0.08)] px-3 py-2 text-[14.5px] leading-snug whitespace-pre-wrap text-ink">{m.text}</div>
              <span className="data mt-0.5 text-[10px] text-faint">{fmtTime(m.createdAt)}</span>
            </div>
          ) : (
            <div key={m.id} className="flex flex-col items-start">
              <div className="mb-1 font-display text-[9.5px] tracking-[0.22em] text-accent/80 uppercase">Jarvis</div>
              {m.tools.length > 0 && (
                <div className="mb-1.5 flex max-w-full flex-col gap-1">
                  {m.tools.map((t) => (
                    <ToolChip key={t.id} t={t} />
                  ))}
                </div>
              )}
              {(m.text || m.streaming) && (
                <div className={`md max-w-full text-[14.5px] leading-relaxed text-ink/95 ${m.streaming && !m.error ? 'caret' : ''}`}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>
                    {m.text}
                  </ReactMarkdown>
                </div>
              )}
              {m.error && (
                <div className="mt-1 flex items-start gap-2 rounded-sm border border-crimson/40 bg-crimson/10 px-2.5 py-1.5 text-[13px] text-crimson">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <span>
                    {m.error}{' '}
                    {/Settings/.test(m.error) && (
                      <button className="underline" onClick={() => openSettings('ai')}>
                        Open settings
                      </button>
                    )}
                  </span>
                </div>
              )}
              {m.citations && m.citations.length > 0 && !m.streaming && (
                <div className="mt-2 flex max-w-full flex-wrap gap-1">
                  {m.citations.slice(0, 10).map((c, i) => (
                    <a key={c.url} href={c.url} target="_blank" rel="noreferrer" title={c.url} className="flex max-w-[240px] items-center gap-1 rounded-sm border border-[rgba(var(--accent-rgb),0.18)] px-1.5 py-0.5 text-[11px] text-muted hover:border-[rgba(var(--accent-rgb),0.5)] hover:text-accent">
                      <span className="data text-accent">{i + 1}</span>
                      <span className="truncate">{c.title.replace(/^https?:\/\/(www\.)?/, '')}</span>
                      <ExternalLink size={9} className="shrink-0" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )
        )}
      </div>
      <Approvals />
      <div className="border-t border-[rgba(var(--accent-rgb),0.1)] p-3">
        <div className="flex items-end gap-2">
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
              if (e.key === 'Escape') void call('chat.cancel')
            }}
            rows={Math.min(5, Math.max(1, text.split('\n').length))}
            placeholder="Instruct JARVIS…  (drop a file to have it read)"
            className="hud-input max-h-40 min-h-[40px] flex-1 resize-none scroll-thin"
          />
          <button className="hud-btn !px-2.5 !py-2.5" title="Talk (push-to-talk)" onClick={ptt}>
            <Mic size={16} />
          </button>
          {busy ? (
            <button className="hud-btn danger !px-2.5 !py-2.5" title="Stop (Esc)" onClick={() => call('chat.cancel')}>
              <Square size={16} />
            </button>
          ) : (
            <button className="hud-btn primary !px-2.5 !py-2.5" title="Send (Enter)" onClick={send} disabled={!text.trim()}>
              <Send size={16} />
            </button>
          )}
        </div>
      </div>
    </Panel>
  )
}
