// Background AI work: which tools an unattended job may use at each autonomy level, and the
// instructions it runs under. Nothing here can show an approval card: tools that would need one
// are simply not available in the background, so a job reports what it needs instead.
import type { AutonomySettings } from '@shared/jobs'
import type { Settings } from '@shared/types'
import { effectiveMode, type Tool } from '../tools/registry'

const READ = /(_list|_search|_get|_read|_status|status$|_overview|headlines|^weather_get$|^daily_briefing$|_conflicts$|^search_calendar_events$|^get_calendar_event$|^list_calendars$|^web_search$|^web_read$|^library_search$|^memory_search$|^notes_get$|^project_overview$|^gmail_priority$|^gmail_(search|read|thread)$)/
/** Writes that only touch JARVIS's own records (reversible drafts and notes). */
const DRAFTS = new Set(['notes_create', 'tasks_add', 'memory_save'])
/** Never unattended: acting on the computer, other apps, the browser, the camera or the screen. */
const NEVER_CATEGORIES = new Set(['desktop', 'accessibility', 'browser', 'vision', 'system', 'files'])

export function backgroundToolFilter(tool: Tool | undefined, settings: Settings, a: AutonomySettings): string | null {
  if (!tool) return 'unknown tool'
  if (tool.risk === 'always-confirm') return 'it always needs your confirmation, which is not possible in a background job'
  if (effectiveMode(tool, settings) !== 'auto') return 'your settings require approval for it'
  if (NEVER_CATEGORIES.has(tool.category ?? 'system')) return 'background jobs do not operate the computer, apps, browser, camera or screen'
  if (tool.name === 'schedule_job') return a.level >= 4 ? null : 'creating follow-up jobs needs autonomy level 4'
  const read = READ.test(tool.name)
  if (a.level === 1) return read ? null : 'autonomy level 1 (Observe) allows reading only'
  if (a.level === 2) return read || DRAFTS.has(tool.name) ? null : 'autonomy level 2 (Recommend) allows reading and drafting only'
  return null // levels 3–4: reversible actions on JARVIS's own data and research
}

export const BACKGROUND_INSTRUCTIONS = `# Background job
You are running a scheduled background job. The user is not watching and cannot answer questions or approve anything now.
- Do the work with the tools available to you, then end with a concise result: what you found or did, with sources where relevant.
- Only claim something was done if a tool result confirms it. Mark guesses as guesses.
- If you cannot finish without the user's approval or information, start your final message with "NEEDS APPROVAL:" or "NEEDS INPUT:" and say exactly what is needed. Do not pretend to have done it.
- Tools that act on the computer, send messages, or delete things are not available here by design.`
