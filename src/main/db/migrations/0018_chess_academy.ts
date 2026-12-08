import type { Migration } from './types'

export const m0018: Migration = {
    id: 18,
    name: 'chess-academy',
    // CHESS ACADEMY (Learning Mode): skill estimates with uncertainty, assessments, lesson progress,
    // puzzle attempts, games and their moves, engine analyses, opening repertoire, the chess library,
    // training sessions and activity, recurring weaknesses, practice exercises, daily plans, engine
    // settings, and links from chess facts to the shared long-term memory (memories stay in
    // the memories table, editable and deletable in the Memory panel; nothing here duplicates them).
    sql: `
CREATE TABLE chess_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE chess_skills (
  skill TEXT PRIMARY KEY CHECK (skill IN ('tactics','calculation','openings','positional','endgames','defence','strategy')),
  rating REAL NOT NULL,
  rd REAL NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);
CREATE TABLE chess_skill_log (id INTEGER PRIMARY KEY AUTOINCREMENT, skill TEXT NOT NULL, at TEXT NOT NULL, rating REAL NOT NULL, rd REAL NOT NULL, source TEXT NOT NULL, ref TEXT);
CREATE INDEX chess_skill_log_idx ON chess_skill_log(skill, at);
CREATE TABLE chess_assessments (id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, finished_at TEXT, state TEXT NOT NULL, result TEXT);
CREATE TABLE chess_lesson_progress (
  lesson_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('in_progress','completed')),
  step INTEGER NOT NULL DEFAULT 0,
  score REAL,
  attempts INTEGER NOT NULL DEFAULT 0,
  answers TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  completed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE chess_puzzle_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  puzzle_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('puzzles','lesson','assessment','practice','review','daily')),
  context TEXT,
  mode TEXT NOT NULL DEFAULT 'solve' CHECK (mode IN ('solve','threat')),
  rating INTEGER NOT NULL,
  themes TEXT NOT NULL,
  concepts TEXT NOT NULL,
  moves TEXT NOT NULL DEFAULT '[]',
  hints INTEGER NOT NULL DEFAULT 0,
  solved INTEGER,
  verified TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX chess_puzzle_attempts_idx ON chess_puzzle_attempts(started_at);
CREATE TABLE chess_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK (source IN ('jarvis','import','practice')),
  white TEXT NOT NULL,
  black TEXT NOT NULL,
  result TEXT NOT NULL,
  user_color TEXT CHECK (user_color IN ('w','b')),
  date TEXT NOT NULL,
  start_fen TEXT NOT NULL,
  pgn TEXT NOT NULL,
  headers TEXT NOT NULL DEFAULT '{}',
  eco TEXT,
  opening TEXT,
  strength TEXT,
  plies INTEGER NOT NULL,
  undos INTEGER NOT NULL DEFAULT 0,
  hints INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE chess_game_moves (
  game_id INTEGER NOT NULL REFERENCES chess_games(id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  san TEXT NOT NULL,
  uci TEXT NOT NULL,
  fen_after TEXT NOT NULL,
  PRIMARY KEY (game_id, ply)
);
CREATE TABLE chess_analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL UNIQUE REFERENCES chess_games(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  depth INTEGER NOT NULL,
  engine TEXT,
  progress REAL NOT NULL DEFAULT 0,
  moves TEXT NOT NULL DEFAULT '[]',
  report TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE chess_repertoire (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  color TEXT NOT NULL CHECK (color IN ('w','b')),
  name TEXT NOT NULL,
  eco TEXT,
  moves TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  course_id TEXT,
  drills INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  mem_stage INTEGER NOT NULL DEFAULT 0,
  memorization REAL,
  last_drilled TEXT,
  next_due TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE chess_library (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('game','position','lesson','opening','pattern','note','analysis','explanation','variation')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  fen TEXT,
  pgn TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  opening TEXT,
  concept TEXT,
  game_id INTEGER REFERENCES chess_games(id) ON DELETE SET NULL,
  lesson_id TEXT,
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user','jarvis','ai')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX chess_library_kind_idx ON chess_library(kind, updated_at);
CREATE TABLE chess_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 1,
  kinds TEXT NOT NULL DEFAULT '[]',
  activities INTEGER NOT NULL DEFAULT 0,
  closed INTEGER NOT NULL DEFAULT 0,
  time_entry_id INTEGER
);
CREATE TABLE chess_activity (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT, detail TEXT NOT NULL DEFAULT '{}');
CREATE INDEX chess_activity_idx ON chess_activity(at);
CREATE TABLE chess_weaknesses (
  concept TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('watching','active','resolved','dismissed')),
  history TEXT NOT NULL DEFAULT '[]',
  misses INTEGER NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT,
  stage INTEGER NOT NULL DEFAULT 0,
  next_review TEXT,
  dismissed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE chess_memory_links (key TEXT PRIMARY KEY, memory_id INTEGER, content TEXT NOT NULL DEFAULT '', suppressed INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE TABLE chess_practice (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  fen TEXT NOT NULL,
  setup TEXT,
  side TEXT NOT NULL,
  prompt TEXT NOT NULL,
  options TEXT,
  solution TEXT NOT NULL,
  source TEXT NOT NULL,
  verified TEXT NOT NULL,
  concept TEXT,
  rating INTEGER,
  created_at TEXT NOT NULL,
  answered_at TEXT,
  correct INTEGER,
  answer TEXT,
  feedback TEXT
);
CREATE TABLE chess_daily (date TEXT PRIMARY KEY, plan TEXT NOT NULL, updated_at TEXT NOT NULL);
`
  }
