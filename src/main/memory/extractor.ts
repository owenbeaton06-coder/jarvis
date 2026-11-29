import type { LLMProvider } from '../llm/provider'
import type { MemoryRepo } from '../db/repos/memories'

const EXTRACT_SYSTEM = `You extract long-term memories for a personal assistant from a conversation transcript.
Return ONLY a JSON array (possibly empty) of objects: {"content": string, "category": "preference"|"person"|"project"|"routine"|"instruction"|"fact"}.
Include only durable, useful facts about the user stated or clearly confirmed by the USER: their preferences, people in their life, projects, work, routines, standing instructions for the assistant.
Exclude: anything the assistant merely suggested, transient requests ("open Safari"), live data (weather, news), secrets/passwords/keys, and facts already listed under "Known memories".
Write each as a standalone third-person statement ("User prefers…"). At most 5 items. If nothing qualifies, return [].`

export interface Extracted {
  content: string
  category: string
}

export function parseExtraction(text: string): Extracted[] {
  const m = text.match(/\[[\s\S]*\]/)
  if (!m) return []
  try {
    const arr = JSON.parse(m[0]) as unknown
    if (!Array.isArray(arr)) return []
    return arr
      .filter((x): x is Extracted => !!x && typeof x === 'object' && typeof (x as Extracted).content === 'string' && (x as Extracted).content.trim().length > 5)
      .map((x) => ({ content: x.content.trim(), category: typeof x.category === 'string' ? x.category : 'fact' }))
      .slice(0, 5)
  } catch {
    return []
  }
}

const SECRETISH = /(password|passcode|api[ _-]?key|secret|token|sk-[a-z0-9]|credit card|\b\d{12,19}\b)/i

export async function extractMemories(provider: LLMProvider, repo: MemoryRepo, transcript: string, conversationId: number): Promise<number> {
  const known = repo.search(transcript.slice(-4000), 25).map((m) => `- ${m.content}`)
  const prompt = `Known memories:\n${known.join('\n') || '(none)'}\n\nTranscript:\n${transcript}`
  const items = parseExtraction(await provider.complete({ system: EXTRACT_SYSTEM, prompt, maxTokens: 1500 }))
  let added = 0
  for (const it of items) {
    if (SECRETISH.test(it.content)) continue
    // Skip near-duplicates: an existing memory that shares most significant words.
    const words = new Set(it.content.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
    const dupe = repo.search(it.content, 5).some((m) => {
      const mw = new Set(m.content.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
      const overlap = [...words].filter((w) => mw.has(w)).length
      return overlap / Math.max(1, Math.min(words.size, mw.size)) >= 0.7
    })
    if (dupe) continue
    repo.add(it.content, { category: it.category, source: 'extracted', conversationId })
    added++
  }
  return added
}
