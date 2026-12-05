import { openDatabase, type Db } from './client'
import { SettingsRepo } from './repos/settings'
import { MemoryRepo } from './repos/memories'
import { TaskRepo } from './repos/tasks'
import { NoteRepo } from './repos/notes'
import { ConversationRepo } from './repos/conversations'
import { ActivityRepo } from './repos/activity'
import { ReportRepo } from './repos/reports'
import { EpisodeRepo } from './repos/episodes'
import { ProjectRepo } from './repos/projects'
import { NotificationRepo } from './repos/notifications'
import { VisualRepo } from './repos/visual'
import { JobRepo } from './repos/jobs'

export interface Repos {
  db: Db
  settings: SettingsRepo
  memories: MemoryRepo
  tasks: TaskRepo
  notes: NoteRepo
  conversations: ConversationRepo
  activity: ActivityRepo
  reports: ReportRepo
  episodes: EpisodeRepo
  projects: ProjectRepo
  notifications: NotificationRepo
  visual: VisualRepo
  jobs: JobRepo
}

export function createRepos(path: string): Repos {
  const db = openDatabase(path)
  return {
    db,
    settings: new SettingsRepo(db),
    memories: new MemoryRepo(db),
    tasks: new TaskRepo(db),
    notes: new NoteRepo(db),
    conversations: new ConversationRepo(db),
    activity: new ActivityRepo(db),
    reports: new ReportRepo(db),
    episodes: new EpisodeRepo(db),
    projects: new ProjectRepo(db),
    notifications: new NotificationRepo(db),
    visual: new VisualRepo(db),
    jobs: new JobRepo(db)
  }
}
