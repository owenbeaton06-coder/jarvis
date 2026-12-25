// The complete tool set with permission-manager categories and mode availability.
import type { Tool } from './registry'
import { coreTools } from './core'
import { infoTools } from './info'
import { desktopTools } from './desktop'
import { automationTools } from './automation'
import { emailTools } from './email'
import { browserTools } from './browser'
import { visionTools } from './vision'
import { systemTools } from './system'
import { visualTools } from './visual'
import { jobTools } from './jobs'
import { financeTools } from './finance'
import { tickrTools } from './tickr'
import { pluginTools } from './plugins'
import { archiveTools } from './archive'
import { studioTools } from './studio'
import { documentTools } from './documents'
import { performanceTools } from './performance'
import { chessTools } from './chess'
import { scienceTools } from './science'
import { designTools } from './design'
import { webTools } from './web'
import { looksTools } from './looks'
import { engineeringTools } from './engineering'
import { devcentreTools } from './devcentre'
import { sysintelTools } from './sysintel'
import { anomalyTools } from './anomaly'
import { securityTools } from './security'
import { operationsTools } from './operations'
import { centreTools } from './centre'
import { fileIntelTools } from './fileintel'
import { planetLabTools } from './planetlab'
import { worldSimTools } from './worldsim'
import { siiTools } from './sii'
import { videoTools } from './video'
import { knowledgeTools } from './knowledge'
import { workforceTools } from './workforce'
import { hockeyTools } from './hockey'
import { sonicTools } from './sonic'
import { commsTools } from './comms'
import { devusageTools } from './devusage'
import { archiveIntelTools } from './archiveIntel'
import { contactsTools } from './contacts'

type Category = NonNullable<Tool['category']>
const CATEGORY: Record<string, Category> = {
  memory_save: 'memory', memory_search: 'memory', memory_update: 'memory', memory_forget: 'memory',
  tasks_list: 'productivity', project_overview: 'productivity', tasks_add: 'productivity', tasks_update: 'productivity', tasks_complete: 'productivity', tasks_delete: 'productivity',
  notes_create: 'productivity', notes_search: 'productivity', notes_get: 'productivity', notes_update: 'productivity', notes_delete: 'productivity',
  gmail_priority: 'email', web_search: 'information', web_read: 'information', news_headlines: 'information', weather_get: 'information', daily_briefing: 'information',
  calendar_list: 'calendar', calendar_create: 'calendar', update_calendar_event: 'calendar', search_calendar_events: 'calendar', get_calendar_event: 'calendar', list_calendars: 'calendar', delete_calendar_event: 'calendar', remove_calendar: 'calendar', calendar_conflicts: 'calendar', reminders_list: 'calendar', reminders_create: 'calendar', reminders_complete: 'calendar',
  system_status: 'system',
  open_app: 'desktop', list_apps: 'desktop', open_url: 'desktop', launch_dev_environment: 'desktop', media_control: 'desktop', reveal_in_finder: 'desktop', run_script: 'desktop', shell_run: 'desktop',
  pick_file: 'files', file_read: 'files', file_list: 'files', file_search: 'files', file_create: 'files', file_move: 'files', file_trash: 'files'
}

/** Operations that change the computer beyond opening things: only offered in COMMAND mode. */
export const COMMAND_ONLY = new Set(['shell_run', 'run_script', 'file_move', 'file_trash'])

export const ALL_TOOLS: Tool[] = [...coreTools, ...infoTools, ...desktopTools, ...automationTools, ...emailTools, ...browserTools, ...visionTools, ...systemTools, ...visualTools, ...jobTools, ...financeTools,
  ...tickrTools, ...fileIntelTools, ...pluginTools, ...archiveTools, ...studioTools, ...documentTools, ...performanceTools, ...chessTools, ...scienceTools, ...designTools, ...webTools, ...looksTools, ...engineeringTools, ...devcentreTools, ...sysintelTools, ...anomalyTools, ...securityTools, ...operationsTools, ...centreTools, ...planetLabTools, ...worldSimTools, ...siiTools, ...videoTools, ...knowledgeTools, ...workforceTools, ...hockeyTools, ...sonicTools, ...commsTools, ...devusageTools, ...archiveIntelTools, ...contactsTools].map((t) => ({
  ...t,
  category: t.category ?? CATEGORY[t.name] ?? 'system',
  modes: COMMAND_ONLY.has(t.name) ? ['command'] : t.modes
}))
