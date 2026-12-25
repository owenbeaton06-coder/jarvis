// The core team: ten roles the Intelligence Centre always shows. Each one is a real agent of the Agent Workforce
// (src/shared/workforce.ts); this list only says which agent holds which role.
export interface CoreRole { role: string; agentId: string; does: string }
export const CORE_TEAM: CoreRole[] = [
  { role: 'Research', agentId: 'web-research', does: 'Finds and reads sources, with citations' },
  { role: 'Software Engineering', agentId: 'development', does: 'Builds features in separate branches, with your approval' },
  { role: 'Financial Analysis', agentId: 'portfolio-analysis', does: 'Analyses your money and holdings. Never trades' },
  { role: 'Scientific Research', agentId: 'scientific-research', does: 'Works with papers and planet data' },
  { role: 'Personal Assistant', agentId: 'personal-assistant', does: 'Prepares your day from tasks and calendar' },
  { role: 'Cybersecurity Monitoring', agentId: 'cybersecurity', does: 'Watches accounts, keys and permissions. Advises only' },
  { role: 'Memory Management', agentId: 'memory-management', does: 'Finds duplicate, old and conflicting memories' },
  { role: 'Data Analysis', agentId: 'data-analysis', does: 'Turns records into checked figures' },
  { role: 'Strategic Planning', agentId: 'strategic-planning', does: 'Plans objectives and compares options' },
  { role: 'File Intelligence', agentId: 'file-intelligence', does: 'Finds and connects your indexed files' }
]
