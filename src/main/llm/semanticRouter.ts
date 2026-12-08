// Semantic tool selection: the on-device embedding model compares the request with what each tool
// group does, and adds groups the keyword rules missed. Keywords stay the primary, deterministic
// layer; this only adds (and the model can still call load_tools for anything else). Runs locally.
import type { Embedder } from '../ai/embeddings'
import { cosine } from '../ai/embeddings'
import { GROUP_INFO, TOOL_GROUPS, type ToolGroup } from './toolRouter'
import { ROUTING_EXAMPLES } from './routingExamples'

/** Short phrases per group (from its description): matching the closest phrase beats one long text. */
function phrases(g: ToolGroup): string[] {
  const d = GROUP_INFO[g]
  const parts = d
    .replace(/^[A-Z][A-Z /-]+(?:\([^)]*\))?:\s*/, '')
    .split(/[,;:]| and (?=[a-z])/)
    .map((x) => x.trim())
    .filter((x) => x.length > 3)
  return [d, ...parts]
}

/** What a group is matched against: example requests (best) or its description phrases. */
function anchors(g: ToolGroup, mode: 'examples' | 'descriptions'): string[] {
  return mode === 'examples' ? (ROUTING_EXAMPLES[g] ?? phrases(g)) : phrases(g)
}

export class SemanticRouter {
  private vecs: Promise<{ group: ToolGroup; v: Float32Array }[]> | null = null

  constructor(
    private embedder: () => Promise<Embedder | null>,
    private o: { threshold: number; max: number; anchors?: 'examples' | 'descriptions' } = { threshold: 0.5, max: 1, anchors: 'examples' }
  ) {}

  private groups(e: Embedder) {
    this.vecs ??= (async () => {
      const items = TOOL_GROUPS.filter((g) => g !== 'memory').flatMap((group) => anchors(group, this.o.anchors ?? 'examples').map((text) => ({ group, text })))
      const v = await e.embedQuery(items.map((i) => i.text))
      return items.map((i, k) => ({ group: i.group, v: v[k] }))
    })()
    return this.vecs
  }

  /** Groups whose purpose is close to the request (best phrase similarity ≥ threshold), strongest first. */
  async suggest(text: string): Promise<ToolGroup[]> {
    const e = await this.embedder()
    if (!e || !text.trim()) return []
    const [q] = await e.embedQuery([text.slice(0, 500)])
    const best = new Map<ToolGroup, number>()
    for (const { group, v } of await this.groups(e)) best.set(group, Math.max(best.get(group) ?? -1, cosine(q, v)))
    return [...best.entries()]
      .filter(([, s]) => s >= this.o.threshold)
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.o.max)
      .map(([g]) => g)
  }

  /** For evaluation: every group's best similarity. */
  async similarities(text: string): Promise<Map<ToolGroup, number>> {
    const e = await this.embedder()
    const out = new Map<ToolGroup, number>()
    if (!e) return out
    const [q] = await e.embedQuery([text])
    for (const { group, v } of await this.groups(e)) out.set(group, Math.max(out.get(group) ?? -1, cosine(q, v)))
    return out
  }
}
