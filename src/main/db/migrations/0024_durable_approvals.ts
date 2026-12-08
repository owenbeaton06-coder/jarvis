import type { Migration } from './types'

export const m0024: Migration = {
    id: 24,
    name: 'durable_approvals',
    // Every approval request is recorded with how it ended (approved / declined by the user / expired
    // unanswered / cancelled / interrupted by a restart). High-risk actions of background jobs that
    // nobody answered are PARKED: the job waits in awaiting_approval and resumes only after the user
    // approves that job; the grant is bound to that exact action and used once.
    sql: `
CREATE TABLE approvals (id TEXT PRIMARY KEY, tool TEXT NOT NULL, request TEXT NOT NULL, status TEXT NOT NULL, action_key TEXT, job_id TEXT, created_at TEXT NOT NULL, resolved_at TEXT);
CREATE INDEX approvals_status_idx ON approvals(status);
CREATE INDEX approvals_key_idx ON approvals(action_key, status);
CREATE INDEX approvals_job_idx ON approvals(job_id, status);
`
  }
