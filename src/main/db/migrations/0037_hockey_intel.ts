import type { Migration } from './types'

export const m0037: Migration = {
  id: 37,
  name: 'hockey_intel',
  // HOCKEY INTELLIGENCE 3.0: line combinations (MoneyPuck), shot events from NHL play-by-play, draft-class
  // outcomes, all-time leaders, hidden-gem discoveries, data-quality issues, the hockey news network,
  // debate-room sessions, Hockey University progress, and team predictions (append-only like player ones).
  sql: `
CREATE TABLE hk_lines (
  team TEXT NOT NULL, season INTEGER NOT NULL, line_id TEXT NOT NULL, kind TEXT NOT NULL, players TEXT NOT NULL, names TEXT NOT NULL,
  gp INTEGER, icetime REAL, xgf_pct REAL, cf_pct REAL, xgf REAL, xga REAL, gf INTEGER, ga INTEGER,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (team, season, line_id)
);
CREATE TABLE hk_shots (
  game_id TEXT NOT NULL, event_id INTEGER NOT NULL, season INTEGER, game_date TEXT, team TEXT, shooter INTEGER, goalie INTEGER, kind TEXT NOT NULL,
  x REAL, y REAL, distance REAL, angle REAL, shot_type TEXT, period INTEGER, situation TEXT, source TEXT NOT NULL, PRIMARY KEY (game_id, event_id)
);
CREATE INDEX hk_shots_shooter ON hk_shots(shooter);
CREATE INDEX hk_shots_goalie ON hk_shots(goalie);
CREATE INDEX hk_shots_team ON hk_shots(team);
CREATE TABLE hk_draft_outcomes (
  year INTEGER NOT NULL, overall INTEGER NOT NULL, player_id INTEGER NOT NULL, name TEXT NOT NULL, position TEXT,
  gp INTEGER, g INTEGER, a INTEGER, pts INTEGER, wins INTEGER, save_pct REAL, hof INTEGER, source TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  PRIMARY KEY (year, overall)
);
CREATE TABLE hk_history_leaders (
  metric TEXT NOT NULL, rank INTEGER NOT NULL, player_id INTEGER, name TEXT NOT NULL, position TEXT, value REAL, gp INTEGER, data TEXT NOT NULL,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (metric, rank)
);
CREATE TABLE hk_discoveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL, player_id INTEGER, name TEXT NOT NULL,
  title TEXT NOT NULL, explanation TEXT NOT NULL, evidence TEXT NOT NULL, score REAL NOT NULL, status TEXT NOT NULL DEFAULT 'new', investigation TEXT, dedupe TEXT NOT NULL UNIQUE
);
CREATE TABLE hk_quality_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT NOT NULL, severity INTEGER NOT NULL,
  detected_at TEXT NOT NULL, resolved_at TEXT, dedupe TEXT NOT NULL UNIQUE
);
CREATE TABLE hk_news (
  id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, source TEXT NOT NULL, published TEXT, summary TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL, reliability TEXT NOT NULL, teams TEXT NOT NULL DEFAULT '[]', players TEXT NOT NULL DEFAULT '[]', tone REAL,
  verification TEXT, retrieved_at TEXT NOT NULL
);
CREATE INDEX hk_news_published ON hk_news(published);
CREATE TABLE hk_debates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, question TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL,
  rounds TEXT NOT NULL DEFAULT '[]', report TEXT, model TEXT, error TEXT
);
CREATE TABLE hk_learning (lesson TEXT PRIMARY KEY, started_at TEXT NOT NULL, completed_at TEXT, quiz_score REAL, attempts INTEGER NOT NULL DEFAULT 0);
ALTER TABLE hk_league_players ADD COLUMN u20 INTEGER;
ALTER TABLE hk_predictions ADD COLUMN model_version TEXT;

CREATE TABLE hk_team_predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, team TEXT NOT NULL, season INTEGER NOT NULL, made_at TEXT NOT NULL, by TEXT NOT NULL, model_version TEXT NOT NULL,
  statement TEXT NOT NULL, low REAL NOT NULL, high REAL NOT NULL, expected REAL NOT NULL, confidence REAL NOT NULL CHECK (confidence > 0 AND confidence < 1),
  evidence TEXT NOT NULL, horizon TEXT NOT NULL
);
CREATE TRIGGER hk_team_predictions_no_update BEFORE UPDATE ON hk_team_predictions BEGIN SELECT RAISE(ABORT, 'Predictions are a permanent record and cannot be changed.'); END;
CREATE TRIGGER hk_team_predictions_no_delete BEFORE DELETE ON hk_team_predictions BEGIN SELECT RAISE(ABORT, 'Predictions are a permanent record and cannot be deleted.'); END;
CREATE TABLE hk_team_prediction_outcomes (
  prediction_id INTEGER PRIMARY KEY REFERENCES hk_team_predictions(id), resolved_at TEXT NOT NULL, actual REAL NOT NULL, hit INTEGER NOT NULL, abs_error REAL NOT NULL, brier REAL NOT NULL
);
CREATE TRIGGER hk_team_outcomes_no_update BEFORE UPDATE ON hk_team_prediction_outcomes BEGIN SELECT RAISE(ABORT, 'Prediction outcomes are a permanent record.'); END;
`
}
