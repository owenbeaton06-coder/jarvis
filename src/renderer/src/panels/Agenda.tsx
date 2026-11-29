import { CalendarClock, Bell } from 'lucide-react'
import { Empty, Panel } from '../components/Panel'
import { load, openSettings, useStore } from '../state/store'
import { call } from '../lib/rpc'
import { fmtTime, relDue } from '../lib/format'

export function Agenda() {
  const integ = useStore((s) => s.integrations)
  const events = useStore((s) => s.calendar)
  const reminders = useStore((s) => s.reminders)
  const err = useStore((s) => s.calendarError)
  const now = Date.now()
  const today = new Date()
  today.setHours(23, 59, 59, 999)
  const upcoming = events.filter((e) => Date.parse(e.end) >= now)

  const grant = async () => {
    await call('integrations.requestCalendarAccess')
    await load.calendar()
  }

  let body: React.ReactNode
  if (!integ) body = <div className="text-sm text-muted">Checking calendar access…</div>
  else if (integ.calendar === 'unavailable') body = <Empty>The macOS helper is missing. Run <code className="data">npm run build:native</code>.</Empty>
  else if (integ.calendar !== 'granted')
    body = (
      <Empty action={integ.calendar === 'unknown' ? <button className="hud-btn primary" onClick={grant}>Grant calendar access</button> : <button className="hud-btn" onClick={() => openSettings('integrations')}>How to enable</button>}>
        {integ.calendar === 'unknown' ? 'Connect macOS Calendar & Reminders to see your schedule.' : 'Calendar access was denied in System Settings.'}
      </Empty>
    )
  else
    body = (
      <div className="space-y-1.5">
        {err && <div className="text-sm text-amber">{err}</div>}
        {upcoming.length === 0 && <div className="text-sm text-muted">Nothing else scheduled today or tomorrow.</div>}
        {upcoming.slice(0, 7).map((e) => {
          const isToday = Date.parse(e.start) <= today.getTime()
          const live = Date.parse(e.start) <= now && Date.parse(e.end) >= now
          return (
            <div key={e.id} className={`flex gap-2.5 rounded-sm border-l-2 py-1 pl-2 ${live ? 'border-amber bg-amber/5' : 'border-[rgba(var(--accent-rgb),0.45)]'}`}>
              <div className="data w-14 shrink-0 text-[11px] leading-4 text-muted">
                {e.allDay ? 'ALL DAY' : fmtTime(e.start)}
                {!isToday && <div className="text-faint">tmrw</div>}
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] leading-4 text-ink">{e.title}</div>
                <div className="truncate text-[11px] text-faint">{[e.location, e.calendar].filter(Boolean).join(' · ')}</div>
              </div>
            </div>
          )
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

  return (
    <Panel title="Agenda" code="03" className="flex-1" bodyClass="p-3.5 overflow-y-auto scroll-thin" right={<CalendarClock size={13} className="text-muted" />}>
      {body}
    </Panel>
  )
}
