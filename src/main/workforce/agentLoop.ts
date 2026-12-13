// One agent working on one task: a bounded tool loop on the routed model. The agent can only call the
// registry tools it may run directly (decided centrally before the loop) and its collaboration tools;
// everything else is refused with the reason. Every model call is metered; the budget is checked before
// each call; the step limit, cancellation and a model fallback chain keep a run from looping or stalling.
import { z } from 'zod'
import type { EvidenceItem, ModelTier } from '@shared/workforce'
import type { Block, LLMProvider, NeutralMessage, ToolSpec } from '../llm/provider'
import { ProviderError, textOf } from '../llm/provider'

export class BudgetExceeded extends Error {}
export class RateLimited extends Error {
  constructor(
    message: string,
    readonly retryAt: Date
  ) {
    super(message)
  }
}

export interface Submission {
  result: string
  summary: string
  evidence: EvidenceItem[]
  confidence: number
  reasoning: string
}

export interface InternalTool {
  spec: ToolSpec
  /** Returns the text the agent sees. */
  run: (input: unknown) => Promise<string> | string
  state?: 'collaborating' | 'researching'
}

export interface LoopInput {
  system: string
  prompt: string
  /** Models to try in order (the routed one first, then fallbacks). */
  models: { model: string; tier: ModelTier }[]
  provider: (model: string) => LLMProvider
  /** Registry tools this agent may run directly. */
  direct: { spec: ToolSpec; research: boolean }[]
  /** Registry tools it may only request (named in refusals so it uses the approval queue). */
  requestable: string[]
  internal: Record<string, InternalTool>
  exec: (name: string, input: unknown, signal: AbortSignal) => Promise<{ content: string; isError: boolean; status: string }>
  maxSteps: number
  signal: AbortSignal
  budget: () => string | null
  meter: (u: { model: string; tier: ModelTier; input: number; output: number; reported: boolean; ok: boolean; ms: number; error?: string }) => void
  state: (s: 'thinking' | 'researching' | 'executing' | 'collaborating', detail: string) => void
}

export interface LoopResult {
  submission: Submission | null
  finalText: string
  /** URLs that appeared in tool results during this run (citations are checked against these). */
  urlsSeen: Set<string>
  toolCalls: { name: string; status: string }[]
  steps: number
  model: string | null
}

export const SUBMIT = 'workforce_submit'
const evidenceSchema = z.object({ type: z.enum(['url', 'tool', 'record', 'calculation', 'file', 'test', 'note']), ref: z.string().min(1).max(500), note: z.string().max(400).optional(), value: z.number().optional() })
export const submitSchema = z.object({
  result: z.string().min(1).max(20000),
  summary: z.string().min(1).max(600),
  evidence: z.array(evidenceSchema).max(30).default([]),
  confidence: z.number().min(0).max(1).default(0.5),
  reasoning: z.string().max(1200).default('')
})
export const submitSpec: ToolSpec = {
  name: SUBMIT,
  description: 'Submit your finished work for this task (this ends your turn). result: the deliverable in Markdown. summary: one or two sentences. evidence: what backs it — {type:"url", ref:"https://…"} for web sources you actually read, {type:"tool", ref:"<tool name>"} for tool results, {type:"record", ref:"tasks:12"} for JARVIS records, {type:"calculation", ref:"(1200*0.07)/12", value:7} for arithmetic you relied on, {type:"test", ref:"eng-task:<id>"} for engineering test runs, {type:"file", ref:"/path"}, {type:"note", ref:"…"}. confidence: 0–1. reasoning: a short summary of how you reached the result (not a step-by-step transcript).',
  inputSchema: {
    type: 'object',
    properties: {
      result: { type: 'string' },
      summary: { type: 'string' },
      evidence: { type: 'array', items: { type: 'object', properties: { type: { type: 'string', enum: ['url', 'tool', 'record', 'calculation', 'file', 'test', 'note'] }, ref: { type: 'string' }, note: { type: 'string' }, value: { type: 'number' } }, required: ['type', 'ref'] } },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      reasoning: { type: 'string' }
    },
    required: ['result', 'summary']
  }
}

