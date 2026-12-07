// Task planning without AI: recognise the common web objectives JARVIS has built-in skills for, with a
// visible plan. Anything else goes to the AI operator (when an AI provider is configured).

export type WebIntent =
  | { kind: 'find'; url: string; site: string; subject: string; query: string }
  | { kind: 'chess'; level: 'beginner' | 'intermediate' | 'advanced'; maxMoves: number }
  | { kind: 'research'; question: string; count: number; teach: boolean }
  | { kind: 'monitor'; url: string }
  | { kind: 'open'; url: string; handover: boolean }
  | { kind: 'operate'; objective: string; handover: boolean }

export const KNOWN_SITES: Record<string, string> = {
  wikipedia: 'https://en.wikipedia.org/',
  'chess.com': 'https://www.chess.com/',
  chess: 'https://www.chess.com/',
  github: 'https://github.com/',
  'stack overflow': 'https://stackoverflow.com/',
  stackoverflow: 'https://stackoverflow.com/',
  youtube: 'https://www.youtube.com/',
  google: 'https://www.google.com/',
  duckduckgo: 'https://duckduckgo.com/',
  arxiv: 'https://arxiv.org/',
  nasa: 'https://www.nasa.gov/',
  reddit: 'https://www.reddit.com/',
  amazon: 'https://www.amazon.ca/',
  mdn: 'https://developer.mozilla.org/',
  lichess: 'https://lichess.org/'
}

const NUMS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }

