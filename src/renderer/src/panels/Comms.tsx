import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertTriangle, Check, ChevronDown, CircleSlash, Copy, ExternalLink, FileText, History, Loader2, Maximize2, Mic, Minimize2, Minus, NotebookPen, Paperclip, Pencil, Plus, RefreshCw, Send, Square, Trash2, Volume2, Wrench, X } from 'lucide-react'
import type { OutgoingAttachment, ToolCallView } from '@shared/types'
import { toolLabel } from '@shared/toolLabels'
import { Panel } from '../components/Panel'
import { Approvals } from './Approvals'
import { load, openSettings, send, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { isWeb } from '../settings/Account'
import { speak, tapCore } from '../audio/webVoice'
import { fmtDay, fmtTime } from '../lib/format'
import { IMAGE_TYPES, prepareImage } from '../lib/images'

type Draft = OutgoingAttachment & { id: number }
let draftId = 0

/** Turn "[3]" markers into links to the matching citation. */
function linkCitations(text: string, cites: { url: string }[] | undefined): string {
  if (!cites?.length) return text
  return text.replace(/\[(\d{1,2})\](?!\()/g, (m, n) => {
    const c = cites[Number(n) - 1]
    return c ? `[[${n}]](${c.url})` : m
  })
}

function ToolSteps({ tools }: { tools: ToolCallView[] }) {
  const [open, setOpen] = useState(false)
  const running = tools.filter((t) => t.status === 'running')
  const failed = tools.filter((t) => t.status === 'error' || t.status === 'denied')
  return (
    <div className="mb-1.5 text-[11.5px]">
      <button className="flex items-center gap-1.5 text-muted hover:text-accent" onClick={() => setOpen(!open)}>
        {running.length ? <Loader2 size={11} className="animate-spin text-accent" /> : failed.length ? <AlertTriangle size={11} className="text-amber" /> : <Wrench size={11} />}
        {running.length ? toolLabel(running[0].name) + '…' : `${tools.length} step${tools.length > 1 ? 's' : ''}${failed.length ? ` · ${failed.length} not completed` : ''}`}
        <ChevronDown size={11} className={`transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 space-y-0.5 border-l border-[rgba(var(--accent-rgb),0.2)] pl-2">
          {tools.map((t) => (
            <div key={t.id} className={`flex items-center gap-1.5 ${t.status === 'error' ? 'text-crimson' : t.status === 'denied' ? 'text-amber' : 'text-muted'}`} title={JSON.stringify(t.input)}>
              {t.status === 'running' ? <Loader2 size={10} className="animate-spin" /> : t.status === 'ok' ? <Check size={10} /> : t.status === 'denied' ? <CircleSlash size={10} /> : <AlertTriangle size={10} />}
              <span className="truncate">{toolLabel(t.name)}{t.summary ? ` — ${t.summary}` : ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Banner() {
  const provider = useStore((s) => s.provider)
  const blocked = useStore((s) => s.blocked)
  const [retrying, setRetrying] = useState(false)
  if (!provider) return null
  const bad = provider.state === 'unconfigured' || (provider.state === 'error' && provider.fix === 'settings')
  const offline = provider.state === 'offline' || (provider.state === 'error' && provider.fix === 'retry')
  if (!bad && !offline && !blocked) return null
  const msg = provider.message ?? blocked ?? 'The AI provider is unavailable.'
  return (
    <div className={`banner mx-3 mt-3 flex items-start gap-2.5 rounded-sm px-3 py-2.5 text-[13px] ${bad ? 'critical' : ''}`}>
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-display text-[9.5px] tracking-[0.2em] uppercase">{bad ? 'AI provider not connected' : 'AI provider unreachable'}</div>
        <div className="mt-0.5 leading-snug">{msg}</div>
      </div>
      <button className="hud-btn shrink-0" onClick={() => openSettings('diagnostics')} title="Run a detailed connection audit">
        Diagnose
      </button>
      {bad ? (
        <button className="hud-btn primary shrink-0" onClick={() => openSettings('providers')}>
          Connect
        </button>
      ) : (
        <button
          className="hud-btn shrink-0"
          disabled={retrying}
          onClick={async () => {
            setRetrying(true)
            await call('provider.test').finally(() => setRetrying(false))
          }}
        >
          {retrying ? 'Testing…' : 'Retry'}
        </button>
      )}
    </div>
  )
}

function Sessions({ onClose }: { onClose: () => void }) {
  const conversations = useStore((s) => s.conversations)
  const current = useStore((s) => s.conversationId)
  const [editing, setEditing] = useState<{ id: number; title: string } | null>(null)
  return (
    <div className="absolute inset-x-0 top-0 bottom-0 z-10 flex flex-col bg-[#030a10]/95 backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-[rgba(var(--accent-rgb),0.12)] px-3.5 py-2.5">
        <span className="hud-label">Sessions</span>
        <button className="text-muted hover:text-accent" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 scroll-thin">
        {conversations.length === 0 && <div className="p-4 text-center text-sm text-muted">No sessions yet.</div>}
        {conversations.map((c) => (
          <div key={c.id} className={`group flex items-center gap-2 rounded-sm px-2.5 py-2 ${c.id === current ? 'bg-accent-soft' : 'hover:bg-white/[0.04]'}`}>
            {editing?.id === c.id ? (
              <input
                autoFocus
                className="hud-input flex-1 !py-1 text-sm"
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                onBlur={async () => (await call('chat.renameConversation', c.id, editing.title), setEditing(null))}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
            ) : (
              <button className="min-w-0 flex-1 text-left" onClick={async () => (await load.chat(c.id), onClose())}>
                <div className="truncate text-[13.5px] text-ink">{c.title}</div>
                <div className="data text-[10px] text-faint">{fmtDay(c.updatedAt)} · {fmtTime(c.updatedAt)}</div>
              </button>
            )}
            <button className="msg-actions text-faint hover:text-accent" onClick={() => setEditing({ id: c.id, title: c.title })} title="Rename">
              <Pencil size={12} />
            </button>
            <button
              className="msg-actions text-faint hover:text-crimson"
              title="Delete session"
              onClick={async () => {
                if (!confirm(`Delete “${c.title}”? Long-term memories are kept.`)) return
                await call('chat.deleteConversation', c.id)
                if (c.id === current) useStore.setState({ conversationId: null, messages: [] })
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Comms({ controls = false }: { controls?: boolean } = {}) {
  const chatView = useStore((s) => s.chatView)
  const messages = useStore((s) => s.messages)
  const assistant = useStore((s) => s.assistant)
  const activity = useStore((s) => s.activity)
  const focusTick = useStore((s) => s.inputFocusTick)
  const draft = useStore((s) => s.draft)
  const voice = useStore((s) => s.voice)
  const conversationId = useStore((s) => s.conversationId)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Draft[]>([])
  const [sessions, setSessions] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const streaming = messages.some((m) => m.role === 'assistant' && (m as { streaming?: boolean }).streaming)
  const busy = assistant === 'processing' || assistant === 'executing' || streaming
  const lastAssistant = useMemo(() => [...messages].reverse().find((m) => m.role === 'assistant'), [messages])
  const awaitingFirstToken = busy && messages.at(-1)?.role === 'user'

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [messages, awaitingFirstToken])
  useEffect(() => input.current?.focus(), [focusTick])
  useEffect(() => {
    if (draft) {
      setText(draft)
      useStore.setState({ draft: '' })
      input.current?.focus()
    }
  }, [draft])
  // Files dropped anywhere on the window arrive here.
  useEffect(() => {
    const onDrop = (e: Event) => void addFiles((e as CustomEvent<File[]>).detail)
    window.addEventListener('jarvis-attach', onDrop)
    return () => window.removeEventListener('jarvis-attach', onDrop)
  }, [])

  const addFiles = async (list: File[] | FileList) => {
    for (const f of Array.from(list)) {
      try {
        if (IMAGE_TYPES.includes(f.type)) {
          const img = await prepareImage(f)
          setFiles((x) => [...x, { id: ++draftId, kind: 'image', name: f.name, mediaType: img.mediaType, data: img.data, thumb: img.thumb }])
        } else {
          const path = window.jarvis.pathForFile(f)
          if (!path) throw new Error('Could not access that file.')
          setFiles((x) => [...x, { id: ++draftId, kind: 'document', name: f.name, path }])
        }
      } catch (e) {
        toast(`${f.name}: ${errText(e)}`, 'error')
      }
    }
    input.current?.focus()
  }

  const submit = async () => {
    const t = text.trim()
    if (!t && !files.length) return
    const attachments = files.map(({ id: _id, ...a }) => a as OutgoingAttachment)
    setText('')
    setFiles([])
    const ok = await send(t, { attachments })
    if (!ok) {
      // Give the unsent text back — unless the user has already typed something new.
      setText((cur) => (cur ? cur : t))
      setFiles((cur) => (cur.length ? cur : files))
    }
  }

  const newSession = async () => {
    const { conversationId: id } = await call('chat.new')
    useStore.setState({ conversationId: id, messages: [] })
    void load.conversations()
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
      title="Chat"
      className={`surface-conversation ${controls && chatView === 'min' ? '' : 'h-full'}`}
      bodyClass={`relative flex flex-col min-h-0 ${controls && chatView === 'min' ? 'hidden' : ''}`}
      right={
        <div className="flex items-center gap-3">
          <button className="flex items-center gap-1 text-[11px] tracking-wider text-muted uppercase hover:text-accent" onClick={() => (void load.conversations(), setSessions(true))} title="Conversation history">
            <History size={12} /> Sessions
          </button>
          <button className="flex items-center gap-1 text-[11px] tracking-wider text-muted uppercase hover:text-accent" onClick={newSession} title="Start a new session (memories are kept)">
            <Plus size={12} /> New
          </button>
          {controls && (
            <>
              <button className="text-muted hover:text-accent" onClick={() => useStore.setState({ chatView: chatView === 'min' ? 'normal' : 'min' })} title={chatView === 'min' ? 'Restore chat' : 'Minimise chat'} aria-label={chatView === 'min' ? 'Restore chat' : 'Minimise chat'}>
                <Minus size={14} />
              </button>
              <button className="text-muted hover:text-accent" onClick={() => useStore.setState({ chatView: chatView === 'max' ? 'normal' : 'max' })} title={chatView === 'max' ? 'Restore' : 'Expand chat'} aria-label={chatView === 'max' ? 'Restore chat size' : 'Expand chat'}>
                {chatView === 'max' ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            </>
          )}
        </div>
      }
    >
      {sessions && <Sessions onClose={() => setSessions(false)} />}
      <Banner />
      <div ref={scroller} className="selectable min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3 scroll-thin">
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-2 text-center">
            <svg viewBox="-30 -30 60 60" className="h-16 w-16 drop-shadow-[0_0_12px_var(--accent)]" aria-hidden>
              <circle r="26" fill="rgba(var(--accent-rgb),0.12)" stroke="var(--accent)" strokeWidth="1.6" />
              <polygon points="-13,-8 13,-8 0,14" fill="rgba(var(--accent-rgb),0.25)" stroke="#e9fbff" strokeWidth="2" strokeLinejoin="round" />
            </svg>
            <p className="text-[15px] text-ink">Ask me anything…</p>
            <div className="flex flex-col items-center gap-1.5 text-[13px]">
              {(isWeb() ? ['Brief me', 'What are my open tasks?', 'Explain black holes'] : ['How are my finances doing?', 'Show me my schedule', 'Explain black holes']).map((q) => (
                <button key={q} onClick={() => void send(q)} className="rounded-full border border-[rgba(var(--accent-rgb),0.3)] px-3.5 py-1 text-ink/85 transition hover:border-[rgba(var(--accent-rgb),0.7)] hover:text-ink">
                  “{q}”
                </button>
              ))}
            </div>
            <p className="text-[11.5px] text-faint">{isWeb() ? 'Tap the microphone to talk.' : 'Say “Hey JARVIS”, click the globe, or type. Drop files here to analyse them.'}</p>
          </div>
        )}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex flex-col items-end">
              {m.attachments && m.attachments.length > 0 && (
                <div className="mb-1 flex max-w-[88%] flex-wrap justify-end gap-1.5">
                  {m.attachments.map((a, i) =>
                    a.kind === 'image' && a.thumb ? (
                      <img key={i} src={a.thumb} alt={a.name} title={a.name} className="h-16 w-16 rounded-sm border border-[rgba(var(--accent-rgb),0.25)] object-cover" />
                    ) : (
                      <span key={i} className="chip text-accent" title={a.chars ? `${a.chars.toLocaleString()} characters extracted` : ''}>
                        <FileText size={10} />
                        {a.name}
                      </span>
                    )
                  )}
                </div>
              )}
              {m.text && <div className="max-w-[88%] rounded-sm border border-[rgba(var(--accent-rgb),0.22)] bg-[rgba(var(--accent-rgb),0.08)] px-3 py-2 text-[14.5px] leading-snug whitespace-pre-wrap text-ink">{m.text}</div>}
              <span className="data mt-0.5 text-[10px] text-faint">{fmtTime(m.createdAt)}</span>
            </div>
          ) : (
            <div key={m.id} className="group flex flex-col items-start">
              <div className="mb-1 flex items-center gap-2">
                <span className="font-display text-[9.5px] tracking-[0.22em] text-accent/80 uppercase">Jarvis</span>
                <span className="data text-[10px] text-faint">{fmtTime(m.createdAt)}</span>
              </div>
              {m.tools.length > 0 && <ToolSteps tools={m.tools} />}
              {(m.text || m.streaming) && (
                <div className={`md max-w-full text-[14.5px] leading-relaxed text-ink/95 ${m.streaming && !m.error ? 'caret' : ''}`}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>
                    {linkCitations(m.text, m.citations)}
                  </ReactMarkdown>
                </div>
              )}
              {m.error && (
                <div className="mt-1 flex items-start gap-2 rounded-sm border border-crimson/40 bg-crimson/10 px-2.5 py-1.5 text-[13px] text-crimson">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <span>{m.error}</span>
                </div>
              )}
              {m.citations && m.citations.length > 0 && !m.streaming && (
                <div className="mt-2 flex max-w-full flex-wrap gap-1">
                  {m.citations.slice(0, 12).map((c, i) => (
                    <a key={c.url} href={c.url} target="_blank" rel="noreferrer" title={c.url} className="flex max-w-[230px] items-center gap-1 rounded-sm border border-[rgba(var(--accent-rgb),0.18)] px-1.5 py-0.5 text-[11px] text-muted hover:border-[rgba(var(--accent-rgb),0.5)] hover:text-accent">
                      <span className="data text-accent">{i + 1}</span>
                      <span className="truncate">{c.title.replace(/^https?:\/\/(www\.)?/, '')}</span>
                      <ExternalLink size={9} className="shrink-0" />
                    </a>
                  ))}
                </div>
              )}
              {!m.streaming && m.text && (
                <div className="msg-actions mt-1 flex items-center gap-3 text-[11px] text-faint">
                  <button className="flex items-center gap-1 hover:text-accent" onClick={() => (navigator.clipboard.writeText(m.text), toast('Copied.'))}>
                    <Copy size={11} /> Copy
                  </button>
                  <button className="flex items-center gap-1 hover:text-accent" onClick={() => (isWeb() ? speak(m.text) : void call('voice.speak', m.text))}>
                    <Volume2 size={11} /> Speak
                  </button>
                  <button
                    className="flex items-center gap-1 hover:text-accent"
                    onClick={async () => {
                      const title = m.text.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').slice(0, 70) ?? 'From JARVIS'
                      const sources = m.citations?.map((c, i) => `${i + 1}. [${c.title}](${c.url})`).join('\n')
                      await call('notes.add', { title, body: m.text + (sources ? `\n\n## Sources\n${sources}` : ''), category: 'From conversations' })
                      toast('Saved to Notes.')
                    }}
                  >
                    <NotebookPen size={11} /> Save to notes
                  </button>
                  {m.id === lastAssistant?.id && conversationId && (
                    <button className="flex items-center gap-1 hover:text-accent" onClick={() => call('chat.regenerate', conversationId).then((r) => r.blocked && useStore.setState({ blocked: r.blocked }))}>
                      <RefreshCw size={11} /> Regenerate
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        )}
        {awaitingFirstToken && (
          <div className="flex items-center gap-2 text-[12.5px] text-muted">
            <span className="thinking-dots">
              <span />
              <span />
              <span />
            </span>
            {activity ?? 'Thinking'}…
          </div>
        )}
      </div>
      <Approvals />
      {busy && activity && !awaitingFirstToken && (
        <div className="mx-3.5 mb-1 flex items-center gap-2 text-[11.5px] text-muted">
          <Loader2 size={11} className="animate-spin text-accent" />
          JARVIS · {activity}
        </div>
      )}
      <div className="border-t border-[rgba(var(--accent-rgb),0.1)] p-3">
        {files.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {files.map((f) => (
              <span key={f.id} className="chip !normal-case !tracking-normal text-[11px] text-ink">
                {f.kind === 'image' ? <img src={f.thumb} className="h-5 w-5 rounded-[2px] object-cover" alt="" /> : <FileText size={11} className="text-accent" />}
                <span className="max-w-[160px] truncate">{f.name}</span>
                <button onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))} className="text-faint hover:text-crimson">
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={filePicker} type="file" multiple className="hidden" onChange={(e) => (e.target.files && addFiles(e.target.files), (e.target.value = ''))} />
          <button className="hud-btn !px-2.5 !py-2.5" title="Attach images or documents" onClick={() => filePicker.current?.click()}>
            <Paperclip size={16} />
          </button>
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const imgs = Array.from(e.clipboardData.files).filter((f) => IMAGE_TYPES.includes(f.type))
              if (imgs.length) {
                e.preventDefault()
                void addFiles(imgs)
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void submit()
              }
              if (e.key === 'Escape') void call('chat.cancel')
            }}
            rows={Math.min(6, Math.max(1, text.split('\n').length))}
            placeholder="Instruct JARVIS…"
            className="hud-input max-h-44 min-h-[40px] flex-1 resize-none scroll-thin"
          />
          <button className="hud-btn !px-2.5 !py-2.5" title="Voice message (speak, JARVIS stops listening when you pause)" onClick={() => (isWeb() ? void tapCore() : void ptt())}>
            <Mic size={16} />
          </button>
          {busy ? (
            <button className="hud-btn danger !px-2.5 !py-2.5" title="Stop generating (Esc)" onClick={() => call('chat.cancel')}>
              <Square size={16} />
            </button>
          ) : (
            <button className="hud-btn primary !px-2.5 !py-2.5" title="Send (Enter)" onClick={submit} disabled={!text.trim() && !files.length}>
              <Send size={16} />
            </button>
          )}
        </div>
      </div>
    </Panel>
  )
}
