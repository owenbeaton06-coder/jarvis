// Module registration: a feature module contributes RPC handlers, job runners, briefing items and a
// lifecycle, instead of wiring everything inline in app.ts. Modules are added incrementally.
import type { JobKind } from '@shared/jobs'
import type { Handlers } from '../core/handlers'
import type { Runner } from '../jobs/engine'

export interface AppModule {
  id: string
  /** RPC handlers this module owns (its concrete type is spread into the app's complete Handlers table). */
  handlers(): Partial<Handlers>
  /** Job runners by kind. */
  runners: Partial<Record<JobKind, Runner>>
  /** Items for the daily briefing. */
  briefing?(): { level: 'info' | 'warn' | 'critical'; text: string }[]
  /** After the job engine has started (recovery, schedules). */
  afterStart?(): Promise<void> | void
  stop?(): Promise<void> | void
}
