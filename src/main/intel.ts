// Intelligence Centre research runner. Uses its own orchestrator (so research never interrupts
// the conversation) in INTELLIGENCE mode, and saves the final answer as a report with citations.
import type { MainEvent, Report, ReportKind, Settings } from '@shared/types'
import { toolLabel } from '@shared/toolLabels'
import type { Repos } from './db'
import { Orchestrator, type Attachments } from './llm/orchestrator'
import type { LLMProvider } from './llm/provider'
import type { ToolRegistry } from './tools/registry'

/** Research Mode's standard of evidence, appended to every web-based report. */
const RIGOR = `

Finish the report with these three sections, in this order:
## Confidence
What is well established (several independent, reliable sources agree) versus uncertain, single-source, preliminary or disputed. Never present an uncertain claim as fact.
## Where sources disagree
Each material contradiction between sources: what each says, with citations, and which is more credible and why. If they broadly agree, say so in one line.
## Source reliability
A table of every cited source: [n], source, type (primary/official, established publication, expert/industry, blog/forum/user-generated, unknown) and reliability (High/Medium/Low) with a short reason. Prefer primary and established sources; flag anything from a low-reliability source.`

const PROMPTS: Record<ReportKind, (q: string) => string> = {
  web: (q) => `Research the following thoroughly and write a well-structured report with a bottom line up front, sections, and numbered citations [n] for every factual claim:\n\n${q}`,
  news: (q) => `Find the most important recent news (prefer the last 7 days; use web_search with topic "news") about:\n\n${q}\n\nWrite a dated news digest: the headline developments first, then context and what to watch next. Cite every item [n].`,
  company: (q) =>
    `Prepare a company intelligence brief on: ${q}\n\nCover: what they do and business model; products; leadership; size, funding or financials (with dates); recent news and strategic moves; key competitors; risks and open questions. Use a short facts table at the top. Cite every claim [n] and flag anything you could not verify.`,
  compare: (q) => `Compare the following, objectively and with current sources:\n\n${q}\n\nInclude a comparison table across the dimensions that matter, then a reasoned recommendation stating the assumptions it depends on. Cite sources [n].`,
  document: (q) => `Analyze the attached document. ${q ? `Focus: ${q}\n\n` : ''}Provide: a one-paragraph executive summary; the key points; figures and dates worth noting; risks, obligations or action items; and open questions. Quote briefly where precision matters.`
}

export class IntelService {
  private orch: Orchestrator
  private running = new Map<number, Promise<void>>()

  constructor(
    private d: {
      repos: Repos
      registry: ToolRegistry
      provider: () => LLMProvider
      settings: () => Settings
      emit: (e: MainEvent) => void
      gate: () => { ok: true } | { ok: false; reason: string }
      log: (m: string, e?: unknown) => void
    }
  ) {
    this.orch = new Orchestrator({
      repos: d.repos,
      registry: d.registry,
      provider: d.provider,
      settings: () => ({ ...d.settings(), mode: 'intelligence' }),
      emit: (e) => this.onEvent(e),
      speech: () => null,
      gate: d.gate,
      log: d.log
    })
  }

  private current: number | null = null
  private onEvent(e: MainEvent): void {
    // Only surface progress; chat events belong to the research conversation, not Comms.
    if (e.type === 'chat-tool' && this.current) this.d.emit({ type: 'intel-progress', reportId: this.current, text: `${toolLabel(e.tool.name)}${e.tool.status === 'running' ? '…' : ''}` })
  }

  start(input: { kind: ReportKind; query: string; attachments?: Attachments; title?: string }): Report {
    if (this.current) throw new Error('A research task is already running; wait for it to finish or cancel it.')
    const gate = this.d.gate()
    if (!gate.ok) throw new Error(gate.reason)
    const title = input.title ?? (input.query.length > 70 ? input.query.slice(0, 67) + '…' : input.query) ?? 'Report'
    const conversationId = this.d.repos.conversations.create(`Intel: ${title}`).id
    const report = this.d.repos.reports.create({ title, kind: input.kind, query: input.query, conversationId })
    this.current = report.id
    this.d.emit({ type: 'data-changed', entity: 'reports' })
    const { done } = this.orch.send(PROMPTS[input.kind](input.query) + (input.kind === 'document' ? '' : RIGOR), { conversationId, attachments: input.attachments })
    const job = done
      .then(() => {
        const last = this.orch.history(conversationId).at(-1)
        if (!last || last.role !== 'assistant' || !last.text.trim()) throw new Error('No report was produced (check the AI provider status).')
        this.d.repos.reports.finish(report.id, { status: 'done', body: last.text, citations: last.citations ?? [] })
      })
      .catch((e) => {
        this.d.log('intel run failed', e)
        this.d.repos.reports.finish(report.id, { status: 'error', error: e instanceof Error ? e.message : String(e) })
      })
      .finally(() => {
        this.current = null
        this.running.delete(report.id)
        this.d.emit({ type: 'intel-progress', reportId: report.id, text: null })
        this.d.emit({ type: 'data-changed', entity: 'reports' })
      })
    this.running.set(report.id, job)
    return report
  }

  cancel(): void {
    this.orch.cancel()
  }

  /** For tests: wait for a run to finish. */
  wait(id: number): Promise<void> {
    return this.running.get(id) ?? Promise.resolve()
  }
}
