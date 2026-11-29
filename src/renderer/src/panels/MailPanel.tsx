import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertTriangle, Bot, ChevronDown, Inbox, Loader2, Mail, MailOpen, Paperclip, PenLine, RefreshCw, Search, Send, Star, Trash2, Volume2, X } from 'lucide-react'
import type { MailDraft, MailHeader, MailThread, PriorityMail } from '@shared/types'
import { openSettings, send, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { fmtDay, fmtTime } from '../lib/format'

type Filter = 'priority' | 'inbox' | 'unread' | 'important' | 'attachments' | 'drafts'
const FILTERS: { id: Filter; label: string; q: string }[] = [
  { id: 'inbox', label: 'Inbox', q: 'in:inbox' },
  { id: 'priority', label: 'Priority', q: '' },
  { id: 'unread', label: 'Unread', q: 'in:inbox is:unread' },
  { id: 'important', label: 'Important', q: 'is:important' },
  { id: 'attachments', label: 'Attachments', q: 'has:attachment' },
  { id: 'drafts', label: 'Drafts', q: '' }
]

const when = (iso: string) => {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? fmtTime(d) : fmtDay(d)
}
const senderName = (from: string) => from.replace(/<[^>]+>/, '').replace(/"/g, '').trim() || from

export function MailPanel() {
  const open = useStore((s) => s.mailOpen)
  const google = useStore((s) => s.google)
  const overview = useStore((s) => s.mailOverview)
  const focus = useStore((s) => s.mailFocus)
  const tick = useStore((s) => s.mailTick)
  const [filter, setFilter] = useState<Filter>('inbox')
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState('')
  const [list, setList] = useState<(MailHeader & Partial<PriorityMail>)[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [thread, setThread] = useState<MailThread | null>(null)
  const [threadLoading, setThreadLoading] = useState(false)
  const [drafts, setDrafts] = useState<MailDraft[]>([])
  const [editing, setEditing] = useState<(Partial<MailDraft> & { replyToId?: string }) | null>(null)
  const [confirmSend, setConfirmSend] = useState<MailDraft | null>(null)

  const q = [FILTERS.find((f) => f.id === filter)!.q, query.trim(), from.trim() ? `from:${/\s/.test(from.trim()) ? `"${from.trim()}"` : from.trim()}` : ''].filter(Boolean).join(' ')

  const load = async (append = false) => {
    if (!google?.connected) return
    setLoading(true)
    setError(null)
    try {
      if (filter === 'drafts') setDrafts(await call('mail.drafts'))
      else if (filter === 'priority' && !q.trim()) {
        // Ranked locally from labels, people you write to, memory, urgency wording and recency.
        setList(await call('mail.priority', 7))
        setNext(null)
      } else {
        const r = await call('mail.search', q, 25, append ? (next ?? undefined) : undefined)
        setList((l) => (append ? [...l, ...r.messages] : r.messages))
        setNext(r.nextPageToken)
      }
    } catch (e) {
      setError(errText(e))
    } finally {
      setLoading(false)
    }
  }

  const openThread = async (threadId: string) => {
    setThreadLoading(true)
    setEditing(null)
    try {
      setThread(await call('mail.thread', threadId))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setThreadLoading(false)
    }
  }

  useEffect(() => {
    if (open) void load()
  }, [open, filter, google?.connected, tick])
  useEffect(() => {
    if (!open || !focus) return
    if (focus.threadId) void openThread(focus.threadId)
    else if (focus.messageId) void call('mail.message', focus.messageId).then((m) => openThread(m.threadId)).catch(() => undefined)
    useStore.setState({ mailFocus: null })
  }, [open, focus])

  if (!open) return null
  const close = () => useStore.setState({ mailOpen: false })
  const last = thread?.messages.at(-1)

  const saveDraft = async () => {
    if (!editing) return
    try {
      if (editing.id) await call('mail.updateDraft', editing.id, { to: editing.to ?? '', cc: editing.cc, subject: editing.subject ?? '', body: editing.body ?? '' })
      else await call('mail.createDraft', { to: editing.to ?? '', cc: editing.cc || undefined, subject: editing.subject ?? '', body: editing.body ?? '', replyToId: editing.replyToId })
      toast('Draft saved to Gmail (not sent).')
      setEditing(null)
      if (filter === 'drafts') void load()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="hud-panel flex h-[min(860px,92vh)] w-[min(1280px,96vw)] flex-col">
        <header className="flex items-center gap-4 border-b border-[rgba(var(--accent-rgb),0.12)] px-5 py-3">
          <Mail size={18} className="text-accent" />
          <div className="hud-label">Comms · Mail</div>
          {google?.connected ? (
            <span className="text-[12.5px] text-muted">
              {google.email ?? 'Connected'} · <b className="text-ink">{overview?.unreadInbox ?? '—'}</b> unread · <b className={overview?.importantUnread ? 'text-amber' : 'text-ink'}>{overview?.importantUnread ?? '—'}</b> important · {overview?.drafts ?? '—'} drafts
            </span>
          ) : (
            <span className="text-[12.5px] text-amber">{google?.message ?? 'Gmail not connected'}</span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {google?.connected && (
              <>
                <button className="hud-btn flex items-center gap-1.5" onClick={() => void send('Check my emails and tell me if anything is important.')}>
                  <Bot size={13} /> Ask JARVIS
                </button>
                <button className="hud-btn flex items-center gap-1.5" onClick={() => setEditing({ to: '', subject: '', body: '' })}>
                  <PenLine size={13} /> Compose
                </button>
                <button className="hud-btn" onClick={() => void load()} title="Refresh">
                  {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                </button>
              </>
            )}
            <button className="hud-btn" onClick={close} title="Close (Esc)">
              <X size={14} />
            </button>
          </div>
        </header>

        {!google?.connected ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
            <Inbox size={34} className="text-accent" />
            <div className="font-display text-[13px] tracking-[0.2em] text-ink uppercase">Connect Gmail</div>
            <p className="max-w-md text-[13.5px] text-muted">JARVIS reads, searches and drafts email through Google's official Gmail API. It never sends without your explicit approval, and never deletes or archives mail.</p>
            <button className="hud-btn primary" onClick={() => (close(), openSettings('system'))}>
              Open Google settings
            </button>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-[420px_minmax(0,1fr)]">
            {/* list */}
            <div className="flex min-h-0 flex-col border-r border-[rgba(var(--accent-rgb),0.1)]">
              <div className="space-y-2 border-b border-[rgba(var(--accent-rgb),0.08)] p-3">
                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
                    <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Search mail (Gmail syntax works)…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} />
                  </div>
                  <input className="hud-input w-32 !py-1.5 text-sm" placeholder="From…" value={from} onChange={(e) => setFrom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {FILTERS.map((f) => (
                    <button key={f.id} onClick={() => setFilter(f.id)} className={`rounded-sm border px-2 py-0.5 text-[11.5px] ${filter === f.id ? 'border-[rgba(var(--accent-rgb),0.6)] bg-accent-soft text-accent' : 'border-white/10 text-muted hover:text-ink'}`}>
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
                {error && (
                  <div className="m-3 flex items-start gap-2 rounded-sm border border-crimson/40 bg-crimson/10 p-2.5 text-[12.5px] text-crimson">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    {error}
                  </div>
                )}
                {filter === 'drafts'
                  ? drafts.map((d) => (
                      <button key={d.id} className="block w-full border-b border-white/[0.04] px-3.5 py-2.5 text-left hover:bg-white/[0.03]" onClick={() => (setThread(null), setEditing(d))}>
                        <div className="flex justify-between text-[13px]">
                          <span className="truncate text-ink">{d.to || '(no recipient)'}</span>
                          <span className="chip text-amber">draft</span>
                        </div>
                        <div className="truncate text-[13px] text-ink/85">{d.subject || '(no subject)'}</div>
                        <div className="truncate text-[12px] text-muted">{d.body.slice(0, 120)}</div>
                      </button>
                    ))
                  : list.map((m) => (
                      <button key={m.id} onClick={() => openThread(m.threadId)} className={`block w-full border-b border-white/[0.04] px-3.5 py-2.5 text-left transition hover:bg-white/[0.03] ${thread?.id === m.threadId ? 'bg-accent-soft' : ''}`}>
                        <div className="flex items-center gap-2">
                          {m.unread ? <span className="h-2 w-2 shrink-0 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" title="Unread" /> : <span className="h-2 w-2 shrink-0" />}
                          <span className={`flex-1 truncate text-[13.5px] ${m.unread ? 'font-semibold text-ink' : 'text-ink/80'}`}>{senderName(m.from)}</span>
                          {m.level && m.level !== 'low' && (
                            <span className={`chip shrink-0 !text-[9.5px] ${m.level === 'high' ? 'text-crimson' : 'text-amber'}`} title={m.reasons?.join(' · ')}>
                              {m.level}
                            </span>
                          )}
                          {m.important && <Star size={11} className="shrink-0 text-amber" />}
                          {m.hasAttachments && <Paperclip size={11} className="shrink-0 text-muted" />}
                          <span className="data shrink-0 text-[10.5px] text-faint">{when(m.date)}</span>
                        </div>
                        <div className={`ml-4 truncate text-[13px] ${m.unread ? 'text-ink' : 'text-ink/75'}`}>{m.subject}</div>
                        <div className="ml-4 truncate text-[12px] text-muted">{m.snippet}</div>
                        {m.reasons && m.reasons.length > 0 && <div className="ml-4 truncate text-[10.5px] text-faint">{m.reasons.join(' · ')}</div>}
                      </button>
                    ))}
                {!loading && !error && (filter === 'drafts' ? drafts.length === 0 : list.length === 0) && <div className="p-6 text-center text-[13px] text-muted">{filter === 'drafts' ? 'No drafts.' : 'No messages match.'}</div>}
                {next && filter !== 'drafts' && (
                  <button className="w-full py-2 text-[12px] text-muted hover:text-accent" onClick={() => load(true)}>
                    <ChevronDown size={12} className="mr-1 inline" /> Load more
                  </button>
                )}
              </div>
            </div>

            {/* detail */}
            <div className="flex min-h-0 flex-col">
              {editing ? (
                <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
                  <div className="hud-label">{editing.id ? 'Edit draft' : editing.replyToId ? 'Reply' : 'New message'}</div>
                  <input className="hud-input" placeholder="To" value={editing.to ?? ''} onChange={(e) => setEditing({ ...editing, to: e.target.value })} />
                  <input className="hud-input" placeholder="Cc" value={editing.cc ?? ''} onChange={(e) => setEditing({ ...editing, cc: e.target.value })} />
                  <input className="hud-input" placeholder="Subject" value={editing.subject ?? ''} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} />
                  <textarea className="hud-input min-h-0 flex-1 resize-none scroll-thin" placeholder="Message…" value={editing.body ?? ''} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                  <div className="flex items-center gap-2">
                    <button className="hud-btn primary" onClick={saveDraft}>
                      Save draft
                    </button>
                    {editing.id && (
                      <>
                        <button className="hud-btn danger flex items-center gap-1.5" onClick={async () => setConfirmSend(await call('mail.drafts').then((ds) => ds.find((d) => d.id === editing.id) ?? null))} title="Review and send">
                          <Send size={13} /> Send…
                        </button>
                        <button className="hud-btn" title="Ask JARVIS to improve this draft" onClick={() => void send(`Rewrite my Gmail draft ${editing.id} to be clearer and more polished, keeping the meaning. Update the draft; don't send it.`)}>
                          <Bot size={13} className="mr-1 inline" /> Improve with JARVIS
                        </button>
                        <button
                          className="hud-btn ml-auto"
                          title="Discard draft"
                          onClick={async () => {
                            if (!confirm('Discard this draft?')) return
                            await call('mail.deleteDraft', editing.id!)
                            setEditing(null)
                            void load()
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                    <button className="hud-btn" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                  <div className="text-[11.5px] text-faint">Drafts are saved to your Gmail Drafts folder. Nothing is sent until you press Send and confirm.</div>
                </div>
              ) : threadLoading ? (
                <div className="flex flex-1 items-center justify-center gap-2 text-muted">
                  <Loader2 size={16} className="animate-spin text-accent" /> Loading conversation…
                </div>
              ) : thread ? (
                <>
                  <div className="flex items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.08)] px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] text-ink">{thread.subject}</div>
                      <div className="text-[11.5px] text-muted">{thread.messages.length} message{thread.messages.length > 1 ? 's' : ''}</div>
                    </div>
                    <button className="hud-btn flex items-center gap-1.5" onClick={() => void send(`Summarize the email conversation with thread id ${thread.id}.`)}>
                      <Bot size={13} /> Summarize
                    </button>
                    <button className="hud-btn flex items-center gap-1.5" onClick={() => last && void send(`Draft a reply to the email with id ${last.id}. Show me the draft; don't send it.`)}>
                      <Bot size={13} /> Draft reply
                    </button>
                    <button className="hud-btn flex items-center gap-1.5" onClick={() => last && setEditing({ to: last.fromEmail, subject: /^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`, body: '', replyToId: last.id })}>
                      <PenLine size={13} /> Reply
                    </button>
                    <button className="hud-btn" title="Read the latest message aloud" onClick={() => last && call('voice.speak', `Email from ${senderName(last.from)}. Subject: ${last.subject}. ${last.body.slice(0, 1500)}`)}>
                      <Volume2 size={13} />
                    </button>
                  </div>
                  <div className="selectable min-h-0 flex-1 space-y-4 overflow-y-auto p-4 scroll-thin">
                    {thread.messages.map((m) => (
                      <div key={m.id} className="rounded-sm border border-white/[0.06] bg-black/20 p-3.5">
                        <div className="mb-2 flex items-baseline gap-2">
                          {m.unread ? <MailOpen size={13} className="text-accent" /> : <Mail size={13} className="text-faint" />}
                          <span className="text-[13.5px] text-ink">{senderName(m.from)}</span>
                          <span className="truncate text-[11.5px] text-faint">&lt;{m.fromEmail}&gt; → {m.to}</span>
                          <span className="data ml-auto shrink-0 text-[11px] text-muted">
                            {fmtDay(m.date)} {fmtTime(m.date)}
                          </span>
                        </div>
                        <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap text-ink/90">{m.body || <span className="text-muted italic">(no text content)</span>}</div>
                        {m.attachments.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {m.attachments.map((a, i) => (
                              <span key={i} className="chip !normal-case !tracking-normal text-[11.5px] text-ink">
                                <Paperclip size={11} className="text-accent" />
                                {a.filename} <span className="text-faint">{Math.max(1, Math.round(a.size / 1024))} KB</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex flex-1 items-center justify-center text-[13px] text-muted">Select a conversation, or ask JARVIS: “summarize my unread messages”.</div>
              )}
            </div>
          </div>
        )}

        {confirmSend && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/70">
            <div className="hud-panel w-[min(640px,90%)] p-5">
              <div className="mb-3 flex items-center gap-2 font-display text-[12px] tracking-[0.2em] text-crimson uppercase">
                <Send size={14} /> Send this email?
              </div>
              <div className="data mb-1 text-[12.5px] text-ink">To: {confirmSend.to}</div>
              {confirmSend.cc && <div className="data mb-1 text-[12.5px] text-ink">Cc: {confirmSend.cc}</div>}
              <div className="data mb-3 text-[12.5px] text-ink">Subject: {confirmSend.subject}</div>
              <pre className="max-h-64 overflow-auto rounded-sm bg-black/40 p-3 text-[12.5px] whitespace-pre-wrap text-ink/90 scroll-thin">{confirmSend.body}</pre>
              <div className="mt-4 flex gap-2">
                <button
                  className="hud-btn danger"
                  onClick={async () => {
                    try {
                      await call('mail.sendDraft', confirmSend.id)
                      toast(`Sent to ${confirmSend.to}.`)
                      setConfirmSend(null)
                      setEditing(null)
                      void load()
                    } catch (e) {
                      toast(errText(e), 'error')
                    }
                  }}
                >
                  Send now
                </button>
                <button className="hud-btn" onClick={() => setConfirmSend(null)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  )
}
