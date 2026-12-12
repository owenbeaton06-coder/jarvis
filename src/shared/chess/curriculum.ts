// Chess Academy's structured curriculum. Lessons are authored teaching content; every position and
// answer in them is checked by the test suite (legality with chess.js; mates and material wins with
// an exhaustive mate search / the built-in search; and against Stockfish when it is available).
// Practice sets inside lessons draw real puzzles from the bundled Lichess database (CC0), chosen at
// the learner's level, so the curriculum adapts without inventing positions.

export type Arrow = { from: string; to: string; tone?: 'good' | 'bad' | 'info' }
export type Answer = { moves?: string[]; mate?: boolean; noMateIn1?: boolean }
export type LessonStep =
  | { kind: 'text'; title?: string; body: string; simpler?: string }
  | { kind: 'position'; fen?: string; setup?: string[]; body: string; arrows?: Arrow[]; squares?: string[]; orientation?: 'w' | 'b' }
  | { kind: 'demo'; fen?: string; setup?: string[]; moves: string[]; captions: string[]; body: string }
  | { kind: 'exercise'; fen?: string; setup?: string[]; prompt: string; answer: Answer; hint: string; explain: string; continuation?: string[]; difficulty: number; concept?: string }
  | { kind: 'quiz'; fen?: string; setup?: string[]; question: string; options: string[]; answer: number; explain: string; difficulty: number; skill?: string }
  | { kind: 'puzzles'; themes: string[]; count: number; body: string }
  | { kind: 'play'; fen: string; side: 'w' | 'b'; goal: 'mate' | 'promote' | 'draw' | 'win'; maxMoves: number; body: string }

export type Track = 'rules' | 'mates' | 'tactics' | 'calculation' | 'defence' | 'openings' | 'positional' | 'endgames'
export const TRACK_LABEL: Record<Track, string> = { rules: 'Rules', mates: 'Checkmates', tactics: 'Tactics', calculation: 'Calculation', defence: 'Defence', openings: 'Opening principles', positional: 'Positional play', endgames: 'Endgames' }

export interface Lesson {
  id: string
  track: Track
  title: string
  /** 1 (first steps) … 5 (advanced). */
  level: number
  minutes: number
  prerequisites: string[]
  /** Weakness concept this lesson remedies (skills.ts CONCEPTS). */
  concept?: string
  summary: string
  steps: LessonStep[]
}

