// Personality Engine: character from settings, per-turn tone from local signals (serious moments,
// task type, joking, repetition, voice, anti-repetition, reactions), notification lines, and the
// wiring into the orchestrator (the tone note travels with the request only).
import { describe, expect, it } from 'vitest'
import { DEFAULT_PERSONALITY, characterBlock, line, openingOf, reactionOf, turnNote, type TurnSignals } from '../../src/shared/personality'
import { jarvisSystemPrompt } from '../../src/main/llm/prompts/jarvis'
import { PersonalityService } from '../../src/main/personality/service'
import { Orchestrator } from '../../src/main/llm/orchestrator'
import type { LLMProvider, RunParams, TurnResult } from '../../src/main/llm/provider'
import { harness } from './helpers'

const P = DEFAULT_PERSONALITY
const sig = (o: Partial<TurnSignals>): TurnSignals => ({ text: 'hello', groups: [], voice: false, previousUser: [], recentOpenings: [], reception: 0, system: null, ...o })

describe('character', () => {
  it('follows the dials; professional mode removes humour entirely', () => {
    expect(characterBlock(P)).toMatch(/Humour: a light seasoning/)
    expect(characterBlock({ ...P, humour: 90, sarcasm: 80 })).toMatch(/readily witty[\s\S]*freely dry/)
    const pro = characterBlock({ ...P, professional: true })
    expect(pro).toMatch(/strictly professional/)
    expect(pro).not.toMatch(/Sarcasm:/)
    expect(characterBlock(P)).toMatch(/Never announce, label or explain a joke/)
    expect(characterBlock(P)).toMatch(/emergencies, health, safety/)
    // It is the system prompt's character section.
    expect(jarvisSystemPrompt({ userName: 'Owen', profile: { honorific: '', units: 'metric', responseStyle: 'balanced', about: '' }, mode: 'standby', personality: { ...P, professional: true } })).toMatch(/# Character\n[\s\S]*strictly professional/)
  })
})

describe('tone for this turn', () => {
  it('is serious in serious moments, whatever the settings', () => {
    for (const t of ['My dad was rushed to the hospital', 'I think my account was hacked', 'feeling really depressed today', 'this is an emergency']) {
      const n = turnNote({ ...P, humour: 100 }, sig({ text: t }))!
      expect(n, t).toMatch(/no humour/)
      expect(n).not.toMatch(/wit is welcome/)
    }
  })
  it('adapts to the task and recognises joking', () => {
    expect(turnNote(P, sig({ text: 'why is my wifi dropping', groups: ['system'] }))).toMatch(/Technical task: instructions first/)
    expect(turnNote(P, sig({ text: 'what did I spend this month', groups: ['finance'] }))).toMatch(/Work task/)
    expect(turnNote(P, sig({ text: 'how are you today' }))).toMatch(/Casual exchange/)
    expect(turnNote(P, sig({ text: 'oh sure, because deleting prod on a Friday is a great idea lol' }))).toMatch(/joking or being sarcastic/)
    expect(turnNote({ ...P, professional: true }, sig({ text: 'how are you today lol' }))).toBeNull()
  })
  it('notices repetition, voice, recent openings and how the humour lands', () => {
    expect(turnNote(P, sig({ text: 'what is on my calendar tomorrow', previousUser: ['What is on my calendar tomorrow?'] }))).toMatch(/asked this before[\s\S]*nod to the repetition/)
    expect(turnNote(P, sig({ voice: true }))).toMatch(/Spoken reply/)
    expect(turnNote(P, sig({ recentOpenings: ['Certainly, I have checked', 'Right away, here is'] }))).toMatch(/do not reuse[\s\S]*Certainly, I have checked/)
    expect(turnNote(P, sig({ text: 'how are you today', reception: -3 }))).toMatch(/not enjoyed the jokes/)
    expect(turnNote(P, sig({ text: 'how are you today', system: { cpu: 97, apps: 4 } }))).toMatch(/CPU is at 97%/)
    expect(turnNote({ ...P, contextual: false }, sig({ text: 'how are you today', system: { cpu: 97, apps: 4 } }))).not.toMatch(/CPU/)
  })
  it('reads reactions', () => {
    expect(reactionOf('haha good one')).toBe('liked')
    expect(reactionOf('not funny, just answer')).toBe('disliked')
    expect(reactionOf('ok thanks')).toBeNull()
    expect(openingOf('**Certainly.** Your schedule today has three events.')).toBe('Certainly.')
  })
})

describe('notification lines', () => {
  it('are plain in professional mode and for problems, varied otherwise', () => {
    expect(line({ ...P, professional: true }, 'battery-low', { pct: '12' })).toBe('Battery at 12%.')
    expect(line(P, 'job-failed', { title: 'Research' })).toBe('Could not finish: Research.')
    const a = line(P, 'battery-low', { pct: '12' })
    const b = line(P, 'battery-low', { pct: '12' }, [a])
    expect(a).not.toBe(b)
    expect(b).toMatch(/12%/)
  })
})

describe('wiring', () => {
  it('learns from reactions, and the tone note travels with the request without being stored', async () => {
    const h = harness()
    const svc = new PersonalityService({ repos: h.repos, settings: () => P, system: () => null })
    svc.observeUser('haha that was good')
    svc.observeUser('lol')
    expect(svc.reception()).toBe(2)
    svc.observeReply('Right away. Your calendar is clear.')
    const calls: RunParams[] = []
    const p: LLMProvider = {
      id: 'x',
      model: 'x',
      run: async (r) => (calls.push({ ...r, messages: structuredClone(r.messages) }), { message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] }, stopReason: 'end', model: 'x' } as TurnResult),
      complete: async () => '',
      ping: async () => undefined,
      listModels: async () => []
    }
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null, toneNote: (t) => svc.note(t) })
    const { conversationId, done } = o.send('how are you today')
    await done
    expect(JSON.stringify(calls[0].messages.at(-1))).toMatch(/\[Tone\][^"]*Casual exchange/)
    expect(JSON.stringify(h.repos.conversations.messages(conversationId))).not.toMatch(/\[Tone\]/)
  })
})
