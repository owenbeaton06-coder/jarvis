// One check on every request before it reaches an AI provider: the tool definitions and the message
// structure. A malformed request is never sent; the caller gets a specific diagnostic instead of a
// provider error (e.g. Groq's "Tools should have a name!" when a tool result has no matching call).
import type { Block, NeutralMessage, ToolSpec } from './provider'

/** OpenAI-style function names (OpenAI, Groq and most compatible servers); Anthropic allows the same set. */
export const TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/

export function validateTools(specs: unknown[]): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  specs.forEach((t, i) => {
    if (!t || typeof t !== 'object') return void problems.push(`tool #${i} is ${t === null ? 'null' : typeof t}`)
    const s = t as Partial<ToolSpec>
    const label = typeof s.name === 'string' && s.name ? s.name : `tool #${i}`
    if (typeof s.name !== 'string' || !s.name) problems.push(`${label} has no name`)
    else if (!TOOL_NAME.test(s.name)) problems.push(`${label}: name must match ${TOOL_NAME}`)
    else if (seen.has(s.name)) problems.push(`${label} is defined twice`)
    else seen.add(s.name)
    if (typeof s.description !== 'string' || !s.description.trim()) problems.push(`${label} has no description`)
    const schema = s.inputSchema as { type?: unknown; properties?: unknown } | undefined
    if (!schema || typeof schema !== 'object') problems.push(`${label} has no parameter schema`)
    else if (schema.type !== 'object') problems.push(`${label}: parameter schema must be an object schema`)
    else if (schema.properties !== undefined && (typeof schema.properties !== 'object' || schema.properties === null)) problems.push(`${label}: schema properties must be an object`)
  })
  return problems
}

/** Every tool result answers a call in the assistant message right before it; every call is answered;
 *  the request starts with the user and ends with the user (a request or tool results). */
export function validateMessages(messages: NeutralMessage[]): string[] {
  const problems: string[] = []
  if (!messages.length) return ['the request has no messages']
  if (messages[0].role !== 'user') problems.push('the request does not start with a user message')
  if (messages[messages.length - 1].role !== 'user') problems.push('the request does not end with a user message')
  messages.forEach((m, i) => {
    if (i > 0 && messages[i - 1].role === m.role) problems.push(`messages ${i - 1} and ${i} are both ${m.role}`)
    if (!m.content.length) problems.push(`message ${i} is empty`)
    for (const b of m.content) {
      if (b.type === 'tool_use' && (!b.name || !TOOL_NAME.test(b.name))) problems.push(`message ${i} calls a tool without a valid name`)
      if (b.type === 'tool_use' && !b.id) problems.push(`message ${i} has a tool call without an id`)
    }
    const results = m.content.filter((b): b is Extract<Block, { type: 'tool_result' }> => b.type === 'tool_result')
    if (results.length) {
      const prev = messages[i - 1]
      const calls = new Set(prev?.role === 'assistant' ? prev.content.filter((b) => b.type === 'tool_use').map((b) => (b as { id: string }).id) : [])
      for (const r of results) if (!calls.has(r.toolUseId)) problems.push(`message ${i} has a tool result (${r.toolUseId.slice(0, 12)}) without a matching call before it`)
    }
    if (m.role === 'assistant') {
      const calls = m.content.filter((b) => b.type === 'tool_use').map((b) => (b as { id: string }).id)
      const next = messages[i + 1]
      const answered = new Set(next?.content.filter((b) => b.type === 'tool_result').map((b) => (b as { toolUseId: string }).toolUseId) ?? [])
      for (const id of calls) if (!answered.has(id)) problems.push(`message ${i} has a tool call (${id.slice(0, 12)}) with no result after it`)
    }
  })
  return problems
}

/** A content-free picture of a request for the diagnostic log: roles, block kinds and tool names. */
export function describeRequest(messages: NeutralMessage[], tools: ToolSpec[]): string {
  const shape = messages.map((m) => `${m.role}[${m.content.map((b) => (b.type === 'tool_use' ? `call:${b.name}` : b.type === 'tool_result' ? 'result' : b.type)).join(',')}]`).join(' ')
  return `${messages.length} messages: ${shape} | tools: ${tools.map((t) => t.name).join(',')}`
}
