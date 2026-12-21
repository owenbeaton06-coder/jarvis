// VOICE → Communications: iMessage (conversations from the Messages app, a thread view and a composer that
// confirms before sending), calls (an AI call through Bland with a preview of exactly what will be said,
// live status, transcript, summary and cost; or a call from your own iPhone) and setup (permissions, key,
// limits). Nothing here sends or dials without your explicit confirmation.
import { useEffect, useRef, useState } from 'react'
import { Loader2, MessageSquare, Phone, PhoneCall, PhoneOff, RefreshCw, Send, Settings2, Smartphone } from 'lucide-react'
import { call, errText } from '../lib/rpc'
import { openSettings, toast, useStore } from '../state/store'

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const rpc = (m: string, ...a: unknown[]) => (call as unknown as (m: string, ...a: unknown[]) => Promise<any>)(m, ...a) // eslint-disable-line @typescript-eslint/no-explicit-any
function useC<T = R>(method: string | null, args: unknown[] = [], deps: unknown[] = []): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reload = () => {
    if (!method) return setData(null)
    void rpc(method, ...args).then(
      (d: T) => (setData(d), setError(null)),
      (e: unknown) => setError(errText(e))
    )
  }
  useEffect(() => {
    reload()
    const off = window.jarvis.on((e) => {
      if (e.type !== 'data-changed' || e.entity !== 'comms' || timer.current) return
      timer.current = setTimeout(() => ((timer.current = null), reload()), 300)
    })
    return () => {
      off()
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    }
  }, [method, ...deps])
  return { data, error, reload }
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const Btn = ({ children, onClick, primary, busy, disabled, testid, danger }: { children: React.ReactNode; onClick: () => void; primary?: boolean; busy?: boolean; disabled?: boolean; testid?: string; danger?: boolean }) => (
  <button className={`hud-btn inline-flex items-center gap-1.5 !text-[11px] ${primary ? 'primary' : ''} ${danger ? 'hover:!text-crimson' : ''}`} onClick={onClick} disabled={busy || disabled} data-testid={testid}>
    {busy && <Loader2 size={11} className="animate-spin" />}
    {children}
  </button>
)

