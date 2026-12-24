// Small shared pieces of the File Intelligence screens.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Archive, Code2, ExternalLink, File, FileText, FileType2, FolderOpen, Image, Lock, Music, Presentation, Sheet, Video } from 'lucide-react'
import { bytes, TYPE_LABEL, type FiFile, type FileType } from '@shared/fileintel'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

export const TYPE: Record<FileType, { color: string; icon: typeof File }> = {
  pdf: { color: '#ef6a5b', icon: FileType2 },
  word: { color: '#5b9bd5', icon: FileText },
  spreadsheet: { color: '#46b58a', icon: Sheet },
  presentation: { color: '#e8954a', icon: Presentation },
  text: { color: '#8fb4c4', icon: FileText },
  image: { color: '#b48ae0', icon: Image },
  video: { color: '#e07aa8', icon: Video },
  audio: { color: '#d3b84a', icon: Music },
  code: { color: '#4fc3d9', icon: Code2 },
  archive: { color: '#a58f77', icon: Archive },
  other: { color: '#6f8791', icon: File }
}
export const TypeIcon = ({ t, size = 15 }: { t: FileType; size?: number }) => {
  const I = TYPE[t].icon
  return <I size={size} style={{ color: TYPE[t].color }} className="shrink-0" aria-label={TYPE_LABEL[t]} />
}
/** The folder a file is in, without the long part every path shares. */
export const place = (f: { path: string; folder: string }) => {
  const root = f.folder.split(/[\\/]/).pop() ?? ''
  const rel = f.path.slice(f.folder.length + 1).split(/[\\/]/).slice(0, -1)
  return [root, ...rel].join(' › ')
}
export const base = (p: string) => p.split(/[\\/]/).pop() || p

export function useFiles<T>(fn: () => Promise<T>, deps: unknown[] = []): [T | null, () => void, string | null] {
  const [d, setD] = useState<T | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => void fn().then((x) => (setD(x), setErr(null)), (e) => setErr(errText(e))), deps)
  useEffect(() => {
    load()
    return window.jarvis.on((e) => e.type === 'data-changed' && (e.entity === 'files' || e.entity === 'documents') && load())
  }, [load])
  return [d, load, err]
}
export const run = async <T,>(p: Promise<T>, ok?: (r: T) => string | null): Promise<T | null> => {
  try {
    const r = await p
    const m = ok?.(r)
    if (m) toast(m)
    return r
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

export function FileLine({ f, right, children, onOpen, checked, onCheck, testid }: { f: FiFile; right?: ReactNode; children?: ReactNode; onOpen?: () => void; checked?: boolean; onCheck?: (v: boolean) => void; testid?: string }) {
  return (
    <div className="flex items-start gap-2 border-t border-white/5 py-1.5" data-testid={testid ?? 'fi-file'}>
      {onCheck && <input type="checkbox" className="mt-1 accent-[rgb(var(--accent-rgb))]" checked={!!checked} onChange={(e) => onCheck(e.target.checked)} aria-label={`Choose ${f.name}`} />}
      <span className="mt-0.5"><TypeIcon t={f.type} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {onOpen ? <button onClick={onOpen} className="min-w-0 truncate text-left text-[13px] text-ink hover:text-accent" title={f.path}>{f.name}</button> : <span className="min-w-0 truncate text-[13px] text-ink" title={f.path}>{f.name}</span>}
          {f.sensitive.length > 0 && <span className="flex shrink-0 items-center gap-1 text-[11px] text-[#e0a83a]" title={`Looks sensitive: ${f.sensitive.join(', ')}`}><Lock size={11} />Sensitive</span>}
        </div>
        <div className="truncate text-[11.5px] text-muted" title={f.path}>{place(f)} · {bytes(f.size)} · {new Date(f.modified).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</div>
        {children}
      </div>
      {right}
      <button className="mt-0.5 shrink-0 text-faint hover:text-accent" title="Open" aria-label={`Open ${f.name}`} onClick={() => void run(call('fi.open', f.id))}><ExternalLink size={13} /></button>
      <button className="mt-0.5 shrink-0 text-faint hover:text-accent" title="Show in folder" aria-label={`Show ${f.name} in its folder`} onClick={() => void run(call('fi.reveal', f.id))}><FolderOpen size={13} /></button>
    </div>
  )
}
export const Chip = ({ on, onClick, children, testid }: { on: boolean; onClick: () => void; children: ReactNode; testid?: string }) => (
  <button onClick={onClick} aria-pressed={on} data-testid={testid} className={`rounded border px-2 py-0.5 text-[12px] ${on ? 'border-accent/60 bg-accent/15 text-accent' : 'border-white/10 text-muted hover:text-ink'}`}>{children}</button>
)

/** Ask before any file text leaves this computer. */
export async function okToSend(names: string[]): Promise<boolean> {
  const i = await call('fi.aiInfo')
  if (!i.ready) {
    toast('Connect an AI provider in Settings first.', 'error')
    return false
  }
  return window.confirm(`Send parts of ${names.length === 1 ? `“${names[0]}”` : `${names.length} files`} to ${i.label} for this one request?\n\n${names.length > 1 ? `${names.slice(0, 8).join('\n')}\n\n` : ''}Files that look sensitive are never sent.`)
}
