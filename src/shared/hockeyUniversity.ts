// HOCKEY KNOWLEDGE UNIVERSITY — structured courses (beginner → advanced) with short lessons, links to the
// tactical rink diagrams, knowledge checks with explanations, and pointers to the live tools that apply
// each lesson to real data. Rules are the NHL's unless a lesson says otherwise.

export interface Question {
  q: string
  options: string[]
  answer: number
  why: string
}
export interface Lesson {
  id: string
  title: string
  level: 1 | 2 | 3
  body: string[]
  tactic?: string
  tryIt?: string
  quiz: Question[]
}
export interface Course {
  id: string
  title: string
  level: 1 | 2 | 3
  about: string
  lessons: Lesson[]
}

export const LEVELS = { 1: 'Beginner', 2: 'Intermediate', 3: 'Advanced' } as const

export const COURSES: Course[] = [
  {
    id: 'rules',
    title: 'The rules of the game',
    level: 1,
    about: 'Offside, icing, penalties and how games are decided.',
    lessons: [
      {
        id: 'rules-offside',
        title: 'Offside',
        level: 1,
        body: [
          'An attacking player is offside when both of his skates are completely over the opponent’s blue line before the puck completely crosses it. The skates decide — not the stick or the body.',
          'A player with one skate still on or behind the line is onside. A player carrying the puck across the line himself cannot be offside.',
          'If the defending team has the puck, or the attackers could clear out, the linesman signals a delayed offside: play continues while the attacking players leave the zone (tag up). If they touch the puck first, play stops for a faceoff outside the zone.'
        ],
        quiz: [
          {
            q: 'What decides whether a player is offside?',
            options: ['Where his stick is', 'Where his skates are', 'Where his head is', 'Whether he touches the puck'],
            answer: 1,
            why: 'Both skates must be completely over the blue line before the puck crosses it.'
          },
          { q: 'The puck must ___ cross the blue line before attackers enter the zone.', options: ['partly', 'completely', 'never', 'only on a pass'], answer: 1, why: 'The puck has to fully cross the line first.' },
          {
            q: 'During a delayed offside, how do attackers avoid a whistle?',
            options: ['Shoot immediately', 'Leave the zone (tag up) before touching the puck', 'Ask the referee', 'Change lines'],
            answer: 1,
            why: 'Clearing the zone resets the play.'
          }
        ]
      },
      {
        id: 'rules-icing',
        title: 'Icing',
        level: 1,
        body: [
          'Icing is called when a team shoots the puck from its side of the centre red line across the opponent’s goal line and it is not touched (and is not a goal).',
          'The NHL uses hybrid icing: the linesman calls icing if a defender would win the race to the puck, judged when the players reach the faceoff dots, avoiding dangerous collisions at the boards.',
          'The team that iced the puck cannot change players, and the faceoff comes back into its defensive zone. A team playing shorthanded is allowed to ice the puck.'
        ],
        quiz: [
          {
            q: 'From where must the puck be shot for icing?',
            options: ['From the opponent’s half', 'From its own side of the centre red line', 'From anywhere', 'Only from the defensive zone'],
            answer: 1,
            why: 'Icing requires the shot to come from behind the centre red line.'
          },
          { q: 'Which team may ice the puck without penalty?', options: ['The team leading', 'A shorthanded team', 'The home team', 'Nobody'], answer: 1, why: 'Shorthanded teams may ice the puck.' },
          { q: 'After icing, the offending team…', options: ['Gets a penalty', 'Cannot change players', 'Gets possession', 'Loses a timeout'], answer: 1, why: 'It cannot change, and the faceoff is in its own zone.' }
        ]
      },
      {
        id: 'rules-penalties',
        title: 'Penalties and the power play',
        level: 1,
        body: [
          'A minor penalty is two minutes, a double minor four, a major five. The penalised team plays shorthanded while the player serves it.',
          'If the power-play team scores, a minor penalty ends at once (a double minor drops to its second half). Major penalties are served in full regardless of goals.',
          'On a delayed penalty the referee waits until the offending team touches the puck; the other team often pulls its goalie for an extra attacker in the meantime.'
        ],
        tactic: 'umbrella-pp',
        quiz: [
          { q: 'How long is a minor penalty?', options: ['1 minute', '2 minutes', '4 minutes', '5 minutes'], answer: 1, why: 'Minors are two minutes.' },
          { q: 'A power-play goal ends…', options: ['A major penalty', 'A minor penalty', 'Every penalty', 'Nothing'], answer: 1, why: 'Minors end on a power-play goal; majors are served in full.' },
          {
            q: 'Why does a team pull its goalie on a delayed penalty?',
            options: ['To rest him', 'For an extra attacker with little risk', 'It is required', 'To change lines faster'],
            answer: 1,
            why: 'Play stops as soon as the offending team touches the puck, so the risk is small.'
          }
        ]
      },
      {
        id: 'rules-overtime',
        title: 'Overtime, shootouts and standings points',
        level: 1,
        body: [
          'In the NHL regular season a tied game goes to a five-minute, three-on-three sudden-death overtime, then to a shootout if still tied.',
          'A win earns two points; an overtime or shootout loss earns one; a regulation loss earns none. That is why league-average points percentage sits above .500.',
          'In the playoffs there are no shootouts: full 20-minute, five-on-five sudden-death periods continue until someone scores.'
        ],
        tryIt: 'NHL Standings',
        quiz: [
          {
            q: 'Regular-season NHL overtime is played…',
            options: ['5 on 5 for 20 minutes', '3 on 3 for 5 minutes', '4 on 4 for 10 minutes', 'There is no overtime'],
            answer: 1,
            why: 'Five minutes of three-on-three, then a shootout.'
          },
          { q: 'Points for an overtime loss?', options: ['0', '1', '2', '3'], answer: 1, why: 'One point for an OT or shootout loss.' },
          { q: 'How are playoff ties decided?', options: ['Shootout', '20-minute 5-on-5 sudden-death periods', 'Coin toss', 'Replay'], answer: 1, why: 'No shootouts in the playoffs.' }
        ]
      }
    ]
  },
  {
    id: 'tactics',
    title: 'Tactical systems',
    level: 2,
    about: 'How teams pressure, defend, break out and use special teams.',
    lessons: [
      {
        id: 'tactics-forecheck',
        title: 'Forechecks: 1-2-2 and 2-1-2',
        level: 2,
        body: [
          'A forecheck is how a team pressures the opponent in the opponent’s own zone to win the puck back.',
          'The 2-1-2 sends two forwards in deep to pressure the puck carrier and his first option, with the third forward high in the slot: aggressive, it creates turnovers but can be beaten by a quick pass up the boards.',
          'The 1-2-2 sends one forward to steer the carrier to a side while two forwards hold the walls and the defence stays back: more conservative, it gives up territory but rarely odd-man rushes.'
        ],
        tactic: '2-1-2',
        quiz: [
          { q: 'Which forecheck is more aggressive?', options: ['1-2-2', '2-1-2', 'Both equally', 'Neither'], answer: 1, why: 'The 2-1-2 commits two forwards deep.' },
          { q: 'The main risk of an aggressive forecheck?', options: ['Icing', 'Odd-man rushes the other way if beaten', 'Offside', 'Penalties'], answer: 1, why: 'More players up ice means fewer back.' },
          {
            q: 'In a 1-2-2 the first forward’s job is to…',
            options: ['Steer the carrier to one side', 'Hit the goalie', 'Stay at the blue line', 'Change'],
            answer: 0,
            why: 'He angles the carrier into the two forwards on the wall.'
          }
        ]
      },
      {
        id: 'tactics-neutral',
        title: 'Neutral-zone play: the 1-3-1',
        level: 2,
        body: [
          'A neutral-zone system decides how a team defends the middle of the ice when the opponent is breaking out.',
          'The 1-3-1 places one forward forward, three players across the neutral zone and one back: it clogs passing lanes and pushes opponents to dump the puck in rather than carry it.',
          'It trades scoring chances for control: it suits a team protecting a lead or facing a faster opponent.'
        ],
        tactic: '1-3-1-nz',
        quiz: [
          {
            q: 'What does a 1-3-1 trap mainly try to force?',
            options: ['Shots from the point', 'Dump-ins instead of carried entries', 'Penalties', 'Icing'],
            answer: 1,
            why: 'Clogged lanes make carrying the puck in hard.'
          },
          { q: 'How many players line across the neutral zone in a 1-3-1?', options: ['1', '2', '3', '5'], answer: 2, why: 'One, three across, one back.' },
          { q: 'When is a trap most useful?', options: ['Chasing a goal', 'Protecting a lead', 'On the power play', 'Never'], answer: 1, why: 'It limits chances at the cost of offence.' }
        ]
      },
      {
        id: 'tactics-coverage',
        title: 'Defensive coverage: man-to-man and zone',
        level: 2,
        body: [
          'In man-to-man coverage each defender follows an assigned opponent anywhere in the zone; it is tight but can be pulled apart by quick movement and switches.',
          'In zone coverage each defender protects an area and picks up whoever enters it; it keeps structure in front of the net but can leave shooters open in the seams.',
          'Most teams play a hybrid: zone principles near the net, man principles on the puck carrier.'
        ],
        tactic: 'box-dz',
        quiz: [
          { q: 'In zone coverage a defender is responsible for…', options: ['One opponent everywhere', 'An area of the ice', 'Only the goalie', 'The puck only'], answer: 1, why: 'Zone defenders own areas.' },
          {
            q: 'A weakness of man-to-man?',
            options: ['It cannot be learned', 'Movement and switches can pull it apart', 'It is illegal', 'It needs six skaters'],
            answer: 1,
            why: 'Picks and crossings create mismatches.'
          },
          { q: 'What do most teams actually play?', options: ['Pure man', 'Pure zone', 'A hybrid', 'None'], answer: 2, why: 'Hybrids combine both.' }
        ]
      },
      {
        id: 'tactics-transition',
        title: 'Breakouts and zone entries',
        level: 2,
        body: [
          'Breakouts move the puck out of the defensive zone: the up (to the winger on the wall), the reverse (behind the net to the other side) and the wheel (a defender skating it out around the net).',
          'Zone entries move it into the attacking zone. Public tracking research (e.g. Tulsky and colleagues) found that carrying the puck in produces more shots on average than dumping it in, though dump-ins are safer against an aggressive defence.',
          'A team’s transition game links the two: winning the puck, breaking out cleanly and entering with control.'
        ],
        tactic: 'controlled-entry',
        quiz: [
          { q: 'A “reverse” breakout sends the puck…', options: ['Up the middle', 'Behind the net to the other side', 'Off the glass', 'Back to the goalie'], answer: 1, why: 'It changes sides behind the net.' },
          { q: 'On average, which entry produces more shots?', options: ['Dump-in', 'Controlled carry-in', 'They are equal', 'Icing'], answer: 1, why: 'Entry tracking research found carried entries yield more shots.' },
          {
            q: 'Why might a team still dump the puck in?',
            options: ['It is required', 'It is safer against an aggressive defence', 'It scores more', 'Rules forbid carrying'],
            answer: 1,
            why: 'Less risk of a turnover at the line.'
          }
        ]
      },
      {
        id: 'tactics-special',
        title: 'Special teams: power play and penalty kill',
        level: 2,
        body: [
          'The umbrella (1-3-1) power play spreads one player at the point, three across the middle and one at the net, creating shooting lanes and one-timers from the flanks.',
          'The overload stacks players on one side to outnumber the defenders there.',
          'Penalty kills play a box (two up, two down) to protect the slot or a diamond to pressure the point; both aim to keep shots to the outside.'
        ],
        tactic: 'box-pk',
        quiz: [
          { q: 'How many players are across the middle in an umbrella power play?', options: ['1', '2', '3', '4'], answer: 2, why: '1-3-1: three across the middle.' },
          { q: 'A box penalty kill mainly protects…', options: ['The points', 'The slot', 'The bench', 'The corners'], answer: 1, why: 'The box collapses around the slot.' },
          { q: 'An overload power play tries to…', options: ['Outnumber defenders on one side', 'Stay at the blue line', 'Dump the puck in', 'Change often'], answer: 0, why: 'It stacks one side.' }
        ]
      }
    ]
  },
  {
    id: 'analytics',
    title: 'Advanced statistics',
    level: 2,
    about: 'What shot-based metrics measure — and what they cannot.',
    lessons: [
      {
        id: 'analytics-possession',
        title: 'Corsi, Fenwick and expected goals',
        level: 2,
        body: [
          'Corsi counts all shot attempts (goals, saves, misses, blocks); Corsi For % is a team’s share of attempts while a player is on the ice. Fenwick does the same without blocked attempts.',
          'Expected goals (xG) weight each unblocked attempt by how often similar shots — by distance, angle, type, rebound or rush — have become goals. xGF% is a player’s on-ice share of expected goals.',
          'These measures correlate with future results better than goals alone because they rest on many more events, but they are team-dependent and do not prove a player caused them.'
        ],
        tryIt: 'Analytics',
        quiz: [
          { q: 'Corsi counts…', options: ['Only goals', 'All shot attempts', 'Only shots on goal', 'Hits'], answer: 1, why: 'Every attempt: goals, saves, misses and blocks.' },
          { q: 'Fenwick differs from Corsi by excluding…', options: ['Goals', 'Blocked attempts', 'Missed shots', 'Power plays'], answer: 1, why: 'Fenwick counts unblocked attempts only.' },
          { q: 'A high on-ice xGF% proves the player caused it.', options: ['True', 'False'], answer: 1, why: 'On-ice numbers also reflect teammates, opponents and deployment.' }
        ]
      },
      {
        id: 'analytics-luck',
        title: 'PDO, shooting percentage and regression',
        level: 2,
        body: [
          'PDO adds a team’s (or a player’s on-ice) shooting percentage and save percentage. Across a league it averages about 100 by construction.',
          'Extreme PDO over a short stretch tends to move back toward 100: some of it is skill, much of it is variance. A player scoring far above his expected goals usually cools off, though elite shooters can sustain some of it.',
          'Regression flags are tendencies across many players, not predictions for one.'
        ],
        tryIt: 'Analytics → regression',
        quiz: [
          { q: 'PDO is…', options: ['Shooting % + save %', 'Goals − assists', 'Shots per 60', 'Points per game'], answer: 0, why: 'On-ice shooting percentage plus save percentage.' },
          { q: 'A team with a PDO of 104 after 15 games most likely…', options: ['Keeps it all season', 'Drifts back toward 100', 'Drops to 80', 'Is unchanged'], answer: 1, why: 'Extreme PDO tends to regress.' },
          {
            q: 'Can elite shooters sustain finishing above expected?',
            options: ['Never', 'To some extent', 'Always', 'Only on the power play'],
            answer: 1,
            why: 'Some finishing skill is real; most extreme runs regress.'
          }
        ]
      },
      {
        id: 'analytics-rates',
        title: 'Rates, samples and what is not computed',
        level: 2,
        body: [
          'Per-60 rates (e.g. points per 60 minutes) compare players with different ice time; totals reward minutes as much as skill.',
          'Samples matter: a few hundred minutes or a dozen games can mislead. JARVIS shows minutes and games beside every rate.',
          'Goals and Wins Above Replacement (GAR/WAR) combine many components; the best-known models are proprietary. JARVIS computes its own transparent approximation (xGAR) from MoneyPuck data and labels it as such — without the teammate and competition adjustments of the published models.'
        ],
        quiz: [
          {
            q: 'Why use per-60 rates?',
            options: ['They are bigger', 'To compare players with different ice time', 'They include penalties', 'Required by the NHL'],
            answer: 1,
            why: 'Rates remove the effect of minutes.'
          },
          {
            q: 'What does JARVIS show for GAR/WAR?', options: ['The proprietary models’ numbers', 'Its own transparent approximation (xGAR), labelled as such', 'Nothing', 'Only goals'], answer: 1, why: 'xGAR is built from MoneyPuck data with every component shown; it is not the proprietary models.' },
          { q: 'A player with 1.5 points per 60 over 80 minutes is reliably elite.', options: ['True', 'False'], answer: 1, why: '80 minutes is a tiny sample.' }
        ]
      }
    ]
  },
  {
    id: 'scouting',
    title: 'Scouting and player development',
    level: 2,
    about: 'Reading production in context: league, age, comparables and what statistics miss.',
    lessons: [
      {
        id: 'scouting-leagues',
        title: 'League quality and translation',
        level: 2,
        body: [
          'A point in the OHL is not a point in the SHL. League-equivalency factors (NHLe) estimate how much of a league’s scoring rate tends to carry over to the NHL; they come from players who moved between leagues and vary by study.',
          'JARVIS also measures translation directly from players in its database who jumped from a league to the NHL, showing the middle half of their outcomes — and noting that only players who made the jump are counted.',
          'Translation describes typical results, not a particular player’s future: role and ice time change everything.'
        ],
        tryIt: 'Analytics → league translation',
        quiz: [
          {
            q: 'NHLe factors are derived from…',
            options: ['Scouts’ opinions', 'Players who moved between leagues', 'Team budgets', 'Arena size'],
            answer: 1,
            why: 'They compare the same players’ scoring across leagues.'
          },
          {
            q: 'Why can empirical translation overstate outcomes?',
            options: ['It counts only players who made the jump', 'It uses goals only', 'It ignores the NHL', 'It is random'],
            answer: 0,
            why: 'Players not ready for the NHL never appear in the sample.'
          },
          { q: 'Equal points per game in the OHL and the KHL means equal ability.', options: ['True', 'False'], answer: 1, why: 'The KHL is a much stronger league.' }
        ]
      },
      {
        id: 'scouting-age',
        title: 'Age, comparables and survivorship',
        level: 2,
        body: [
          'The same production at a younger age projects better: a 17-year-old scoring like 19-year-olds is ahead of the curve.',
          'Historical comparables find players who had a similar season at a similar age in the same league, and show what they became. In a database of NHL-connected players, those outcomes are biased upward.',
          'Statistics cannot see skating, hockey sense or compete level; that is why JARVIS’s scouts report “insufficient evidence” rather than guessing.'
        ],
        quiz: [
          { q: 'Same production, younger player — usually…', options: ['A better projection', 'A worse projection', 'No difference', 'Ineligible'], answer: 0, why: 'Younger players have more development ahead.' },
          {
            q: 'Why are comparables in JARVIS biased upward?',
            options: ['They are random', 'The database holds NHL-connected players', 'They use goals only', 'They exclude Europe'],
            answer: 1,
            why: 'Players who never got near the NHL are under-represented.'
          },
          { q: 'Can statistics measure skating?', options: ['Yes, directly', 'Not from box scores', 'Only for goalies', 'Only in the NHL'], answer: 1, why: 'It needs viewing or tracking data.' }
        ]
      }
    ]
  },
  {
    id: 'draft',
    title: 'The NHL Draft',
    level: 1,
    about: 'Eligibility, rounds and what a pick is worth.',
    lessons: [
      {
        id: 'draft-basics',
        title: 'Eligibility and the rounds',
        level: 1,
        body: [
          'A player is first eligible for the NHL Draft in the year he turns 18 by September 15; JARVIS applies that calendar rule (re-entry exceptions are not modelled).',
          'The draft has seven rounds. Non-playoff teams take part in a lottery for the top picks; the remaining order follows the standings.',
          'Most players drafted are 18 and need years of development: judge a draft class only after several seasons.'
        ],
        tryIt: 'Draft Centre',
        quiz: [
          { q: 'How many rounds does the NHL Draft have?', options: ['3', '5', '7', '9'], answer: 2, why: 'Seven rounds.' },
          { q: 'The age cutoff date for draft eligibility is…', options: ['January 1', 'June 30', 'September 15', 'December 31'], answer: 2, why: '18 by September 15 of the draft year.' },
          { q: 'When can a draft class fairly be judged?', options: ['On draft day', 'After one season', 'After several seasons', 'Never'], answer: 2, why: 'Development takes years.' }
        ]
      },
      {
        id: 'draft-value',
        title: 'What a pick is worth',
        level: 2,
        body: [
          'The value of a pick slot can be measured: how often players taken there reached 82 or 200 NHL games. Value falls steeply through the first round and flattens after it.',
          'Base rates are about slots, not players: a late pick can become a star and a top-five pick can fail to establish himself.',
          'Trades of picks are judged with these base rates in JARVIS’s trade simulator and franchise planner.'
        ],
        tryIt: 'Draft Centre → draft history',
        quiz: [
          { q: 'Where does pick value fall fastest?', options: ['First round', 'Fourth round', 'Seventh round', 'Evenly'], answer: 0, why: 'The top of the draft carries most of the value.' },
          {
            q: 'A base rate tells you…',
            options: ['Exactly how a player will do', 'How players from that slot have typically done', 'Nothing', 'The player’s salary'],
            answer: 1,
            why: 'It describes the slot, not the individual.'
          },
          { q: 'Can a seventh-round pick become a star?', options: ['Never', 'Rarely, but yes', 'Always', 'Only goalies'], answer: 1, why: 'Rare, which is exactly what the base rate says.' }
        ]
      }
    ]
  },
  {
    id: 'goaltending',
    title: 'Goaltending',
    level: 2,
    about: 'Beyond save percentage.',
    lessons: [
      {
        id: 'goalies-gsax',
        title: 'Save percentage and goals saved above expected',
        level: 2,
        body: [
          'Save percentage treats every shot the same. Goals saved above expected (GSAx) compares goals allowed with the expected goals of the shots faced, crediting goalies who face harder shots.',
          'Splitting saves by danger (low, medium, high) shows where a goalie earns his numbers; rebound control compares rebounds allowed with expected rebounds.',
          'Goalie numbers are noisy over short samples: a few hundred shots can swing save percentage a lot.'
        ],
        tryIt: 'Goaltending',
        quiz: [
          {
            q: 'GSAx credits a goalie for…',
            options: ['Facing harder shots and stopping them', 'Playing more games', 'Scoring', 'Penalty minutes'],
            answer: 0,
            why: 'It compares goals allowed with the expected goals of shots faced.'
          },
          { q: 'Why is save percentage limited?', options: ['It counts goals twice', 'It treats every shot as equally difficult', 'It ignores saves', 'It is not official'], answer: 1, why: 'Shot quality varies.' },
          { q: 'A goalie’s save percentage after 10 games is…', options: ['Very reliable', 'Noisy', 'Meaningless', 'Final'], answer: 1, why: 'Short samples swing widely.' }
        ]
      }
    ]
  },
  {
    id: 'frontoffice',
    title: 'Front-office management',
    level: 3,
    about: 'The salary cap, contracts, and building a team over years.',
    lessons: [
      {
        id: 'fo-cap',
        title: 'The salary cap and contracts',
        level: 3,
        body: [
          'The NHL has a hard salary cap: a team’s total cap hits must stay under the upper limit. A contract’s cap hit is its average annual value across its years.',
          'Young players sign entry-level contracts first; restricted free agents can receive offer sheets that their team may match, while unrestricted free agents can sign anywhere.',
          'JARVIS has no licensed contract feed: its cap sheet uses only contracts you enter with a source, and says so when contracts are missing.'
        ],
        tryIt: 'Front Office → cap sheet',
        quiz: [
          { q: 'A contract’s cap hit is…', options: ['Its first-year salary', 'Its average annual value', 'Its signing bonus', 'Its final-year salary'], answer: 1, why: 'Cap hit = average annual value.' },
          { q: 'The NHL’s cap is…', options: ['Soft (can be exceeded with tax)', 'Hard', 'Optional', 'Per player only'], answer: 1, why: 'Teams must stay under the upper limit.' },
          { q: 'Without contract data, can cap space be computed?', options: ['Yes, estimated', 'No — it would be a guess', 'Only for stars', 'Always'], answer: 1, why: 'JARVIS refuses to guess salaries.' }
        ]
      },
      {
        id: 'fo-timeline',
        title: 'Building over time: aging and the pipeline',
        level: 3,
        body: [
          'Scoring tends to rise into the mid-20s and decline later; JARVIS measures the aging curve from careers in its database and notes the survivor bias that flattens the decline.',
          'A franchise timeline combines who is aging, which prospects may arrive, and what the team’s picks are worth.',
          'Every franchise simulation is hypothetical: contracts, injuries and trades change real plans.'
        ],
        tryIt: 'Front Office → franchise planner',
        quiz: [
          {
            q: 'Why does survivor bias flatten the decline in an aging curve?',
            options: ['Only players still good enough keep playing', 'Older players score more', 'It counts goalies', 'It does not'],
            answer: 0,
            why: 'Declining players leave the sample.'
          },
          { q: 'A franchise simulation is…', options: ['A forecast', 'Hypothetical', 'Official', 'Guaranteed'], answer: 1, why: 'It is labelled as a hypothetical plan.' },
          {
            q: 'Which three ingredients does the franchise timeline combine?',
            options: ['Aging, pipeline, picks', 'Arena, coach, colours', 'Ticket sales, TV, travel', 'None'],
            answer: 0,
            why: 'Aging roster, incoming prospects and pick values.'
          }
        ]
      }
    ]
  }
]

export const ALL_LESSONS: Lesson[] = COURSES.flatMap((c) => c.lessons)
