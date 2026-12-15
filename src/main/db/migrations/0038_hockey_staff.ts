import type { Migration } from './types'

export const m0038: Migration = {
  id: 38,
  name: 'hockey_staff',
  // Head coaches and scratches from the NHL game centre, per game (history kept; coaching changes detected).
  sql: `
CREATE TABLE hk_staff (team TEXT NOT NULL, game_id TEXT NOT NULL, game_date TEXT NOT NULL, head_coach TEXT NOT NULL, source TEXT NOT NULL, retrieved_at TEXT NOT NULL, PRIMARY KEY (team, game_id));
CREATE INDEX hk_staff_coach ON hk_staff(head_coach);
CREATE TABLE hk_scratches (game_id TEXT NOT NULL, team TEXT NOT NULL, game_date TEXT NOT NULL, player_id INTEGER NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY (game_id, player_id));
CREATE INDEX hk_scratches_player ON hk_scratches(player_id, game_date);
`
}