type Tab = 'messages' | 'calls' | 'setup'
export function CommsCentre() {
  const focus = useStore((s) => s.commsFocus)
  const [tab, setTab] = useState<Tab>('messages')
  useEffect(() => {
    if (focus?.tab === 'messages' || focus?.tab === 'calls' || focus?.tab === 'setup') setTab(focus.tab)
  }, [focus?.at])
  const st = useC('comms.status')
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="comms-centre">
      <nav className="flex items-center gap-1 border-b border-white/[0.06] px-3 py-1.5" aria-label="Communications">
        {(
          [
            ['messages', 'Messages', <MessageSquare key="m" size={13} />],
            ['calls', 'Calls', <Phone key="c" size={13} />],
            ['setup', 'Setup', <Settings2 key="s" size={13} />]
          ] as const
        ).map(([id, label, icon]) => (
          <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined} className={`flex items-center gap-1.5 rounded-sm px-2.5 py-1 font-display text-[10.5px] tracking-[0.14em] uppercase ${tab === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} data-testid={`comms-tab-${id}`}>
            {icon} {label}
          </button>
        ))}
        {st.data && (
          <span className="ml-auto flex gap-3 text-[10.5px] text-faint">
            <span>Messages: {st.data.messages === 'ready' ? 'ready' : st.data.messages === 'off' ? 'off' : st.data.messages === 'permission' ? 'needs Full Disk Access' : st.data.messages === 'waiting' ? 'waiting for macOS' : st.data.messages === 'unchecked' ? 'checking' : 'unavailable'}</span>
            <span>Bland: {st.data.bland ? 'key stored' : 'no key'}</span>
            <span>
              AI calls today: {st.data.callsToday}/{st.data.settings.dailyCallLimit}
            </span>
          </span>
        )}
      </nav>
      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'messages' && <Messages status={st.data} />}
        {tab === 'calls' && <Calls status={st.data} />}
        {tab === 'setup' && <Setup status={st.data} />}
      </div>
    </div>
  )
}

function Messages({ status }: { status: R | null }) {
  const convs = useC<R[]>(status?.messages === 'ready' ? 'comms.conversations' : null, [], [status?.messages])
  const [sel, setSel] = useState<R | null>(null)
  const [to, setTo] = useState('')
  const thread = useC<R[]>(sel ? 'comms.messages' : null, [{ chatId: sel?.chatId, limit: 80 }], [sel?.chatId])
  const [text, setText] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  // Chromium's scroll methods now return a promise: never return it from an effect.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' })
  }, [thread.data?.length])
  const recipient = sel ? sel.name : to.trim()
  const send = async () => {
    setBusy(true)
    try {
      await rpc('comms.sendMessage', { to: sel ? null : to.trim(), chatGuid: sel?.guid ?? null, text, confirmed: true })
      toast(`Sent to ${recipient}`, 'info')
      setText('')
      setConfirm(false)
      thread.reload()
    } catch (e) {
      toast(errText(e), 'warn')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid h-full min-h-0 grid-cols-[280px_minmax(0,1fr)]">
      <aside className="min-h-0 overflow-y-auto border-r border-white/[0.06] p-2 scroll-thin" data-testid="comms-conversations">
        <button className={`mb-1 w-full rounded-sm px-2 py-1.5 text-left text-[12px] ${!sel ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setSel(null)}>
          + New message
        </button>
        {status && status.messages !== 'ready' && (
          <div className="rounded-sm border border-amber/30 p-2 text-[11px] text-amber" data-testid="comms-access">
            {status.messagesDetail ?? 'Checking access to Messages…'}
            {status.messages === 'off' && (
              <button className="mt-1.5 block text-accent hover:underline" onClick={() => void rpc('comms.enableMessages', true).catch((e: unknown) => toast(errText(e), 'warn'))} data-testid="comms-enable-messages">
                Turn on iMessage reading
              </button>
            )}
            {(status.messages === 'unchecked' || status.messages === 'waiting' || status.messages === 'error') && (
              <button className="mt-1.5 block text-accent hover:underline" onClick={() => void rpc('comms.checkMessages').catch((e: unknown) => toast(errText(e), 'warn'))}>
                Try again
              </button>
            )}
            {status.messages === 'permission' && (
              <button className="mt-1 block text-accent hover:underline" onClick={() => void rpc('comms.openPrivacy', 'fulldisk')}>
                Open Full Disk Access settings
              </button>
            )}
            {status.messages !== 'off' && <div className="mt-1.5 text-[10px] text-faint">Sending still works without reading access.</div>}
          </div>
        )}
        {(convs.data ?? []).map((c) => (
          <button key={c.chatId} onClick={() => setSel(c)} className={`mb-0.5 flex w-full flex-col rounded-sm px-2 py-1.5 text-left ${sel?.chatId === c.chatId ? 'bg-accent-soft' : 'hover:bg-white/[0.04]'}`} data-testid={`comms-conv-${c.chatId}`}>
            <span className="flex items-center gap-2 text-[12.5px] text-ink">
              <span className="truncate">{c.name}</span>
              {c.unread > 0 && <span className="rounded-full bg-accent px-1.5 text-[9.5px] text-black">{c.unread}</span>}
              <span className="ml-auto shrink-0 text-[10px] text-faint">{when(c.lastAt)}</span>
            </span>
            <span className="truncate text-[11px] text-muted">
              {c.lastFromMe ? 'You: ' : ''}
              {c.lastText}
            </span>
          </button>
        ))}
        {convs.error && <div className="p-2 text-[11px] text-crimson">{convs.error}</div>}
      </aside>
      <section className="flex min-h-0 flex-col">
        <header className="border-b border-white/[0.06] px-4 py-2 text-[12.5px]">
          {sel ? (
            <span className="text-ink">
              {sel.name} <span className="text-faint">· {sel.participants.join(', ')}</span>
            </span>
          ) : (
            <input className="hud-input !py-1 !text-[12.5px]" placeholder="To: phone number (with country code) or email" value={to} onChange={(e) => setTo(e.target.value)} data-testid="comms-to" />
          )}
        </header>
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-3 scroll-thin" data-testid="comms-thread">
          {sel && (thread.data ?? []).map((m) => (
            <div key={m.id} className={`flex ${m.fromMe ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[70%] rounded-lg px-3 py-1.5 text-[12.5px] ${m.fromMe ? 'bg-[#338ced]/80 text-white' : 'bg-white/[0.07] text-ink'}`}>
                {!m.fromMe && sel.participants.length > 1 && <div className="text-[10px] text-faint">{m.sender}</div>}
                <div className="whitespace-pre-wrap">{m.text}</div>
                <div className={`mt-0.5 text-right text-[9.5px] ${m.fromMe ? 'text-white/70' : 'text-faint'}`}>{when(m.at)}</div>
              </div>
            </div>
          ))}
          {!sel && <div className="text-[12px] text-faint">Pick a conversation, or type a number or email above to start one.</div>}
          <div ref={end} />
        </div>
        <footer className="border-t border-white/[0.06] p-3">
          {confirm ? (
            <div className="rounded-sm border border-amber/40 bg-amber/[0.06] p-2.5 text-[12px]" data-testid="comms-confirm-send">
              <div className="text-amber">Send this iMessage to {recipient}?</div>
              <div className="my-1.5 whitespace-pre-wrap text-ink">“{text}”</div>
              <div className="flex gap-2">
                <Btn onClick={() => void send()} primary busy={busy} testid="comms-send-confirm">
                  <Send size={11} /> Send
                </Btn>
                <Btn onClick={() => setConfirm(false)}>Edit</Btn>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <textarea className="hud-input flex-1 !text-[12.5px]" rows={2} placeholder="iMessage" value={text} onChange={(e) => setText(e.target.value)} data-testid="comms-text" />
              <Btn onClick={() => setConfirm(true)} primary disabled={!text.trim() || (!sel && !to.trim())} testid="comms-send">
                <Send size={11} /> Send…
              </Btn>
            </div>
          )}
        </footer>
      </section>
    </div>
  )
}

function Calls({ status }: { status: R | null }) {
  const calls = useC<R[]>('comms.calls')
  const [to, setTo] = useState('')
  const [task, setTask] = useState('')
  const [first, setFirst] = useState('')
  const [record, setRecord] = useState(false)
  const [minutes, setMinutes] = useState(10)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const detail = useC<R>(open ? 'comms.call' : null, [open], [open])
  const owner = status?.settings?.ownerName?.trim() || 'the person I assist'
  const preview = (() => {
    const f = first.trim()
    let s = !f || !/\b(AI|artificial intelligence|automated assistant|virtual assistant)\b/i.test(f) ? `Hi, this is an AI assistant calling on behalf of ${owner}.${f ? ` ${f}` : ''}` : f
    if (record && !/record/i.test(s)) s += ' This call is being recorded.'
    return s
  })()
  const place = async () => {
    setBusy(true)
    try {
      const c = await rpc('comms.placeCall', { to, task, firstSentence: first.trim() || null, record, maxMinutes: minutes, confirmed: true })
      toast(`Calling ${c.to}…`, 'info')
      setConfirm(false)
      setOpen(c.id)
    } catch (e) {
      toast(errText(e), 'warn')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-3 overflow-hidden p-3">
      <div className="min-h-0 space-y-3 overflow-y-auto pr-1 scroll-thin">
        <section className="hud-panel p-3.5" data-testid="comms-call-form">
          <h3 className="mb-2 flex items-center gap-2 font-display text-[10.5px] tracking-[0.2em] text-accent uppercase">
            <PhoneCall size={13} /> AI phone call (Bland)
          </h3>
          {!status?.bland && (
            <div className="mb-2 text-[11.5px] text-amber">
              Add your Bland API key first.{' '}
              <button className="text-accent hover:underline" onClick={() => openSettings('plugins')}>
                Plugins & Integrations
              </button>
            </div>
          )}
          <label className="block text-[11px] text-faint">
            Number (with country code)
            <input className="hud-input mt-0.5 !py-1 !text-[12.5px]" value={to} onChange={(e) => setTo(e.target.value)} placeholder="+1 416 555 0100" data-testid="comms-call-to" />
          </label>
          <label className="mt-2 block text-[11px] text-faint">
            What should the call accomplish?
            <textarea className="hud-input mt-0.5 !text-[12.5px]" rows={3} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Book a table for two at 7:30 pm Friday under the name Alex; if 7:30 is taken, anything between 7 and 8:30." data-testid="comms-call-task" />
          </label>
          <label className="mt-2 block text-[11px] text-faint">
            Opening line (optional — the AI disclosure is always added)
            <input className="hud-input mt-0.5 !py-1 !text-[12.5px]" value={first} onChange={(e) => setFirst(e.target.value)} />
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[11.5px] text-muted">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} /> Record (the caller announces it)
            </label>
            <label className="flex items-center gap-1.5">
              Max
              <input className="hud-input !w-14 !py-0.5 !text-[11.5px]" type="number" min={1} max={30} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /> min
            </label>
          </div>
          {confirm ? (
            <div className="mt-3 rounded-sm border border-amber/40 bg-amber/[0.06] p-2.5 text-[12px]" data-testid="comms-call-confirm">
              <div className="text-amber">Place this call now? It is billed per minute on your Bland account.</div>
              <div className="mt-1 text-muted">
                To <span className="text-ink">{to}</span> · up to {minutes} min{record ? ' · recorded' : ''}
              </div>
              <div className="mt-1 text-muted">
                Opens with: <span className="text-ink">“{preview}”</span>
              </div>
              <div className="mt-1 text-muted">
                Goal: <span className="text-ink">{task}</span>
              </div>
              <div className="mt-1 text-[10.5px] text-faint">The AI will not pay, share secrets or agree to anything binding, and ends the call if asked.</div>
              <div className="mt-2 flex gap-2">
                <Btn onClick={() => void place()} primary busy={busy} testid="comms-call-confirm-go">
                  <PhoneCall size={11} /> Call
                </Btn>
                <Btn onClick={() => setConfirm(false)}>Edit</Btn>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex gap-2">
              <Btn onClick={() => setConfirm(true)} primary disabled={!status?.bland || to.trim().length < 7 || task.trim().length < 10} testid="comms-call-go">
                <PhoneCall size={11} /> Call with AI…
              </Btn>
              <Btn
                onClick={() => {
                  if (!confirm && window.confirm(`Call ${to} from your iPhone? macOS will show the call prompt.`)) void rpc('comms.iphoneCall', to, true).then(() => toast('Handed to your iPhone', 'info'), (e: unknown) => toast(errText(e), 'warn'))
                }}
                disabled={to.trim().length < 7}
                testid="comms-iphone"
              >
                <Smartphone size={11} /> Call from my iPhone
              </Btn>
            </div>
          )}
        </section>
      </div>
      <div className="min-h-0 space-y-3 overflow-y-auto pr-1 scroll-thin">
        <section className="hud-panel p-3.5" data-testid="comms-calls">
          <h3 className="mb-2 font-display text-[10.5px] tracking-[0.2em] text-accent uppercase">Calls</h3>
          {!calls.data?.length ? (
            <div className="text-[11.5px] text-faint">No calls yet.</div>
          ) : (
            <ul className="space-y-0.5 text-[12px]">
              {calls.data.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setOpen(c.id)} className={`flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left ${open === c.id ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'}`} data-testid={`comms-call-${c.id}`}>
                    {c.provider === 'iphone' ? <Smartphone size={12} className="text-muted" /> : <PhoneCall size={12} className="text-accent" />}
                    <span className="text-ink">{c.to}</span>
                    <span className={c.status === 'failed' ? 'text-crimson' : ['queued', 'in-progress'].includes(c.status) ? 'text-amber' : 'text-muted'}>{c.status}</span>
                    <span className="ml-auto text-[10.5px] text-faint">{when(c.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {detail.data && (
          <section className="hud-panel p-3.5 text-[12px]" data-testid="comms-call-detail">
            <div className="mb-1 flex items-center gap-2">
              <span className="text-ink">Call #{detail.data.id} → {detail.data.to}</span>
              <span className="text-muted">{detail.data.status}</span>
              {detail.data.provider === 'bland' && (
                <span className="ml-auto flex gap-1">
                  <Btn onClick={() => void rpc('comms.refreshCall', detail.data!.id).catch((e: unknown) => toast(errText(e), 'warn'))}>
                    <RefreshCw size={11} /> Refresh
                  </Btn>
                  {['queued', 'in-progress'].includes(detail.data.status) && (
                    <Btn onClick={() => void rpc('comms.stopCall', detail.data!.id).catch((e: unknown) => toast(errText(e), 'warn'))} danger testid="comms-call-stop">
                      <PhoneOff size={11} /> End call
                    </Btn>
                  )}
                </span>
              )}
            </div>
            <div className="text-muted">Goal: {detail.data.task}</div>
            {detail.data.firstSentence && <div className="text-muted">Opened with: “{detail.data.firstSentence}”</div>}
            <div className="mt-1 text-muted">
              {detail.data.answeredBy ? `Answered by ${detail.data.answeredBy} · ` : ''}
              {detail.data.callLength !== null ? `${Number(detail.data.callLength).toFixed(1)} min · ` : ''}
              {detail.data.price !== null ? `$${Number(detail.data.price).toFixed(2)}` : ''}
            </div>
            {detail.data.error && <div className="mt-1 text-crimson">{detail.data.error}</div>}
            {detail.data.summary && (
              <div className="mt-2" data-testid="comms-call-summary">
                <div className="text-[10px] tracking-wider text-faint uppercase">Summary (written by Bland’s AI)</div>
                <div className="text-ink">{detail.data.summary}</div>
              </div>
            )}
            {detail.data.transcript?.length > 0 && (
              <div className="mt-2" data-testid="comms-call-transcript">
                <div className="text-[10px] tracking-wider text-faint uppercase">Transcript</div>
                {(detail.data.transcript as R[]).map((t, i) => (
                  <div key={i}>
                    <span className="text-faint">{t.user === 'assistant' ? 'AI' : t.user}: </span>
                    <span className="text-ink/90">{t.text}</span>
                  </div>
                ))}
              </div>
            )}
            {detail.data.recordingUrl && (
              <a className="mt-2 inline-block text-accent hover:underline" href={detail.data.recordingUrl} target="_blank" rel="noreferrer">
                Recording (on Bland)
              </a>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

function Setup({ status }: { status: R | null }) {
  const [s, setS] = useState<R | null>(null)
  useEffect(() => {
    setS(status?.settings ?? null)
  }, [status?.settings?.ownerName, status?.settings?.dailyCallLimit, status?.settings?.notifyIncoming, status?.settings?.maxMinutes])
  if (!s) return <div className="p-4 text-[12px] text-faint">Loading…</div>
  const save = (p: R) => void rpc('comms.setSettings', p).then(() => toast('Saved', 'info'), (e: unknown) => toast(errText(e), 'warn'))
  return (
    <div className="grid gap-3 overflow-y-auto p-3 lg:grid-cols-2" data-testid="comms-setup">
      <section className="hud-panel space-y-2 p-3.5 text-[12px]">
        <h3 className="font-display text-[10.5px] tracking-[0.2em] text-accent uppercase">iMessage</h3>
        <label className="flex items-center gap-2 text-muted">
          <input type="checkbox" checked={status?.messages !== 'off'} onChange={(e) => void rpc('comms.enableMessages', e.target.checked).catch((er: unknown) => toast(errText(er), 'warn'))} data-testid="comms-messages-enabled" /> Let JARVIS read my Messages
        </label>
        <div className="text-muted">Reading: {status?.messages === 'ready' ? 'ready (read-only, in place, off the main thread)' : status?.messagesDetail ?? 'checking…'}</div>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={() => void rpc('comms.openPrivacy', 'fulldisk')}>Full Disk Access settings</Btn>
          <Btn onClick={() => void rpc('comms.openPrivacy', 'automation')}>Automation settings</Btn>
        </div>
        <div className="text-[11px] text-faint">Sending uses the Messages app; macOS asks once to let JARVIS control Messages. Reading needs Full Disk Access for JARVIS (then reopen JARVIS).</div>
        <label className="flex items-center gap-2 text-muted">
          <input type="checkbox" checked={!!s.notifyIncoming} onChange={(e) => (setS({ ...s, notifyIncoming: e.target.checked }), save({ notifyIncoming: e.target.checked }))} data-testid="comms-notify" /> Notify me about new iMessages
        </label>
      </section>
      <section className="hud-panel space-y-2 p-3.5 text-[12px]">
        <h3 className="font-display text-[10.5px] tracking-[0.2em] text-accent uppercase">AI calls (Bland)</h3>
        <div className="text-muted">
          Key: {status?.bland ? 'stored in the Keychain' : 'not added'} ·{' '}
          <button className="text-accent hover:underline" onClick={() => openSettings('plugins')}>
            Plugins & Integrations
          </button>
        </div>
        <label className="block text-[11px] text-faint">
          Your name (the AI says it calls on your behalf)
          <input className="hud-input mt-0.5 !py-1 !text-[12.5px]" value={s.ownerName} onChange={(e) => setS({ ...s, ownerName: e.target.value })} onBlur={() => save({ ownerName: s.ownerName })} data-testid="comms-owner" />
        </label>
        <div className="flex gap-3">
          <label className="text-[11px] text-faint">
            Daily AI call limit
            <input className="hud-input mt-0.5 !w-20 !py-1 !text-[12.5px]" type="number" min={1} max={50} value={s.dailyCallLimit} onChange={(e) => setS({ ...s, dailyCallLimit: Number(e.target.value) })} onBlur={() => save({ dailyCallLimit: s.dailyCallLimit })} />
          </label>
          <label className="text-[11px] text-faint">
            Default max minutes
            <input className="hud-input mt-0.5 !w-20 !py-1 !text-[12.5px]" type="number" min={1} max={30} value={s.maxMinutes} onChange={(e) => setS({ ...s, maxMinutes: Number(e.target.value) })} onBlur={() => save({ maxMinutes: s.maxMinutes })} />
          </label>
        </div>
        <div className="text-[11px] text-faint">Rules on every AI call: it says it is an AI, announces recording, never pays, shares secrets or agrees to anything binding, ends the call if asked, and never dials emergency or N11 numbers. One AI call at a time.</div>
      </section>
    </div>
  )
}
