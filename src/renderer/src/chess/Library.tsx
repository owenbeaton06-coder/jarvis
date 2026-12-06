// Chess Library: saved games, positions, lessons, openings, tactical patterns, notes, analyses, AI
// explanations and variations — searchable by keywords, type, opening, concept, position and date.
// The tutor searches it too when answering.
import { useState } from 'react'
import { BookMarked, Plus, Search, Trash2 } from 'lucide-react'
import type { LibraryItem, LibraryKind } from '@shared/chess/types'
import { CONCEPTS } from '@shared/chess/skills'
import { validateFen } from '@shared/chess/rules'
import { Board } from './Board'
import { act, call, Empty, goTo, Md, Section, Source, useChess } from './ui'

const KINDS: LibraryKind[] = ['game', 'position', 'lesson', 'opening', 'pattern', 'note', 'analysis', 'explanation', 'variation']

export function LibraryView() {
  const [q, setQ] = useState({ text: '', kind: '' as LibraryKind | '', opening: '', concept: '', fen: '', from: '', to: '' })
  const [items, reload] = useChess<LibraryItem[]>(() => call('chess.librarySearch', { text: q.text, kind: q.kind || null, opening: q.opening || undefined, concept: q.concept || undefined, fen: q.fen && validateFen(q.fen).ok ? q.fen : undefined, from: q.from || undefined, to: q.to || undefined }), [JSON.stringify(q)])
  const [open, setOpen] = useState<LibraryItem | null>(null)
  const [adding, setAdding] = useState(false)
  return (
    <div className="grid gap-3 xl:grid-cols-[1fr_minmax(300px,420px)]">
      <div className="space-y-3">
        <Section title="Search" right={<button className="flex items-center gap-1 text-[11px] text-muted hover:text-accent" onClick={() => setAdding((x) => !x)}><Plus size={12} /> New item</button>}>
          <div className="grid gap-2 md:grid-cols-3">
            <div className="relative md:col-span-3">
              <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
              <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Keywords…" value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} aria-label="Keywords" />
            </div>
            <select className="hud-input !py-1 !text-[12px]" value={q.kind} onChange={(e) => setQ({ ...q, kind: e.target.value as LibraryKind })} aria-label="Type">
              <option value="">All types</option>
              {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <select className="hud-input !py-1 !text-[12px]" value={q.concept} onChange={(e) => setQ({ ...q, concept: e.target.value })} aria-label="Tactical concept">
              <option value="">Any concept</option>
              {CONCEPTS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
            <input className="hud-input !py-1 !text-[12px]" placeholder="Opening" value={q.opening} onChange={(e) => setQ({ ...q, opening: e.target.value })} aria-label="Opening" />
            <input className="hud-input !py-1 font-mono !text-[11px] md:col-span-2" placeholder="Position (FEN)" value={q.fen} onChange={(e) => setQ({ ...q, fen: e.target.value })} aria-label="Position FEN" />
            <div className="flex gap-1">
              <input type="date" className="hud-input w-full !py-1 !text-[11px]" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} aria-label="From date" />
              <input type="date" className="hud-input w-full !py-1 !text-[11px]" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} aria-label="To date" />
            </div>
          </div>
        </Section>
        {adding && <AddItem onDone={() => (setAdding(false), reload())} />}
        <Section title={`Items (${items?.length ?? 0})`}>
          {!items?.length ? (
            <Empty icon={<BookMarked size={20} />} title="Nothing here yet" body="Save tutor explanations, games, analyses and positions with the Save buttons around the Academy, or add notes here." />
          ) : (
            items.map((it) => (
              <button key={it.id} onClick={() => setOpen(it)} className={`flex w-full items-start gap-2 border-b border-white/5 py-1.5 text-left last:border-0 ${open?.id === it.id ? 'text-accent' : ''}`}>
                <span className="w-20 shrink-0 text-[10.5px] tracking-[0.06em] text-faint uppercase">{it.kind}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{it.title}</span>
                  <span className="block truncate text-[11px] text-faint">{[it.opening, it.concept, it.tags.join(', '), new Date(it.updatedAt).toLocaleDateString()].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            ))
          )}
        </Section>
      </div>
      <div>
        {open ? (
          <Section title={open.title} right={<button className="p-1 text-muted hover:text-crimson" aria-label="Delete item" onClick={() => confirm('Delete this library item?') && act(call('chess.libraryDelete', open.id)).then(() => (setOpen(null), reload()))}><Trash2 size={13} /></button>}>
            <div className="mb-2 flex gap-1.5">{open.source === 'ai' && <Source kind="ai" />}<span className="text-[10.5px] text-faint">{open.kind} · {new Date(open.createdAt).toLocaleString()}</span></div>
            {open.fen && <div className="mb-2"><Board fen={open.fen} orientation={open.fen.split(' ')[1] as 'w' | 'b'} label="Saved position" /></div>}
            {open.body && <Md text={open.body} />}
            {open.pgn && <pre className="mt-2 max-h-40 overflow-auto rounded-sm bg-black/30 p-2 font-mono text-[11px] whitespace-pre-wrap text-muted">{open.pgn}</pre>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {open.fen && <button className="hud-btn !text-[11px]" onClick={() => goTo(`tutor:${open.fen}`)}>Open in tutor</button>}
              {open.gameId && <button className="hud-btn !text-[11px]" onClick={() => goTo(`analysis:${open.gameId}`)}>Open game</button>}
              {open.lessonId && <button className="hud-btn !text-[11px]" onClick={() => goTo(`lessons:${open.lessonId}`)}>Open lesson</button>}
            </div>
          </Section>
        ) : (
          <p className="p-4 text-[12.5px] text-faint">Select an item to view it.</p>
        )}
      </div>
    </div>
  )
}

function AddItem({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ kind: 'note' as LibraryKind, title: '', body: '', fen: '', pgn: '', tags: '', opening: '' })
  const save = async () => {
    const r = await act(call('chess.librarySave', { kind: f.kind, title: f.title, body: f.body, fen: f.fen || null, pgn: f.pgn || null, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean), opening: f.opening || null }), 'Saved.')
    if (r) onDone()
  }
  return (
    <Section title="New library item">
      <div className="grid gap-2 md:grid-cols-2">
        <select className="hud-input !py-1 !text-[12px]" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LibraryKind })}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select>
        <input className="hud-input !py-1 !text-[12px]" placeholder="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <textarea className="hud-input h-20 !text-[12px] md:col-span-2" placeholder="Notes" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        <input className="hud-input !py-1 font-mono !text-[11px]" placeholder="FEN (optional)" value={f.fen} onChange={(e) => setF({ ...f, fen: e.target.value })} />
        <input className="hud-input !py-1 !text-[12px]" placeholder="Opening (optional)" value={f.opening} onChange={(e) => setF({ ...f, opening: e.target.value })} />
        <textarea className="hud-input h-16 font-mono !text-[11px]" placeholder="PGN (optional)" value={f.pgn} onChange={(e) => setF({ ...f, pgn: e.target.value })} />
        <input className="hud-input !py-1 !text-[12px]" placeholder="Tags, comma separated" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} />
      </div>
      <button className="hud-btn primary mt-2" onClick={save} disabled={!f.title.trim()}>Save</button>
    </Section>
  )
}
