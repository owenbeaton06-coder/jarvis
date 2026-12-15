import { describe, expect, it } from 'vitest'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { harness } from './helpers'

describe('tool routing', () => {
  it('always includes memory and picks groups from the request', () => {
    expect([...routeGroups("What's the weather tomorrow?", 'standby')].sort()).toEqual(['calendar', 'information', 'memory'])
    expect(routeGroups('Add a task to renew my passport', 'standby').has('productivity')).toBe(true)
    expect(routeGroups('Any important email from Sarah?', 'standby').has('email')).toBe(true)
    expect(routeGroups('Open Spotify and play something', 'standby').has('desktop')).toBe(true)
    expect(routeGroups('Summarize the PDF in my downloads', 'standby').has('files')).toBe(true)
    expect(routeGroups('How is my battery doing?', 'standby').has('system')).toBe(true)
  })
  it('routes messages and phone calls to Communications, and not unrelated sentences', () => {
    for (const q of ['Text Sam that I am running late', 'Send a message to mom', 'Any unread messages?', 'Who texted me today?', 'Read my iMessages', 'Call the dentist and book a cleaning for next week', 'Phone the restaurant and ask if they have a table', 'Give the pharmacy a call', 'Make a call to +1 416 555 0100', 'Did the AI call finish?']) expect(routeGroups(q, 'standby').has('comms'), q).toBe(true)
    for (const q of ['What is on my calendar today?', 'How is McDavid doing this season?', 'Compose a cinematic piece from my beep', 'What is the weather tomorrow?', 'Play some music']) expect(routeGroups(q, 'standby').has('comms'), q).toBe(false)
  })

  it('routes sound and music requests to Sonic Intelligence, and not everyday sentences', () => {
    for (const q of ['Analyse this sound', 'Compose a cinematic piece from my beep', 'Find the cinematic composition we created last week', 'Write a melody in D minor', 'Turn my recording into a jazz track', 'What frequency is beep.wav?', 'Show me the spectrogram', 'Make the strings louder in the mix and re-render', 'Export the stems', 'Explain the chord progression', 'Generate a sound effect of rain with ElevenLabs', 'Run an FFT on it', 'Create music for my video intro']) expect(routeGroups(q, 'standby').has('sonic'), q).toBe(true)
    for (const q of ['What is on my calendar today?', 'Email Sam about the meeting', 'How is McDavid doing this season?', 'Add milk to my list', 'What is the weather tomorrow?', 'Turn up the volume']) expect(routeGroups(q, 'standby').has('sonic'), q).toBe(false)
  })

  it('routes hockey questions to the hockey tools, and only those', () => {
    for (const q of ['How is McDavid doing this season?', 'Who are the top prospects in the OHL?', 'Show me the 2027 mock draft', 'Explain the 1-3-1 trap system', 'What is a good Corsi?', 'Compare the Leafs and the Habs power play', 'Log my hockey game: 1 goal 2 assists', 'Who leads Liiga in scoring?', 'How is Frölunda doing in the SHL?', 'Write a scouting report on Gavin McKenna', 'Add him to my prospect watchlist', 'Who starred at the World Juniors?', 'Analyse my hockey footage', 'Find hidden gems in the KHL', 'Compare goaltenders by GSAx', 'Build a five-year franchise rebuild for the Sabres', 'Find players with similar playing styles to Makar', 'Who are the all-time leaders in goals?', 'Give me game prep for the Leafs against Montreal']) expect(routeGroups(q, 'standby').has('hockey'), q).toBe(true)
    for (const q of ['Center this div in my React app', 'When are the stars visible tonight?', 'What are the capitals of Europe?', 'Email the senators office', 'Any breakout stocks today?', 'What are our business prospects?', 'Add NVDA to my watchlist', 'Show my stock watchlist']) expect(routeGroups(q, 'standby').has('hockey'), q).toBe(false)
  })
  it('keeps recent groups for follow-ups and widens by mode', () => {
    expect(routeGroups('yes, send it', 'standby', ['email']).has('email')).toBe(true)
    const cmd = routeGroups('hello', 'command')
    for (const g of ['desktop', 'files', 'system']) expect(cmd.has(g as never)).toBe(true)
    expect(routeGroups('hello', 'intelligence').has('information')).toBe(true)
  })
  it('cuts what each request carries', () => {
    const { registry } = harness()
    const all = JSON.stringify(registry.specs('standby')).length
    const routed = JSON.stringify(registry.specs('standby', routeGroups("What's the weather in Toronto?", 'standby'))).length
    expect(routed).toBeLessThan(all / 3)
  })
})

import { fitToBudget, requestBudget } from '../../src/main/llm/orchestrator'
import type { NeutralMessage } from '../../src/main/llm/provider'

describe('request budget', () => {
  const big = 'x'.repeat(16000)
  const msgs: NeutralMessage[] = [
    { role: 'user', content: [{ type: 'text', text: 'old question' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'old answer' }] },
    { role: 'user', content: [{ type: 'text', text: 'Find NASA news' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'web_search', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', toolUseId: 'a', content: big }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'b', name: 'web_search', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', toolUseId: 'b', content: big }] }
  ]
  it('keeps Groq requests under budget by trimming older tool results first, without touching the originals', () => {
    const out = fitToBudget('system', msgs, [], requestBudget('groq'))
    expect(JSON.stringify(out).length / 3.5).toBeLessThan(5500)
    const results = out.flatMap((m) => m.content).filter((b) => b.type === 'tool_result') as { content: string }[]
    expect(results[0].content.length).toBeLessThan(700)
    expect(results[1].content.length).toBeGreaterThan(2000) // the newest keeps more
    expect((msgs[4].content[0] as { content: string }).content).toBe(big)
  })
  it('leaves other providers untouched', () => {
    expect(fitToBudget('system', msgs, [], requestBudget('anthropic'))).toBe(msgs)
  })
})