export const LESSONS: Lesson[] = [
  // ------------------------------------------------------------------ rules
  {
    id: 'rules-basics',
    track: 'rules',
    title: 'The board and how the pieces move',
    level: 1,
    minutes: 10,
    prerequisites: [],
    summary: 'The board, the six pieces, how each moves and captures, and what they are worth.',
    steps: [
      { kind: 'text', body: 'The board has 64 squares in 8 files (a–h) and 8 ranks (1–8). White starts on ranks 1–2 and always moves first. A light square is always in each player’s bottom-right corner.' },
      { kind: 'position', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', body: 'The starting position. Rooks in the corners, then knights, bishops, and the queen on her own colour (White queen on d1, a light square), king beside her.' },
      { kind: 'text', body: 'King: one square any direction. Queen: any distance along ranks, files and diagonals. Rook: ranks and files. Bishop: diagonals (so it stays on one colour). Knight: an “L” — two squares one way and one to the side — and it jumps over pieces. Pawn: forward one square (two from its starting square), captures one square diagonally forward.', simpler: 'Rooks go straight, bishops go diagonally, the queen does both, the king takes one step, the knight jumps in an L, and pawns walk forward but capture diagonally.' },
      { kind: 'quiz', fen: '8/8/8/3N4/8/8/8/K6k w - - 0 1', question: 'How many squares can the knight on d5 move to?', options: ['4', '6', '8', '2'], answer: 2, explain: 'A knight in the centre reaches 8 squares: b4, b6, c3, c7, e3, e7, f4 and f6. On the edge it has far fewer — “a knight on the rim is dim”.', difficulty: 500, skill: 'rules' },
      { kind: 'text', body: 'Rough values in pawns: pawn 1, knight 3, bishop 3, rook 5, queen 9. The king is priceless — the game ends when it is checkmated. Use these values to judge trades, not as absolute truth: an active piece is often worth more.' },
      { kind: 'quiz', question: 'Which trade usually favours you?', options: ['Giving a rook for a knight', 'Giving a knight for a rook', 'Giving a queen for a rook'], answer: 1, explain: 'A rook (5) is worth more than a knight (3), so winning a rook for a knight — “winning the exchange” — is usually good.', difficulty: 550, skill: 'rules' }
    ]
  },
  {
    id: 'rules-check',
    track: 'rules',
    title: 'Check, checkmate and stalemate',
    level: 1,
    minutes: 10,
    prerequisites: ['rules-basics'],
    summary: 'What check is, the three ways out of it, checkmate, and the stalemate trap.',
    steps: [
      { kind: 'text', body: 'A king attacked by an enemy piece is in check. You must get out of check at once in one of three ways: move the king, block the attack, or capture the attacker. If none works, it is checkmate and the game is over.', simpler: 'Check means your king is attacked. Run, block or capture. If you cannot, it is checkmate.' },
      { kind: 'position', fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', body: 'The fastest mate in chess (“Fool’s Mate”): after 1.f3 e5 2.g4 Qh4# White’s king cannot move, nothing can block the diagonal, and nothing can capture the queen.', arrows: [{ from: 'h4', to: 'e1', tone: 'bad' }] },
      { kind: 'quiz', fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', question: 'Is White checkmated here?', options: ['Yes — checkmate', 'No — White can block with Nf3', 'No — White can capture the queen'], answer: 0, explain: 'f3 and g4 opened the diagonal and took the king’s escape squares. There is no legal reply.', difficulty: 500, skill: 'rules' },
      { kind: 'position', fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', body: 'Stalemate: Black is NOT in check but has no legal move. That is a draw — a classic way to throw away a won game.', squares: ['g8', 'g7', 'h7'] },
      { kind: 'quiz', fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', question: 'Black to move. What is the result?', options: ['Checkmate — White wins', 'Stalemate — a draw', 'Black is in check and must move'], answer: 1, explain: 'h8 is not attacked, but every square around the king is. No legal move and no check means stalemate.', difficulty: 650, skill: 'rules' },
      { kind: 'exercise', fen: 'k7/8/1K6/8/8/8/7Q/8 w - - 0 1', prompt: 'White to move. Deliver checkmate in one move.', answer: { mate: true }, hint: 'The black king is on the edge and your king already covers a7 and b7.', explain: 'Qh8# (or Qg8#) checks along the back rank; a7 and b7 are covered by your king, b8 by the queen.', difficulty: 600, concept: 'checkmate' }
    ]
  },
  {
    id: 'rules-special',
    track: 'rules',
    title: 'Castling, en passant and promotion',
    level: 1,
    minutes: 12,
    prerequisites: ['rules-check'],
    summary: 'The three special moves, and exactly when each is allowed.',
    steps: [
      { kind: 'text', body: 'Castling moves the king two squares toward a rook and puts the rook on the other side of it. It is allowed only if neither piece has moved, the squares between are empty, and the king is not in check, does not pass through an attacked square and does not land in check.' },
      { kind: 'demo', fen: 'r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 1', moves: ['O-O', 'O-O-O'], captions: ['White castles kingside (O-O): king to g1, rook to f1.', 'Black castles queenside (O-O-O): king to c8, rook to d8.'], body: 'Both kinds of castling.' },
      { kind: 'quiz', fen: '4kr2/8/8/8/8/8/8/4K2R w K - 0 1', question: 'Can White castle kingside here?', options: ['Yes', 'No — the king would pass through f1, which the rook on f8 attacks', 'No — the king is in check'], answer: 1, explain: 'The king may not cross an attacked square. f1 is attacked down the f-file.', difficulty: 750, skill: 'rules' },
      { kind: 'demo', setup: [], moves: ['e4', 'a6', 'e5', 'd5', 'exd6'], captions: ['1.e4', '1…a6', '2.e5 — the pawn reaches the fifth rank.', '2…d5 — Black’s pawn jumps two squares, landing beside White’s pawn.', '3.exd6 — en passant: White captures as if the pawn had moved only one square. It must be done immediately or never.'], body: 'En passant (“in passing”).' },
      { kind: 'quiz', setup: ['e4', 'a6', 'e5', 'd5'], question: 'White to move. Can the e5 pawn capture the d5 pawn?', options: ['Yes — exd6 en passant, but only on this move', 'No — pawns only capture pieces standing diagonally in front', 'Yes — at any time later in the game'], answer: 0, explain: 'The d-pawn just jumped two squares past e5’s capture square, so en passant is legal right now and never again.', difficulty: 800, skill: 'rules' },
      { kind: 'exercise', fen: '8/4P1k1/8/8/8/8/5K2/8 w - - 0 1', prompt: 'White to move. Promote the pawn to the strongest piece.', answer: { moves: ['e8=Q'] }, hint: 'A pawn reaching the last rank becomes any piece except a king.', explain: 'e8=Q. You almost always choose a queen; under-promotion is only for special cases such as avoiding stalemate.', difficulty: 500 }
    ]
  },
  {
    id: 'rules-draws',
    track: 'rules',
    title: 'Draws: repetition, fifty moves, insufficient material',
    level: 1,
    minutes: 6,
    prerequisites: ['rules-check'],
    summary: 'All the ways a game can be drawn.',
    steps: [
      { kind: 'text', body: 'A game is drawn by stalemate, by agreement, when the same position occurs three times (threefold repetition), after fifty moves by each side with no capture or pawn move, or when neither side has enough material to mate (for example king and knight, or king and bishop, against a lone king).' },
      { kind: 'quiz', fen: '8/8/4k3/8/8/3NK3/8/8 w - - 0 1', question: 'King and knight against king. Can either side still win?', options: ['No — insufficient material, it is a draw', 'Yes — White can force mate', 'Only if Black blunders'], answer: 0, explain: 'A single knight (or bishop) cannot force or even construct a mate against a lone king, so the game is drawn immediately.', difficulty: 700, skill: 'rules' }
    ]
  },
  // ------------------------------------------------------------------ checkmates
  {
    id: 'mate-patterns',
    track: 'mates',
    title: 'Checkmate patterns',
    level: 2,
    minutes: 15,
    prerequisites: ['rules-check'],
    concept: 'checkmate',
    summary: 'The ladder, queen-and-king mates, the smothered mate, and how to look for mates.',
    steps: [
      { kind: 'text', body: 'Look for mates in this order: checks, captures, threats. A mate needs two things: the king attacked, and every escape square covered or blocked. Your own king is a strong helper in the endgame.' },
      { kind: 'demo', fen: '6k1/8/8/8/8/8/R7/1R4K1 w - - 0 1', moves: ['Ra7', 'Kf8', 'Rb8#'], captions: ['The rook on the 7th cuts the king off from the rest of the board.', 'The king can only shuffle along the back rank.', 'The second rook checks on the 8th: the ladder (“lawnmower”) mate.'], body: 'The ladder mate with two rooks.' },
      { kind: 'exercise', fen: '6k1/8/6K1/8/8/8/8/Q7 w - - 0 1', prompt: 'White to move. Mate in one.', answer: { mate: true }, hint: 'Your king already covers f7, g7 and h7.', explain: 'Qa8#: the queen checks along the back rank and covers f8 and h8; your king covers the 7th rank.', difficulty: 650, concept: 'checkmate' },
      { kind: 'exercise', fen: '6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', prompt: 'White to move. The black king is boxed in by its own pieces. Mate in one.', answer: { mate: true }, hint: 'Which piece can give a check that cannot be blocked?', explain: 'Nf7# — the smothered mate. The king’s own rook and pawns take its squares, and a knight check cannot be blocked.', difficulty: 800, concept: 'checkmate' },
      { kind: 'puzzles', themes: ['mateIn1'], count: 4, body: 'Real games: find the mate in one.' },
      { kind: 'puzzles', themes: ['mateIn2'], count: 2, body: 'Now mate in two — start with checks.' }
    ]
  },
  {
    id: 'mate-back-rank',
    track: 'mates',
    title: 'The back-rank mate',
    level: 2,
    minutes: 10,
    prerequisites: ['mate-patterns'],
    concept: 'back_rank',
    summary: 'Why a king behind its pawns is vulnerable, how to exploit it and how to prevent it.',
    steps: [
      { kind: 'text', body: 'After castling, the king often sits behind three unmoved pawns. If the back rank is left without a defender, a rook or queen check there is mate. Prevent it by making “luft” — a flight square — with h3 or g3 (…h6 / …g6) when you have time.' },
      { kind: 'exercise', fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', prompt: 'White to move. Exploit the back rank.', answer: { mate: true }, hint: 'Is anything guarding the 8th rank?', explain: 'Rd8#. The pawns on f7, g7 and h7 imprison their own king.', difficulty: 600, concept: 'back_rank' },
      { kind: 'puzzles', themes: ['backRankMate'], count: 5, body: 'Back-rank ideas from real games — sometimes the defender must first be deflected.' }
    ]
  },
  // ------------------------------------------------------------------ tactics
  {
    id: 'tactic-loose-pieces',
    track: 'tactics',
    title: 'Loose pieces and the blunder check',
    level: 2,
    minutes: 12,
    prerequisites: ['rules-basics'],
    concept: 'hanging',
    summary: 'Spotting undefended pieces — yours and your opponent’s — before every move.',
    steps: [
      { kind: 'text', body: '“Loose pieces drop off.” Most games below club level are decided by a piece left undefended. Before each move ask: (1) what did my opponent’s last move attack or threaten? (2) Which pieces are undefended, on both sides? (3) After my move, what can my opponent capture or check?', simpler: 'Before every move, check: is anything of mine undefended or attacked? Is anything of theirs?' },
      { kind: 'exercise', fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', prompt: 'White to move. Win material.', answer: { moves: ['Rxd5'] }, hint: 'Is the knight defended?', explain: 'Rxd5 — the knight on d5 has no defender, so it is simply captured.', difficulty: 500, concept: 'hanging' },
      { kind: 'puzzles', themes: ['hangingPiece'], count: 4, body: 'Find the loose piece.' },
      { kind: 'puzzles', themes: ['trappedPiece'], count: 2, body: 'A piece with no safe squares is as good as loose.' }
    ]
  },
  {
    id: 'tactic-forks',
    track: 'tactics',
    title: 'Forks',
    level: 2,
    minutes: 15,
    prerequisites: ['tactic-loose-pieces'],
    concept: 'fork',
    summary: 'One piece attacking two targets — knight, pawn and queen forks.',
    steps: [
      { kind: 'text', body: 'A fork is one piece attacking two (or more) targets at once. The opponent can only save one. Knights fork best because their attack cannot be blocked; a fork that includes the king (a “royal fork”) is strongest of all.' },
      { kind: 'exercise', fen: 'r3k3/8/8/1N6/8/8/7P/4K3 w - - 0 1', prompt: 'White to move. Win the rook.', answer: { moves: ['Nc7+'] }, hint: 'Find a square from which the knight attacks both the king and the rook.', explain: 'Nc7+ forks the king on e8 and the rook on a8. After the king moves, Nxa8.', continuation: ['Nc7+', 'Kd7', 'Nxa8'], difficulty: 750, concept: 'fork' },
      { kind: 'exercise', fen: '4k3/p4pp1/8/2n1n3/8/3P4/P4PP1/R3K3 w - - 0 1', prompt: 'White to move. Both knights attack your pawn — but you can win a piece.', answer: { moves: ['d4'] }, hint: 'Pawns fork too.', explain: 'd4! attacks both knights at once, and neither knight can capture the pawn on d4. One of them is lost.', difficulty: 850, concept: 'fork' },
      { kind: 'puzzles', themes: ['fork'], count: 5, body: 'Forks from real games.' }
    ]
  },
  {
    id: 'tactic-pins',
    track: 'tactics',
    title: 'Pins',
    level: 3,
    minutes: 15,
    prerequisites: ['tactic-forks'],
    concept: 'pin',
    summary: 'Absolute and relative pins, and how to exploit a pinned piece.',
    steps: [
      { kind: 'text', body: 'A pin attacks a piece that cannot (absolute pin — the king is behind it) or should not (relative pin — something more valuable is behind it) move. Exploit pins by attacking the pinned piece again, often with a pawn, because it cannot run.' },
      { kind: 'exercise', fen: '4k3/8/8/4q3/8/8/3K4/R7 w - - 0 1', prompt: 'White to move. Win the queen.', answer: { moves: ['Re1'] }, hint: 'Put the queen and king on the same line as your rook.', explain: 'Re1 pins the queen to the king on the e-file. The best Black can do is Qxe1+, giving the queen for a rook.', difficulty: 900, concept: 'pin' },
      { kind: 'puzzles', themes: ['pin'], count: 5, body: 'Pins from real games.' }
    ]
  },
  {
    id: 'tactic-skewers',
    track: 'tactics',
    title: 'Skewers and x-rays',
    level: 3,
    minutes: 12,
    prerequisites: ['tactic-pins'],
    concept: 'skewer',
    summary: 'The reverse pin: attack the valuable piece, take the one behind.',
    steps: [
      { kind: 'text', body: 'A skewer is a pin turned around: the more valuable piece is in front. When it moves out of the attack, the piece behind it falls. Kings and queens on the same line as a rook or bishop are prime targets.' },
      { kind: 'exercise', fen: '8/8/2k4q/8/8/8/8/R5K1 w - - 0 1', prompt: 'White to move. Win the queen.', answer: { moves: ['Ra6+'] }, hint: 'King and queen stand on the same rank.', explain: 'Ra6+ checks the king on the 6th rank; when it steps away, Rxh6 wins the queen.', difficulty: 850, concept: 'skewer' },
      { kind: 'puzzles', themes: ['skewer'], count: 4, body: 'Skewers from real games.' },
      { kind: 'puzzles', themes: ['xRayAttack'], count: 1, body: 'An x-ray: attacking or defending “through” a piece.' }
    ]
  },
  {
    id: 'tactic-discovered',
    track: 'tactics',
    title: 'Discovered attacks and double check',
    level: 3,
    minutes: 15,
    prerequisites: ['tactic-pins'],
    concept: 'discovered',
    summary: 'Unmasking a hidden attacker — the most powerful tactical idea.',
    steps: [
      { kind: 'text', body: 'When a piece moves off a line, it can uncover an attack by the piece behind it. If the moving piece also attacks something, the opponent faces two threats. A discovered check is even stronger; a double check (both pieces giving check) forces the king to move.' },
      { kind: 'exercise', fen: '4k3/8/q7/8/8/8/4B3/4R1K1 w - - 0 1', prompt: 'White to move. Win the queen.', answer: { moves: ['Bxa6+', 'Bb5+', 'Bd3+', 'Bc4+', 'Bf1+'] }, hint: 'What happens on the e-file when the bishop moves?', explain: 'Bxa6+ — the bishop captures the queen and uncovers check from the rook on e1 at the same time. Any bishop move along the a6–f1 diagonal (Bb5+, Bc4+, Bd3+, Bf1+) also wins it: the discovered check forces the king to move, then the bishop takes the queen.', difficulty: 800, concept: 'discovered' },
      { kind: 'puzzles', themes: ['discoveredAttack'], count: 3, body: 'Discovered attacks from real games.' },
      { kind: 'puzzles', themes: ['doubleCheck'], count: 3, body: 'Double checks: the king must move.' }
    ]
  },
  {
    id: 'tactic-deflection',
    track: 'tactics',
    title: 'Deflection, decoys and removing the defender',
    level: 4,
    minutes: 18,
    prerequisites: ['tactic-discovered', 'mate-back-rank'],
    concept: 'deflection',
    summary: 'Overloaded defenders, luring pieces onto bad squares, and capturing the guard.',
    steps: [
      { kind: 'text', body: 'Defenders have jobs. If one piece guards two things it is overloaded: force it to do one job and the other fails (deflection). A decoy (attraction) lures a piece — often the king — onto a square where a tactic works. Removing the defender simply captures or chases the guard.', simpler: 'Ask “what is that piece protecting?” If you can take it, chase it away or make it busy, whatever it protected is yours.' },
      { kind: 'puzzles', themes: ['deflection'], count: 3, body: 'Deflection.' },
      { kind: 'puzzles', themes: ['attraction'], count: 2, body: 'Decoys.' },
      { kind: 'puzzles', themes: ['capturingDefender'], count: 2, body: 'Removing the defender.' }
    ]
  },
  {
    id: 'tactic-zwischenzug',
    track: 'tactics',
    title: 'In-between moves (zwischenzug)',
    level: 4,
    minutes: 12,
    prerequisites: ['tactic-discovered'],
    concept: 'zwischenzug',
    summary: 'Before recapturing, look for something stronger first.',
    steps: [
      { kind: 'text', body: 'A zwischenzug is an “in-between move”: instead of the expected recapture you insert a check or a bigger threat, then recapture afterwards — or win more. Whenever a recapture looks automatic, spend a second on checks and threats first.' },
      { kind: 'puzzles', themes: ['intermezzo'], count: 5, body: 'Find the in-between move.' }
    ]
  },
  // ------------------------------------------------------------------ calculation
  {
    id: 'calc-candidates',
    track: 'calculation',
    title: 'Calculation: candidate moves and forcing lines',
    level: 3,
    minutes: 18,
    prerequisites: ['tactic-forks', 'mate-patterns'],
    concept: 'quiet',
    summary: 'A method for calculating: list candidates, go forcing-first, and verify the final position.',
    steps: [
      { kind: 'text', body: 'Calculation is a method, not a talent: (1) list candidate moves — checks, captures and threats first; (2) for each, find the opponent’s most forcing replies; (3) go one move at a time and picture the board; (4) stop at a quiet position and evaluate it honestly. When forcing moves fail, look for a quiet move that creates two threats.' },
      { kind: 'puzzles', themes: ['mateIn2'], count: 2, body: 'Forcing sequences.' },
      { kind: 'puzzles', themes: ['quietMove'], count: 2, body: 'The quiet move.' },
      { kind: 'puzzles', themes: ['sacrifice'], count: 2, body: 'Sacrifices you must calculate to the end.' }
    ]
  },
  // ------------------------------------------------------------------ defence
  {
    id: 'defence-threats',
    track: 'defence',
    title: 'Seeing your opponent’s threats',
    level: 2,
    minutes: 12,
    prerequisites: ['mate-back-rank'],
    concept: 'defensive',
    summary: 'Asking “what does that move threaten?” every time, and finding the defence.',
    steps: [
      { kind: 'text', body: 'After every opponent move, imagine it is their turn again: what would they play? Checks, captures and mating ideas first. Then find a move that meets the threat — ideally one that also improves your position.' },
      { kind: 'quiz', fen: 'r5k1/5ppp/8/1N6/8/8/5PPP/6K1 w - - 0 1', question: 'It is White’s move. What is Black threatening?', options: ['Ra1# — a back-rank mate', 'Rxa2, winning a pawn', 'Nothing in particular'], answer: 0, explain: 'If Black were to move, Ra1+ would be mate: White’s king is boxed in by its own pawns and the knight cannot reach the first rank to block.', difficulty: 750, skill: 'defence' },
      { kind: 'exercise', fen: 'r5k1/5ppp/8/1N6/8/8/5PPP/6K1 w - - 0 1', prompt: 'White to move. Stop the threat.', answer: { noMateIn1: true }, hint: 'Your king needs an escape square — or the first rank needs a defender.', explain: 'Any luft move works (h3, g3, h4…), as does Kf1 or bringing the knight back to cover the first rank with Nc3. What matters is noticing the threat before it happens.', difficulty: 700, concept: 'defensive' },
      { kind: 'puzzles', themes: ['defensiveMove'], count: 5, body: 'Find the only defence.' }
    ]
  },
  // ------------------------------------------------------------------ opening principles
  {
    id: 'open-principles',
    track: 'openings',
    title: 'Opening principles',
    level: 2,
    minutes: 15,
    prerequisites: ['rules-special'],
    concept: 'opening_traps',
    summary: 'Centre, development, king safety — and why early queen raids fail.',
    steps: [
      { kind: 'text', body: 'Good openings follow a few principles: (1) fight for the centre with pawns and pieces; (2) develop knights and bishops quickly, toward the centre; (3) castle early to make the king safe and connect the rooks; (4) do not move the same piece twice without a reason; (5) do not bring the queen out early, where it can be chased with tempo.', simpler: 'Put pawns in the middle, bring out knights and bishops, castle, and keep the queen at home for now.' },
      { kind: 'quiz', setup: ['e4', 'e5', 'Nf3', 'Nc6'], question: 'White to move. Which move best follows opening principles?', options: ['Bc4', 'h4', 'Qe2', 'a3'], answer: 0, explain: 'Bc4 develops a piece toward the centre, aims at Black’s weak f7 square and prepares castling. h4 and a3 do nothing for development; Qe2 blocks the bishop.', difficulty: 700, skill: 'openings' },
      { kind: 'demo', setup: [], moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], captions: ['1.e4', '1…e5', '2.Bc4 — aiming at f7.', '2…Nc6', '3.Qh5 — an early queen attack on f7 and e5.', '3…Nf6?? attacks the queen but ignores the threat.', '4.Qxf7# — Scholar’s Mate.'], body: 'Scholar’s Mate: why you must always ask what your opponent threatens.' },
      { kind: 'quiz', setup: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'], question: 'Black to move. White threatens Qxf7#. Which move defends and gains time?', options: ['g6', 'Nf6', 'Bc5', 'a6'], answer: 0, explain: 'g6 blocks the queen’s line to f7 and attacks it, so Black will gain time with …Nf6 next. Nf6, Bc5 and a6 all allow Qxf7#.', difficulty: 800, skill: 'openings' },
      { kind: 'puzzles', themes: ['opening'], count: 3, body: 'Opening tactics from real games.' }
    ]
  },
  // ------------------------------------------------------------------ positional
  {
    id: 'pos-pieces',
    track: 'positional',
    title: 'Good and bad pieces',
    level: 3,
    minutes: 15,
    prerequisites: ['open-principles'],
    summary: 'Outposts, bad bishops, open files and improving your worst piece.',
    steps: [
      { kind: 'text', body: 'When there are no tactics, improve your pieces. Knights love outposts — squares in the enemy half that no enemy pawn can attack. Bishops are “bad” when their own pawns are fixed on their colour. Rooks belong on open files (no pawns) and half-open files. A good habit: find your worst piece and improve it.' },
      { kind: 'position', setup: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6'], body: 'French Defence, Advance Variation. Black’s light-squared bishop on c8 is hemmed in by Black’s own pawns on e6 and d5 — the classic “bad bishop”. Black often plans …Bd7 and …Bb5, or …b6 and …Ba6, to trade it.', squares: ['c8', 'd5', 'e6'] },
      { kind: 'quiz', question: 'A bishop is usually called “bad” when…', options: ['its own pawns are fixed on squares of its colour', 'it has been developed early', 'it is on the long diagonal'], answer: 0, explain: 'Own pawns on the bishop’s colour block it and make it passive.', difficulty: 900, skill: 'positional' },
      { kind: 'quiz', question: 'What is an outpost?', options: ['A square, usually in the enemy half, that no enemy pawn can attack', 'Any square in the centre', 'A square next to the enemy king'], answer: 0, explain: 'Because no pawn can chase it away, a piece on an outpost (especially a knight) is stable and strong.', difficulty: 1000, skill: 'positional' }
    ]
  },
  {
    id: 'pos-pawns',
    track: 'positional',
    title: 'Pawn structure',
    level: 3,
    minutes: 15,
    prerequisites: ['pos-pieces'],
    summary: 'Isolated, doubled, backward and passed pawns — and the plans they create.',
    steps: [
      { kind: 'text', body: 'Pawns cannot move backwards, so pawn structure shapes the whole game. An isolated pawn has no friendly pawns on the files beside it; doubled pawns stand on one file; a backward pawn is behind its neighbours and cannot safely advance; a passed pawn has no enemy pawns in front of it or on the files beside it.' },
      { kind: 'position', setup: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'c5', 'cxd5', 'exd5', 'Nf3', 'Nc6', 'g3', 'Nf6', 'Bg2', 'Be7', 'O-O', 'O-O', 'dxc5', 'Bxc5'], body: 'Tarrasch Defence: Black has an isolated queen’s pawn (IQP) on d5. In return Black has free piece play and the e4 square. White blockades d4 and aims pieces at d5; Black looks for activity and the …d4 break.', squares: ['d5', 'd4'] },
      { kind: 'quiz', setup: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'c5', 'cxd5', 'exd5', 'Nf3', 'Nc6', 'g3', 'Nf6', 'Bg2', 'Be7', 'O-O', 'O-O', 'dxc5', 'Bxc5'], question: 'Which black pawn is isolated?', options: ['d5', 'f7', 'b7'], answer: 0, explain: 'Black has no pawns on the c- or e-files, so the d5 pawn has no neighbours.', difficulty: 1000, skill: 'positional' },
      { kind: 'quiz', question: 'What is the usual plan against an isolated pawn?', options: ['Blockade the square in front of it and attack it with pieces', 'Advance your own pawns next to it', 'Exchange all the rooks immediately and ignore it'], answer: 0, explain: 'Blockade first (often with a knight), then pile up on the pawn; trading pieces usually helps the side playing against the isolated pawn.', difficulty: 1200, skill: 'positional' }
    ]
  },
  {
    id: 'strat-plans',
    track: 'positional',
    title: 'Making a plan',
    level: 4,
    minutes: 18,
    prerequisites: ['pos-pawns'],
    summary: 'How to choose a plan from the pawn structure, weaknesses and piece activity.',
    steps: [
      { kind: 'text', body: 'A plan comes from the position: (1) the pawn structure tells you where to play and which pawn breaks are possible; (2) find the weaknesses — loose pawns, holes, an exposed king; (3) compare piece activity and improve your worst piece; (4) prevent the opponent’s best idea (prophylaxis). Then choose a target and bring pieces toward it.' },
      { kind: 'position', setup: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'cxd5', 'exd5', 'Bg5', 'c6', 'e3', 'Be7', 'Bd3', 'Nbd7', 'Qc2', 'O-O', 'Nf3', 'Re8', 'O-O'], body: 'The Carlsbad structure (Queen’s Gambit, Exchange Variation). White’s classic plan is the minority attack: push b4–b5 to swap on c6 and leave Black with a weak c-pawn. Black’s counterplay usually comes on the kingside.', arrows: [{ from: 'b2', to: 'b4', tone: 'good' }, { from: 'b4', to: 'b5', tone: 'good' }] },
      { kind: 'quiz', question: 'In the Carlsbad structure above, what does White’s minority attack aim for?', options: ['A weak, backward or isolated black c-pawn', 'Checkmate on h7', 'Winning the d5 pawn immediately'], answer: 0, explain: 'After b5xc6 and …bxc6, Black’s c6 pawn becomes a long-term target on the half-open c-file.', difficulty: 1400, skill: 'strategy' }
    ]
  }
]

export const LESSON = Object.fromEntries(LESSONS.map((l) => [l.id, l])) as Record<string, Lesson>