const URL_RE = /https?:\/\/[^\s)\]>"'`]+/g
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n…[truncated ${s.length - n} characters]` : s)

/** Call the model, falling back to the next model on errors a different model could avoid. */
async function callModel(i: LoopInput, messages: NeutralMessage[], tools: ToolSpec[]): Promise<{ message: NeutralMessage; stop: string; model: string }> {
  let last: unknown = null
  for (const m of i.models) {
    const why = i.budget()
    if (why) throw new BudgetExceeded(why)
    const t0 = Date.now()
    try {
      const r = await i.provider(m.model).run({ system: i.system, messages, tools, signal: i.signal, maxTokens: 3000 })
      i.meter({ model: r.model || m.model, tier: m.tier, input: r.usage?.input ?? 0, output: r.usage?.output ?? 0, reported: !!r.usage, ok: true, ms: Date.now() - t0 })
      return { message: r.message, stop: r.stopReason, model: r.model || m.model }
    } catch (e) {
      if (i.signal.aborted) throw e
      i.meter({ model: m.model, tier: m.tier, input: 0, output: 0, reported: false, ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) })
      last = e
      if (e instanceof ProviderError) {
        if (e.kind === 'rate_limit') throw new RateLimited(e.message, new Date(Date.now() + 2 * 60_000))
        // Credentials or configuration: no model of this provider will do better.
        if (e.kind === 'auth' || e.kind === 'config') throw e
      }
    }
  }
  throw last instanceof Error ? last : new Error('The AI provider gave no answer.')
}

export async function runAgentLoop(i: LoopInput): Promise<LoopResult> {
  const specs = [...i.direct.map((d) => d.spec), ...Object.values(i.internal).map((t) => t.spec), submitSpec]
  const research = new Set(i.direct.filter((d) => d.research).map((d) => d.spec.name))
  const directNames = new Set(i.direct.map((d) => d.spec.name))
  const messages: NeutralMessage[] = [{ role: 'user', content: [{ type: 'text', text: i.prompt }] }]
  const urlsSeen = new Set<string>()
  const toolCalls: LoopResult['toolCalls'] = []
  let submission: Submission | null = null
  let finalText = ''
  let model: string | null = null
  let steps = 0
  for (; steps < i.maxSteps && !submission; steps++) {
    if (i.signal.aborted) throw i.signal.reason ?? new Error('cancelled')
    i.state('thinking', steps ? `Step ${steps + 1}` : 'Reading the task')
    // The last step offers only the submit tool, so a run always ends with a deliverable.
    const last = steps === i.maxSteps - 1
    const out = await callModel(i, messages, last ? [submitSpec] : specs)
    model = out.model
    messages.push(out.message)
    const uses = out.message.content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
    if (!uses.length) {
      finalText = textOf(out.message).trim()
      if (!last && finalText) {
        // A plain answer: ask once for it as a proper submission with evidence.
        messages.push({ role: 'user', content: [{ type: 'text', text: `Call ${SUBMIT} with this as your result and the evidence behind it.` }] })
        continue
      }
      break
    }
    const results: Block[] = []
    for (const u of uses) {
      let content: string
      let isError = false
      if (u.name === SUBMIT) {
        const p = submitSchema.safeParse(u.input)
        if (p.success) {
          submission = p.data as Submission
          content = 'Submitted.'
        } else {
          content = `Invalid submission: ${p.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}. Call ${SUBMIT} again.`
          isError = true
        }
        toolCalls.push({ name: u.name, status: isError ? 'error' : 'ok' })
      } else if (i.internal[u.name]) {
        i.state(i.internal[u.name].state ?? 'collaborating', u.name.replace('workforce_', '').replace(/_/g, ' '))
        try {
          content = await i.internal[u.name].run(u.input)
        } catch (e) {
          content = `Error: ${e instanceof Error ? e.message : String(e)}`
          isError = true
        }
        toolCalls.push({ name: u.name, status: isError ? 'error' : 'ok' })
      } else if (directNames.has(u.name)) {
        i.state(research.has(u.name) ? 'researching' : 'executing', u.name)
        const r = await i.exec(u.name, u.input, i.signal)
        content = clip(r.content, 6000)
        isError = r.isError
        for (const url of r.content.match(URL_RE) ?? []) urlsSeen.add(url.replace(/[.,;:]+$/, ''))
        toolCalls.push({ name: u.name, status: r.status })
      } else {
        // Never executed: the central decision is final, whatever the model asks for.
        content = i.requestable.includes(u.name) ? `You may not run ${u.name} yourself: it needs authorisation. Use workforce_request_approval to propose it (say exactly what and why).` : `${u.name} is not one of your permitted tools.`
        isError = true
        toolCalls.push({ name: u.name, status: 'denied' })
      }
      results.push({ type: 'tool_result', toolUseId: u.id, content, isError })
    }
    messages.push({ role: 'user', content: results })
  }
  return { submission, finalText, urlsSeen, toolCalls, steps, model }
}
