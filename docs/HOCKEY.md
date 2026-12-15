# Hockey Intelligence — status record

The permanent record of what the Hockey Intelligence division does, what is partial, what is unavailable
and why. Updated with each phase. Code lives in `src/main/hockey/`, `src/shared/hockey*.ts` and
`src/renderer/src/hockey/`; tests in `tests/unit/hockey*.test.ts` and `tests/e2e/hockey.spec.ts`.

## Data providers (evaluated)

| Provider | Access | Used for | Status |
|---|---|---|---|
| NHL (api-web.nhle.com, api.nhle.com, search.d3.nhle.com) | Public, key-free, undocumented; cached, rate-limited, personal use | Standings, rosters, careers in every league, awards, draft rankings/picks/class outcomes, schedule, play-by-play, boxscores, all-time leaders | Working |
| MoneyPuck | Season CSVs, non-commercial with credit | Skater/team/goalie advanced stats, 5v5 line combinations | Working |
| Liiga (liiga.fi) | Public, key-free, undocumented | Standings, clubs, players (U20 flag, xG, TOI), schedule/results | Working |
| Wikidata / Wikimedia Commons | CC0 data; Commons files under their own licences | League/club identity, arenas, logos with licence | Working (rate-limited politely; club membership can include former members — labelled) |
| ESPN, Sportsnet, The Hockey News, CBS Sports | Published RSS feeds | News network | Working (headlines and summaries only) |
| HockeyTech (AHL, ECHL, OHL, WHL, QMJHL, USHL, BCHL) | Needs a key issued by each league | League stats | Connector built, **unverified** — no key available; keys found in league websites were deliberately not used |
| Elite Prospects | Paid API | Global league stats | Not connected (needs a licence/key) |
| PuckPedia | Licence | Contracts | Not connected; contracts are entered by the user with a source |
| Natural Stat Trick, Hockey-Reference | No API; terms restrict scraping | — | Cited through web research only |
| IIHF | Site behind a bot checkpoint | — | Not accessed (not bypassed) |
| KHL, SHL, DEL, Swiss, Czech, other European feeds | No open feed found / credentials required | — | Identity from Wikidata; careers from NHL records |

## Complete (real data, tested)

League registry (49 competitions, editable at run time); identity links across leagues; player directory and
Profile 2.0; branding/image cache with licensed logos and labelled fallbacks; watchlists with evidence-backed
alerts; AI scouting department (6 scouts + lead, citation-checked, append-only); prediction tracker (player and
team, immutable, Brier and calibration); goaltending (GSAx, danger-zone save %, rebound control, workload);
Player DNA and style similarity; historical comparables with outcomes; empirical league translation; regression
flags; line chemistry and team lines; shot maps and shot quality from play-by-play; aging curve; draft-class
outcomes and pick value; all-time leaders; hidden-gem discovery with autopilot investigations and a separate
suggested watchlist; data-quality checks; news network with rumour labels and roster verification; injury
reports (as reported); daily briefing (also feeds the JARVIS morning briefing); teammates, teammate chains,
club alumni; world map and country explorer; game preparation and post-game analysis; AI coaching staff;
debate room; franchise planner (hypothetical); cap sheet (user-entered contracts only); JARVIS xGAR/xWAR (transparent approximation); head coaches, coaching changes and official
scratch lists from the NHL game centre; Hockey University
(7 courses, quizzes, progress, learning path); personal progress; video upload/processing (see partial);
knowledge-graph integration; chat tools.

## Partial

- Video: on-device people detection and tracking (Apple Vision), camera-pan compensation, movement metrics,
  annotated keyframes/clips, reports. No rink calibration (frame units), identities can switch.
- Player DNA for players without NHL tracking data uses box-score fingerprints only.
- Comparables and translation draw on NHL-connected players, so outcomes are biased upward (stated in the UI).
- Draft history accumulates gradually (a few classes per research run, back to 2000).
- Franchise planner assumes teams hold their own picks (pick trades are not in any connected source).

## Unavailable (no source or model)

Puck detection/tracking, shot/pass/coverage detection from video; assistant coaches; official injury lists
(the official scratch list is shown, without reasons); contracts and salary-cap data (without PuckPedia or user
entry); the proprietary GAR/WAR models (JARVIS shows its own labelled xGAR instead); expansion-draft and
free-agency simulators (need contract and UFA data); full rosters and stats for leagues without a feed.

## Credentials

AI provider (scouting, debate, coaching staff, footage review); Tavily key (cited research and history);
optional HockeyTech keys per league; optional Elite Prospects / PuckPedia licences.

## Tests (at 3.0)

Unit: hockey, hockey2 (31), hockey3 (17), tool routing. E2E: three hockey flows against local fixtures
(no real service contacted). Live smoke runs against the real sources are done by hand before merging.
