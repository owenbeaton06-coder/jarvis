// The Harmony "Tools should have a name!" failure and everything around it: tool definition checks,
// request structure after trimming, provider serialization, multi-turn clarification, and batch deletion.
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { CalendarEvent, DeleteSpan } from '../../src/shared/types'
import type { CalendarSource } from '../../src/main/integrations/calendarSource'
import { Orchestrator, fitToBudget, previousExchangeStart, sanitize } from '../../src/main/llm/orchestrator'
import { OpenAICompatProvider } from '../../src/main/llm/openaiCompat'
import { validateMessages, validateTools } from '../../src/main/llm/validate'
import { ApprovalBroker, ToolRegistry, defineTool, toSpec, type Tool } from '../../src/main/tools/registry'
import { ALL_TOOLS } from '../../src/main/tools'
import { matchEvents, resolveEventId } from '../../src/main/tools/info'
import { ProviderError, type LLMProvider, type NeutralMessage, type RunParams, type TurnResult } from '../../src/main/llm/provider'
import { harness } from './helpers'

const listing = (n: number) => `Source: macOS Calendar\n${n} event(s):\n` + Array.from({ length: n }, (_, i) => `• Dec ${i + 1}: 🏎 FORMULA 1 GRAND PRIX session ${i} [Formula 1] id=E${i}|2026-12-0${(i % 9) + 1}T10:00:00Z`).join('\n')

/** A conversation like the user's: many turns, each listing the calendar (long tool results). */
function longConversation(turns: number): NeutralMessage[] {
  const out: NeutralMessage[] = []
  for (let t = 0; t < turns; t++) {
    out.push({ role: 'user', content: [{ type: 'text', text: `<context>Local time …</context>\n\nrequest ${t}` }] })
    out.push({ role: 'assistant', content: [{ type: 'tool_use', id: `fc_${t}`, name: 'calendar_list', input: {} }] })
    out.push({ role: 'user', content: [{ type: 'tool_result', toolUseId: `fc_${t}`, content: listing(25) }] })
    out.push({ role: 'assistant', content: [{ type: 'text', text: `answer ${t}` }] })
  }
  return out
}

describe('tool definitions', () => {
  it('every registered JARVIS tool is valid, named and unique (calendar tools included)', () => {
    const specs = ALL_TOOLS.map(toSpec)
    expect(validateTools(specs)).toEqual([])
    for (const n of ['search_calendar_events', 'get_calendar_event', 'delete_calendar_event', 'update_calendar_event', 'list_calendars']) expect(specs.some((s) => s.name === n)).toBe(true)
  })
  it('catches missing names, duplicates, bad schemas and undefined entries', () => {
    const ok = { name: 'a', description: 'd', inputSchema: { type: 'object', properties: {} } }
    expect(validateTools([{ ...ok, name: '' }])).toEqual(['tool #0 has no name'])
    expect(validateTools([ok, ok])).toEqual(['a is defined twice'])
    expect(validateTools([{ ...ok, inputSchema: { type: 'string' } }])[0]).toMatch(/object schema/)
    expect(validateTools([{ ...ok, description: '' }])[0]).toMatch(/no description/)
    expect(validateTools([undefined])[0]).toMatch(/undefined/)
    expect(validateTools([{ ...ok, name: 'has space' }])[0]).toMatch(/must match/)
  })
  it('the registry refuses malformed or duplicate tools at startup', () => {
    const reg = () => new ToolRegistry({} as never, new ApprovalBroker(() => undefined))
    const t = defineTool({ name: 'x', description: 'y', schema: z.object({}), risk: 'safe', describe: () => ({ title: '', detail: '' }), run: async () => '' }) as unknown as Tool
    expect(() => reg().register(t, t)).toThrow(/registered twice/)
    expect(() => reg().register({ ...t, name: '' })).toThrow(/no name/)
    expect(() => reg().register({ ...t, description: ' ' })).toThrow(/no description/)
  })
})

