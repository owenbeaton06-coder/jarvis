// When TickR should refresh prices: US and Canadian exchanges share hours (9:30–16:00 Eastern,
// Monday–Friday). Outside them prices don't change, so refreshing would only spend API credits —
// except once after the close (to record closing prices) and the very first time.
const ET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', year: 'numeric', month: 'numeric', day: 'numeric', hourCycle: 'h23' })

function etParts(d: Date): { weekday: string; minutes: number; ymd: string } {
  const p = Object.fromEntries(ET.formatToParts(d).map((x) => [x.type, x.value]))
  return { weekday: p.weekday, minutes: Number(p.hour) * 60 + Number(p.minute), ymd: `${p.year}-${p.month}-${p.day}` }
}

export function marketsOpenOrJustClosed(now: Date, lastRefresh: string | null): boolean {
  if (!lastRefresh) return true
  const n = etParts(now)
  if (n.weekday === 'Sat' || n.weekday === 'Sun') return false
  const OPEN = 9 * 60 + 30
  const CLOSE = 16 * 60
  if (n.minutes >= OPEN && n.minutes < CLOSE + 5) return true
  if (n.minutes >= CLOSE + 5) {
    // One refresh after today's close, if the last one was before it.
    const last = etParts(new Date(lastRefresh))
    return last.ymd !== n.ymd || last.minutes < CLOSE + 5
  }
  return false
}

/** Are US/Canadian markets in their regular session right now (9:30–16:00 Eastern, Monday–Friday)? Holidays are not modelled. */
export function marketsOpen(now: Date): boolean {
  const n = etParts(now)
  return n.weekday !== 'Sat' && n.weekday !== 'Sun' && n.minutes >= 9 * 60 + 30 && n.minutes < 16 * 60
}
