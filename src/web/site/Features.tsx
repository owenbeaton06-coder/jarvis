import { Section } from './ui'

const AVAILABLE: [string, string[]][] = [
  ['Conversation', ['Streaming conversation with tools and approvals', 'Rolling summaries keep long conversations coherent', 'Image understanding on the Mac and the web', 'Document analysis (PDF, Word, text) in the Mac app']],
  ['Memory', ['Semantic recall of preferences, decisions, goals, people and workflows', 'Summaries of past conversations, so “what did we decide?” works', 'Importance, temporary (“today only”) memories, and a review queue for sensitive details', 'Search, edit and delete everything JARVIS remembers']],
  ['Voice (Mac)', ['On-device “Hey JARVIS” wake word', 'Its own British voice, generated on the Mac (JARVIS Original Voice)', 'Fast cloud or fully on-device transcription', 'Interrupt JARVIS mid-sentence with the wake word']],
  ['Research', ['Web, news, company and comparison reports', 'Every claim cited with its source', 'Reports saved to your account and turned into notes']],
  ['Productivity', ['Tasks with priorities, lists and due dates', 'Notes with categories and full-text search', 'Projects that group tasks and notes', 'A daily briefing: weather, schedule, tasks, reminders and news', 'A notification list shared across devices']],
  ['Mail & calendar (Mac)', ['Gmail: inbox overview, search, threads, priority ranking, drafts; sending only after you confirm', 'Google Calendar and macOS Calendar: view, create, edit, conflict warnings, 7-day view', 'macOS Reminders']],
  ['Your Mac', ['Open apps and websites; launch your development environment', 'Find, read, create, move and trash files (with approval)', 'Run your own scripts and shell commands, always shown first', 'Live system monitor: CPU, memory, disk, battery, network, apps', 'Menu-bar access and a global shortcut']],
  ['Account', ['One account for the Mac app and the website', 'Offline-first sync with conflict copies — nothing lost silently', 'Shared, encrypted API keys', 'Devices and sessions you can revoke; full account deletion']]
]

const COMING = [
  ['JARVIS Vision', 'Snapshot and live camera understanding: documents, objects, troubleshooting, spatial questions — with an always-visible camera indicator.'],
  ['Screen awareness', 'Explain the error, page or code on your screen, captured only when you ask.'],
  ['Agent mode', 'Give JARVIS an objective; watch it plan, execute, pause for approvals and report honestly.'],
  ['Workflow builder', 'Visual automations: triggers, AI steps, conditions and notifications, with test runs and history.'],
  ['Second Brain', 'Semantic search and Q&A across your authorised documents and notes.'],
  ['Timeline & knowledge graph', 'A visual history of decisions and discoveries, and the connections between your projects, people and documents.'],
  ['Financial intelligence', 'Read-only budgets, subscriptions and portfolio insights — never trades or transfers.'],
  ['Floating companion', 'Summon a lightweight JARVIS over any app with a shortcut.']
]

export function Features() {
  return (
    <>
      <Section kicker="Features" title="Everything JARVIS does today.">
        <div className="grid gap-4 md:grid-cols-2">
          {AVAILABLE.map(([title, items]) => (
            <div key={title} className="site-card p-6">
              <h3 className="site-h2 mb-4 !text-[13px]">{title}</h3>
              <ul className="space-y-2 text-[15px] text-ink/85">
                {items.map((i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-accent">▸</span>
                    {i}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Section>
      <Section kicker="In development" title="What's being built next.">
        <p className="site-lede mb-8 max-w-3xl">These are on the roadmap and not yet available. They will appear here as “available” only once they work end to end.</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {COMING.map(([t, b]) => (
            <div key={t} className="site-card p-5 opacity-90">
              <div className="mb-2 inline-block rounded-sm border border-amber/40 px-1.5 text-[11px] tracking-wider text-amber uppercase">In development</div>
              <h3 className="mb-2 text-[16px] font-semibold text-ink">{t}</h3>
              <p className="text-[14px] text-muted">{b}</p>
            </div>
          ))}
        </div>
      </Section>
    </>
  )
}