describe('request structure (the Harmony failure)', () => {
  it('reproduces the failing shape: trimming used to leave a tool result whose call was removed', () => {
    const msgs = longConversation(6)
    msgs.push({ role: 'user', content: [{ type: 'text', text: 'all the formula one events' }] })
    const out = fitToBudget('s'.repeat(9000), msgs, [], 5500, msgs.length - 1)
    expect(validateMessages(out)).toEqual([])
    expect(out[0].role).toBe('user')
    expect(out[0].content.every((b) => b.type !== 'tool_result')).toBe(true)
  })
  it('the exact failing start: a trimmed request beginning with an assistant call and its result', () => {
    const out = sanitize(
      [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'fc_1ae', name: 'calendar_list', input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', toolUseId: 'fc_1ae', content: '8 events' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Which event would you like removed?' }] },
        { role: 'user', content: [{ type: 'text', text: 'all the formula one events' }] }
      ],
      true
    )
    expect(validateMessages(out)).toEqual([])
    expect(out.map((m) => m.role)).toEqual(['user'])
  })
  it('every trimmed request is valid at every budget (calls and results always paired)', () => {
    const msgs = longConversation(8)
    msgs.push({ role: 'user', content: [{ type: 'text', text: 'all of them' }] })
    // Step finely: the failure appeared only when trimming stopped right after removing a user message,
    // leaving an assistant tool call (and its result) at the front.
    for (let budget = 1000; budget <= 12000; budget += 3) {
      for (const protect of [msgs.length - 1, previousExchangeStart(msgs.slice(0, -1))]) {
        const out = fitToBudget('system', msgs, [], budget, protect)
        expect(validateMessages(out), `budget ${budget}`).toEqual([])
      }
    }
  })
  it('keeps the previous question with a short clarification when trimming', () => {
    const msgs = longConversation(6)
    msgs.push({ role: 'user', content: [{ type: 'text', text: 'Delete my Formula 1 events' }] })
    msgs.push({ role: 'assistant', content: [{ type: 'text', text: 'Which Formula 1 events would you like deleted?' }] })
    const history = msgs
    const turn: NeutralMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'All of them.' }] }]
    const out = fitToBudget('s'.repeat(9000), [...history, ...turn], [], 5500, previousExchangeStart(history))
    const text = JSON.stringify(out)
    expect(text).toMatch(/Delete my Formula 1 events/)
    expect(text).toMatch(/Which Formula 1 events/)
    expect(text).toMatch(/All of them/)
    expect(validateMessages(out)).toEqual([])
  })
  it('flags orphaned results, unanswered calls, nameless calls and role order', () => {
    expect(validateMessages([{ role: 'user', content: [{ type: 'tool_result', toolUseId: 'x', content: 'r' }] }])[0]).toMatch(/without a matching call/)
    expect(validateMessages([{ role: 'user', content: [{ type: 'text', text: 'q' }] }, { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: '', input: {} }] }, { role: 'user', content: [{ type: 'text', text: 'q' }] }]).join()).toMatch(/without a valid name.*no result/)
  })
  it('serializes for OpenAI-compatible providers (Groq) with every tool message answering a named call', () => {
    const p = new OpenAICompatProvider('k', 'http://localhost', 'openai/gpt-oss-120b', 'groq') as unknown as { toWire: (s: string, m: NeutralMessage[]) => { role: string; tool_calls?: { id: string; function: { name: string } }[]; tool_call_id?: string }[] }
    const msgs = fitToBudget('s'.repeat(9000), [...longConversation(6), { role: 'user', content: [{ type: 'text', text: 'all' }] }], [], 5500, 20)
    const wire = p.toWire('system', msgs)
    const named = new Map<string, string>()
    for (const m of wire) {
      for (const c of m.tool_calls ?? []) named.set(c.id, c.function.name)
      if (m.role === 'tool') expect(named.get(m.tool_call_id!)).toBeTruthy()
    }
    expect(wire[1].role).toBe('user')
  })
})

// ---- Multi-turn clarification and batch deletion, end to end with a scripted model ----

const ev = (id: string, title: string, start: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title, start, end: new Date(Date.parse(start) + 3600e3).toISOString(), allDay: false, location: null, calendar: 'Sport', notes: null, writable: true, recurring: false, ...extra })

