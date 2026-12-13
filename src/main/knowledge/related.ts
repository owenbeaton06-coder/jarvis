// How other branches ask the knowledge graph for context: a bounded, failure-tolerant lookup that
// returns a labelled prompt section (or nothing). Graph lines are the user's own records, not evidence:
// the section says so, so a model never cites them as sources or treats AI inferences as facts.
export type KnowledgeLookup = (query: string, max?: number) => Promise<string[]>

export const RELATED_HEADER = 'Related knowledge from the user’s own records (JARVIS knowledge graph). Context only, not evidence: do not cite it as a source; each line says how reliable it is, and AI inferences are possibilities, not facts:'

/** A prompt section of related knowledge, or '' when there is none, the lookup fails or it takes over `ms`. */
export async function relatedSection(lookup: KnowledgeLookup | undefined, query: string, o: { max?: number; ms?: number } = {}): Promise<string> {
  if (!lookup || !query.trim()) return ''
  let timer: NodeJS.Timeout | undefined
  try {
    const lines = await Promise.race([lookup(query.slice(0, 1000), o.max ?? 5), new Promise<string[]>((r) => (timer = setTimeout(() => r([]), o.ms ?? 2000)))])
    return lines.length ? `${RELATED_HEADER}\n${lines.map((l) => `- ${l}`).join('\n')}` : ''
  } catch {
    return ''
  } finally {
    if (timer) clearTimeout(timer)
  }
}
