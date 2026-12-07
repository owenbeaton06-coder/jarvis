// The Live Browser: a real-time stream of the page JARVIS is operating in its own browser (frames come
// straight from the session's Chromium page). While the user has control, their mouse, wheel and
// keyboard on the stream are forwarded to the page; touching the page while JARVIS is working hands
// control to the user automatically.
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Hand, Loader2, Plus, RotateCw, X } from 'lucide-react'
import type { WebSession } from '@shared/web/types'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

type Frame = { tabId: number; data: string; width: number; height: number }

const MODS = (e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) => [...(e.shiftKey ? ['shift'] : []), ...(e.ctrlKey ? ['control'] : []), ...(e.altKey ? ['alt'] : []), ...(e.metaKey ? ['meta'] : [])] as ('shift' | 'control' | 'alt' | 'meta')[]

/** Electron keyCode names for keys that are not single characters. */
function keyCodeOf(e: React.KeyboardEvent): string {
  const named: Record<string, string> = { Enter: 'Enter', Backspace: 'Backspace', Tab: 'Tab', Escape: 'Escape', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', ' ': 'Space' }
  return named[e.key] ?? (e.key.length === 1 ? e.key : e.key)
}

export function LiveBrowser({ session, compact, popout }: { session: WebSession | null; compact?: boolean; popout?: boolean }) {
  const [frame, setFrame] = useState<Frame | null>(null)
  const [address, setAddress] = useState('')
  const [editing, setEditing] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const sid = session?.id ?? null
  const active = session?.tabs.find((t) => t.active) ?? null

  // Ask for the stream while this view is on screen.
  useEffect(() => {
    if (!sid || !session?.open || popout) return
    const el = box.current
    const send = () => {
      const r = el?.getBoundingClientRect()
      void call('web.display', sid, r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null).catch(() => undefined)
    }
    send()
    const ro = new ResizeObserver(send)
    if (el) ro.observe(el)
    return () => {
      ro.disconnect()
      void call('web.display', null, null).catch(() => undefined)
    }
  }, [sid, session?.open, popout])

  useEffect(() => {
    setFrame(null)
    if (!sid) return
    return window.jarvis.on((e) => {
      if (e.type === 'web-frame' && e.frame.sessionId === sid) setFrame({ tabId: e.frame.tabId, data: e.frame.data, width: e.frame.width, height: e.frame.height })
    })
  }, [sid])

  useEffect(() => {
    if (!editing) setAddress(active?.url ?? '')
  }, [active?.url, editing])

  const user = session?.controller === 'user'
  /** Page coordinates for a point on the stream (the image keeps its aspect ratio inside the box). */
  const toPage = (cx: number, cy: number) => {
    const el = img.current
    if (!el || !frame) return null
    const r = el.getBoundingClientRect()
    const scale = Math.min(r.width / frame.width, r.height / frame.height)
    const w = frame.width * scale
    const h = frame.height * scale
    const ox = r.left + (r.width - w) / 2
    const oy = r.top + (r.height - h) / 2
    const x = (cx - ox) / scale
    const y = (cy - oy) / scale
    return x < 0 || y < 0 || x > frame.width || y > frame.height ? null : { x, y }
  }
  const input = (e: Parameters<typeof call<'web.input'>>[2]) => sid && void call('web.input', sid, e).catch(() => undefined)

  if (!session)
    return <div className="flex h-full items-center justify-center p-6 text-center text-[13px] text-faint">No browser session. Give JARVIS a web task, or create a session.</div>
  if (!session.open)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-[13px] text-muted">
        <div>“{session.name}” is saved but not open.</div>
        <button className="hud-btn primary" onClick={() => void call('web.restoreSession', session.id).catch((e) => toast(errText(e), 'error'))}>
          Restore session
        </button>
      </div>
    )
  const tab = (op: 'new' | 'switch' | 'close' | 'back' | 'forward' | 'reload', tabId?: number) => void call('web.tab', session.id, op, tabId).catch((e) => toast(errText(e), 'error'))
  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && (
        <>
          <div className="flex items-center gap-1 overflow-x-auto border-b border-[rgba(var(--accent-rgb),0.1)] px-2 pt-1.5 scroll-thin">
            {session.tabs.map((t) => (
              <div key={t.id} className={`group flex max-w-[220px] min-w-[90px] shrink-0 items-center gap-1 rounded-t-sm border border-b-0 px-2 py-1 text-[11.5px] ${t.active ? 'border-[rgba(var(--accent-rgb),0.35)] bg-accent-soft text-ink' : 'border-white/5 text-muted hover:text-ink'}`}>
                <button className="min-w-0 flex-1 truncate text-left" onClick={() => tab('switch', t.id)} title={t.url}>
                  {t.loading && <Loader2 size={10} className="mr-1 inline animate-spin" />}
                  {t.crashed ? '⚠ ' : ''}
                  {t.title || t.url || 'New tab'}
                </button>
                <button className="opacity-50 hover:opacity-100" onClick={() => tab('close', t.id)} aria-label="Close tab">
                  <X size={11} />
                </button>
              </div>
            ))}
            <button className="shrink-0 p-1 text-muted hover:text-accent" onClick={() => tab('new')} title="New tab" aria-label="New tab">
              <Plus size={13} />
            </button>
          </div>
          <div className="flex items-center gap-1.5 border-b border-[rgba(var(--accent-rgb),0.1)] px-2 py-1.5">
            <button className="p-1 text-muted hover:text-accent" onClick={() => tab('back')} aria-label="Back">
              <ArrowLeft size={14} />
            </button>
            <button className="p-1 text-muted hover:text-accent" onClick={() => tab('forward')} aria-label="Forward">
              <ArrowRight size={14} />
            </button>
            <button className="p-1 text-muted hover:text-accent" onClick={() => tab('reload')} aria-label="Reload">
              {active?.loading ? <Loader2 size={14} className="animate-spin" /> : <RotateCw size={13} />}
            </button>
            <form
              className="min-w-0 flex-1"
              onSubmit={(e) => {
                e.preventDefault()
                setEditing(false)
                if (!user) {
                  toast('Take control to browse yourself; JARVIS is driving this session.', 'info')
                  return
                }
                void call('web.navigate', session.id, address).catch((er) => toast(errText(er), 'error'))
              }}
            >
              <input className="hud-input w-full !py-1 text-[12.5px]" value={address} onFocus={() => setEditing(true)} onBlur={() => setEditing(false)} onChange={(e) => setAddress(e.target.value)} aria-label="Address" spellCheck={false} />
            </form>
          </div>
        </>
      )}
      <div
        ref={box}
        className={`relative min-h-0 flex-1 overflow-hidden bg-black/60 outline-none ${user ? 'cursor-default ring-1 ring-amber/50 ring-inset' : 'cursor-pointer'}`}
        tabIndex={0}
        onMouseDown={(e) => {
          const p = toPage(e.clientX, e.clientY)
          if (!p) return
          box.current?.focus()
          input({ kind: 'mouse', type: 'down', x: p.x, y: p.y, button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left', clickCount: e.detail || 1 })
        }}
        onMouseUp={(e) => {
          const p = toPage(e.clientX, e.clientY)
          if (p) input({ kind: 'mouse', type: 'up', x: p.x, y: p.y, button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left', clickCount: e.detail || 1 })
        }}
        onMouseMove={(e) => {
          if (!user) return
          const p = toPage(e.clientX, e.clientY)
          if (p) input({ kind: 'mouse', type: 'move', x: p.x, y: p.y })
        }}
        onWheel={(e) => {
          if (!user) return
          const p = toPage(e.clientX, e.clientY)
          if (p) input({ kind: 'wheel', x: p.x, y: p.y, deltaX: e.deltaX, deltaY: e.deltaY })
        }}
        onKeyDown={(e) => {
          if (e.metaKey && ['r', 'w', 'q', ','].includes(e.key)) return
          e.preventDefault()
          input({ kind: 'key', type: 'down', key: e.key, code: e.code, keyCode: keyCodeOf(e), text: e.key.length === 1 ? e.key : e.key === 'Enter' ? '\r' : undefined, modifiers: MODS(e) })
        }}
        onKeyUp={(e) => input({ kind: 'key', type: 'up', key: e.key, code: e.code, keyCode: keyCodeOf(e), modifiers: MODS(e) })}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={`Live browser: ${active?.title ?? ''}`}
      >
        {frame ? (
          <img ref={img} src={`data:image/jpeg;base64,${frame.data}`} className="pointer-events-none h-full w-full object-contain select-none" alt="" draggable={false} />
        ) : (
          <div className="flex h-full items-center justify-center text-[12.5px] text-faint">{session.tabs.length ? 'Connecting to the live page…' : 'No page open in this session.'}</div>
        )}
        {user && (
          <div className="pointer-events-none absolute top-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-sm border border-amber/50 bg-black/70 px-2.5 py-1 text-[11.5px] text-amber">
            <Hand size={12} /> You have control — click and type directly in the page
          </div>
        )}
      </div>
    </div>
  )
}
