import type { Migration } from './types'

export const m0029: Migration = {
  id: 29,
  name: 'sii',
  // SELF-IMPROVEMENT INTELLIGENCE. Additive only: no existing table changes. Two domains with separate
  // tables: sii_* (JARVIS Evolution) and hd_* (Human Development; goals stay in Performance Intelligence's
  // perf_goals, linked by id). Governance audit is append-only.
  sql: `
CREATE TABLE sii_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sii_metrics (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, key TEXT NOT NULL, value REAL NOT NULL, unit TEXT NOT NULL DEFAULT '', detail TEXT);
CREATE INDEX sii_metrics_key_at ON sii_metrics(key, at);
CREATE TABLE sii_capabilities (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', functionality TEXT NOT NULL DEFAULT '[]',
  dependencies TEXT NOT NULL DEFAULT '[]', limitations TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'unknown',
  last_assessed_at TEXT, assessment TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE sii_assessments (id INTEGER PRIMARY KEY AUTOINCREMENT, capability_id TEXT NOT NULL REFERENCES sii_capabilities(id) ON DELETE CASCADE, at TEXT NOT NULL, score REAL, data TEXT NOT NULL);
CREATE INDEX sii_assessments_cap ON sii_assessments(capability_id, at);
CREATE TABLE sii_benchmarks (id INTEGER PRIMARY KEY AUTOINCREMENT, capability_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, value REAL NOT NULL, unit TEXT NOT NULL, detail TEXT, at TEXT NOT NULL);
CREATE INDEX sii_benchmarks_cap ON sii_benchmarks(capability_id, key, at);
CREATE TABLE sii_proposals (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT NOT NULL, problem TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]', origin TEXT NOT NULL CHECK (origin IN ('measured','ai','user')), kind TEXT NOT NULL,
  benefit TEXT NOT NULL DEFAULT '', complexity TEXT NOT NULL CHECK (complexity IN ('low','medium','high')), level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 3),
  cost TEXT NOT NULL DEFAULT '', success_criteria TEXT NOT NULL DEFAULT '[]', permissions TEXT NOT NULL DEFAULT '[]', dependencies TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL, capability_id TEXT, plan TEXT NOT NULL DEFAULT '{}', deployment TEXT, priority INTEGER NOT NULL DEFAULT 0,
  dedupe_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX sii_proposals_status ON sii_proposals(status, priority);
CREATE TABLE sii_experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, proposal_id TEXT NOT NULL REFERENCES sii_proposals(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  status TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', baseline TEXT NOT NULL DEFAULT '{}', candidate TEXT NOT NULL DEFAULT '{}', evaluation TEXT,
  eng_task_id INTEGER, job_id TEXT, error TEXT, started_at TEXT, finished_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX sii_experiments_proposal ON sii_experiments(proposal_id);
CREATE TABLE sii_experiment_results (id INTEGER PRIMARY KEY AUTOINCREMENT, experiment_id INTEGER NOT NULL REFERENCES sii_experiments(id) ON DELETE CASCADE, arm TEXT NOT NULL CHECK (arm IN ('baseline','candidate')), metric TEXT NOT NULL, value REAL, n INTEGER NOT NULL DEFAULT 1, detail TEXT, at TEXT NOT NULL);
CREATE INDEX sii_experiment_results_exp ON sii_experiment_results(experiment_id);
CREATE TABLE sii_dev_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, proposal_id TEXT NOT NULL REFERENCES sii_proposals(id) ON DELETE CASCADE, eng_task_id INTEGER, kind TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE sii_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, proposal_id TEXT NOT NULL REFERENCES sii_proposals(id) ON DELETE CASCADE, action TEXT NOT NULL, level INTEGER NOT NULL,
  title TEXT NOT NULL, risk TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','used')), requested_at TEXT NOT NULL, decided_at TEXT, note TEXT
);
CREATE INDEX sii_approvals_status ON sii_approvals(status);
CREATE TABLE sii_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, level INTEGER NOT NULL, allowed INTEGER NOT NULL, target TEXT, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX sii_audit_at ON sii_audit(at);
CREATE TRIGGER sii_audit_append_only_u BEFORE UPDATE ON sii_audit BEGIN SELECT RAISE(ABORT, 'the governance audit log is append-only'); END;
CREATE TRIGGER sii_audit_append_only_d BEFORE DELETE ON sii_audit BEGIN SELECT RAISE(ABORT, 'the governance audit log is append-only'); END;
CREATE TABLE sii_history (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, domain TEXT NOT NULL CHECK (domain IN ('evolution','human')), kind TEXT NOT NULL, ref TEXT, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX sii_history_at ON sii_history(domain, at);
CREATE TABLE sii_discoveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, topic TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, sources TEXT NOT NULL DEFAULT '[]',
  evaluation TEXT NOT NULL, recommendation TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', dedupe_key TEXT UNIQUE
);

CREATE TABLE hd_profile (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE hd_domains (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, custom INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE hd_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT, domain_id INTEGER NOT NULL REFERENCES hd_domains(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  target_level INTEGER NOT NULL DEFAULT 3 CHECK (target_level BETWEEN 1 AND 5), status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE hd_assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, skill_id INTEGER NOT NULL REFERENCES hd_skills(id) ON DELETE CASCADE, at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('baseline','self','demonstrated')), level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 5),
  evidence TEXT NOT NULL DEFAULT '', source TEXT NOT NULL CHECK (source IN ('user','ai-evaluated')), exercise_id INTEGER
);
CREATE INDEX hd_assessments_skill ON hd_assessments(skill_id, at);
CREATE TABLE hd_exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT, skill_id INTEGER NOT NULL REFERENCES hd_skills(id) ON DELETE CASCADE, prompt TEXT NOT NULL, origin TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', submission TEXT, evaluation TEXT, created_at TEXT NOT NULL
);
CREATE TABLE hd_goal_links (goal_id INTEGER NOT NULL, skill_id INTEGER, domain_id INTEGER, plan_id INTEGER, created_at TEXT NOT NULL);
CREATE INDEX hd_goal_links_goal ON hd_goal_links(goal_id);
CREATE TABLE hd_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT, objective TEXT NOT NULL, domain_id INTEGER, skill_id INTEGER, goal_id INTEGER, status TEXT NOT NULL DEFAULT 'active',
  steps TEXT NOT NULL DEFAULT '[]', origin TEXT NOT NULL, adjustments TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE hd_insights (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL, relevance TEXT NOT NULL, action TEXT, status TEXT NOT NULL DEFAULT 'open', challenge TEXT, origin TEXT NOT NULL, dedupe_key TEXT UNIQUE
);
CREATE TABLE hd_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, period_start TEXT NOT NULL, period_end TEXT NOT NULL, data TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(period_start, period_end));
`
}
