// Tool routing: send the model only the tool groups a request needs. Every request used to carry all
// ~50 tool definitions (~5,400 tokens), which on Groq's free tier exhausts the tokens-per-minute
// budget within one or two turns and leaves JARVIS waiting out rate limits. Memory tools are always
// included; the model can ask for any other group mid-turn with the load_tools meta-tool, so no
// capability is lost when the guess is wrong.
import type { OperatingMode } from '@shared/types'
import type { ToolSpec } from './provider'

export const TOOL_GROUPS = ['memory', 'productivity', 'calendar', 'email', 'information', 'system', 'desktop', 'files', 'browser', 'vision', 'accessibility', 'visual', 'finance', 'notion', 'canva', 'archive', 'studio', 'documents', 'performance', 'chess', 'science', 'design', 'web', 'looks', 'engineering', 'strategy', 'evolution', 'video', 'knowledge', 'workforce', 'hockey', 'sonic', 'comms', 'contacts'] as const
export type ToolGroup = (typeof TOOL_GROUPS)[number]

export const GROUP_INFO: Record<ToolGroup, string> = {
  memory: 'remember, recall, update or forget things about the user',
  productivity: 'tasks, to-dos, notes and projects',
  calendar: 'calendar events, schedule, conflicts and reminders',
  email: 'Gmail: inbox, search, threads, priority mail, drafts and sending',
  information: 'web search, reading web pages, news headlines, weather and the daily briefing',
  system: 'Mac settings and status: Wi-Fi, Bluetooth, sound devices and volume, displays, light/dark mode, Focus, battery, storage, CPU, running apps, quitting apps, privacy permissions, System Settings pages',
  finance: 'the user’s money: net worth, balances, spending, budgets, subscriptions, affordability, savings forecasts, recording ledger entries; TICKR stock market intelligence: stock quotes, company fundamentals, earnings, explainable BUY WATCH / HOLD / SELL REVIEW assessments, portfolio performance and risk, company news, recording trades the user made',
  visual: 'interactive visual explanations: 3D models, simulations, graphs, timelines, flowcharts, tables, globes; camera, components, parameters, lessons',
  accessibility: 'operate other apps’ interfaces through macOS Accessibility: read buttons/labels/fields, press controls, type into fields, choose menu items',
  desktop: 'open apps and websites, dev environment, media controls, scripts and shell commands',
  files: 'find, read, create, move and trash files',
  vision: 'the Mac camera: open it, look at what it shows, close it',
  notion: 'the user’s Notion workspace: search, read pages and databases, create pages and database entries, append to pages',
  archive: 'ARCHIVE CENTRE, the user’s media library: find, show, describe and organise their photos, videos, screenshots and screen recordings; collections; save media; remember media',
  canva: 'Canva: list/search the user’s designs, create presentations, docs, whiteboards or custom-size designs',
  performance: 'PERFORMANCE INTELLIGENCE: goals (long/short-term), milestones, goal tasks, progress, habits, time tracking, today’s priorities, whether the user is on track, the AI performance coach, weekly/monthly reports, proposed goal changes, completion forecasts, deadline probability, workload vs capacity, what-if simulations, estimate accuracy',
  documents: 'DOCUMENT CENTRE: organize authorized folders (with judgment when delegated), move/rename files exactly as instructed, find files, duplicates, old versions, clutter suggestions, undo, organization preferences',
  studio: 'VIDEO CREATION CENTRE: start video productions, draft concept/script/storyboard/audio plans, check project state and jobs, generate footage (paid, with approval), render, open the studio, remember creative preferences',
  chess: 'CHESS ACADEMY (Learning Mode): chess lessons, puzzles, the user’s chess skill profile and weaknesses, analysing chess positions with the user’s Stockfish, explaining moves and openings, saved chess games and analyses, opening repertoire, daily chess training',
  science: 'SCIENTIFIC INTELLIGENCE / Planet Discovery: the autonomous astronomy research engine, exoplanet candidates found in NASA TESS data, their evidence and status, the indexed astronomy literature (arXiv, NASA reports), NASA Exoplanet Archive catalogues, starting/pausing research, investigating a star by TIC number',
  engineering: 'SOFTWARE ENGINEERING INTELLIGENCE: connected repositories and their knowledge graph (architecture, dependencies, impact of changes, unfinished work), engineering tasks (develop in an isolated branch, run tests in a sandbox, code review, debugging), task status, discarding or merging JARVIS branches, the autonomy audit trail',
  strategy: 'STRATEGIC INTELLIGENCE: opportunities JARVIS discovered (technology, business, science, software, your JARVIS, market) with evidence and reports; discovery scans; approve/reject/research/convert to a project',
  evolution: 'SELF-IMPROVEMENT INTELLIGENCE: how JARVIS measures and improves itself (capabilities, proposals, approvals, experiments) and the user\'s own development (skills, assessments, plans, insights)',
  video: 'VIDEO WATCHING: watch a video (URL or file) — transcript, frames, on-screen text — and remember it; answer questions about watched videos; install the video downloader',
  knowledge: 'KNOWLEDGE GRAPH: what JARVIS knows across every branch and how it connects — search with relationships and trust levels, explain one thing with its sources and history, discoveries (hidden links, patterns, contradictions, gaps), link or correct knowledge, open the Knowledge Universe, export to Notion',
  comms: 'COMMUNICATIONS (VOICE): read iMessage/SMS conversations in the Messages app, send an iMessage (always asks first), place an AI phone call with Bland that pursues a goal and reports a transcript (always asks first), check or stop a call, start a call from the user’s iPhone',
  sonic: 'SONIC INTELLIGENCE: analysing sounds and audio files (pitch, frequency, spectrum, tempo, key, loudness), composing original music from a sound, a melody, MIDI or a description, editing/mixing/mastering compositions, sound-design experiments (FFT, filters, synthesis), exporting audio/MIDI/stems, finding past compositions and sounds, ElevenLabs sound/music generation',
  contacts: 'CONTACTS INTELLIGENCE (the user’s personal CRM): look up people they know, their details, notes and interaction history, upcoming birthdays and important dates, follow-up suggestions, add a contact, log a meeting/call/message with someone',
  hockey: 'HOCKEY INTELLIGENCE: global leagues (NHL, junior, college, KHL, European leagues, IIHF tournaments), NHL and league players, teams, standings, rosters, prospects and watchlists, AI scouting reports and the prediction record, hockey video analysis, the NHL draft and mock drafts, player comparisons (era-adjusted), advanced stats (Corsi, Fenwick, xG, PDO, points/60), trade evaluation, tactics and systems, hockey history, the user’s own hockey games and development',
  workforce: 'AGENT WORKFORCE: run several tasks at the same time (parallel_tasks), give multi-part objectives to JARVIS’s departments and specialist agents as a mission (planned, run in parallel, verified, synthesised), check missions and agents, pause/resume/cancel/retry missions, set up background missions on a schedule or event, open Mission Control; the Intelligence Centre: long-term objectives with milestones, comparing options for a decision, what needs the user, daily and weekly operations reports',
  looks: 'LOOKSMAXXING INTELLIGENCE (personal presentation and care): hairstyle suggestions and barber instructions, face-shape estimate for styling, skincare/haircare/grooming/wellness routines with reminders, ingredient analysis of products, wardrobe and outfit ideas, saved hairstyles and personal-care preferences, progress reports',
  web: 'WEB INTELLIGENCE: JARVIS’s own live browser the user watches and can take over — carry out web objectives (open sites, navigate, click, type, find and highlight where a page discusses something, play Chess.com computer practice games, multi-source research with citations), website monitoring for changes, browser sessions, saving web results',
  design: 'TOOLS / 3D Design Studio: create editable 3D designs of rooms, homes, buildings, gardens and pools from a description; read and change the open design (furniture, materials, rooms, lighting, outdoor features); measurements and rough cost estimates',
  browser: 'operate Safari: open pages, read and act on the current page (click, type, select, scroll), tabs, downloads, screenshots'
}

