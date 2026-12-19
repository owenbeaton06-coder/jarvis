export type LimitWindow = '5h' | 'week'
export interface DevUsageReading { ts: string; pct: number; resetsAt: string | null; source: 'claude-code' | 'entered' }
export interface DevUsageRow { day: string; project: string; model: string; session: string; input: number; cacheWrite: number; cacheRead: number; output: number; cInput: number; cWrite: number; cRead: number; cOutput: number; responses: number }
export interface DevUsageLimit { current: DevUsageReading | null; last: DevUsageReading | null; status: 'verified' | 'entered' | 'historical' | 'unavailable'; runsOutAt: string | null; history: DevUsageReading[] }
export interface DevUsage {
  rows: DevUsageRow[]
  limits: Record<LimitWindow, DevUsageLimit>
  dailyPct: Record<LimitWindow, { day: string; pct: number }[]>
  tips: string[]
  forecast: { today: number; week: number; previousWeek: number; month: number }
  statusline: 'installed' | 'other' | 'none'
}
