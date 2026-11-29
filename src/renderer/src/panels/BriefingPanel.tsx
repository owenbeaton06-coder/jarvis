import { motion } from 'framer-motion'
import { AlertTriangle, Bell, CalendarDays, CheckSquare, CloudSun, Loader2, Newspaper, RefreshCw, X } from 'lucide-react'
import type { BriefingSection } from '@shared/types'
import { load, openSettings, useStore } from '../state/store'
import { fmtTime, relDue } from '../lib/format'

function Section<T>(props: { icon: React.ReactNode; title: string; s: BriefingSection<T>; render: (d: T) => React.ReactNode; empty: string; fix?: () => void }) {
  const { s } = props
  const isEmpty = s.status === 'ok' && Array.isArray(s.data) && s.data.length === 0
  return (
    <div className="hud-panel p-3.5">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-accent">{props.icon}</span>
        <span className="hud-label">{props.title}</span>
      </div>
      {s.status === 'unavailable' ? (
        <div className="flex items-start gap-2 text-[13px] text-amber">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>
            Unavailable — {s.reason}
            {props.fix && (
              <button className="ml-1 underline" onClick={props.fix}>
                Fix
              </button>
            )}
          </span>
        </div>
      ) : isEmpty ? (
        <div className="text-[13px] text-muted">{props.empty}</div>
      ) : (
        props.render(s.data as T)
      )}
    </div>
  )
}

export function BriefingPanel() {
  const open = useStore((s) => s.briefingOpen)
  const b = useStore((s) => s.briefing)
  const loading = useStore((s) => s.briefingLoading)
  const units = useStore((s) => s.settings?.profile.units ?? 'metric')
  if (!open) return null
  const temp = (c: number) => (units === 'imperial' ? `${Math.round((c * 9) / 5 + 32)}°F` : `${Math.round(c)}°C`)
  const close = () => useStore.setState({ briefingOpen: false })
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flex max-h-[88vh] w-[min(1060px,94vw)] flex-col">
        <div className="mb-3 flex items-end justify-between">
          <div>
            <div className="hud-label">Daily briefing</div>
            <div className="mt-1 font-display text-[20px] tracking-[0.12em] text-ink glow-text">{b?.dateLine ?? '…'}</div>
          </div>
          <div className="flex gap-2">
            <button className="hud-btn flex items-center gap-1.5" onClick={() => void load.briefing()} disabled={loading}>
              {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Refresh
            </button>
            <button className="hud-btn" onClick={close}>
              <X size={14} />
            </button>
          </div>
        </div>
        {!b ? (
          <div className="hud-panel flex items-center gap-2 p-6 text-muted">
            <Loader2 size={16} className="animate-spin text-accent" /> Compiling briefing from live sources…
          </div>
        ) : (
          <div className="grid min-h-0 grid-cols-3 gap-3 overflow-y-auto pb-1 scroll-thin">
            {b.notifications.data && b.notifications.data.length > 0 && (
              <div className="col-span-3 flex flex-wrap gap-2">
                {b.notifications.data.map((n, i) => (
                  <div key={i} className={`banner flex items-center gap-2 rounded-sm px-3 py-1.5 text-[13px] ${n.level === 'critical' ? 'critical' : ''}`}>
                    <Bell size={13} /> {n.text}
                  </div>
                ))}
              </div>
            )}
            <Section
              icon={<CloudSun size={15} />}
              title="Weather"
              s={b.weather}
              empty=""
              fix={() => (close(), openSettings('system'))}
              render={(w) => (
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="kpi !text-[30px]">{temp(w.temperature)}</span>
                    <span className="text-[14px] text-muted capitalize">{w.description}</span>
                  </div>
                  <div className="mt-1 text-[12.5px] text-muted">
                    {w.location.split(',')[0]} · H {temp(w.high)} · L {temp(w.low)} · {w.precipProbability}% precip · wind {Math.round(w.windSpeed)} km/h
                  </div>
                </div>
              )}
            />
            <Section
              icon={<CalendarDays size={15} />}
              title="Calendar"
              s={b.events}
              empty="Nothing scheduled for the rest of today or tomorrow."
              render={(ev) => (
                <div className="space-y-1">
                  {ev.slice(0, 8).map((e) => (
                    <div key={e.id} className="flex gap-2 text-[13px]">
                      <span className="data w-16 shrink-0 text-muted">{e.allDay ? 'all day' : fmtTime(e.start)}</span>
                      <span className="truncate text-ink">{e.title}</span>
                    </div>
                  ))}
                </div>
              )}
            />
            <Section
              icon={<CheckSquare size={15} />}
              title="Tasks due & priority"
              s={b.tasksDue}
              empty="No tasks due today."
              render={(ts) => (
                <div className="space-y-1">
                  {ts.map((t) => {
                    const d = relDue(t.dueAt)
                    return (
                      <div key={t.id} className="flex gap-2 text-[13px]">
                        <span className={`w-14 shrink-0 font-display text-[8.5px] tracking-[0.12em] uppercase ${t.priority === 'critical' ? 'text-crimson' : t.priority === 'high' ? 'text-amber' : 'text-accent'}`}>{t.priority}</span>
                        <span className="flex-1 truncate text-ink">{t.title}</span>
                        {d && <span className={`data text-[11px] ${d.overdue ? 'text-crimson' : 'text-muted'}`}>{d.label}</span>}
                      </div>
                    )
                  })}
                </div>
              )}
            />
            <Section
              icon={<Bell size={15} />}
              title="Reminders"
              s={b.reminders}
              empty="No reminders due today."
              render={(rs) => (
                <div className="space-y-1">
                  {rs.slice(0, 8).map((r) => (
                    <div key={r.id} className="flex gap-2 text-[13px]">
                      <span className="data w-16 shrink-0 text-muted">{r.dueAt ? fmtTime(r.dueAt) : '—'}</span>
                      <span className="truncate text-ink">{r.title}</span>
                    </div>
                  ))}
                </div>
              )}
            />
            <div className="col-span-2">
              <Section
                icon={<Newspaper size={15} />}
                title="Headlines"
                s={b.news}
                empty="No headlines available."
                render={(ns) => (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                    {ns.map((n) => (
                      <a key={n.link} href={n.link} target="_blank" rel="noreferrer" className="flex gap-2 text-[13px] hover:text-accent">
                        <span className="w-14 shrink-0 truncate font-display text-[8.5px] tracking-[0.1em] text-accent/80 uppercase">{n.source}</span>
                        <span className="truncate text-ink/90">{n.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              />
            </div>
          </div>
        )}
      </motion.div>
    </div>
  )
}
