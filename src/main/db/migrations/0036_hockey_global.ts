import type { Migration } from './types'

export const m0036: Migration = {
  id: 36,
  name: 'hockey_global',
  // HOCKEY INTELLIGENCE 2.0: a data-driven league registry (new competitions are rows, not code), league
  // teams/standings/games/players from each league's connected provider, cross-league identity links,
  // awards, a cached image-asset store, watchlists with monitoring snapshots, the AI scouting department's
  // reports, an append-only prediction record with its outcomes, and uploaded hockey video with its analysis.
  sql: `
CREATE TABLE hk_leagues (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, short TEXT NOT NULL, region TEXT NOT NULL, country TEXT,
  level TEXT NOT NULL, tier INTEGER, format TEXT NOT NULL DEFAULT '', aliases TEXT NOT NULL DEFAULT '[]', nhle REAL,
  provider TEXT NOT NULL DEFAULT 'none', config TEXT NOT NULL DEFAULT '{}',
  wikidata TEXT, logo TEXT, logo_source TEXT, logo_license TEXT, website TEXT, founded TEXT, teams_count INTEGER, info_at TEXT,
  builtin INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE hk_league_teams (
  league TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, short TEXT, city TEXT, country TEXT, arena TEXT, founded TEXT,
  logo TEXT, logo_dark TEXT, logo_source TEXT, logo_license TEXT, colors TEXT NOT NULL DEFAULT '[]', wikidata TEXT, active INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (league, key)
);
CREATE TABLE hk_league_standings (
  league TEXT NOT NULL, season INTEGER NOT NULL, team_key TEXT NOT NULL, rank INTEGER, gp INTEGER, w INTEGER, l INTEGER, otw INTEGER, otl INTEGER, t INTEGER,
  pts INTEGER, gf INTEGER, ga INTEGER, pp_pct REAL, pk_pct REAL, source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (league, season, team_key)
);
CREATE TABLE hk_games (
  league TEXT NOT NULL, id TEXT NOT NULL, season INTEGER, start TEXT NOT NULL, home TEXT NOT NULL, away TEXT NOT NULL, home_name TEXT, away_name TEXT,
  home_score INTEGER, away_score INTEGER, state TEXT NOT NULL, ending TEXT, venue TEXT, source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (league, id)
);
CREATE INDEX hk_games_start ON hk_games(start);
CREATE TABLE hk_league_players (
  league TEXT NOT NULL, ext_id TEXT NOT NULL, player_id INTEGER, link_method TEXT, link_confidence REAL,
  first_name TEXT NOT NULL, last_name TEXT NOT NULL, full_name TEXT NOT NULL, position TEXT, shoots TEXT, birth_date TEXT, nationality TEXT,
  team_key TEXT, jersey INTEGER, headshot TEXT, status TEXT, source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (league, ext_id)
);
CREATE INDEX hk_league_players_name ON hk_league_players(full_name);
CREATE INDEX hk_league_players_link ON hk_league_players(player_id);
CREATE TABLE hk_league_player_seasons (
  league TEXT NOT NULL, ext_id TEXT NOT NULL, season INTEGER NOT NULL, team_key TEXT NOT NULL, gp INTEGER, g INTEGER, a INTEGER, pts INTEGER, pim INTEGER,
  plus_minus INTEGER, shots INTEGER, toi_avg_sec REAL, pp_goals INTEGER, sh_goals INTEGER, gw_goals INTEGER, xg REAL,
  wins INTEGER, losses INTEGER, gaa REAL, save_pct REAL, source TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  PRIMARY KEY (league, ext_id, season, team_key)
);
CREATE TABLE hk_awards (
  player_id INTEGER NOT NULL, trophy TEXT NOT NULL, season INTEGER NOT NULL, source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (player_id, trophy, season)
);
CREATE TABLE hk_assets (
  url TEXT PRIMARY KEY, file TEXT, type TEXT, bytes INTEGER, status TEXT NOT NULL, source TEXT NOT NULL, license TEXT, attribution TEXT, fetched_at TEXT NOT NULL
);
ALTER TABLE hk_players ADD COLUMN hero TEXT;
ALTER TABLE hk_players ADD COLUMN birth_state TEXT;
CREATE INDEX hk_players_birth ON hk_players(birth_date);
CREATE INDEX hk_players_country ON hk_players(birth_country);
CREATE INDEX hk_player_seasons_player ON hk_player_seasons(player_id, season);

-- Watchlists (the user's): lists, items (an NHL-database player or a ranked draft prospect), monitoring snapshots.
CREATE TABLE hk_watchlists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE hk_watch_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, list_id INTEGER NOT NULL REFERENCES hk_watchlists(id) ON DELETE CASCADE,
  subject TEXT NOT NULL, player_id INTEGER, name TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
  notes TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL, UNIQUE (list_id, subject)
);
CREATE TABLE hk_watch_snapshots (subject TEXT NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (subject, at));
ALTER TABLE hk_findings ADD COLUMN evidence TEXT NOT NULL DEFAULT '[]';

-- AI scouting department: a run per player; one report per scout (append-only), the lead's synthesis on the run.
CREATE TABLE hk_scout_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL, model TEXT,
  summary TEXT, disagreements TEXT NOT NULL DEFAULT '[]', resolution TEXT, error TEXT
);
CREATE INDEX hk_scout_runs_player ON hk_scout_runs(player_id, at);
CREATE TABLE hk_scout_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, player_id INTEGER NOT NULL, scout TEXT NOT NULL, at TEXT NOT NULL,
  insufficient INTEGER NOT NULL DEFAULT 0, grade INTEGER, evidence TEXT NOT NULL, stat_context TEXT NOT NULL, strengths TEXT NOT NULL, weaknesses TEXT NOT NULL,
  projection TEXT NOT NULL, uncertainty TEXT NOT NULL, confidence REAL NOT NULL, sources TEXT NOT NULL, model TEXT NOT NULL
);
CREATE INDEX hk_scout_reports_run ON hk_scout_reports(run_id);
CREATE TRIGGER hk_scout_reports_frozen BEFORE UPDATE ON hk_scout_reports BEGIN SELECT RAISE(ABORT, 'Scouting reports are a permanent record and cannot be changed.'); END;

-- Prediction tracker: every projection is recorded once and never rewritten; outcomes are appended beside it.
CREATE TABLE hk_predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, player_name TEXT NOT NULL, made_at TEXT NOT NULL, by TEXT NOT NULL, run_id INTEGER,
  kind TEXT NOT NULL, statement TEXT NOT NULL, metric TEXT, target_season INTEGER, target_league TEXT, low REAL, high REAL, expected REAL, role TEXT,
  evidence TEXT NOT NULL, confidence REAL NOT NULL CHECK (confidence > 0 AND confidence < 1), horizon TEXT NOT NULL,
  league_at TEXT, player_type TEXT
);
CREATE INDEX hk_predictions_player ON hk_predictions(player_id);
CREATE TRIGGER hk_predictions_no_update BEFORE UPDATE ON hk_predictions BEGIN SELECT RAISE(ABORT, 'Predictions are a permanent record and cannot be changed.'); END;
CREATE TRIGGER hk_predictions_no_delete BEFORE DELETE ON hk_predictions BEGIN SELECT RAISE(ABORT, 'Predictions are a permanent record and cannot be deleted.'); END;
CREATE TABLE hk_prediction_outcomes (
  prediction_id INTEGER PRIMARY KEY REFERENCES hk_predictions(id), resolved_at TEXT NOT NULL, actual TEXT NOT NULL, actual_value REAL,
  hit INTEGER NOT NULL CHECK (hit IN (-1, 0, 1)), abs_error REAL, brier REAL, note TEXT NOT NULL, source TEXT NOT NULL
);
CREATE TRIGGER hk_outcomes_no_update BEFORE UPDATE ON hk_prediction_outcomes BEGIN SELECT RAISE(ABORT, 'Prediction outcomes are a permanent record.'); END;
CREATE TRIGGER hk_outcomes_no_delete BEFORE DELETE ON hk_prediction_outcomes BEGIN SELECT RAISE(ABORT, 'Prediction outcomes are a permanent record.'); END;

-- Video intelligence: uploaded footage (stored privately in the app's data folder) and its analysis by stage.
CREATE TABLE hk_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, file TEXT NOT NULL, original_name TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  duration REAL, width INTEGER, height INTEGER, fps REAL, subject TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL, stage TEXT, progress REAL NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL, processed_at TEXT
);
CREATE TABLE hk_video_results (video_id INTEGER NOT NULL REFERENCES hk_videos(id) ON DELETE CASCADE, kind TEXT NOT NULL, data TEXT NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (video_id, kind));
`
}