function calendar(initial: CalendarEvent[]) {
  let events = [...initial]
  const deleted: { id: string; span: DeleteSpan }[] = []
  const src: CalendarSource = {
    id: 'macos',
    label: 'macOS Calendar',
    events: async () => events,
    createEvent: async () => {
      throw new Error('unused')
    },
    updateEvent: async () => {
      throw new Error('unused')
    },
    getEvent: async (id) => events.find((e) => e.id === id) ?? null,
    calendars: async () => [],
    deleteEvent: async (id, span) => {
      const e = events.find((x) => x.id === id)!
      if (e.writable === false) throw new Error('read-only')
      deleted.push({ id, span })
      events = events.filter((x) => x.id !== id)
      return { deleted: true, verified: true, title: e.title, span: 'occurrence', recurring: false }
    }
  }
  return { src, deleted, left: () => events }
}

class Scripted implements LLMProvider {
  readonly id = 'scripted'
  readonly model = 'scripted-1'
  calls: RunParams[] = []
  constructor(private steps: ((p: RunParams) => TurnResult)[]) {}
  async run(p: RunParams): Promise<TurnResult> {
    this.calls.push({ ...p, messages: structuredClone(p.messages) })
    const s = this.steps.shift()
    if (!s) throw new Error('script exhausted')
    const r = s(p)
    for (const b of r.message.content) if (b.type === 'text') p.onText?.(b.text)
    return r
  }
  async complete(): Promise<string> {
    return '[]'
  }
  async ping(): Promise<void> {}
  async listModels(): Promise<string[]> {
    return [this.model]
  }
}
const say = (text: string): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'text', text }] }, stopReason: 'end', model: 'x' })
const use = (name: string, input: unknown, id = `fc_${name}_${Math.random().toString(36).slice(2, 8)}`): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] }, stopReason: 'tool_use', model: 'x' })

const F1 = [
  ev('EVT-A|2026-12-05T10:30:00Z', '🏎 FORMULA 1 ABU DHABI GRAND PRIX - Practice 3', '2026-12-05T10:30:00Z'),
  ev('EVT-B|2026-12-05T14:00:00Z', '⏱️ Abu Dhabi Grand Prix - Qualifying', '2026-12-05T14:00:00Z'),
  ev('EVT-C|2026-12-06T13:00:00Z', 'F1 Race – Abu Dhabi', '2026-12-06T13:00:00Z'),
  ev('EVT-D|2026-12-08T12:15:00Z', 'Dodgeball Tournament', '2026-12-08T12:15:00Z'),
  ev('EVT-R|2026-12-07T09:00:00Z', 'Formula 1 fan club (read-only)', '2026-12-07T09:00:00Z', { writable: false, calendarType: 'subscription', calendar: 'F1 Feed' })
]

