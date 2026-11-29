// Live demo: real answers from JARVIS's model, without tools, memory or any personal data.
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { Loader2, Send } from 'lucide-react'
import { Section } from './ui'

type Msg = { role: 'user' | 'assistant'; content: string }
const EXAMPLES = ['Good evening, JARVIS. What can you do for me?', 'How would you plan my week if I gave you my calendar?', 'Explain how your memory works.', 'Draft a polite reply declining a meeting.']

export function Demo({ signedIn }: { signedIn: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [available, setAvailable] = useState<boolean | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => void fetch('/api/demo').then((r) => r.json()).then((d: { available: boolean; perDay: number }) => (setAvailable(d.available), setRemaining(d.perDay)), () => setAvailable(false)), [])
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [msgs, busy])
  const send = async (q: string) => {
    const content = q.trim()
    if (!content || busy) return
    const next = [...msgs, { role: 'user' as const, content }]
    setMsgs(next)
    setText('')
    setBusy(true)
    setError(null)
    try {
      const r = await fetch('/api/demo/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: next.slice(-12) }) })
      const j = (await r.json()) as { reply?: string; remaining?: number; error?: string }
      if (!r.ok || !j.reply) throw new Error(j.error ?? 'JARVIS could not answer just now.')
      setMsgs([...next, { role: 'assistant', content: j.reply }])
      setRemaining(j.remaining ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setMsgs(msgs)
      setText(content)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section kicker="Live demo" title="Ask JARVIS something.">
      <p className="site-lede mb-8 max-w-3xl">These are real answers. The demo has no memory, tools or access to any account — create a free account for your own JARVIS that remembers you, researches with sources and connects to your Mac.</p>
      <div className="site-card mx-auto flex h-[min(620px,70dvh)] max-w-3xl flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {available === false && <p className="text-amber">The live demo is offline right now. {signedIn ? '' : 'You can still create a free account.'}</p>}
          {!msgs.length && available !== false && (
            <div className="grid gap-2 sm:grid-cols-2">
              {EXAMPLES.map((q) => (
                <button key={q} className="site-card p-3 text-left text-[14.5px] text-ink/85" onClick={() => send(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={m.role === 'user' ? 'ml-auto max-w-[85%] rounded-sm bg-accent-soft px-4 py-2.5 text-ink' : 'max-w-[92%] text-[15.5px] leading-relaxed text-ink/90'}>
              {m.role === 'assistant' ? (
                <div className="site-prose">
                  <ReactMarkdown>{m.content}</ReactMarkdown>
                </div>
              ) : (
                m.content
              )}
            </div>
          ))}
          {busy && <Loader2 className="animate-spin text-accent" size={18} />}
          <div ref={end} />
        </div>
        {error && <div className="px-5 pb-2 text-[14px] text-amber">{error}</div>}
        <form className="flex gap-2 border-t border-[rgba(var(--accent-rgb),0.12)] p-3" onSubmit={(e) => (e.preventDefault(), send(text))}>
          <input className="hud-input flex-1" maxLength={1200} placeholder="Ask JARVIS…" value={text} onChange={(e) => setText(e.target.value)} disabled={available === false} />
          <button className="site-btn primary" disabled={busy || !text.trim() || available === false} aria-label="Send">
            <Send size={14} />
          </button>
        </form>
      </div>
      <p className="mt-3 text-center text-[13px] text-faint">{remaining !== null && `${remaining} demo messages left today. `}Please don’t share personal information in the demo.</p>
      {!signedIn && (
        <div className="mt-8 text-center">
          <a className="site-btn primary" href="/signup">
            Create your free JARVIS
          </a>
        </div>
      )}
    </Section>
  )
}
