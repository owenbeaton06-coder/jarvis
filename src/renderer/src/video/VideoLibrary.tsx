// VIDEO LIBRARY: every video JARVIS watched, filterable by subject, when it was watched, length and
// channel, and sortable. Clicking a thumbnail opens the video: summary, timestamped key points (open the
// video at that moment), how to apply it to your life (personal, AI-generated, from your goals and
// profile, with "add as task"), topics, the frames JARVIS saw, and a box to ask about it.
import { useMemo, useState } from 'react'
import { ArrowLeft, Clock, ExternalLink, Film, ListPlus, Loader2, MessageSquare, Plus, RefreshCw, Search, Sparkles, Trash2, X } from 'lucide-react'
import type { VideoCard } from '@shared/video'
import { SUBJECTS, fmtTime } from '@shared/video'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { useLive } from '../sii/ui'

type Sort = 'watched-desc' | 'watched-asc' | 'longest' | 'shortest' | 'title' | 'published'
const WHEN = [
  { id: 'all', label: 'Any time', days: Infinity },
  { id: '7', label: 'This week', days: 7 },
  { id: '30', label: 'This month', days: 30 },
  { id: '365', label: 'This year', days: 365 }
] as const
const LENGTH = [
  { id: 'all', label: 'Any length', min: 0, max: Infinity },
  { id: 'short', label: 'Under 10 min', min: 0, max: 600 },
  { id: 'medium', label: '10–60 min', min: 600, max: 3600 },
  { id: 'long', label: 'Over 1 hour', min: 3600, max: Infinity }
] as const

const at = (url: string | null, t: number) => {
  if (!url) return null
  if (/youtube\.com|youtu\.be/.test(url)) return `${url}${url.includes('?') ? '&' : '?'}t=${Math.floor(t)}s`
  return url
}

