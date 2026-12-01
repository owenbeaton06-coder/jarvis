// JARVIS: the first Owen Corp product.
import type { AppManifest } from '../registry'

export const jarvisManifest: AppManifest = {
  id: 'jarvis',
  name: 'JARVIS',
  description: 'Personal AI operating system for macOS and the web: conversation, memory, research, tasks, projects and Mac automation.',
  firstParty: true,
  client: 'public',
  origins: [],
  scopes: ['profile:read', 'app-data', 'memory.shared:read', 'memory.shared:write', 'billing:read', 'ai:use', 'computer.browser'],
  features: [
    { id: 'chat', name: 'Conversation', requires: 'jarvis:free' },
    { id: 'sync', name: 'Sync between Mac and web', requires: 'jarvis:plus' },
    { id: 'gmail', name: 'Gmail and Google Calendar', requires: 'jarvis:plus' },
    { id: 'browser', name: 'Browser automation (Safari)', requires: 'jarvis:free' },
    { id: 'agents', name: 'Agent mode', requires: 'jarvis:pro' },
    { id: 'vision', name: 'JARVIS Vision', requires: 'jarvis:pro' },
    { id: 'workflows', name: 'Workflow builder', requires: 'jarvis:pro' },
    { id: 'multi-agent', name: 'Multi-agent coordination', requires: 'jarvis:ultra' }
  ],
  data: { namespace: 'jarvis', sharedReads: ['preference', 'instruction', 'objective', 'project', 'decision'] },
  platforms: ['macos', 'web']
}
