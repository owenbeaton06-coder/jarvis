// Second Brain: the private index of your authorized folders. JARVIS reads these files to answer
// questions (and finds duplicates); it never edits, moves or deletes them. Mac only.
import { useEffect, useState } from 'react'
import { Copy, ExternalLink, FolderOpen, FolderPlus, Loader2, RefreshCw, Search, X } from 'lucide-react'
import type { LibraryFile, LibraryHit, LibraryStatus } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { load, send, toast, updateSettings, useStore } from '../state/store'
import { WsHeader } from '../components/WsHeader'

export function Library() {
  const web = window.jarvis.platform === 'web'
  const settings = useStore((s) => s.settings)
  const progress = useStore((s) => s.libraryProgress)
  const [st, setSt] = useState<LibraryStatus | null>(null)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<LibraryHit[] | null>(null)
  const [dupes, setDupes] = useState<LibraryFile[][] | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = () => call('library.status').then(setSt, () => undefined)
  useEffect(() => {
    if (!web) void refresh()
  }, [progress === null])

  if (web)
    return (
      <>
        <WsHeader title="Second Brain" />
        <div className="p-6 text-[14px] leading-relaxed text-muted">
          Your documents stay on your Mac: the JARVIS Mac app indexes the folders you authorize and searches them privately, without uploading them. On the website, ask JARVIS to “find everything about …” to search your notes, memories, projects, tasks, conversations and research.
        </div>
      </>
    )

  const folders = settings?.allowedFolders ?? []
  const addFolder = async () => {
    const f = await call('app.pickFolder')
    if (!f || folders.includes(f)) return
    await updateSettings({ allowedFolders: [...folders, f] })
    toast('Folder authorized. Indexing…')
    void call('library.reindex').then(setSt)
  }
  const removeFolder = async (f: string) => {
    if (!confirm(`Stop indexing “${f}”? Its entries are removed from the index (the files themselves are untouched). JARVIS also loses read access there.`)) return
    await updateSettings({ allowedFolders: folders.filter((x) => x !== f) })
    void call('library.reindex').then(setSt)
  }
  const search = async () => {
    if (!q.trim()) return setHits(null)
    setBusy(true)
    try {
      setHits(await call('library.search', q))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <WsHeader
        title="Second Brain"
        sub="A private index of the folders you authorize — searchable by meaning, on this Mac only. JARVIS reads these files but never changes, moves or deletes them."
        right={
          <button className="hud-btn flex items-center gap-1.5" disabled={!!progress || st?.indexing} onClick={() => void call('library.reindex').then(setSt, (e) => toast(errText(e), 'error'))}>
            <RefreshCw size={13} className={progress || st?.indexing ? 'animate-spin' : ''} /> Re-index
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <section className="mb-5 grid gap-3 md:grid-cols-[1.2fr_1fr]">
          <div className="rounded-sm border border-white/10 p-3">
            <div className="hud-label mb-2">Authorized folders</div>
            {!folders.length && <p className="mb-2 text-[13px] text-muted">None yet. Add the folders JARVIS may read (for example Documents/Projects).</p>}
            {folders.map((f) => (
              <div key={f} className="mb-1 flex items-center gap-2 text-[13px]">
                <FolderOpen size={13} className="text-accent" />
                <span className="flex-1 truncate text-ink/90">{f}</span>
                <button className="text-faint hover:text-crimson" onClick={() => void removeFolder(f)} aria-label={`Remove ${f}`}>
                  <X size={13} />
                </button>
              </div>
            ))}
            <button className="hud-btn mt-1 flex items-center gap-1.5" onClick={() => void addFolder()}>
              <FolderPlus size={13} /> Add folder
            </button>
          </div>
          <div className="rounded-sm border border-white/10 p-3 text-[13px]">
            <div className="hud-label mb-2">Index</div>
            {progress ? (
              <div className="mb-2">
                <div className="mb-1 text-muted">
                  Indexing {progress.done.toLocaleString()} of {progress.total.toLocaleString()} files…
                </div>
                <div className="h-1.5 rounded-full bg-white/5">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
                </div>
              </div>
            ) : null}
            {st && (
              <ul className="space-y-0.5 text-ink/90">
                <li>
                  <b className="data">{st.files.toLocaleString()}</b> documents · <b className="data">{st.passages.toLocaleString()}</b> passages
                </li>
                <li className="text-muted">{st.embedded < st.passages ? `${(st.passages - st.embedded).toLocaleString()} passages still being embedded` : 'Searchable by meaning and keywords'}</li>
                {st.unreadable > 0 && <li className="text-muted">{st.unreadable} file{st.unreadable === 1 ? '' : 's'} could not be read (scans without text, or too large)</li>}
                <li className="text-muted">{st.lastRun ? `Last indexed ${new Date(st.lastRun).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'Not indexed yet'}</li>
                {st.duplicates > 0 && (
                  <li>
                    <button className="text-amber underline" onClick={() => void call('library.duplicates').then(setDupes)}>
                      {st.duplicates} set{st.duplicates === 1 ? '' : 's'} of duplicate files
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        </section>

        <form className="mb-4 flex gap-2" onSubmit={(e) => (e.preventDefault(), void search())}>
          <div className="relative flex-1">
            <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
            <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Search your documents by meaning (e.g. “pricing decisions for Tickr”)…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <button className="hud-btn primary">{busy ? <Loader2 size={13} className="animate-spin" /> : 'Search'}</button>
          {q.trim() && (
            <button
              type="button"
              className="hud-btn"
              title="Ask JARVIS to answer from your documents and everything else it knows"
              onClick={() => {
                void send(`Find everything related to: ${q.trim()} (use library_search with scope "everything", then summarize what you found with the file names).`)
                useStore.setState({ workspace: null })
                void load.chat()
              }}
            >
              Ask JARVIS
            </button>
          )}
        </form>

        {hits && !hits.length && <p className="text-[13.5px] text-muted">Nothing relevant found in your indexed documents.</p>}
        <div className="space-y-2">
          {hits?.map((h) => (
            <div key={h.fileId} className="rounded-sm border border-white/10 p-3">
              <div className="mb-1 flex items-center gap-2">
                <span className="rounded-sm border border-white/10 px-1 text-[10.5px] text-muted uppercase">{h.kind}</span>
                <span className="flex-1 truncate text-[14px] text-ink">{h.name}</span>
                <button className="text-muted hover:text-accent" title="Open" onClick={() => void call('library.open', h.fileId).catch((e) => toast(errText(e), 'error'))}>
                  <ExternalLink size={13} />
                </button>
                <button className="text-muted hover:text-accent" title="Show in Finder" onClick={() => void call('library.reveal', h.fileId)}>
                  <FolderOpen size={13} />
                </button>
              </div>
              <div className="mb-1 truncate text-[11.5px] text-faint">{h.path}</div>
              <div className="line-clamp-4 text-[13px] leading-snug text-ink/80">{h.passage}</div>
            </div>
          ))}
        </div>

        {dupes && (
          <section className="mt-6">
            <div className="hud-label mb-2 flex items-center gap-1.5">
              <Copy size={12} /> Duplicates (identical contents)
            </div>
            <p className="mb-2 text-[12.5px] text-muted">JARVIS does not delete anything. Open a location to tidy up yourself, or ask JARVIS to move files (it will show you each move first).</p>
            {dupes.map((g, i) => (
              <div key={i} className="mb-2 rounded-sm border border-white/10 p-2.5">
                {g.map((f) => (
                  <div key={f.id} className="flex items-center gap-2 text-[12.5px]">
                    <span className="flex-1 truncate text-ink/90">{f.path}</span>
                    <span className="text-faint">{new Date(f.mtime).toLocaleDateString()}</span>
                    <button className="text-muted hover:text-accent" title="Show in Finder" onClick={() => void call('library.reveal', f.id)}>
                      <FolderOpen size={12} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </section>
        )}
      </div>
    </>
  )
}