export function VideoLibrary() {
  const vids = useLive(() => call('video.list'), [], ['notes', 'memories'])
  const dl = useLive(() => call('video.downloader'), [])
  // Opened from Memory on a particular video: show its page first.
  const [open, setOpen] = useState<number | null>(() => {
    const f = useStore.getState().videoFocus
    if (f !== null) useStore.setState({ videoFocus: null })
    return f
  })
  const [q, setQ] = useState('')
  const [subject, setSubject] = useState<string>('all')
  const [when, setWhen] = useState<(typeof WHEN)[number]['id']>('all')
  const [len, setLen] = useState<(typeof LENGTH)[number]['id']>('all')
  const [channel, setChannel] = useState('all')
  const [sort, setSort] = useState<Sort>('watched-desc')
  const [url, setUrl] = useState('')
  const [watching, setWatching] = useState(false)

  const all = vids.data ?? []
  const subjects = useMemo(() => {
    const c = new Map<string, number>()
    for (const v of all) c.set(v.subject, (c.get(v.subject) ?? 0) + 1)
    return [...c].sort((a, b) => SUBJECTS.indexOf(a[0] as never) - SUBJECTS.indexOf(b[0] as never))
  }, [all])
  const channels = useMemo(() => [...new Set(all.map((v) => v.channel).filter((x): x is string => !!x))].sort(), [all])
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const w = WHEN.find((x) => x.id === when)!
    const l = LENGTH.find((x) => x.id === len)!
    const out = all.filter(
      (v) =>
        (subject === 'all' || v.subject === subject) &&
        (channel === 'all' || v.channel === channel) &&
        Date.now() - Date.parse(v.createdAt) <= w.days * 86_400_000 &&
        v.durationSec >= l.min &&
        v.durationSec < l.max &&
        (!needle || `${v.title} ${v.channel ?? ''} ${v.topics.join(' ')} ${v.summary} ${v.subject}`.toLowerCase().includes(needle))
    )
    const by: Record<Sort, (a: VideoCard, b: VideoCard) => number> = {
      'watched-desc': (a, b) => b.createdAt.localeCompare(a.createdAt),
      'watched-asc': (a, b) => a.createdAt.localeCompare(b.createdAt),
      longest: (a, b) => b.durationSec - a.durationSec,
      shortest: (a, b) => a.durationSec - b.durationSec,
      title: (a, b) => a.title.localeCompare(b.title),
      published: (a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')
    }
    return [...out].sort(by[sort])
  }, [all, q, subject, when, len, channel, sort])
  const filtered = subject !== 'all' || when !== 'all' || len !== 'all' || channel !== 'all' || !!q.trim()

  const watch = async () => {
    if (!url.trim()) return
    setWatching(true)
    try {
      const r = await call('video.watch', url.trim())
      toast(r.reused ? `Already watched: ${r.title}` : `Watched: ${r.title}`, 'info')
      setUrl('')
      vids.reload()
      setOpen(r.id)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setWatching(false)
    }
  }

  if (open !== null) return <VideoDetail id={open} onBack={() => (setOpen(null), vids.reload())} />
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="video-library">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/[0.06] px-4 py-2.5">
        <Film size={14} className="text-accent" />
        <span className="font-display text-[11px] tracking-[0.24em] text-ink uppercase">Videos JARVIS watched</span>
        <span className="text-[11.5px] text-muted">{all.length} video{all.length === 1 ? '' : 's'}</span>
        <form
          className="ml-auto flex min-w-[320px] flex-1 items-center gap-1.5 md:max-w-[520px]"
          onSubmit={(e) => {
            e.preventDefault()
            void watch()
          }}
        >
          <input className="hud-input min-w-0 flex-1 !py-1" placeholder="Paste a video link (YouTube, Vimeo, TikTok…) to watch" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Video link" disabled={watching} />
          <button className="hud-btn primary flex items-center gap-1 !py-1" disabled={watching || !url.trim()}>
            {watching ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} {watching ? 'Watching…' : 'Watch'}
          </button>
        </form>
      </div>
      {dl.data && !dl.data.installed && <div className="shrink-0 px-4 py-1.5 text-[11.5px] text-amber">Online videos need the video downloader: ask JARVIS to “install the video downloader” (you approve it first). Video files on this Mac work already.</div>}
      {/* Filters */}
      <div className="shrink-0 space-y-2 border-b border-white/[0.06] px-4 py-2.5" aria-label="Filters">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search size={12} className="absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
            <input className="hud-input !w-60 !py-1 !pl-7" placeholder="Search titles, topics, summaries…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search videos" />
          </div>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={when} onChange={(e) => setWhen(e.target.value as typeof when)} aria-label="Watched">
            {WHEN.map((w) => <option key={w.id} value={w.id}>Watched: {w.label}</option>)}
          </select>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={len} onChange={(e) => setLen(e.target.value as typeof len)} aria-label="Length">
            {LENGTH.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Channel">
            <option value="all">All channels</option>
            {channels.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
            <option value="watched-desc">Newest watched</option>
            <option value="watched-asc">Oldest watched</option>
            <option value="published">Newest published</option>
            <option value="longest">Longest</option>
            <option value="shortest">Shortest</option>
            <option value="title">Title A–Z</option>
          </select>
          {filtered && (
            <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={() => (setQ(''), setSubject('all'), setWhen('all'), setLen('all'), setChannel('all'))}>
              <X size={11} /> Clear filters
            </button>
          )}
          <span className="ml-auto text-[11px] text-faint">{list.length} shown</span>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Subject">
          <button onClick={() => setSubject('all')} aria-pressed={subject === 'all'} className={`rounded-sm border px-2 py-0.5 text-[11.5px] ${subject === 'all' ? 'border-[rgba(var(--accent-rgb),0.5)] bg-accent-soft text-accent' : 'border-white/10 text-muted hover:text-ink'}`}>
            All subjects
          </button>
          {subjects.map(([s, n]) => (
            <button key={s} onClick={() => setSubject(s)} aria-pressed={subject === s} className={`rounded-sm border px-2 py-0.5 text-[11.5px] ${subject === s ? 'border-[rgba(var(--accent-rgb),0.5)] bg-accent-soft text-accent' : 'border-white/10 text-muted hover:text-ink'}`}>
              {s} <span className="text-faint">{n}</span>
            </button>
          ))}
        </div>
      </div>
      {/* Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {vids.error && <div className="text-[12.5px] text-crimson">{vids.error}</div>}
        {!vids.data && !vids.error && <div className="text-[12.5px] text-muted">Loading…</div>}
        {vids.data && !all.length && (
          <div className="mx-auto mt-10 max-w-md text-center text-[13px] text-muted">
            No videos yet. Paste a link above, or ask JARVIS to “watch this video” in chat — it keeps what it learns here, in Notes and in memory.
          </div>
        )}
        {vids.data && all.length > 0 && !list.length && <div className="text-[12.5px] text-muted">No videos match these filters.</div>}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
          {list.map((v) => (
            <button key={v.id} onClick={() => setOpen(v.id)} className="group overflow-hidden rounded-sm border border-white/[0.08] bg-[rgba(4,14,26,0.6)] text-left transition hover:border-[rgba(var(--accent-rgb),0.45)] hover:shadow-[0_0_18px_-6px_rgba(var(--accent-rgb),0.6)]" data-testid={`video-card-${v.id}`}>
              <div className="relative aspect-video w-full bg-black/60">
                {v.thumb ? <img src={v.thumb} alt="" className="h-full w-full object-cover transition group-hover:scale-[1.02]" /> : <div className="flex h-full items-center justify-center text-faint"><Film size={28} /></div>}
                <span className="absolute right-1.5 bottom-1.5 rounded-sm bg-black/75 px-1.5 py-px font-mono text-[10.5px] text-white">{fmtTime(v.durationSec)}</span>
                <span className="absolute top-1.5 left-1.5 rounded-sm bg-black/70 px-1.5 py-px font-display text-[8.5px] tracking-[0.14em] text-accent uppercase">{v.subject}</span>
                {v.status === 'failed' && <span className="absolute inset-x-0 bottom-0 bg-crimson/80 px-2 py-0.5 text-[10.5px] text-white">Could not be watched</span>}
              </div>
              <div className="p-2.5">
                <div className="line-clamp-2 text-[12.5px] leading-snug text-ink">{v.title}</div>
                <div className="mt-0.5 truncate text-[11px] text-muted">{v.channel ?? (v.url ? new URL(v.url).hostname : 'File on this Mac')}</div>
                <div className="mt-1 flex items-center gap-1 text-[10.5px] text-faint">
                  <Clock size={10} /> watched {new Date(v.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                  {v.keyPoints ? ` · ${v.keyPoints} key points` : ''}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function VideoDetail({ id, onBack }: { id: number; onBack: () => void }) {
  const d = useLive(() => call('video.detail', id), [id], [])
  const goals = useLive(() => call('performance.views'), [], [])
  const [apps, setApps] = useState<import('@shared/video').VideoApplications | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [question, setQuestion] = useState('')
  const [answers, setAnswers] = useState<{ q: string; a: string }[]>([])
  const [added, setAdded] = useState<Set<number>>(new Set())
  const v = d.data
  const current = apps ?? v?.applications ?? null
  const run = async (key: string, f: () => Promise<void>) => {
    setBusy(key)
    try {
      await f()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  if (!v) return <div className="p-6 text-[13px] text-muted">{d.error ?? 'Loading…'}</div>
  const open = (t: number) => {
    const u = at(v.url, t)
    if (u) void call('app.openExternal', u)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="video-detail">
      <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-4 py-2">
        <button className="hud-btn flex items-center gap-1 !py-1" onClick={onBack}>
          <ArrowLeft size={12} /> All videos
        </button>
        <span className="min-w-0 flex-1 truncate font-display text-[11px] tracking-[0.18em] text-accent uppercase">{v.title}</span>
        {v.url && (
          <button className="hud-btn flex items-center gap-1 !py-1" onClick={() => open(0)}>
            <ExternalLink size={12} /> Open video
          </button>
        )}
        <button className="hud-btn danger flex items-center gap-1 !py-1" onClick={() => confirm(`Remove “${v.title}” from the library? (Its note in Notes is kept.)`) && void run('del', async () => (await call('video.delete', id), onBack()))}>
          <Trash2 size={12} /> Remove
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-sm border border-white/[0.08] bg-black">
              {v.thumb ? <img src={v.thumb} alt="" className="aspect-video w-full object-cover" /> : <div className="flex aspect-video items-center justify-center text-faint"><Film size={40} /></div>}
            </div>
            <div className="text-[12px] text-muted">
              {v.channel ?? 'File on this Mac'} · {fmtTime(v.durationSec)} · {v.subject}
              {v.publishedAt ? ` · published ${v.publishedAt}` : ''} · watched {new Date(v.createdAt).toLocaleDateString()} · transcript from {v.transcriptSource === 'captions' ? 'captions' : v.transcriptSource === 'speech-to-text' ? 'speech-to-text' : 'nowhere'}
            </div>
            <Section title="Summary">
              <p className="text-[13px] leading-relaxed text-ink/90">{v.summary}</p>
            </Section>
            <Section title="Key points">
              <ul className="space-y-1" data-testid="key-points">
                {v.keyPoints.map((k, i) => (
                  <li key={i} className="flex gap-2 text-[12.5px]">
                    <button className="shrink-0 font-mono text-[11px] text-accent hover:underline disabled:no-underline disabled:text-faint" disabled={!v.url} onClick={() => open(k.t)} title={v.url ? 'Open the video here' : undefined}>
                      {fmtTime(k.t)}
                    </button>
                    <span className="text-ink/90">{k.text}</span>
                  </li>
                ))}
              </ul>
            </Section>
            {v.topics.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {v.topics.map((t) => <span key={t} className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted">{t}</span>)}
              </div>
            )}
            {v.gaps.length > 0 && <div className="text-[11.5px] text-amber">Limits: {v.gaps.join(' ')}</div>}
          </div>
          <div className="space-y-3">
            <Section
              title="How to apply this to your life"
              right={
                <span className="flex items-center gap-2">
                  <span className="rounded-sm border border-[#b49cff]/40 px-1.5 py-px font-display text-[8.5px] tracking-[0.14em] text-[#b49cff] uppercase" title="Generated by AI from the video and your own goals, profile and memories">AI suggestions</span>
                  {current && (
                    <button className="flex items-center gap-1 text-[11px] text-muted hover:text-accent" disabled={busy === 'apps'} onClick={() => void run('apps', async () => setApps(await call('video.apply', id, true)))}>
                      <RefreshCw size={11} className={busy === 'apps' ? 'animate-spin' : ''} /> New ideas
                    </button>
                  )}
                </span>
              }
            >
              {current ? (
                <div className="space-y-2" data-testid="applications">
                  {current.items.map((x, i) => (
                    <div key={i} className="rounded-sm border border-white/[0.07] bg-white/[0.02] p-2.5">
                      <div className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rotate-45 bg-accent" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] text-ink">{x.action}</div>
                          {x.why && <div className="mt-0.5 text-[12px] text-muted">{x.why}</div>}
                          <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-faint">
                            {x.firstStep && <span><span className="text-accent/80">First step:</span> {x.firstStep}</span>}
                            {x.effort && <span>Effort: {x.effort}</span>}
                            {x.goal && <span>Goal: {x.goal}</span>}
                          </div>
                        </div>
                        <button
                          className="hud-btn flex shrink-0 items-center gap-1 !px-2 !py-0.5 text-[10px]"
                          disabled={added.has(i) || busy === `t${i}`}
                          title={x.goal ? `Add to your goal “${x.goal}” (Performance Intelligence)` : 'Add to your Tasks'}
                          onClick={() =>
                            void run(`t${i}`, async () => {
                              const goal = x.goal ? goals.data?.find((g) => g.name === x.goal) : undefined
                              const title = x.firstStep ? `${x.firstStep} (${v.title.slice(0, 40)})` : x.action
                              if (goal) await call('performance.createTask', { goalId: goal.id, title, notes: `${x.action}\n${x.why}` })
                              else await call('tasks.add', { title, notes: `${x.action}\n${x.why}\nFrom the video: ${v.title}` })
                              setAdded(new Set([...added, i]))
                              toast(goal ? `Added to “${goal.name}”.` : 'Added to your Tasks.', 'info')
                            })
                          }
                        >
                          <ListPlus size={11} /> {added.has(i) ? 'Added' : 'Add as task'}
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="text-[10.5px] text-faint">Based on the video and {current.basedOn.join(', ') || 'the video alone (fill in your development profile and goals for more personal ideas)'} · {new Date(current.generatedAt).toLocaleDateString()}</div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button className="hud-btn primary flex items-center gap-1" disabled={busy === 'apps'} onClick={() => void run('apps', async () => setApps(await call('video.apply', id)))} data-testid="make-applications">
                    {busy === 'apps' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Show me how to apply it
                  </button>
                  <span className="text-[11.5px] text-muted">Uses your goals, development profile and memories.</span>
                </div>
              )}
            </Section>
            <Section title="Ask about this video">
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  const qq = question.trim()
                  if (qq.length < 2) return
                  void run('ask', async () => {
                    const a = await call('video.ask', id, qq)
                    setAnswers([{ q: qq, a }, ...answers])
                    setQuestion('')
                  })
                }}
              >
                <input className="hud-input min-w-0 flex-1 !py-1" placeholder="e.g. What did he say about booking guests?" value={question} onChange={(e) => setQuestion(e.target.value)} aria-label="Question about the video" />
                <button className="hud-btn flex items-center gap-1 !py-1" disabled={busy === 'ask' || question.trim().length < 2}>
                  {busy === 'ask' ? <Loader2 size={12} className="animate-spin" /> : <MessageSquare size={12} />} Ask
                </button>
              </form>
              {answers.map((x, i) => (
                <div key={i} className="mt-2 text-[12.5px]">
                  <div className="text-faint">{x.q}</div>
                  <div className="whitespace-pre-wrap text-ink/90">{x.a}</div>
                </div>
              ))}
            </Section>
            <Section title={`What JARVIS saw (${v.frameThumbs.length} frames)`}>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {v.frameThumbs.map((f, i) => (
                  <button key={i} className="group relative overflow-hidden rounded-sm border border-white/[0.06] text-left" onClick={() => open(f.t)} title={`${fmtTime(f.t)} — ${f.description ?? ''}${f.ocr ? `\nOn screen: ${f.ocr}` : ''}`}>
                    {f.src ? <img src={f.src} alt="" className="aspect-video w-full object-cover" /> : <div className="aspect-video bg-black/50" />}
                    <span className="absolute bottom-0.5 left-0.5 rounded-sm bg-black/75 px-1 font-mono text-[9.5px] text-white">{fmtTime(f.t)}</span>
                  </button>
                ))}
              </div>
            </Section>
          </div>
        </div>
      </div>
    </div>
  )
}

const Section = ({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) => (
  <section className="rounded-sm border border-[rgba(var(--accent-rgb),0.12)] bg-[linear-gradient(160deg,rgba(10,30,52,0.5),rgba(3,10,20,0.4))] p-3">
    <div className="mb-2 flex items-center gap-2">
      <h3 className="font-display text-[10px] tracking-[0.2em] text-accent uppercase">{title}</h3>
      <div className="ml-auto">{right}</div>
    </div>
    {children}
  </section>
)
