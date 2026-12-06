// Opening courses: main lines with the reason behind each move, typical plans, common traps and
// common mistakes. Every line is replayed by the test suite. The named-openings database used by the
// explorer (3,800+ ECO-classified lines) is the Lichess chess-openings dataset (CC0), bundled in
// data/openings.json.

export interface OpeningCourse {
  id: string
  name: string
  eco: string
  /** The side this course is mainly for. */
  side: 'w' | 'b'
  level: number
  moves: string[]
  /** Why each move is played, keyed by ply index (0 = White's first move). */
  why: Record<number, string>
  plans: { w: string[]; b: string[] }
  traps: { name: string; moves: string[]; explain: string }[]
  mistakes: { moves: string[]; explain: string }[]
  summary: string
}

export const OPENINGS: OpeningCourse[] = [
  {
    id: 'italian',
    name: 'Italian Game (Giuoco Piano)',
    eco: 'C50',
    side: 'w',
    level: 1,
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'Re1', 'a6'],
    why: {
      0: 'Occupies the centre and opens lines for the queen and the light-squared bishop.',
      1: 'Black claims an equal share of the centre.',
      2: 'Develops with a threat: the e5 pawn is attacked.',
      3: 'Defends e5 while developing.',
      4: 'The bishop eyes f7, the weakest point in Black’s camp (only the king defends it).',
      5: 'Black mirrors, aiming at f2.',
      6: 'Prepares d4 to build a big centre, and gives the bishop a retreat square on c2 later.',
      7: 'Develops and attacks e4.',
      8: 'The calm “Giuoco Pianissimo”: protects e4 and keeps a solid centre.',
      9: 'Solid: supports e5 and opens the c8 bishop.',
      10: 'King safety first.',
      11: 'Black castles too.',
      12: 'The rook supports e4 and prepares Nbd2–f1–g3 manoeuvres.',
      13: 'Keeps the c5 bishop safe from b4 and Na4 ideas.'
    },
    plans: { w: ['Slow build-up with Nbd2–f1–g3, then d3–d4 or a kingside attack.', 'b4 and a4 to gain queenside space.'], b: ['…Be6 to challenge the c4 bishop, …h6 to stop Bg5.', 'Counterplay with …d5 when well prepared.'] },
    traps: [{ name: 'Blackburne Shilling Gambit trap', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4', 'Nxe5', 'Qg5', 'Nxf7', 'Qxg2', 'Rf1', 'Qxe4+', 'Be2', 'Nf3#'], explain: '3…Nd4 looks like it hangs e5, but 4.Nxe5? Qg5! exploits g2 and the pinned pieces. White should simply castle or play Nxd4.' }],
    mistakes: [{ moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'Ng5'], explain: 'Moving the knight twice to attack f7 alone is premature: Black simply defends with …Nh6 or …Qf6 and White has lost time.' }],
    summary: 'A classical, principled opening: quick development, the bishop on f7, and a slow fight for d4.'
  },
  {
    id: 'ruy-lopez',
    name: 'Ruy Lopez (Spanish Game)',
    eco: 'C84',
    side: 'w',
    level: 3,
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3'],
    why: {
      4: 'Pressures the knight that defends e5 — indirect pressure on Black’s centre.',
      5: 'The Morphy Defence: asks the bishop its intentions.',
      6: 'Keeps the pin-like pressure; taking on c6 is also possible (Exchange Variation).',
      7: 'Develops with counter-attack on e4.',
      8: 'Castles: e4 is indirectly defended because …Nxe4 runs into Re1 ideas.',
      9: 'Prepares castling.',
      10: 'Defends e4 for real, so Bxc6 followed by Nxe5 becomes a threat.',
      11: 'Gains space and removes the pressure on c6.',
      12: 'The bishop retreats to its best diagonal, still aiming at f7.',
      13: 'Supports e5 solidly.',
      14: 'Prepares d4 and gives the bishop a retreat.',
      15: 'Black completes development.',
      16: 'Stops …Bg4 pinning the knight before White plays d4.'
    },
    plans: { w: ['Play d4 with c3 support; reroute the b1 knight via d2–f1–g3.', 'Queenside pressure with a4 against the b5 pawn.'], b: ['…Na5 and …c5 to gain queenside space.', '…Bb7 and …Re8, then …exd4 and counter-attack on e4.'] },
    traps: [{ name: 'Noah’s Ark trap', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'd4', 'b5', 'Bb3', 'Nxd4', 'Nxd4', 'exd4', 'Qxd4', 'c5', 'Qd5', 'Be6', 'Qc6+', 'Bd7', 'Qd5', 'c4'], explain: 'After 8.Qxd4? the bishop on b3 is trapped by …c5 and …c4 — an ark of pawns.' }],
    mistakes: [{ moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'Nxe5'], explain: 'In the Exchange Variation e5 is not really hanging: after Nxe5 Black plays …Qd4, forking the knight and e4, and regains the pawn.' }],
    summary: 'The most classical 1.e4 e5 opening: long-term pressure on Black’s centre.'
  },
  {
    id: 'sicilian-najdorf',
    name: 'Sicilian Defence, Najdorf',
    eco: 'B90',
    side: 'b',
    level: 4,
    moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
    why: {
      1: 'Fights for d4 from the side: an unbalanced fight instead of a symmetrical one.',
      3: 'Prepares …Nf6 without allowing e5, and controls e5.',
      4: 'White opens the centre to use the development lead.',
      5: 'Trades a wing pawn for a centre pawn — Black gets the half-open c-file and two centre pawns.',
      7: 'Develops with tempo on e4.',
      8: 'Defends e4.',
      9: 'The Najdorf: controls b5 (no Nb5 or Bb5+), prepares …e5 or …b5 queenside expansion.'
    },
    plans: { w: ['English Attack: Be3, f3, Qd2, g4 and a pawn storm after opposite-side castling.', 'Bg5 lines with f4 and a direct attack.'], b: ['…e5 to gain central space, then …Be6, …Be7 and …d5 when possible.', 'Queenside expansion with …b5 and …Bb7; pressure down the c-file.'] },
    traps: [],
    mistakes: [{ moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5', 'Ndb5', 'a6', 'Nxd6+'], explain: 'Playing …e5 before …a6 lets the knight jump to b5 and take on d6 with check. That is why the Najdorf starts with 5…a6.' }],
    summary: 'The sharpest reply to 1.e4: imbalanced, rich in plans for both sides.'
  },
  {
    id: 'french-advance',
    name: 'French Defence, Advance Variation',
    eco: 'C02',
    side: 'b',
    level: 2,
    moves: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6', 'a3', 'c4'],
    why: {
      1: 'Prepares …d5 with solid support.',
      3: 'Challenges the centre immediately.',
      4: 'White gains space and cramps Black’s kingside.',
      5: 'The thematic strike at the base of White’s pawn chain.',
      6: 'Supports d4.',
      7: 'Adds pressure on d4.',
      9: 'Attacks d4 again and eyes b2.',
      10: 'Prepares b4 to gain queenside space.',
      11: 'Closes the queenside and fixes b3 as a weakness; Black will play …Bd7, …Na5 and …Ne7–f5.'
    },
    plans: { w: ['Hold d4 and attack on the kingside with the space advantage.', 'Use the e5 pawn to cramp Black; Bd3 and Qe2.'], b: ['Pressure d4 with …Qb6, …Nc6, …Ne7–f5.', 'Break with …f6 to undermine e5; improve the bad c8 bishop via …Bd7–b5.'] },
    traps: [],
    mistakes: [{ moves: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6', 'Bd3', 'cxd4', 'cxd4', 'Nxd4', 'Nxd4', 'Qxd4'], explain: 'This is the Milner-Barry gambit territory: grabbing d4 can be fine, but Black must know the lines — White gets fast development for the pawn.' }],
    summary: 'A solid, strategic defence: Black accepts less space to attack White’s pawn chain.'
  },
  {
    id: 'caro-kann',
    name: 'Caro-Kann Defence, Classical',
    eco: 'B18',
    side: 'b',
    level: 2,
    moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6', 'Nf3', 'Nd7'],
    why: {
      1: 'Prepares …d5 without blocking the c8 bishop (unlike the French).',
      3: 'Strikes the centre.',
      5: 'Gives up the centre to develop the bishop outside the pawn chain.',
      7: 'Develops the “problem” bishop with tempo on the knight.',
      8: 'Chases the bishop.',
      9: 'Keeps the bishop on the good diagonal.',
      10: 'Threatens h5, trapping the bishop.',
      11: 'Gives the bishop a retreat on h7.',
      13: 'Prevents Ne5 and prepares …Ngf6.'
    },
    plans: { w: ['Space with h4–h5, queenside castling and a kingside attack.', 'Use the extra central space with Bd3, Qe2.'], b: ['Solid development: …e6, …Ngf6, …Be7, …c5 break.', 'Trade pieces toward a sound endgame structure.'] },
    traps: [{ name: 'Smothered mate on d6', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7', 'Qe2', 'Ngf6', 'Nd6#'], explain: 'With the queen on e2 the e7 pawn is pinned, so Nd6 is mate. Black must play …Ndf6 first.' }],
    mistakes: [],
    summary: 'A solid defence with a sound pawn structure and the light-squared bishop developed outside the chain.'
  },
  {
    id: 'qgd',
    name: 'Queen’s Gambit Declined',
    eco: 'D53',
    side: 'w',
    level: 2,
    moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'Nbd7'],
    why: {
      0: 'Occupies the centre; the d-pawn is already defended by the queen.',
      2: 'The gambit: invites …dxc4 to deflect Black from the centre.',
      3: 'Declines and keeps a strong point on d5.',
      4: 'More pressure on d5.',
      6: 'Pins the f6 knight, increasing pressure on d5.',
      7: 'Breaks the pin.',
      8: 'Opens the f1 bishop.',
      10: 'Develops.',
      11: 'Prepares …c5 or …c6 and …dxc4 freeing ideas.'
    },
    plans: { w: ['Minority attack (b4–b5) after an exchange on d5.', 'Central expansion with e4 if Black is passive.'], b: ['Freeing breaks …c5 or …e5.', 'Trade pieces with …Ne4 or …h6 and …Nd5 (Lasker Defence).'] },
    traps: [{ name: 'Elephant trap', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'cxd5', 'exd5', 'Nxd5', 'Nxd5', 'Bxd8', 'Bb4+', 'Qd2', 'Bxd2+', 'Kxd2', 'Kxd8'], explain: 'The d5 pawn looks loose, but the pin is not real: …Nxd5 and …Bb4+ win a piece for Black.' }],
    mistakes: [],
    summary: 'The classical 1.d4 opening: steady pressure on d5 and a choice of strategic plans.'
  },
  {
    id: 'slav',
    name: 'Slav Defence',
    eco: 'D15',
    side: 'b',
    level: 3,
    moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4', 'a4', 'Bf5'],
    why: {
      3: 'Supports d5 while keeping the c8 bishop’s diagonal open.',
      7: 'Takes the pawn, intending …b5 to keep it.',
      8: 'Stops …b5.',
      9: 'Develops the bishop outside the pawn chain before …e6.'
    },
    plans: { w: ['Regain c4 with e3 and Bxc4, or e4 to build a centre.'], b: ['…e6, …Bb4, …Nbd7 — solid development, …c5 or …e5 breaks.'] },
    traps: [],
    mistakes: [],
    summary: 'Like the QGD but with the bishop free — very solid.'
  },
  {
    id: 'kings-indian',
    name: 'King’s Indian Defence',
    eco: 'E92',
    side: 'b',
    level: 4,
    moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5'],
    why: {
      1: 'Controls e4 and d5 without committing the pawns.',
      3: 'Prepares the fianchetto.',
      5: 'The bishop on the long diagonal will pressure d4 and the centre.',
      7: 'Restrains e5.',
      9: 'King safety; Black lets White build a centre to attack it later.',
      11: 'The main counter-strike against d4.'
    },
    plans: { w: ['After d5, queenside expansion with b4, c5 and play on the c-file.'], b: ['After d5, …Ne8, …f5 and a kingside pawn storm (…f4, …g5).'] },
    traps: [],
    mistakes: [],
    summary: 'A fighting hypermodern defence: concede the centre, then strike it.'
  },
  {
    id: 'london',
    name: 'London System',
    eco: 'D02',
    side: 'w',
    level: 1,
    moves: ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'e6', 'Nf3', 'c5', 'c3', 'Nc6', 'Nbd2', 'Bd6', 'Bg3', 'O-O', 'Bd3'],
    why: {
      2: 'Develops the dark-squared bishop before e3 locks it in.',
      4: 'Solid support for d4; opens the f1 bishop.',
      6: 'Develops and controls e5.',
      8: 'The pyramid: c3, d4, e3 — very hard to break.',
      10: 'Supports e4 and Ne5 ideas.',
      12: 'Keeps the bishop rather than allowing it to be traded on equal terms.',
      14: 'Aims at h7; White can follow up with Ne5, Qf3 or Qe2 and e4.'
    },
    plans: { w: ['Ne5 with f4 (“Stonewall”-like attack).', 'e4 break when ready; Qe2 and O-O.'], b: ['…c5 and …Qb6 to hit b2; …Nh5 to trade the bishop.'] },
    traps: [],
    mistakes: [{ moves: ['d4', 'd5', 'Bf4', 'c5', 'e3', 'Nc6', 'c3', 'Qb6', 'Qb3', 'c4'], explain: 'Answering …Qb6 with Qb3 can let Black gain space with …c4 and attack the queen — Qc2 or Qb3 must be timed carefully.' }],
    summary: 'A low-theory system: the same setup against almost anything.'
  },
  {
    id: 'scandinavian',
    name: 'Scandinavian Defence',
    eco: 'B01',
    side: 'b',
    level: 1,
    moves: ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'Nf6', 'Nf3', 'c6', 'Bc4', 'Bf5'],
    why: {
      1: 'Challenges e4 at once.',
      3: 'Recaptures — breaking a principle (early queen) for a clear plan.',
      5: 'The queen stays active and pins the c3 knight against the king after Bb4 ideas.',
      7: 'Develops.',
      9: 'Gives the queen a retreat and supports …b5 tricks.',
      11: 'The bishop develops outside before …e6.'
    },
    plans: { w: ['Fast development with tempo on the queen; Bd2 and Nd5 tricks.'], b: ['…e6, …Nbd7, …Bb4 and a solid Caro-Kann-like structure.'] },
    traps: [],
    mistakes: [],
    summary: 'Simple and direct: trade the e-pawn at once and develop around it.'
  },
  {
    id: 'english',
    name: 'English Opening, Reversed Sicilian',
    eco: 'A20',
    side: 'w',
    level: 3,
    moves: ['c4', 'e5', 'Nc3', 'Nf6', 'g3', 'd5', 'cxd5', 'Nxd5', 'Bg2', 'Nb6'],
    why: {
      0: 'Controls d5 from the side.',
      4: 'The fianchetto bishop will dominate the long diagonal.',
      6: 'Trades a wing pawn for Black’s centre pawn — a Sicilian with an extra tempo for White.',
      8: 'Hits the d5 knight and b7.',
      9: 'Retreats out of the bishop’s line.'
    },
    plans: { w: ['Queenside play: Rb1, b4–b5, pressure on the long diagonal.'], b: ['Central space with …Nc6, …Be7, …O-O, …f5.'] },
    traps: [],
    mistakes: [],
    summary: 'A flexible flank opening, often a Sicilian with colours reversed.'
  }
]

export const OPENING = Object.fromEntries(OPENINGS.map((o) => [o.id, o])) as Record<string, OpeningCourse>
