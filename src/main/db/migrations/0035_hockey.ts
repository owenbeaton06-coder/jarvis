import type { Migration } from './types'

export const m0035: Migration = {
  id: 35,
  name: 'hockey_intelligence',
  // HOCKEY INTELLIGENCE CENTRE: public hockey data (players, teams, seasons, standings, draft rankings and
  // picks, advanced stats, scouting notes, contracts, transactions) with its source and retrieval time on
  // every row, history kept as snapshots; and the user's personal hockey data in separate tables.
  sql: `
CREATE TABLE hk_teams (
  abbrev TEXT PRIMARY KEY, team_id INTEGER, name TEXT NOT NULL, conference TEXT, division TEXT, logo TEXT,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL
);
CREATE TABLE hk_players (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL, last_name TEXT NOT NULL, full_name TEXT NOT NULL,
  position TEXT, shoots TEXT, height_in INTEGER, weight_lb INTEGER, birth_date TEXT, birth_city TEXT, birth_country TEXT,
  team TEXT, league TEXT, sweater INTEGER, headshot TEXT, active INTEGER,
  draft_year INTEGER, draft_team TEXT, draft_round INTEGER, draft_overall INTEGER,
  is_prospect_of TEXT,
  profile_at TEXT, source TEXT NOT NULL, retrieved_at TEXT NOT NULL
);
CREATE INDEX hk_players_name ON hk_players(full_name);
CREATE INDEX hk_players_team ON hk_players(team);
CREATE TABLE hk_player_seasons (
  player_id INTEGER NOT NULL, season INTEGER NOT NULL, league TEXT NOT NULL, team TEXT NOT NULL, game_type INTEGER NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
  gp INTEGER, g INTEGER, a INTEGER, pts INTEGER, pim INTEGER, plus_minus INTEGER, shots INTEGER, shooting_pct REAL, toi_per_game REAL,
  pp_goals INTEGER, pp_points INTEGER, sh_goals INTEGER,
  wins INTEGER, losses INTEGER, gaa REAL, save_pct REAL, shutouts INTEGER,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  PRIMARY KEY (player_id, season, league, team, game_type, seq)
);
CREATE INDEX hk_player_seasons_season ON hk_player_seasons(season, league);
CREATE TABLE hk_team_seasons (
  team TEXT NOT NULL, season INTEGER NOT NULL, gp INTEGER, w INTEGER, l INTEGER, otl INTEGER, pts INTEGER, gf INTEGER, ga INTEGER,
  pp_pct REAL, pk_pct REAL, shots_for_pg REAL, shots_against_pg REAL, faceoff_pct REAL,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (team, season)
);
CREATE TABLE hk_standings (
  day TEXT NOT NULL, team TEXT NOT NULL, payload TEXT NOT NULL, source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (day, team)
);
CREATE TABLE hk_advanced (
  player_id INTEGER NOT NULL, season INTEGER NOT NULL, situation TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (player_id, season, situation, kind)
);
CREATE TABLE hk_team_advanced (
  team TEXT NOT NULL, season INTEGER NOT NULL, situation TEXT NOT NULL, data TEXT NOT NULL, source TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  PRIMARY KEY (team, season, situation)
);
CREATE TABLE hk_draft_rankings (
  draft_year INTEGER NOT NULL, category TEXT NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL, position TEXT, shoots TEXT,
  height_in INTEGER, weight_lb INTEGER, birth_date TEXT, country TEXT, club TEXT, league TEXT, midterm_rank INTEGER, final_rank INTEGER,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (draft_year, category, day, name, birth_date)
);
CREATE TABLE hk_draft_picks (
  year INTEGER NOT NULL, overall INTEGER NOT NULL, round INTEGER NOT NULL, team TEXT NOT NULL, name TEXT NOT NULL, position TEXT, country TEXT,
  height_in INTEGER, weight_lb INTEGER, amateur_club TEXT, amateur_league TEXT, player_id INTEGER,
  source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (year, overall)
);
CREATE TABLE hk_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER, team TEXT, subject TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('statistical','external','jarvis')),
  title TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL, url TEXT, published_at TEXT, retrieved_at TEXT NOT NULL, confidence TEXT
);
CREATE INDEX hk_notes_player ON hk_notes(player_id);
CREATE TABLE hk_contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, cap_hit REAL NOT NULL, years INTEGER NOT NULL, expires INTEGER, status TEXT,
  source TEXT NOT NULL, url TEXT, entered_by TEXT NOT NULL, retrieved_at TEXT NOT NULL
);
CREATE TABLE hk_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER, player_name TEXT NOT NULL, from_team TEXT, to_team TEXT, kind TEXT NOT NULL,
  detected_at TEXT NOT NULL, source TEXT NOT NULL, detail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE hk_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL,
  player_id INTEGER, team TEXT, importance INTEGER NOT NULL DEFAULT 1, dedupe TEXT UNIQUE, read INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE hk_follows (kind TEXT NOT NULL, ref TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (kind, ref));
CREATE TABLE hk_sources (
  id TEXT PRIMARY KEY, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', last_ok TEXT, last_error TEXT, calls INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE hk_cache (key TEXT PRIMARY KEY, body TEXT NOT NULL, fetched_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE hk_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Personal hockey (the user's own; kept apart from public data, never synced or shared with other branches).
CREATE TABLE hk_me (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE hk_me_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, opponent TEXT NOT NULL DEFAULT '', result TEXT, goals INTEGER, assists INTEGER,
  shots INTEGER, plus_minus INTEGER, toi_min REAL, saves INTEGER, shots_against INTEGER, notes TEXT NOT NULL DEFAULT '', self_rating INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE hk_me_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, skill TEXT NOT NULL, goal TEXT NOT NULL, target TEXT, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL
);
CREATE TABLE hk_me_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, goal_id INTEGER, rating INTEGER
);
CREATE TABLE hk_me_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, video_id INTEGER, title TEXT NOT NULL, observed TEXT NOT NULL, judgments TEXT NOT NULL,
  drills TEXT NOT NULL, by TEXT NOT NULL
);
`
}
