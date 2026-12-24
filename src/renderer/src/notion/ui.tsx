// Small shared pieces of the Notion Intelligence screens.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BookOpen, CheckSquare, Database, ExternalLink, FileText, FolderKanban, Lightbulb, Lock, StickyNote, Target, User, CalendarDays } from 'lucide-react'
import { ROLE_LABEL, type NotionItem, type NotionRole } from '@shared/notion'
import { call, errText } from '../lib/rpc'

const ICON: Record<NotionRole, typeof FileText> = { project: FolderKanban, task: CheckSquare, goal: Target, contact: User, book: BookOpen, idea: Lightbulb, note: StickyNote, event: CalendarDays, other: FileText }
export const RoleIcon = ({ i, size = 14 }: { i: Pick<NotionItem, 'role' | 'object'>; size?: number }) => {
  const I = i.object === 'database' ? Database : ICON[i.role]
  return <I size={size} className="shrink-0 text-accent" aria-label={i.object === 'database' ? 'Database' : ROLE_LABEL[i.role]} />
}
export const day = (s: string | null) => (s ? new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '')
export const openInNotion = (url: string) => void call('app.openExternal', url)

export function useNotion<T>(fn: () => Promise<T>, deps: unknown[] = []): [T | null, () => void, string | null] {
  const [d, setD] = useState<T | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => void fn().then((x) => (setD(x), setErr(null)), (e) => setErr(errText(e))), deps)
  useEffect(() => {
    load()
    return window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'notion' && load())
  }, [load])
  return [d, load, err]
}

/** One page or database: what it is, where it sits, and the way back to the original. */
export function ItemLine({ i, onOpen, children, right, n }: { i: NotionItem; onOpen: (i: NotionItem) => void; children?: ReactNode; right?: ReactNode; n?: number }) {
  const meta = [i.parentTitle ? `in ${i.parentTitle}` : '', i.status, i.priority ? `priority ${i.priority}` : '', i.due ? `${i.dueName}: ${day(i.due)}` : '', `edited ${day(i.edited)}`].filter(Boolean).join(' · ')
  return (
    <div className="flex items-start gap-2 border-t border-white/5 py-1.5" data-testid="nt-item">
      {n !== undefined && <span className="mt-0.5 w-6 shrink-0 text-right text-[12px] text-accent tabular-nums">[{n}]</span>}
      <span className="mt-0.5"><RoleIcon i={i} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <button onClick={() => onOpen(i)} className="min-w-0 truncate text-left text-[13px] text-ink hover:text-accent" title={i.title}>{i.title}</button>
          {i.sensitive.length > 0 && <span className="flex shrink-0 items-center gap-1 text-[11px] text-[#e0a83a]" title={`Looks sensitive: ${i.sensitive.join(', ')}. Its text is not kept or shared with an AI.`}><Lock size={11} />Sensitive</span>}
        </div>
        <div className="truncate text-[11.5px] text-muted">{meta}</div>
        {children}
      </div>
      {right}
      <button className="mt-0.5 shrink-0 text-faint hover:text-accent" title="Open in Notion" aria-label={`Open ${i.title} in Notion`} onClick={() => openInNotion(i.url)}><ExternalLink size={13} /></button>
    </div>
  )
}
