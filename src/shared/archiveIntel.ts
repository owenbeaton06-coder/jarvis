export const ARC_CATEGORIES = ['Memory', 'Project', 'Activity', 'Media', 'Research', 'System'] as const
export type ArcCategory = (typeof ARC_CATEGORIES)[number]
export interface ArcRecord { id: number; source: string; ref: string; category: ArcCategory; project: string | null; title: string; excerpt: string; ts: string }
export interface ArcFilter { q?: string; category?: ArcCategory | null; project?: string | null; from?: string | null; to?: string | null; page?: number; oldestFirst?: boolean }
export interface ArcOverview { total: number; byCategory: Record<string, number>; bySource: [string, number][]; projects: [string, number][]; months: [string, number][]; recent: ArcRecord[] }
export interface ArcFinding { kind: string; title: string; advice: string; items: { id: number | null; label: string }[] }
export interface ArcRecovery { bin: { id: number; kind: string; label: string; reason: string; at: string }[]; backups: { name: string; bytes: number; at: string; ok: boolean | null }[]; log: { at: string; action: string; detail: string }[]; retentionDays: number; mediaTrashed: number }
export interface ArcAnswer { answer: string | null; note: string | null; sources: ArcRecord[] }