const RULES: [ToolGroup, RegExp][] = [
  ['hockey', /\b(hockey|nhl|ahl|ohl|whl|qmjhl|ushl|khl|iihf|liiga|shl|allsvenskan|ncaa hockey|world juniors|scouting (?:report|department|evaluation)|prospect watchlist|hockey watchlist|hockey (?:video|footage|news|briefing|history)|hidden gems?|underrated (?:prospects?|players?|in the)|breakout (?:prospects?|candidates?)|similar (?:playing )?styles?|franchise (?:rebuild|builder|plan)|rebuild plan|goals saved above expected|gsax|(?:x)?gar\b|(?:x)?war\b(?= |$)|wins above replacement|goals above replacement|head coach|scratch(?:ed|es)?|draft (?:history|steals?|busts?)|all-time (?:leaders?|scor\w+|goals?|points?)|game prep|opponent scouting|stanley cup|(?:hockey|nhl|top|best) prospects?|prospect (?:rankings?|pool)|draft (?:class|rankings?|picks?|eligible|lottery)|mock draft|central scouting|corsi|fenwick|xgf%?|pdo|power ?play|penalty kill|forecheck|neutral zone|zone (?:exit|entry|entries)|breakout pass|[12]-[123]-[12] (?:forecheck|trap|system)|goalie|goaltender|defen[cs]em[ae]n|hat trick|maple leafs|leafs|oilers|canadiens|habs|bruins|penguins|blackhawks|red wings|canucks|sabres|blue jackets|golden knights|kraken|(?:winnipeg jets|ottawa senators|colorado avalanche|tampa bay lightning|florida panthers|carolina hurricanes|new york (?:islanders|rangers)|new jersey devils|philadelphia flyers|washington capitals|nashville predators|minnesota wild|dallas stars|st\.? louis blues|anaheim ducks|san jose sharks|los angeles kings|la kings|utah mammoth|calgary flames)|mcdavid|crosby|ovechkin|auston matthews|makar|mackinnon|draisaitl|gretzky|lemieux|bobby orr)\b/i],
  ['engineering', /\b(claude(?: code)? (?:usage|limits?|tokens?)|(?:my )?(?:5|five)[- ]hour (?:usage|limit)|weekly (?:usage|limit)|how much .{0,30}(?:claude|limit|usage)|historical usage|which day did i use)\b/i],
  ['contacts', /\b(contacts?|address book|crm|birthdays?|bday|anniversar\w*|follow[- ]?ups?|reach out|catch up with|keep in touch|haven'?t (?:talked|spoken)|who (?:is|was|do i know)|do i know|met (?:with|up with)|had (?:a )?(?:call|coffee|lunch|dinner|meeting) with|log (?:a |an )?(?:call|meeting|interaction)|(?:his|her|their) (?:number|email|phone|birthday)|phone number for|email (?:address )?for|my (?:friends?|clients?|investors?|coach(?:es)?|coworkers?|colleagues?|cousins?|aunt|uncle|grandma|grandpa|sister|brother|mom|dad))\b/i],
  ['comms', /\b(i-?messages?|imsg|text (?:him|her|them|my|mom|dad|back)|send (?:a )?(?:text|message)|texts?|messages app|my messages|unread messages|who (?:texted|messaged)|reply to (?:his|her|their|the) (?:text|message)|(?:phone |make a |place a |give .{1,30} a )?call(?:s|ing)?\b(?! of duty)|ring (?:him|her|them)|phone (?:him|her|them|the|my)|dial|bland|voicemail|book (?:me )?(?:a|an) (?:appointment|table|reservation) by phone)\b/i],
  ['sonic', /\b(sonic intelligence|sound lab(?:oratory)?|composition studio|multitrack|piano roll|(?:compose|write|make|create|generate|produce|score)\b(?:\s+[\w'-]+){0,4}?\s+(?:music|song|piece|track|melody|tune|score|soundtrack|symphony|composition|beat|riff|chord progression)s?|compositions?|melod(?:y|ies)|harmon(?:y|ies|ise|ize)|chord progressions?|counterpoint|voice leading|orchestrat\w*|soundtrack|film score|bpm|in [a-g](?:#|b|♯|♭)? (?:major|minor|dorian|lydian|phrygian|mixolydian)|midi|waveform|spectrogram|frequency spectrum|fundamental frequency|fft|fourier|synthesi[sz]er|wavetable|granular synthesis|fm synthesis|sound design|sound effects?|beeps?|(?:this|my|that|the) (?:sound|recording|sample|audio)|audio (?:file|analysis|clip)|\w+\.(?:wav|mp3|flac|ogg|aiff?|m4a|mid|midi)|stems|mixdown|mastering|(?:in|to|of) the mix|re-?render|(?:louder|quieter|softer) in|lufs|loudness|reverb|equali[sz]\w*|music theory|arpeggio|elevenlabs (?:music|sound))\b/i],
  ['workforce', /\b(agent workforce|workforce|mission control|missions?|(?:your|the|my) agents|departments?|department directors?|specialist agents?|have (?:the |your )?agents|assign (?:it|this) to|delegate (?:it|this)|background mission|research (?:team|department)|intelligence cent(?:re|er)|long[- ]term (?:objectives?|goals?)|objectives?|(?:daily|weekly) operations? reports?|(?:help me|let'?s) decide|compare (?:my|the|these) options|what needs (?:me|my (?:attention|approval))|(?:at the same time|in parallel|side by side|simultaneously)|(?:do|run|start|handle) (?:all (?:of )?)?(?:these|the following)(?: \w+)? ?(?:tasks?|things|objectives)?)\b/i],
  ['knowledge', /\b(knowledge (?:graph|universe|base)|what do (?:you|i) know about|everything (?:you know )?(?:about|on)|how (?:is|are|does|do) .{1,60} (?:relate|connected|connect)|connections? (?:between|to)|related to|relationships?|linked to|patterns? in|recurring|contradict\w*|discoveries|what have you (?:noticed|discovered)|export .{0,40}notion)\b/i],
  ['video', /(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|loom\.com|instagram\.com\/reel|\.(?:mp4|mov|m4v|webm|mkv)\b|\b(?:videos?|watch (?:this|that|it)|clip|youtube|vlog|tutorial video|video downloader|yt-dlp)\b)/i],
  ['evolution', /\b(self[- ]?improv\w*|improve yourself|your (?:own )?(?:weakness|weaknesses|capabilit\w*|performance)|evolution cent(?:re|er)|improvement proposals?|how are you improving|my skills?|skill (?:level|assessment)|assess my|development plan|personal development|learning plan|what should i (?:learn|practi[cs]e))\b/i],
  ['productivity', /\b(overnight|in the background|background job|jobs?|every (?:day|morning|evening|week|monday|tuesday|wednesday|thursday|friday)|recurring|while i(?:'m| am) (?:asleep|away|out)|tonight|tomorrow morning|task|tasks|to-?do|todo|note|notes|project|projects|deadline|due|checklist|backlog|priorit)/i],
  ['calendar', /\b(calendar|calender|calander|calandar|calendars|unsubscribe|subscription|subscribed|practice|appointments?|lesson|recurring|occurrences?|cancel my|schedule|scheduled|meeting|meetings|event|events|appointment|agenda|busy|free (?:time|slot)|remind(?:er|ers)?|tomorrow|today|tonight|this week|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|conflict|book (?:a|me)|reschedule)/i],
  ['email', /\b(e-?mail|emails|mail|inbox|gmail|unread|reply|replies|draft|drafts|send (?:a|an|the)? ?(?:message|note) to|thread|newsletter|from (?:my )?(?:boss|manager))\b/i],
  ['information', /\b(search|look up|lookup|google|news|headline|headlines|weather|forecast|temperature|research|latest|current|today'?s|price of|stock|who is|who was|what is|what's happening|find out|brief|briefing|morning|article|website|link|url|http)/i],
  ['system', /\b(cpu|ram|memory usage|battery|disk|storage|system|running apps|apps are running|volume|mute|unmute|louder|quieter|wifi|wi-fi|network|internet|uptime|slow|bluetooth|airpods|headphones|speakers?|microphone|mic|sound|audio|display|displays|monitor|screen|brightness|dark mode|light mode|appearance|focus|do not disturb|dnd|notifications?|permissions?|privacy|settings|preferences|quit|close)\b/i],
  ['finance', /\b(stocks?|shares?|ticker|tickr|etfs?|trading at|market cap|p\/e|earnings|dividends?|tsx|nasdaq|nyse|holdings?|my investments|bought \d|sold \d|buy watch|sell review|money|cash|spend|spent|spending|budget|budgets|afford|net worth|savings?|save (?:up|for|each|every|per)|invest\w*|portfolio|subscriptions?|expenses?|income|salary|bank|balances?|debt|loan|mortgage|credit card|financ\w*|how much (?:do i have|did i|should i save)|tfsa|rrsp|fhsa|transactions?|bills?)\b/i],
  ['visual', /\b(visuali[sz]e|visual|3d|model|simulat\w*|graph|plot|diagram|timeline|flowchart|animate|animation|teach me|lesson|explain how|how do(?:es)? .{0,40}work|black holes?|neutron stars?|solar system|orbits?|planets?|quadratic|parabola|projectile)\b/i],
  ['accessibility', /\b(click|press|button|menu|menu bar|toggle|checkbox|text field|type (?:in|into)|fill in|interface|accessibility|in (?:the )?(?:app|window)|system settings)\b/i],
  ['desktop', /\b(open|launch|start|quit|close|app|application|play|pause|skip|music|spotify|song|cursor|vs ?code|xcode|terminal|shell|command|run|script|install|dev environment|browser|safari|chrome)\b/i],
  ['vision', /\b(my screen|the screen|on screen|this window|this code|this email|this spreadsheet|this document|look at|camera|webcam|vision|look at|see this|you see|showing you|holding|in front of me|what am i|read this|this document|this diagram|this label|where is the|what changed)\b/i],
  ['browser', /\b(safari|browser|tab|tabs|web ?page|this page|the page|this site|website|webpage|click|fill (?:in|out)|form|log ?in to|sign ?in to|dashboard|download|navigate)\b/i],
  ['notion', /\b(notion|wiki|workspace page|my (?:notes|docs) in notion|business plan|database entry)\b/i],
  ['archive', /\b(photos?|pictures?|pics|images?|videos?|clips?|screen ?shots?|screen recordings?|recordings?|archive|media|gallery|albums?|collections?|uploaded|footage|selfies?)\b/i],
  ['performance', /\b(goals?|milestones?|on track|focus on today|what should i (?:focus|work) on|holding me back|at risk|habits?|streaks?|consisten(?:t|cy)|time (?:i(?:'ve| have) )?(?:spent|invested)|how much time|timer|track(?:ing)? (?:my )?time|progress|achievements?|productiv\w*|spreading myself|priorit(?:y|ies|i[sz]e)|weekly report|monthly report|performance|deadlines?|forecast\w*|predict\w*|when will i (?:finish|be done|complete)|finish (?:on time|by)|what if i|what happens if i|workload|overload\w*|hours a week|per week (?:do )?i need|estimat\w* accuracy|how accurate (?:are )?my estimates)\b/i],
  ['documents', /\b(organi[sz]e|tidy|clean (?:up|out)|declutter|sort (?:out|through)|file (?:these|this|them|my)|rename|duplicates?|clutter|messy|downloads?|desktop|document centre|my (?:files|documents|folders)|move (?:the|my|these|this|all)\b|old versions?|empty folders?|undo (?:that|the|my) (?:organi\w*|moves?|clean ?up))\b/i],
  ['studio', /\b(?:make|create|produce|edit|film|shoot|generate|render|export|cut|direct)\b(?:\s+[\w'-]+){0,5}?\s+(?:video|film|movie|trailer|reel|tiktok|youtube video|documentary|promo|commercial|ad|clip|music video|short film|final cut|rough cut|cut)s?\b|\b(?:video (?:project|production|editor|creation|studio)|storyboard|screenplay|voice ?over|b-roll|rough cut|final cut|shot list|reels|tiktoks)\b/i],
  ['canva', /\b(canva|presentation|slides?|slide deck|deck|poster|flyer|whiteboard|design (?:a|an|me)|make (?:a|an) (?:design|graphic|banner|thumbnail|logo))\b/i],
  ['chess', /\b(chess|stockfish|checkmate|stalemate|castl\w*|en passant|openings?|sicilian|ruy lopez|italian game|french defen[cs]e|caro[- ]kann|queen'?s gambit|king'?s indian|london system|scandinavian|endgames?|puzzles?|tactics?|forks?|pins?|skewers?|zwischenzug|fen|pgn|rook|bishop|knight|pawn structure|elo)\b/i],
  ['science', /\b(planets?|exoplanets?|planet candidates?|candidates?|nasa|tess|kepler|transit\w*|light ?curves?|telescope|astronom\w*|habitable|earth[- ]like|stars?|tic \d+|toi[- ]?\d+|scientific intelligence|planet discovery|research engine|arxiv|papers?|publications?)\b/i],
  ['engineering', /\b(repo(?:sitory)?|codebase|source code|refactor|bug|stack trace|traceback|exception|failing tests?|unit tests?|run (?:the )?tests|code review|review (?:my|the) (?:code|changes|diff)|pull request|merge|branch|commit|implement|feature|endpoint|component|depend(?:s|encies|ency) on|what could break|architecture|typescript|javascript|python|debug|software engineering|what did you (?:do|change))\b/i],
  ['strategy', /\b(opportunit(?:y|ies)|discover(?:y|ies|ed)?|what (?:should|could) (?:i|we) build|startup ideas?|business ideas?|market gaps?|underserved|emerging tech\w*|trends?|strategic intelligence|worth building)\b/i],
  ['looks', /\b(looksmax\w*|haircut|hair ?style|hairstyle|barber|fade|taper|face shape|skin ?care|skincare|moisturi[sz]er|sunscreen|spf|cleanser|serum|retinol|niacinamide|ingredients?|acne|grooming|beard|eyebrows?|fragrance|cologne|perfume|outfit|wardrobe|what (should|do) i wear|clothes|clothing|fashion|style me|glasses frames|eyewear|personal care|hygiene|floss|nail care)\b/i],
  ['web', /\b(chess\.com|wikipedia|github|website|web ?site|web ?page|open (?:the )?(?:site|page)|go to [a-z0-9-]+\.[a-z]{2,}|[a-z0-9-]+\.(?:com|org|net|io|gov|edu)\b|monitor (?:this|the|a|that) (?:page|site|website|url|documentation)|watch (?:this|the) (?:page|site)|for (?:changes|updates)|take control|let me (?:take|have) control|(?:five|three|\d+) (?:reliable )?(?:sources|websites|sites)|research (?:the|on|about)|browse|navigate|in the browser|live browser|web intelligence|purchase|buy (?:a|an|the|it)|compare (?:these )?products)\b/i],
  ['design', /\b(3d|design (?:a|an|me|my)|floor ?plan|interior|furniture|sofa|couch|bedroom|bathroom|kitchen|living room|house|mansion|apartment|backyard|swimming pool|garden|flooring|wallpaper|lighting warmer|open[- ]concept|walkthrough|architecture|render)\b/i],
  ['files', /\b(file|files|folder|folders|document|documents|docs|pdf|docx|downloads|desktop folder|finder|read (?:the|this|my)|spreadsheet|trash|move|rename|second brain|library|everything (?:about|on|related)|related to|knowledge)\b/i]
]

/** The user means the page/tab they already have open in their own browser. */
const USER_PAGE = /\b(safari|my (?:browser|tabs?)|this (?:page|tab|site|website|webpage)|the page i'?m on|current (?:page|tab)|open tabs?|front ?most (?:page|tab))\b/i

/** Website monitoring is a Web Intelligence feature, even for "this page". */
const MONITOR = /\b(monitor|watch|track)\b.{0,40}\b(changes?|updates?|price|prices|drops?)\b/i

/** Groups for this request: always memory, plus what the text, mode and recent tool use suggest. */
/** Handing the Agent Workforce a mission: the agents do the work, so the turn itself only needs the workforce tools. */
const MISSION = /\b(agent workforce|workforce mission|mission control|(?:start|give|launch|create|run|set up)\b.{0,40}\b(?:mission|background mission)s?)\b/i

export function routeGroups(text: string, mode: OperatingMode, recent: Iterable<ToolGroup> = [], always: Iterable<ToolGroup> = []): Set<ToolGroup> {
  // The objective inside a mission request mentions anything (budgets, models, research…); routing on it
  // would send dozens of unrelated tools and overflow small providers' per-request limits.
  if (MISSION.test(text)) return new Set<ToolGroup>(['memory', 'workforce', ...always])
  const g = new Set<ToolGroup>(['memory', ...recent, ...always])
  for (const [group, re] of RULES) if (re.test(text)) g.add(group)
  if (mode === 'command') ['desktop', 'files', 'system', 'browser', 'accessibility'].forEach((x) => g.add(x as ToolGroup))
  if (mode === 'intelligence') g.add('information')
  // One browser per request. The user's own Safari only when they mean the page or tab they have open;
  // otherwise JARVIS's own browser (Web Intelligence). Never both near-identical tool sets at once.
  if (g.has('browser') && g.has('web')) g.delete(USER_PAGE.test(text) && !MONITOR.test(text) ? 'web' : 'browser')
  // Very short follow-ups ("yes", "do it", "and tomorrow?") rely on recent groups; give a general set
  // when there is nothing recent to go on.
  if (g.size === 1 && text.trim().split(/\s+/).length <= 3) ['productivity', 'information'].forEach((x) => g.add(x as ToolGroup))
  return g
}

export const LOAD_TOOLS = 'load_tools'

/** The meta-tool: lets the model add groups it needs that were not included. */
export function loadToolsSpec(missing: ToolGroup[]): ToolSpec {
  return {
    name: LOAD_TOOLS,
    description: `Load more of your tools when the request needs a capability you do not currently have. Available groups: ${missing.map((m) => `${m} (${GROUP_INFO[m]})`).join('; ')}. After calling this, the tools are available on your next step.`,
    inputSchema: { type: 'object', properties: { groups: { type: 'array', items: { type: 'string', enum: missing }, minItems: 1 } }, required: ['groups'] }
  }
}

export function asGroup(category: string | undefined): ToolGroup | null {
  return (TOOL_GROUPS as readonly string[]).includes(category ?? '') ? (category as ToolGroup) : null
}
