// Apple Calendar / Apple Reminders connection: the real macOS permission (EventKit, via the JARVIS
// helper), its true state, and the way forward from each state. Separate from Google Calendar.
import { useEffect, useState } from 'react'
import { CalendarDays, CheckCircle2, ListChecks, Loader2, RefreshCw, Settings2, ShieldAlert, XCircle } from 'lucide-react'
import type { IntegrationStatus } from '@shared/types'
import { load, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'

type Which = 'calendar' | 'reminders'
const NAME: Record<Which, string> = { calendar: 'Apple Calendar', reminders: 'Apple Reminders' }
const PANE: Record<Which, 'calendars' | 'reminders'> = { calendar: 'calendars', reminders: 'reminders' }

/** Keep the status true when the user comes back from System Settings. */
export function useMacAccessRefresh(): void {
  useEffect(() => {
    const onFocus = () => void load.calendar().catch(() => undefined)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])
}

export function MacAccessCard({ which, compact }: { which: Which; compact?: boolean }) {
  const integ = useStore((s) => s.integrations)
  const [explain, setExplain] = useState(false)
  const [busy, setBusy] = useState<'request' | 'refresh' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useMacAccessRefresh()
  const st = integ?.[which]
  const check = which === 'calendar' ? integ?.calendarCheck : null
  const openSettings = () => void call('app.openPrivacy', PANE[which])

  const request = async () => {
    setBusy('request')
    setNote(null)
    try {
      const r: IntegrationStatus = await call('integrations.requestCalendarAccess', which)
      useStore.setState({ integrations: r })
      await load.calendar()
      const now = r[which]
      if (now === 'granted') {
        if (which === 'calendar' && r.calendarCheck?.ok) toast(`Apple Calendar connected: ${r.calendarCheck.calendars} calendar${r.calendarCheck.calendars === 1 ? '' : 's'}, ${r.calendarCheck.events7d} event${r.calendarCheck.events7d === 1 ? '' : 's'} in the next 7 days.`)
        else if (which === 'reminders') toast('Apple Reminders connected.')
      } else if (now === 'denied') setNote('You chose not to allow access. You can change this any time in System Settings.')
      else if (now === 'unknown') setNote(r.requestError ? `macOS did not ask: ${r.requestError}` : 'macOS did not record an answer. Try again, or turn JARVIS on in System Settings.')
    } catch (e) {
      setNote(errText(e))
    } finally {
      setBusy(null)
      setExplain(false)
    }
  }
  const refresh = async () => {
    setBusy('refresh')
    await load.calendar().catch((e) => toast(errText(e), 'error'))
    setBusy(null)
  }

  const Icon = which === 'calendar' ? CalendarDays : ListChecks
  const working = st === 'granted' && (which !== 'calendar' || !!check?.ok)
  const label = !integ ? 'Checking…' : working ? 'Connected' : st === 'granted' ? 'Not working' : { unknown: 'Not connected', denied: 'Access denied', restricted: 'Restricted', 'write-only': 'Add-only access', unavailable: 'Unavailable', granted: '' }[st!]
  const tone = working ? 'text-ok' : st === 'unknown' || !integ ? 'text-muted' : 'text-amber'

  return (
    <div className={`rounded-sm border border-white/10 bg-black/20 ${compact ? 'p-2.5' : 'p-3.5'}`}>
      <div className="flex items-center gap-2">
        <Icon size={15} className="text-accent" />
        <span className="text-[14px] text-ink">{NAME[which]}</span>
        <span className={`ml-auto flex items-center gap-1 text-[12.5px] ${tone}`}>
          {working ? <CheckCircle2 size={13} /> : st === 'denied' || st === 'restricted' ? <XCircle size={13} /> : null}
          {label}
        </span>
      </div>

      <div className="mt-1.5 text-[12.5px] leading-snug text-muted">
        {!integ && <Loader2 size={13} className="animate-spin" />}
        {st === 'unavailable' && 'The JARVIS macOS helper is missing from this build, so macOS calendars cannot be reached. Reinstall JARVIS (developers: npm run build:native).'}
        {st === 'unknown' && !explain && `JARVIS has not asked macOS for access yet. Every account you added to ${NAME[which]} (iCloud, Google, Exchange) is included.`}
        {st === 'granted' && working && check && `${check.calendars} calendar${check.calendars === 1 ? '' : 's'} (${check.writable} editable) · ${check.events7d} event${check.events7d === 1 ? '' : 's'} in the next 7 days${check.defaultCalendar ? ` · new events go to “${check.defaultCalendar}”` : ''}.`}
        {st === 'granted' && working && which === 'reminders' && 'JARVIS can read, create and complete your reminders.'}
        {st === 'granted' && !working && `macOS reports access as granted, but reading calendars failed${check?.error ? `: ${check.error}` : ''}.`}
        {st === 'denied' && 'Access is turned off for JARVIS. Open System Settings → Privacy & Security → ' + (which === 'calendar' ? 'Calendars' : 'Reminders') + ', switch JARVIS on (choose Full Access if asked), then come back — JARVIS checks again automatically.'}
        {st === 'restricted' && 'Access is restricted on this Mac by Screen Time or a management profile. JARVIS cannot change that; whoever manages this Mac can.'}
        {st === 'write-only' && 'JARVIS can add events but cannot read your schedule. To let JARVIS see your events, choose Full Access for JARVIS in System Settings → Privacy & Security → Calendars.'}
      </div>

      {explain && (
        <div className="mt-2 rounded-sm border border-[rgba(var(--accent-rgb),0.25)] bg-accent-soft p-2.5 text-[12.5px] text-ink/85">
          macOS will now ask whether JARVIS may access {which === 'calendar' ? 'your calendars' : 'your reminders'}. Choose <b>Allow</b>
          {which === 'calendar' && ' (Full Access)'} so JARVIS can {which === 'calendar' ? 'read your schedule and add or change events you ask for' : 'read, add and complete reminders'}. Nothing changes without your request; event edits always show an approval first.
          <div className="mt-2 flex gap-2">
            <button className="hud-btn primary" disabled={busy === 'request'} onClick={request}>
              {busy === 'request' ? <Loader2 size={12} className="mr-1 inline animate-spin" /> : null}
              {busy === 'request' ? 'Waiting for your answer…' : 'Continue'}
            </button>
            <button className="hud-btn" disabled={busy === 'request'} onClick={() => setExplain(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {note && <div className="mt-2 text-[12.5px] text-amber">{note}</div>}

      {!explain && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {st === 'unknown' && (
            <button className="hud-btn primary" onClick={() => setExplain(true)}>
              Connect {NAME[which]}
            </button>
          )}
          {(st === 'denied' || st === 'write-only' || (st === 'unknown' && note)) && (
            <button className="hud-btn" onClick={openSettings}>
              <Settings2 size={12} className="mr-1 inline" /> Open System Settings
            </button>
          )}
          {st !== 'unavailable' && st !== 'restricted' && integ && (
            <button className="hud-btn" disabled={busy === 'refresh'} onClick={refresh} title="Check again">
              <RefreshCw size={12} className={`mr-1 inline ${busy === 'refresh' ? 'animate-spin' : ''}`} /> {st === 'granted' ? 'Refresh' : 'Check again'}
            </button>
          )}
          {st === 'restricted' && <ShieldAlert size={14} className="text-amber" />}
        </div>
      )}
    </div>
  )
}
