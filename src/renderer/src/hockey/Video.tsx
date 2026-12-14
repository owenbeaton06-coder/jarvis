// Video Intelligence — upload footage (kept privately on this Mac), follow its processing, and read the
// results: annotated keyframes and clip, tracked skaters' movement (in frame units, with the limits
// stated), on-screen segments, an occupancy heatmap, and recommendations from your own track. What the
// division cannot do yet is listed plainly.
import { useState } from 'react'
import { ArrowLeft, RefreshCw, Trash2, Upload } from 'lucide-react'
import { errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Btn, Empty, f2, hk, Panel, Pill, Td, Th, useHk, when, type R } from './kit'

const fmtDur = (s: unknown) => (s ? `${Math.floor(Number(s) / 60)}:${String(Math.round(Number(s) % 60)).padStart(2, '0')}` : '—')
const mb = (b: unknown) => `${(Number(b) / 1024 / 1024).toFixed(1)} MB`

export function VideoCentre() {
  const [open, setOpen] = useState<number | null>(null)
  return open ? <VideoDetail id={open} back={() => setOpen(null)} /> : <VideoList open={setOpen} />
}

function VideoList({ open }: { open: (id: number) => void }) {
  const v = useHk('hockey.videos')
  const [title, setTitle] = useState('')
  const [mine, setMine] = useState(true)
  const [busy, setBusy] = useState(false)
  const upload = () => (
    setBusy(true),
    void hk('hockey.uploadVideo', { title: title.trim() || undefined, subject: mine ? 'me' : '' })
      .then(
        (id) => id && (toast('Uploaded — processing on this Mac in the background.', 'info'), setTitle(''), open(Number(id))),
        (e) => toast(errText(e), 'error')
      )
      .finally(() => setBusy(false))
  )
  const rows = (v.data as unknown as R[]) ?? []
  return (
    <div className="space-y-3" data-testid="hockey-video">
      <Panel title="Upload footage" right="stays on this Mac">
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <input className="hud-input min-w-[220px] flex-1" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Video title" />
          <label className="flex items-center gap-1 text-muted">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> I’m in this footage
          </label>
          <Btn primary busy={busy} onClick={upload} testid="hockey-video-upload">
            <Upload size={11} /> Choose a video…
          </Btn>
        </div>
        <p className="mt-1.5 text-[10.5px] text-faint">
          MP4, MOV or M4V. The file is copied into JARVIS’s private data folder (owner-only), analysed on this Mac with Apple’s Vision framework — nothing is uploaded anywhere — and can be deleted with everything derived
          from it.
        </p>
      </Panel>
      <Panel title="Footage">
        {rows.length ? (
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>Title</Th>
                <Th>Length</Th>
                <Th>Size</Th>
                <Th>Status</Th>
                <Th>Added</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id} className="border-t border-white/5 hover:bg-white/[0.03]" data-testid="hockey-video-row">
                  <Td>
                    <button className="text-left text-ink hover:text-accent" onClick={() => open(x.id)}>
                      {x.title}
                    </button>
                    <span className="block text-[10px] text-faint">
                      {x.original_name} · {x.width}×{x.height}
                    </span>
                  </Td>
                  <Td>{fmtDur(x.duration)}</Td>
                  <Td>{mb(x.bytes)}</Td>
                  <Td>
                    <Status v={x} />
                  </Td>
                  <Td className="text-faint">{when(x.created_at)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No footage yet.</Empty>
        )}
      </Panel>
    </div>
  )
}

const Status = ({ v }: { v: R }) =>
  v.status === 'done' ? (
    <Pill tone="good">analysed</Pill>
  ) : v.status === 'failed' ? (
    <Pill tone="bad">failed</Pill>
  ) : (
    <span className="inline-flex items-center gap-1.5" data-testid="hockey-video-progress">
      <Pill tone="accent">{v.stage ?? v.status}</Pill>
      <span className="inline-block h-1.5 w-24 rounded-full bg-white/[0.06]">
        <span className="block h-1.5 rounded-full bg-[#8fd3ff]" style={{ width: `${Math.round(Number(v.progress ?? 0) * 100)}%` }} />
      </span>
      {Math.round(Number(v.progress ?? 0) * 100)}%
    </span>
  )