export function urlIn(text: string): string | null {
  const m = text.match(/\bhttps?:\/\/[^\s<>"')]+/i) ?? text.match(/\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|gov|edu|ca|uk|co|ai|app|info)(?:\/[^\s<>"')]*)?/i)
  if (!m) return null
  const u = m[0].replace(/[.,;:!?]+$/, '')
  return /^https?:/i.test(u) ? u : `https://${u}`
}

function siteIn(text: string): { name: string; url: string } | null {
  const t = text.toLowerCase()
  const url = urlIn(text)
  if (url) return { name: new URL(url).hostname.replace(/^www\./, ''), url }
  for (const [name, u] of Object.entries(KNOWN_SITES)) if (new RegExp(`\\b${name.replace('.', '\\.')}\\b`).test(t)) return { name, url: u }
  return null
}

export function parseObjective(raw: string): WebIntent {
  const text = raw.trim()
  const t = text.toLowerCase()
  const handover = /\b(let me (?:take|have) control|hand (?:it )?over|i(?:'ll| will) take (?:it )?from there|let me drive)\b/.test(t)

  if (/\b(monitor|watch|track|keep an eye on)\b/.test(t) && /\b(changes?|updates?|price|for new)\b/.test(t)) {
    const url = urlIn(text)
    if (url) return { kind: 'monitor', url }
  }
  if (/\bchess(\.com)?\b/.test(t) && /\b(play|game|start|practice|match)\b/.test(t) && !/\bonline against (?:people|players|humans)\b/.test(t)) {
    const level = /\b(advanced|hard|strong|master)\b/.test(t) ? 'advanced' : /\b(intermediate|medium)\b/.test(t) ? 'intermediate' : 'beginner'
    const mm = t.match(/\b(\d{1,3})\s+moves?\b/)
    return { kind: 'chess', level, maxMoves: mm ? Math.min(150, +mm[1]) : 120 }
  }
  const countM = t.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:reliable\s+|different\s+|good\s+|credible\s+|trustworthy\s+)*(?:sources|websites|sites|references|articles)\b/)
  if (/\b(research|investigate|compare|find .*sources|look into|teach me|explain)\b/.test(t) && (countM || /\bresearch\b/.test(t))) {
    const count = countM ? (NUMS[countM[1]] ?? Math.max(1, Math.min(10, +countM[1]))) : 5
    const question = text
      .replace(/^(please\s+)?(can you\s+)?/i, '')
      .replace(/\b(using|with|from|across)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+[^,.]*?(sources|websites|sites|references|articles)\b/gi, '')
      .replace(/\b(find|use)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+[^,.]*?(sources|websites|sites|references|articles)\s+(explaining|about|on)\s+/i, '')
      .replace(/\b(research|investigate)\s+/i, '')
      .replace(/,?\s*(compare (?:their|the) explanations?|and compare them)\b/gi, '')
      .replace(/,?\s*(and\s+)?(teach me[^.]*|produce a [^.]*report|write a report)\.?$/i, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s,]+|[\s,.]+$/g, '')
    return { kind: 'research', question: question || text, count, teach: /\bteach me|fundamentals|learn\b/.test(t) }
  }
  const site = siteIn(text)
  // "Find where Wikipedia discusses the Apollo 11 landing" / "open Wikipedia and find the section on …"
  const findM = text.match(/\b(?:find|show me|locate|go to)\s+(?:where|the (?:part|section|paragraph)s?(?: that| which)?(?: discuss(?:es|ing)?| about| on| covering| describ(?:es|ing))?)\s+(.+)$/i) ?? text.match(/\bwhere\s+(?:\S+\s+){0,3}(?:discusses|mentions|talks about|covers|describes)\s+(.+)$/i)
  if (site && findM) {
    const q = findM[1]
      .replace(/^(?:\S+\s+)?(?:discuss(?:es)?|mentions?|talks? about|covers?|describes?)\s+/i, '')
      .replace(/\b(is|are)\s+(?:discussed|mentioned|covered)\b/i, '')
      .replace(/\s+(?:on|in)\s+(?:wikipedia|the (?:page|article|site))\b.*$/i, '')
      .replace(/[.?!]+$/, '')
      .trim()
    const subject = q.replace(/^the\s+/i, '').replace(/\s+(landing|launch|section|history|part)$/i, (m) => (/(section|part)$/i.test(m) ? '' : m)).trim()
    return { kind: 'find', url: site.url, site: site.name, subject, query: q.replace(/^the\s+/i, '') }
  }
  if (site && /^(?:please\s+)?(?:open|go to|visit|launch|navigate to|take me to|pull up|bring up)\b/i.test(text) && text.split(/\s+/).length <= 12 && !/\band\b(?! let me)/i.test(text.replace(/\band let me.*$/i, ''))) return { kind: 'open', url: site.url, handover }
  return { kind: 'operate', objective: text, handover }
}

/** The visible plan for a recognised objective. */
export function planFor(i: WebIntent): string[] {
  switch (i.kind) {
    case 'find':
      return [`Open ${i.site}`, `Find the article about ${i.subject}`, `Locate the part discussing “${i.query}”`, 'Scroll to it and highlight it', 'Explain what was found']
    case 'chess':
      return ['Open Chess.com', 'Go to Play vs Computer (practice only)', `Choose a ${i.level} bot and start the game`, 'Read the board and whose turn it is', 'Choose moves with the chess engine and play them', 'Watch for the computer’s replies', 'Report the result']
    case 'research':
      return ['Plan search queries', 'Search the web', `Pick ${i.count} reliable, independent sources`, 'Open and read each source', 'Extract relevant passages', 'Compare sources and check for contradictions', i.teach ? 'Write a structured explanation with citations' : 'Write the report with citations', 'Save it to Research']
    case 'monitor':
      return ['Fetch the page (respecting robots.txt)', 'Record the current version', 'Schedule checks at the chosen interval', 'Compare each check with the previous version', 'Notify you when it changes']
    case 'open':
      return [`Open ${i.url}`, ...(i.handover ? ['Hand control to you'] : ['Confirm the page loaded'])]
    case 'operate':
      return ['Understand the objective', 'Plan the steps', 'Operate the browser step by step, verifying each action', 'Ask before anything consequential', 'Report what was done']
  }
}
