// The Operations view: every part is read separately, so one that cannot be read says why instead of showing zeros.
import type { Entry } from './timeline'
export type Part<T> = { ok: true; v: T } | { ok: false; why: string }
export interface OpsOverview {
  at: string
  agents: Part<{ total: number; active: number; missions: number; approvals: number; working: { agent: string; title: string; mission: string }[] }>
  system: Part<{ cpu: number; mem: number; disk: number | null; battery: number | null; charging: boolean; uptime: number; top: { name: string; cpu: number }[] }>
  day: Part<{ priorities: { id: number; title: string; level: string; why: string }[]; counts: Record<string, unknown>; recommendations: { id: string; title: string; why: string }[]; events: { title: string; start: string }[]; projects: { id: number; name: string; percent: number | null; overdue: number; due: string | null }[] }>
  security: Part<{ score: number | null; label: string; coverage: number; threats: number; exposed: number }>
  automations: Part<{ on: number; rules: number; running: number; failed: number; jobs: { id: string; title: string; status: string; runAt: string | null }[]; questions: { runId: number; node: string; flow: string; title: string; detail: string; at: string }[] }>
  memory: Part<{ total: number; week: number; pending: number; inferred: number }>
  discoveries: Part<Entry[]>
  connections: Part<{ id: string; label: string; state: 'ok' | 'warn' | 'bad' | 'off'; detail: string; fix: string | null }[]>
  health: Part<{ ok: number; warn: number; bad: number; worst: { label: string; detail: string }[] }>
  unread: number
  notices: { id: number; title: string; body: string; kind: string; level: string; createdAt: string }[]
  recent: Entry[]
}
