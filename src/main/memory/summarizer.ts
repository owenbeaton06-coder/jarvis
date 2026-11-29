import type { LLMProvider } from '../llm/provider'

const SUMMARY_SYSTEM = `You maintain the running memory of a conversation between a user and their assistant, JARVIS.
Write a compact summary that lets JARVIS continue seamlessly: the user's goals, decisions made, facts and numbers established, actions JARVIS took (and their results), open questions and pending follow-ups. Use terse bullet points. Keep names, dates, ids and file paths exact. Omit pleasantries. Maximum ~350 words.`

export async function summarize(provider: LLMProvider, previous: string | null, transcript: string): Promise<string> {
  const prompt = `${previous ? `Existing summary of even earlier turns:\n${previous}\n\n` : ''}New turns to fold in:\n${transcript}\n\nReturn the updated summary only.`
  return (await provider.complete({ system: SUMMARY_SYSTEM, prompt, maxTokens: 2000 })).trim()
}