describe('multi-turn batch deletion', () => {
  it('“Delete my Formula 1 events” → “Which?” → “All of them” → confirm → verified deletion of exactly those', async () => {
    const h = harness()
    const cal = calendar(F1)
    ;(h.registry as unknown as { services: { calendar: () => CalendarSource } }).services.calendar = () => cal.src
    h.repos.settings.update({ provider: 'groq' })
    // Bulk up the history so the Groq budget forces trimming, as in the real conversation.
    const conv = h.repos.conversations.create('Session').id
    for (const m of longConversation(6)) h.repos.conversations.addMessage(conv, { role: m.role, text: m.role === 'user' && m.content[0].type === 'text' ? m.content[0].text : '', content: m.content })

    let searchQuery = ''
    const p = new Scripted([
      () => say('Which Formula 1 events would you like deleted?'),
      (params) => {
        const sent = JSON.stringify(params.messages)
        // The clarification arrives with the original request and the question it answers.
        expect(sent).toMatch(/Delete my Formula 1 events/)
        expect(sent).toMatch(/Which Formula 1 events would you like deleted/)
        expect(validateMessages(params.messages)).toEqual([])
        return use('search_calendar_events', { query: 'formula 1 | f1 | grand prix', start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z' })
      },
      (params) => {
        const last = params.messages.at(-1)!.content[0] as { content: string }
        searchQuery = last.content
        // The model drops the "|date" suffix of ids, as gpt-oss did; JARVIS resolves them.
        return use('delete_calendar_event', { ids: ['EVT-A', 'EVT-B', 'EVT-C|2026-12-06T13:00:00Z', 'EVT-R|2026-12-07T09:00:00Z'], reason: 'user asked for all Formula 1 events' })
      },
      (params) => {
        expect(validateMessages(params.messages)).toEqual([])
        return say('Deleted 3 Formula 1 events; the fan club entry is in a read-only calendar.')
      }
    ])
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    await o.send('Delete my Formula 1 events', { conversationId: conv }).done
    const second = o.send('All of them.', { conversationId: conv })
    for (let i = 0; i < 1000 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    // One confirmation card listing every matched event (and none of the others).
    const card = h.approvals.list()[0]
    expect(card.danger).toBe(true)
    for (const t of ['Practice 3', 'Qualifying', 'F1 Race', 'fan club']) expect(card.detail).toMatch(t)
    expect(card.detail).not.toMatch(/Dodgeball/)
    expect(card.detail).toMatch(/1 of these are in read-only calendars/)
    expect(cal.deleted).toHaveLength(0) // nothing before confirmation
    h.approvals.respondOldest(true)
    await second.done
    expect(searchQuery).toMatch(/4 event\(s\) match/)
    expect(searchQuery).not.toMatch(/Dodgeball/)
    expect(cal.deleted.map((d) => d.id).sort()).toEqual(['EVT-A|2026-12-05T10:30:00Z', 'EVT-B|2026-12-05T14:00:00Z', 'EVT-C|2026-12-06T13:00:00Z'])
    expect(cal.left().map((e) => e.title)).toEqual(['Dodgeball Tournament', 'Formula 1 fan club (read-only)'])
    const views = o.history(conv)
    const toolSteps = views.at(-1)!.tools.map((t) => `${t.name}:${t.status}`)
    expect(toolSteps).toEqual(['search_calendar_events:ok', 'delete_calendar_event:ok'])
  })

  it('a provider error is reported, keeps the conversation, and a retry works', async () => {
    const h = harness()
    const errors: string[] = []
    const p = new Scripted([
      () => {
        throw new ProviderError('Provider error 400: something rejected', 'unknown')
      },
      () => say('Here you go.')
    ])
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: (e) => (e.type === 'chat-error' && errors.push(e.error), h.emit(e)), speech: () => null })
    const { conversationId, done } = o.send('What is on today?')
    await done
    expect(errors[0]).toMatch(/Provider error 400/)
    expect(o.history(conversationId)[0].text).toBe('What is on today?') // the request is kept
    expect(o.history(conversationId).some((v) => /how may I assist/i.test(v.text))).toBe(false) // no greeting fallback
    await o.regenerate(conversationId).done
    expect(o.history(conversationId).at(-1)!.text).toBe('Here you go.')
  })
})

describe('event ids and matching', () => {
  const src = calendar([ev('EVT-X|2026-12-05T10:00:00Z', 'One-off', '2026-12-05T10:00:00Z'), ev('EVT-S|2026-12-05T10:00:00Z', 'Weekly', '2026-12-05T10:00:00Z', { recurring: true }), ev('EVT-S|2026-12-12T10:00:00Z', 'Weekly', '2026-12-12T10:00:00Z', { recurring: true })]).src
  it('resolves an id missing its occurrence part only when unambiguous', async () => {
    expect(await resolveEventId(src, 'EVT-X')).toBe('EVT-X|2026-12-05T10:00:00Z')
    await expect(resolveEventId(src, 'EVT-S')).rejects.toThrow(/repeats \(2 occurrences\)/)
    expect(await resolveEventId(src, 'EVT-S|2026-12-12T10:00:00Z')).toBe('EVT-S|2026-12-12T10:00:00Z')
  })
  it('matches any of several names without catching unrelated events', () => {
    const hits = matchEvents(F1, 'formula 1 | f1 | grand prix').map((e) => e.id[4])
    expect(hits.sort()).toEqual(['A', 'B', 'C', 'R'])
    expect(matchEvents(F1, '').length).toBe(F1.length) // empty query lists the range
  })
})
