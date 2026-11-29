import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarClock, Bell, CheckSquare } from 'lucide-react'
import type { CalendarEvent } from '@shared/types'
import { conflictIds } from '@shared/calendar'
import { Empty, Panel } from '../components/Panel'
import { load, openSettings, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { fmtTime, relDue } from '../lib/format'

export function Agenda() {
  const integ = useStore((s) => s.integrations)
  const gcal = useStore((s) => s.googleCalendar)
  const source = useStore((s) => s.settings?.calendarSource ?? 'auto')
  const googleOn = !!gcal?.connected && source !== 'macos'
  const events = useStore((s) => s.calendar)
  const reminders = useStore((s) => s.reminders)
  const err = useStore((s) => s.calendarError)
  const now = Date.now()
  const today = new Date()
  today.setHours(23, 59, 59, 999)
  const upcoming = events.filter((e) => Date.parse(e.end) >= now)
  const tasks = useStore((s) => s.tasks)
  const [range, setRange] = useState<'soon' | 'week'>('soon')
  const [week, setWeek] = useState<CalendarEvent[] | null>(null)
  const connected = !!integ && (googleOn || (integ.calendar === 'granted' && source !== 'google'))
  useEffect(() => {
    if (range !== 'week' || !connected) return
    void call('calendar.upcoming', 7)
      .then(setWeek)
      .catch((e) => (setWeek([]), toast(errText(e), 'error')))
  }, [range, connected, events])
  const clashing = useMemo(() => conflictIds(range === 'week' ? (week ?? []) : events), [range, week, events])

  const grant = async () => {
    try {
      const st = await call('integrations.requestCalendarAccess')
      if (st.calendar === 'unknown') {
        toast('macOS did not show a Calendar permission prompt. Open System Settings → Privacy & Security → Calendars and enable JARVIS, or connect Google Calendar instead.', 'warn')
        void call('app.openPrivacy', 'calendars')
      } else if (st.calendar === 'denied') toast('Calendar access is denied for JARVIS in System Settings.', 'warn')
    } catch (e) {
      toast(errText(e), 'error')
    }
    await load.calendar()
  }
  const connectGoogle = async () => {
    if (!gcal?.clientConfigured) return openSettings('system')
    try {
      await call('google.connect', 'calendar')
      await load.google()
      await load.calendar()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  let body: React.ReactNode
  if (!integ) body = <div className="text-sm text-muted">Checking calendar access…</div>
  else if (googleOn) body = null
  else if (source === 'google')
    body = (
      <Empty action={<button className="hud-btn primary" onClick={connectGoogle}>Connect Google Calendar</button>}>
        Google Calendar is selected but not connected{gcal?.message && gcal.state !== 'disconnected' ? `: ${gcal.message}` : '.'}
      </Empty>
    )
  else if (integ.calendar === 'unavailable') body = <Empty>The macOS helper is missing. Run <code className="data">npm run build:native</code>.</Empty>
  else if (integ.calendar !== 'granted')
    body = (
      <Empty
        action={
          <div className="flex flex-col gap-1.5">
            <button className="hud-btn primary" onClick={connectGoogle}>
              Connect Google Calendar
            </button>
            {integ.calendar === 'unknown' ? (
              <button className="hud-btn" onClick={grant}>
                Use macOS Calendar
              </button>
            ) : (
              <button className="hud-btn" onClick={() => call('app.openPrivacy', 'calendars')}>
                Enable macOS Calendar access
              </button>
            )}
          </div>
        }
      >
        {integ.calendar === 'denied' ? 'macOS Calendar access was denied in System Settings.' : 'Connect a calendar to see your schedule.'}
      </Empty>
    )
  if (body === null || (integ && integ.calendar === 'granted' && !googleOn && source !== 'google'))
    body = (
      <div className="space-y-1.5">
        {err && <div className="text-sm text-amber">{err}</div>}
        {upcoming.length === 0 && <div className="text-sm text-muted">Nothing else scheduled today or tomorrow.</div>}
        {upcoming.slice(0, 7).map((e) => {
          const isToday = Date.parse(e.start) <= today.getTime()
          return <EventRow key={e.id} e={e} now={now} clash={clashing.has(e.id)} sub={!isToday ? 'tmrw' : undefined} />
        })}
        {reminders.length > 0 && (
          <div className="pt-1.5">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] tracking-wider text-muted uppercase"><Bell size={11} /> Reminders</div>
            {reminders
              .slice()
              .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'))
              .slice(0, 4)
              .map((r) => {
                const d = relDue(r.dueAt)
                return (
                  <div key={r.id} className="flex justify-between gap-2 text-[12.5px] leading-5">
                    <span className="truncate text-ink/90">{r.title}</span>
                    {d && <span className={`data shrink-0 text-[11px] ${d.overdue ? 'text-crimson' : 'text-muted'}`}>{d.label}</span>}
                  </div>
                )
              })}
          </div>
        )}
      </div>
    )

  if (connected && range === 'week') body = <Week events={week} tasks={tasks.filter((t) => !t.completedAt && t.dueAt)} reminders={reminders} clashing={clashing} now={now} />

  return (
    <Panel
      title="Agenda"
      code="03"
      className="flex-1"
      bodyClass="p-3.5 overflow-y-auto scroll-thin"
      right={
        <span className="flex items-center gap-1.5 text-[10px] tracking-wider text-faint uppercase">
          {connected && (
            <span className="mr-1 flex gap-0.5" role="tablist" aria-label="Agenda range">
              {(['soon', 'week'] as const).map((r) => (
                <button key={r} role="tab" aria-selected={range === r} onClick={() => setRange(r)} className={`rounded-sm px-1.5 py-px font-display text-[9px] tracking-[0.14em] ${range === r ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                  {r === 'soon' ? '2 days' : '7 days'}
                </button>
              ))}
            </span>
          )}
          {googleOn ? 'Google' : integ?.calendar === 'granted' ? 'macOS' : ''}
          <CalendarClock size={13} className="text-muted" />
        </span>
      }
    >
      {body}
    </Panel>
  )
}

function EventRow({ e, now, clash, sub }: { e: CalendarEvent; now: number; clash: boolean; sub?: string }) {
  const live = Date.parse(e.start) <= now && Date.parse(e.end) >= now
  return (
    <div className={`flex gap-2.5 rounded-sm border-l-2 py-1 pl-2 ${clash ? 'border-crimson/70' : live ? 'border-amber bg-amber/5' : 'border-[rgba(var(--accent-rgb),0.45)]'}`}>
      <div className="data w-14 shrink-0 text-[11px] leading-4 text-muted">
        {e.allDay ? 'ALL DAY' : fmtTime(e.start)}
        {sub && <div className="text-faint">{sub}</div>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] leading-4 text-ink">{e.title}</div>
        <div className="truncate text-[11px] text-faint">{[e.location, e.calendar].filter(Boolean).join(' · ')}</div>
      </div>
      {clash && (
        <span className="flex shrink-0 items-start gap-0.5 text-[10px] text-crimson" title="Overlaps another event">
          <AlertTriangle size={11} /> overlap
        </span>
      )}
    </div>
  )
}

/** Next seven days of commitments: events, tasks with due dates and reminders, grouped by day. */
function Week({ events, tasks, reminders, clashing, now }: { events: CalendarEvent[] | null; tasks: { id: number; title: string; dueAt: string | null }[]; reminders: { id: string; title: string; dueAt: string | null }[]; clashing: Set<string>; now: number }) {
  if (!events) return <div className="text-sm text-muted">Loading the week…</div>
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 86400000))
  const sameDay = (iso: string, d: Date) => {
    const x = new Date(iso)
    return x.getFullYear() === d.getFullYear() && x.getMonth() === d.getMonth() && x.getDate() === d.getDate()
  }
  const overdue = tasks.filter((t) => Date.parse(t.dueAt!) < start.getTime())
  const n = clashing.size ? Math.ceil(clashing.size / 2) : 0
  return (
    <div className="space-y-2" data-testid="agenda-week">
      {n > 0 && (
        <div className="flex items-center gap-1.5 rounded-sm border border-crimson/30 bg-crimson/5 px-2 py-1 text-[11.5px] text-crimson">
          <AlertTriangle size={12} /> {n === 1 ? 'One scheduling conflict' : `${n} scheduling conflicts`} this week
        </div>
      )}
      {overdue.length > 0 && (
        <div className="text-[12px] text-crimson">
          {overdue.length} overdue task{overdue.length === 1 ? '' : 's'}: {overdue.slice(0, 3).map((t) => t.title).join(', ')}
        </div>
      )}
      {days.map((d, i) => {
        const ev = events.filter((e) => sameDay(e.start, d) && Date.parse(e.end) >= now)
        const tk = tasks.filter((t) => sameDay(t.dueAt!, d))
        const rm = reminders.filter((r) => r.dueAt && sameDay(r.dueAt, d))
        if (!ev.length && !tk.length && !rm.length) return null
        return (
          <div key={i}>
            <div className="mb-0.5 font-display text-[9px] tracking-[0.16em] text-accent/70 uppercase">{i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' })}</div>
            <div className="space-y-1">
              {ev.map((e) => (
                <EventRow key={e.id} e={e} now={now} clash={clashing.has(e.id)} />
              ))}
              {tk.map((t) => (
                <div key={`t${t.id}`} className="flex items-center gap-2 pl-2.5 text-[12.5px] text-ink/90">
                  <CheckSquare size={11} className="shrink-0 text-muted" />
                  <span className="truncate">{t.title}</span>
                  <span className="data ml-auto shrink-0 text-[10.5px] text-faint">task</span>
                </div>
              ))}
              {rm.map((r) => (
                <div key={`r${r.id}`} className="flex items-center gap-2 pl-2.5 text-[12.5px] text-ink/90">
                  <Bell size={11} className="shrink-0 text-muted" />
                  <span className="truncate">{r.title}</span>
                  <span className="data ml-auto shrink-0 text-[10.5px] text-faint">{fmtTime(r.dueAt!)}</span>
                </div>
              ))}
            </div>
          </div>
        )
      })}
      {events.length === 0 && tasks.length === 0 && reminders.every((r) => !r.dueAt) && <div className="text-sm text-muted">Nothing scheduled in the next seven days.</div>}
    </div>
  )
}