function VideoDetail({ id, back }: { id: number; back: () => void }) {
  const d = useHk('hockey.video', [id], [id])
  const [claim, setClaim] = useState<number | ''>('')
  if (d.error) return <Empty>{d.error}</Empty>
  if (!d.data) return null
  const v = d.data.video
  const rep = d.data.report
  const ann = d.data.annotated
  const me = d.data.me
  const metrics = ((rep?.metrics ?? []) as R[]).filter((m) => m.seconds >= 2).sort((a, b) => b.seconds - a.seconds)
  return (
    <div className="space-y-3" data-testid="hockey-video-detail">
      <div className="flex flex-wrap items-center gap-2">
        <button className="inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline" onClick={back}>
          <ArrowLeft size={12} /> All footage
        </button>
        <span className="text-[15px] text-ink">{v.title}</span>
        <Status v={v} />
        {v.error && <span className="text-[11px] text-crimson">{v.error}</span>}
        <span className="ml-auto flex gap-1.5">
          <Btn onClick={() => void hk('hockey.reprocessVideo', id).then(d.reload)}>
            <RefreshCw size={11} /> Re-analyse
          </Btn>
          <Btn
            onClick={() => confirm('Delete this footage and every result derived from it? This cannot be undone.') && void hk('hockey.deleteVideo', id).then(() => (toast('Footage deleted.', 'info'), back()))}
            testid="hockey-video-delete"
          >
            <Trash2 size={11} /> Delete
          </Btn>
        </span>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Original">
          <video src={`jarvis-media://hockey/video/${id}`} controls className="w-full rounded-sm bg-black" preload="metadata" />
          <p className="mt-1 text-[10.5px] text-faint">
            {fmtDur(v.duration)} · {v.width}×{v.height} · {f2(v.fps, 0)} fps · {mb(v.bytes)}
          </p>
        </Panel>
        <Panel title="Annotated clip" right="tracked people with track numbers">
          {ann?.clip ? (
            <>
              <video src={`jarvis-media://hockey/frame/${id}/${ann.clip.name}`} controls className="w-full rounded-sm bg-black" preload="metadata" data-testid="hockey-video-clip" />
              <p className="mt-1 text-[10.5px] text-faint">
                The busiest {Math.round(ann.clip.end - ann.clip.start)} s ({fmtDur(ann.clip.start)}–{fmtDur(ann.clip.end)}), {ann.clip.frames} frames at the analysis rate.
              </p>
            </>
          ) : (
            <p className="text-[12px] text-faint">{v.status === 'done' ? 'No tracked people to annotate in this footage.' : 'Appears when processing finishes.'}</p>
          )}
        </Panel>
      </div>
      {rep && (
        <Panel title="Report" right={<>measurements · {rep.detector}</>} testid="hockey-video-report">
          <p className="text-[12.5px] text-ink">{rep.summary}</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-amber/90">
            {(rep.limits as string[]).map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </Panel>
      )}
      {(ann?.keyframes as R[])?.length > 0 && (
        <Panel title="Annotated keyframes">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {(ann.keyframes as R[]).map((k) => (
              <figure key={k.name}>
                <img src={`jarvis-media://hockey/frame/${id}/${k.name}`} alt={`Frame at ${fmtDur(k.t)} with tracks ${(k.tracks as string[]).join(', ')}`} className="w-full rounded-sm" loading="lazy" />
                <figcaption className="text-[10px] text-faint">
                  {fmtDur(k.t)} · {(k.tracks as string[]).join(' ')}
                </figcaption>
              </figure>
            ))}
          </div>
        </Panel>
      )}
      {rep && (
        <div className="grid gap-3 xl:grid-cols-[1.3fr_1fr]">
          <Panel title="Tracked skaters (visible 2 s or more)" right="stabilised frame widths">
            {metrics.length ? (
              <table className="w-full text-[11.5px]" data-testid="hockey-video-tracks">
                <thead className="text-[10px] tracking-wider text-faint uppercase">
                  <tr>
                    <Th>Track</Th>
                    <Th right>On screen</Th>
                    <Th right>Path</Th>
                    <Th right>Mean speed</Th>
                    <Th right>Best 1 s</Th>
                    <Th right>Turns</Th>
                    <Th right>Conf.</Th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.map((m) => (
                    <tr key={m.id} className={`border-t border-white/5 ${me?.track === m.id ? 'bg-[#8fd3ff]/10' : ''}`}>
                      <Td className="text-ink">
                        #{m.id} {me?.track === m.id && <Pill tone="accent">you</Pill>}
                      </Td>
                      <Td right>
                        {fmtDur(m.start)}–{fmtDur(m.end)}
                      </Td>
                      <Td right>{f2(m.path)}</Td>
                      <Td right>{f2(m.speed, 3)}</Td>
                      <Td right>{f2(m.burst, 3)}</Td>
                      <Td right>{m.turns}</Td>
                      <Td right>{Math.round(m.meanConf * 100)}%</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-[12px] text-faint">No track lasted 2 seconds.</p>
            )}
            <p className="mt-1.5 text-[10.5px] text-faint">On-screen segments (the basis for shift breakdowns) are the start–end times above; true shifts need player identification.</p>
          </Panel>
          <div className="space-y-3">
            <Panel title="Where the action was" right="frame space, not a rink">
              <Heat h={rep.heatmap} />
            </Panel>
            <Panel title="This is me" right="recommendations from your measured movement">
              <div className="flex gap-1.5 text-[11.5px]">
                <select className="hud-input flex-1" value={claim} onChange={(e) => setClaim(e.target.value ? Number(e.target.value) : '')} aria-label="Your track">
                  <option value="">Choose your track…</option>
                  {metrics.map((m) => (
                    <option key={m.id} value={m.id}>
                      #{m.id} ({fmtDur(m.start)}–{fmtDur(m.end)})
                    </option>
                  ))}
                </select>
                <Btn disabled={!claim} onClick={() => void hk('hockey.claimTrack', id, claim).then(d.reload, (e) => toast(errText(e), 'error'))}>
                  That’s me
                </Btn>
              </div>
              {me ? (
                <div className="mt-2 text-[11.5px]">
                  <ul className="list-disc space-y-1 pl-4 text-muted">
                    {(me.recommendations as string[]).map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                  <p className="mt-1 text-[10.5px] text-faint">{me.basis}</p>
                </div>
              ) : (
                <ul className="mt-2 list-disc pl-4 text-[11px] text-faint">
                  {(rep.recommendations as string[]).map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
      <Panel title="What the video division can and cannot do">
        <table className="w-full text-[11.5px]" data-testid="hockey-video-capabilities">
          <tbody>
            {(d.data.capabilities as R[]).map((c) => (
              <tr key={c.id} className="border-t border-white/5 align-top first:border-0">
                <Td className="whitespace-nowrap text-ink">{c.label}</Td>
                <Td>{c.status === 'available' ? <Pill tone="good">available</Pill> : c.status === 'partial' ? <Pill tone="warn">partial</Pill> : <Pill tone="bad">not available</Pill>}</Td>
                <Td className="text-muted">{c.detail}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  )
}

function Heat({ h }: { h: { cols: number; rows: number; cells: number[] } }) {
  const max = Math.max(...h.cells, 1)
  return (
    <div>
      <svg viewBox={`0 0 ${h.cols * 10} ${h.rows * 10}`} className="w-full rounded-sm bg-[#0b1626]" role="img" aria-label="Occupancy heatmap of tracked people">
        {h.cells.map((c, i) => (
          <rect key={i} x={(i % h.cols) * 10} y={Math.floor(i / h.cols) * 10} width={9.4} height={9.4} fill="#8fd3ff" opacity={c ? 0.12 + 0.88 * (c / max) : 0.03} />
        ))}
      </svg>
      <p className="mt-1 text-[10px] text-faint">Brighter = more time with a tracked person there, across the analysed footage (camera pan removed).</p>
    </div>
  )
}
