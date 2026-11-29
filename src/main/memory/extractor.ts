import type { LLMProvider } from '../llm/provider'
import type { MemoryService } from './service'
import type { Repos } from '../db'

const EXTRACT_SYSTEM = `You maintain long-term memory for a personal assistant, JARVIS, from a conversation transcript.
Return ONLY a JSON object:
{"memories": [{"content": string, "category": "preference"|"habit"|"person"|"project"|"decision"|"objective"|"workflow"|"instruction"|"fact", "importance": 1|2|3, "temporary": boolean}],
 "episode": {"title": string, "summary": string}}

memories: durable, useful facts the USER stated or clearly confirmed: preferences, habits and routines, people in their life, projects, decisions they made, goals and objectives, recurring workflows, standing instructions for the assistant.
- Exclude anything the assistant merely suggested, one-off requests ("open Safari"), live data (weather, news), passwords, keys, account or card numbers, and facts already listed under "Known memories".
- Write each as a standalone third-person statement ("User prefers…", "User decided…").
- importance: 3 = core identity, standing instructions or major decisions; 2 = normal; 1 = minor.
- temporary: true only for things that matter just for today (e.g. "User is working from the café today").
- At most 6 items; [] if nothing qualifies.
episode: a title of at most 8 words, and a summary of at most 80 words covering what the user wanted, what was decided or done, and anything left open. Keep names, dates and numbers exact.`

export interface Extracted {
  content: string
  category: string
  importance: number
  temporary: boolean
}

export interface Extraction {
  memories: Extracted[]
  episode: { title: string; summary: string } | null
}

function cleanItems(arr: unknown): Extracted[] {
  if (!Array.isArray(arr)) return []
  return arr
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { content?: unknown }).content === 'string' && ((x as { content: string }).content.trim().length > 5))
    .map((x) => ({
      content: String(x.content).trim(),
      category: typeof x.category === 'string' ? x.category : 'fact',
      importance: [1, 2, 3].includes(Number(x.importance)) ? Number(x.importance) : 2,
      temporary: x.temporary === true
    }))
    .slice(0, 6)
}

/** Accepts the object form, or a bare array (older prompt / model drift). */
export function parseExtraction(text: string): Extraction {
  const obj = text.match(/\{[\s\S]*\}/)
  if (obj) {
    try {
      const o = JSON.parse(obj[0]) as { memories?: unknown; episode?: { title?: unknown; summary?: unknown } }
      if (o && (o.memories !== undefined || o.episode !== undefined)) {
        const ep = o.episode && typeof o.episode.summary === 'string' && o.episode.summary.trim() ? { title: String(o.episode.title ?? 'Conversation').trim().slice(0, 80), summary: o.episode.summary.trim().slice(0, 1200) } : null
        return { memories: cleanItems(o.memories), episode: ep }
      }
    } catch {
      /* fall through to array form */
    }
  }
  const arr = text.match(/\[[\s\S]*\]/)
  if (arr) {
    try {
      return { memories: cleanItems(JSON.parse(arr[0])), episode: null }
    } catch {
      /* ignore */
    }
  }
  return { memories: [], episode: null }
}

export async function extractMemories(
  provider: LLMProvider,
  memory: MemoryService,
  repos: Repos,
  transcript: string,
  conversationId: number
): Promise<{ added: number; pending: number }> {
  const known = (await memory.recall(transcript.slice(-3000), { limit: 25, episodes: 0, touch: false })).memories.map((m) => `- ${m.content}`)
  const prompt = `Known memories:\n${known.join('\n') || '(none)'}\n\nTranscript:\n${transcript}`
  const out = parseExtraction(await provider.complete({ system: EXTRACT_SYSTEM, prompt, maxTokens: 1800 }))
  let added = 0
  let pending = 0
  for (const it of out.memories) {
    const r = await memory.save(it.content, { category: it.category, importance: it.importance, expires: it.temporary ? 'today' : null, source: 'extracted', conversationId })
    if (r.status === 'saved') added++
    if (r.status === 'pending') pending++
  }
  if (out.episode) {
    const conv = repos.conversations.get(conversationId)
    memory.recordEpisode(conversationId, out.episode.title, out.episode.summary, conv?.createdAt ?? new Date().toISOString())
  }
  return { added, pending }
}
