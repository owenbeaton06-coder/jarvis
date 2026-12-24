// What the global timeline shows. The sources behind it are in src/main/ops/timeline.ts.
import type { Target } from './intent'

export const CATEGORIES = { task: 'Tasks', project: 'Projects', memory: 'Memory', discovery: 'Discoveries', research: 'Research', agent: 'Agents', automation: 'Automations', file: 'Files', security: 'Security', integration: 'Integrations', system: 'System', people: 'People' } as const
export type Category = keyof typeof CATEGORIES
export interface Entry { id: string; at: string; category: Category; source: string; title: string; detail: string; ok: boolean | null; project: string | null; open: Target | null }
export interface TimelineQuery { categories?: Category[]; from?: string; to?: string; project?: number; source?: string; text?: string; before?: string; limit?: number }
