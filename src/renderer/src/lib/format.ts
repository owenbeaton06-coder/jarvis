export const fmtTime = (d: Date | string) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const fmtDay = (d: Date | string) => new Date(d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
export const fmtBytes = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(0)} MB` : `${(n / 1024).toFixed(0)} KB`)
export const fmtRate = (bps: number) => (bps >= 1024 ** 2 ? `${(bps / 1024 ** 2).toFixed(1)} MB/s` : `${(bps / 1024).toFixed(0)} KB/s`)
export function relDue(iso: string | null): { label: string; overdue: boolean } | null {
  if (!iso) return null
  const d = new Date(iso)
  const now = new Date()
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(d) - day(now)) / 86400000)
  const hasTime = !/T00:00(:00)?/.test(iso) && iso.includes('T')
  const t = hasTime ? ` ${fmtTime(d)}` : ''
  const label = diff === 0 ? `Today${t}` : diff === 1 ? `Tomorrow${t}` : diff === -1 ? `Yesterday${t}` : diff < 0 ? `${-diff}d ago` : diff < 7 ? `${d.toLocaleDateString([], { weekday: 'short' })}${t}` : fmtDay(d)
  return { label, overdue: d.getTime() < now.getTime() }
}
