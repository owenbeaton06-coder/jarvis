// Endgame Academy: courses with explanation, position, demonstration, an interactive exercise
// (usually played out against the engine from the lesson position) and progress tracking. Positions
// and demonstrations are checked by the test suite; "play" goals are judged by the actual result on
// the board (mate, promotion, or holding the draw for the required number of moves).
import type { Lesson } from './curriculum'

export const ENDGAMES: Lesson[] = [
  {
    id: 'eg-basic-mates',
    track: 'endgames',
    title: 'Basic checkmates: queen and rook',
    level: 2,
    minutes: 20,
    prerequisites: ['mate-patterns'],
    concept: 'checkmate',
    summary: 'Mating with king and queen, and with king and rook, against a lone king.',
    steps: [
      { kind: 'text', body: 'With king and queen: use the queen to shrink the box around the enemy king (a knight’s move away works well), then bring your king up and mate on the edge. Beware stalemate — always leave the king a move until you mate. With king and rook: the rook cuts the king off, your king takes the opposition, and the rook checks the king back toward the edge, one rank at a time.' },
      { kind: 'demo', fen: '6k1/8/6K1/8/8/8/8/Q7 w - - 0 1', moves: ['Qa8#'], captions: ['With the kings in opposition, a check on the edge is mate.'], body: 'The finished picture you are aiming for.' },
      { kind: 'play', fen: '8/8/8/4k3/8/8/8/4K2Q w - - 0 1', side: 'w', goal: 'mate', maxMoves: 25, body: 'Mate with king and queen within 25 moves.' },
      { kind: 'play', fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1', side: 'w', goal: 'mate', maxMoves: 35, body: 'Mate with king and rook within 35 moves.' }
    ]
  },
  {
    id: 'eg-opposition',
    track: 'endgames',
    title: 'King and pawn: opposition and key squares',
    level: 3,
    minutes: 20,
    prerequisites: ['rules-special'],
    concept: 'pawn_endgame',
    summary: 'The opposition, key squares, and the king in front of its pawn.',
    steps: [
      { kind: 'text', body: 'Kings stand in opposition when they face each other with one square between them; the side NOT to move “has the opposition”. In king-and-pawn endings the attacking king wants to reach a key square: for a pawn on its 2nd–4th rank, the three squares two ranks in front of it; for a pawn further up, the squares one and two ranks in front. Rule of thumb: a king on the sixth rank directly in front of its (non-rook) pawn wins no matter who is to move.', simpler: 'Get your king in front of your pawn, and when the kings face each other, try to make your opponent move first.' },
      { kind: 'demo', fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', moves: ['Kd6', 'Kd8', 'e6', 'Ke8', 'e7', 'Kf7', 'Kd7'], captions: ['The king steps aside, keeping control of the pawn’s path.', 'Black takes the opposition…', '…but the pawn advances with check-free tempo.', 'Black returns in front of the pawn.', 'The pawn reaches the 7th rank, supported.', 'The king must step away.', 'Kd7 controls e8: the pawn promotes next.'], body: 'King on the 6th in front of the pawn: a win.' },
      { kind: 'play', fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', side: 'w', goal: 'promote', maxMoves: 15, body: 'Promote the pawn (and keep it) within 15 moves.' },
      { kind: 'quiz', fen: '7k/8/8/8/p7/8/8/5K2 w - - 0 1', question: 'White to move. Can the king catch the a-pawn? (Use the rule of the square.)', options: ['No — the king is outside the pawn’s square', 'Yes'], answer: 0, explain: 'Draw the square from the pawn to its promotion rank: a4–d4–d1–a1. The king on f1, even after moving to e2, stays outside it, so the pawn promotes.', difficulty: 1000, skill: 'endgames' },
      { kind: 'quiz', fen: '7k/8/8/8/p7/8/8/3K4 w - - 0 1', question: 'Now the king is on d1. Can it catch the pawn?', options: ['No', 'Yes — it is inside the square'], answer: 1, explain: 'd1 is inside the square a4–d4–d1–a1: Kc2, Kb2 (or Kb1) and the pawn falls.', difficulty: 900, skill: 'endgames' }
    ]
  },
  {
    id: 'eg-passed-pawns',
    track: 'endgames',
    title: 'Passed pawns and breakthroughs',
    level: 3,
    minutes: 15,
    prerequisites: ['eg-opposition'],
    concept: 'promotion',
    summary: 'Creating passed pawns, the pawn breakthrough, and outside passers.',
    steps: [
      { kind: 'text', body: 'A passed pawn is a long-term asset that must be pushed (or, if it is the opponent’s, blockaded). An outside passed pawn — far from the other pawns — decoys the enemy king while your king eats the rest. When pawns face each other, a sacrificial breakthrough can force a passer.' },
      { kind: 'demo', fen: '6k1/ppp5/8/PPP5/8/8/8/6K1 w - - 0 1', moves: ['b6', 'axb6', 'c6', 'bxc6', 'a6', 'Kf7', 'a7', 'Ke7', 'a8=Q'], captions: ['b6! — the breakthrough begins.', 'If …cxb6, then a6! wins the same way.', 'c6! — second sacrifice.', 'bxc6', 'a6 — nothing can stop the a-pawn now.', 'The black king is too far away.', 'a7', 'Ke7', 'a8=Q — the breakthrough has made a queen.'], body: 'The classic three-against-three breakthrough.' },
      { kind: 'play', fen: '6k1/ppp5/8/PPP5/8/8/8/6K1 w - - 0 1', side: 'w', goal: 'promote', maxMoves: 8, body: 'Your turn: break through and promote within 8 moves.' }
    ]
  },
  {
    id: 'eg-rook-basics',
    track: 'endgames',
    title: 'Rook endings: Lucena and Philidor',
    level: 4,
    minutes: 25,
    prerequisites: ['eg-opposition', 'eg-basic-mates'],
    concept: 'rook_endgame',
    summary: 'The two positions every player must know: winning with the bridge, defending with the third-rank rook.',
    steps: [
      { kind: 'text', body: 'Lucena (winning): your king is in front of your pawn on the 7th, the enemy king is cut off. Build a bridge: check the king away, put your rook on the 4th rank, and use it to block the side checks. Philidor (defending): with the defending king in front of the pawn, keep your rook on your third rank (the 6th from White’s side) to stop the enemy king advancing; when the pawn steps up to that rank, swing the rook to the back and check from behind.' },
      { kind: 'demo', fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1', moves: ['Rd1+', 'Ke7', 'Rd4', 'Ra1', 'Kc7', 'Rc1+', 'Kb6', 'Rb1+', 'Kc6', 'Rc1+', 'Kb5', 'Rb1+', 'Rb4'], captions: ['Check the black king further away.', 'Ke7', 'Rd4! — building the bridge.', 'Black waits.', 'The king comes out.', 'Side checks begin.', 'Kb6', 'Rb1+', 'Kc6', 'Rc1+', 'Kb5', 'Rb1+', 'Rb4 — the bridge blocks the checks; the pawn promotes.'], body: 'The Lucena position.' },
      { kind: 'play', fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1', side: 'w', goal: 'promote', maxMoves: 20, body: 'Win the Lucena: promote within 20 moves.' },
      { kind: 'play', fen: '4k3/8/r7/3PK3/8/8/8/7R b - - 0 1', side: 'b', goal: 'draw', maxMoves: 30, body: 'Philidor defence (you are Black): hold the draw for 30 moves.' }
    ]
  },
  {
    id: 'eg-minor-pieces',
    track: 'endgames',
    title: 'Minor pieces: the wrong bishop and fortress draws',
    level: 4,
    minutes: 15,
    prerequisites: ['eg-opposition'],
    concept: 'minor_endgame',
    summary: 'When an extra piece is not enough, and how bishops and knights behave in endings.',
    steps: [
      { kind: 'text', body: 'A bishop and a rook pawn cannot win if the bishop does not control the promotion square and the defending king reaches it — the “wrong bishop”. Bishops prefer open positions with pawns on both wings; knights prefer closed positions and outposts. Keep your pawns on the opposite colour to your bishop.' },
      { kind: 'quiz', fen: 'k7/8/1K6/P7/8/8/8/2B5 w - - 0 1', question: 'White has an extra bishop and pawn. Can White win?', options: ['No — the dark-squared bishop cannot control the light a8 corner, so it is a draw', 'Yes, easily'], answer: 0, explain: 'The black king cannot be driven out of a8; pushing the pawn only leads to stalemate. It is a theoretical draw.', difficulty: 1300, skill: 'endgames' }
    ]
  },
  {
    id: 'eg-conversion',
    track: 'endgames',
    title: 'Converting an advantage',
    level: 3,
    minutes: 15,
    prerequisites: ['eg-basic-mates'],
    summary: 'Turning extra material into a win: trade pieces, not pawns; use the king.',
    steps: [
      { kind: 'text', body: 'When you are ahead in material: trade pieces (not pawns), activate your king, create a passed pawn and do not rush. Every exchange makes the extra material count for more. Watch for stalemate tricks and for the opponent’s last counterplay.' },
      { kind: 'play', fen: '8/5k2/8/8/8/8/4P3/4K2R w K - 0 1', side: 'w', goal: 'win', maxMoves: 40, body: 'Convert: mate or promote within 40 moves.' }
    ]
  }
]
