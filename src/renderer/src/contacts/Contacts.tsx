// CONTACTS INTELLIGENCE — the personal CRM: dashboard, searchable/filterable list, a profile page per
// contact (details, important dates, timeline, connections, AI summary and note extraction), create/edit
// with photo upload, import/export (vCard, CSV, JSON) and questions answered from stored contacts only.
// Uses the JARVIS design primitives shared with TickR; birthdays, search and sorting are deterministic.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Bell, Cake, CalendarPlus, Download, Mail, MessageSquare, Pencil, Phone, Plus, Sparkles, Star, Trash2, Upload, UserPlus, Users, Wand2, X } from 'lucide-react'
import { CATEGORIES, INTERACTION_KINDS, KIND_LABEL, nextOccurrence, type Contact, type ContactDetail, type ContactInput, type Extraction, type ImportPreviewRow, type InteractionKind, type Labeled, type SortKey } from '@shared/contacts'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { act, ago, Btn, ErrorNote, Loading, Muted, Panel, Stat, useLoad } from '../finance/tickr3/ui'

const isWeb = () => window.jarvis.platform === 'web'
const fmtDay = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const fmtBirthday = (b: string) => (b.startsWith('--') ? new Date(`2000-${b.slice(2)}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : fmtDay(b))
const daysText = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`)

export function Avatar({ c, size = 36 }: { c: Pick<Contact, 'name' | 'photo'>; size?: number }) {
  if (c.photo) return <img src={c.photo} alt="" className="shrink-0 rounded-full object-cover ring-1 ring-white/15" style={{ width: size, height: size }} draggable={false} />
  const initials = c.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  const h = [...c.name].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 360, 7)
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full font-display" style={{ width: size, height: size, fontSize: size * 0.36, color: `hsl(${h} 80% 84%)`, background: `linear-gradient(145deg, hsl(${h} 45% 28%), hsl(${h} 45% 14%))`, boxShadow: `inset 0 0 0 1px hsl(${h} 50% 45% / 0.5)` }}>
      {initials || '?'}
    </span>
  )
}

const input = 'w-full rounded-sm bg-white/[0.04] px-2 py-1.5 text-[12.5px] text-ink ring-1 ring-white/10 placeholder:text-faint focus:ring-[#1f8fff]/50 focus:outline-none'

/** Resize an image file to a square-ish JPEG (max 256 px) so profiles stay small and sync quickly. */
async function photoFrom(file: File): Promise<string> {
  if (!/^image\/(png|jpe?g|webp|heic|gif)/i.test(file.type)) throw new Error('Choose an image file.')
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = () => rej(new Error('That image could not be read.'))
      i.src = url
    })
    const side = Math.min(img.width, img.height)
    const out = Math.min(256, side)
    const cv = document.createElement('canvas')
    cv.width = out
    cv.height = out
    cv.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, out, out)
    return cv.toDataURL('image/jpeg', 0.85)
  } finally {
    URL.revokeObjectURL(url)
  }
}

function download(name: string, mime: string, text: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: mime }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

type Mode = { kind: 'home' } | { kind: 'profile'; id: number } | { kind: 'edit'; id: number | null } | { kind: 'import' } | { kind: 'ask' }

export function ContactsView() {
  const tick = useStore((s) => s.contactsTick)
  const [mode, setMode] = useState<Mode>({ kind: 'home' })
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [kind, setKind] = useState<'' | 'personal' | 'professional'>('')
  const [tag, setTag] = useState('')
  const [fav, setFav] = useState(false)
  const [sort, setSort] = useState<SortKey>('name')
  const [own, setOwn] = useState(0)
  const t = tick + own
  const list = useLoad(() => call('contacts.list', { q: q || undefined, category: category || undefined, kind: kind || undefined, tag: tag || undefined, favorite: fav || undefined, sort }), [t, q, category, kind, tag, fav, sort])
  const cats = useLoad(() => call('contacts.categories'), [t])
  const tags = useLoad(() => call('contacts.tags'), [t])
  const bump = () => setOwn((x) => x + 1)
  const open = (id: number) => setMode({ kind: 'profile', id })
  const exportAs = async (f: 'vcf' | 'csv' | 'json') => {
    const r = await act(() => call('contacts.export', f))
    if (r) {
      download(r.filename, r.mime, r.text)
      await act(async () => undefined, `Exported ${r.count} contact(s)`)
    }
  }
  const filtered = !!(q || category || kind || tag || fav)
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[radial-gradient(ellipse_at_top_left,rgba(31,143,255,0.08),transparent_55%)]" data-testid="contacts">
      <header className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] px-4 py-3">
        <Users size={16} className="text-accent" />
        <h2 className="font-display text-[13px] tracking-[0.24em] text-ink uppercase">Contacts Intelligence</h2>
        <span className="text-[11px] text-faint">{list.data ? `${list.data.length}${filtered ? ' shown' : ''}` : ''}</span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Btn primary testid="contact-new" onClick={() => setMode({ kind: 'edit', id: null })}>
            <UserPlus size={11} /> New contact
          </Btn>
          <Btn testid="contacts-ask" onClick={() => setMode({ kind: 'ask' })}>
            <Sparkles size={11} /> Ask
          </Btn>
          <Btn testid="contacts-import" onClick={() => setMode({ kind: 'import' })}>
            <Upload size={11} /> Import
          </Btn>
          <select aria-label="Export contacts" data-testid="contacts-export" className="rounded-sm bg-white/[0.04] px-1.5 py-1 text-[11.5px] text-muted ring-1 ring-white/10" value="" onChange={(e) => e.target.value && void exportAs(e.target.value as 'vcf' | 'csv' | 'json')}>
            <option value="">Export…</option>
            <option value="vcf">vCard (.vcf) — Apple/Google Contacts</option>
            <option value="csv">Spreadsheet (.csv)</option>
            <option value="json">Full backup (.json, with interactions)</option>
          </select>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)]">
        <aside className={`flex min-h-0 flex-col border-r border-white/[0.06] ${mode.kind !== 'home' ? 'max-md:hidden' : ''}`}>
          <div className="space-y-1.5 p-3">
            <input data-testid="contacts-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, tag, notes…" aria-label="Search contacts" className={input} />
            <div className="grid grid-cols-2 gap-1.5">
              <select aria-label="Category" data-testid="contacts-filter-category" value={category} onChange={(e) => setCategory(e.target.value)} className={input}>
                <option value="">All categories</option>
                {cats.data?.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </select>
              <select aria-label="Personal or professional" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={input}>
                <option value="">Personal & professional</option>
                <option value="personal">Personal</option>
                <option value="professional">Professional</option>
              </select>
              <select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)} className={input}>
                <option value="">All tags</option>
                {tags.data?.map((x) => (
                  <option key={x.tag} value={x.tag}>
                    {x.tag} ({x.count})
                  </option>
                ))}
              </select>
              <select aria-label="Sort" data-testid="contacts-sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={input}>
                <option value="name">Name A–Z</option>
                <option value="recent">Recently in touch</option>
                <option value="added">Recently added</option>
                <option value="birthday">Next birthday</option>
                <option value="company">Company</option>
              </select>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-muted">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} /> Favourites only
              </label>
              {filtered && (
                <button className="ml-auto text-accent hover:underline" onClick={() => (setQ(''), setCategory(''), setKind(''), setTag(''), setFav(false))}>
                  Clear filters
                </button>
              )}
            </div>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3" data-testid="contacts-list">
            {list.loading && !list.data ? (
              <li className="px-2">
                <Loading />
              </li>
            ) : list.error ? (
              <li className="px-2">
                <ErrorNote text={list.error} retry={list.reload} />
              </li>
            ) : list.data?.length ? (
              list.data.map((c) => {
                const nb = nextOccurrence(c.birthday, new Date())
                const sel = mode.kind !== 'home' && 'id' in mode && mode.id === c.id
                return (
                  <li key={c.id}>
                    <button data-testid={`contact-row-${c.id}`} onClick={() => open(c.id)} className={`flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left transition ${sel ? 'bg-[#1fb5ff]/12' : 'hover:bg-white/[0.04]'}`}>
                      <Avatar c={c} size={32} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 truncate text-[12.5px] text-ink">
                          {c.name}
                          {c.favorite && <Star size={10} className="fill-amber text-amber" aria-label="favourite" />}
                        </span>
                        <span className="block truncate text-[10.5px] text-faint">{[c.category, c.company].filter(Boolean).join(' · ')}</span>
                      </span>
                      {nb && nb.days <= 30 && (
                        <span className="flex items-center gap-0.5 text-[10px] text-amber" title={`Birthday ${daysText(nb.days)}`}>
                          <Cake size={10} /> {nb.days}d
                        </span>
                      )}
                    </button>
                  </li>
                )
              })
            ) : (
              <li className="px-2 text-[12px] text-muted">{filtered ? 'Nobody matches these filters.' : 'No contacts yet. Add someone, or import from Apple/Google Contacts (vCard) or a spreadsheet.'}</li>
            )}
          </ul>
        </aside>
        <main className="@container min-h-0 overflow-y-auto p-4">
          {mode.kind !== 'home' && (
            <button className="mb-2 flex items-center gap-1 text-[11.5px] text-muted hover:text-ink" onClick={() => setMode({ kind: 'home' })} data-testid="contacts-back">
              <ArrowLeft size={12} /> Dashboard
            </button>
          )}
          {mode.kind === 'home' ? (
            <Dashboard tick={t} open={open} />
          ) : mode.kind === 'profile' ? (
            <Profile key={mode.id} id={mode.id} tick={t} onEdit={() => setMode({ kind: 'edit', id: mode.id })} onDeleted={() => (bump(), setMode({ kind: 'home' }))} open={open} changed={bump} />
          ) : mode.kind === 'edit' ? (
            <ContactForm id={mode.id} categories={cats.data?.map((c) => c.name) ?? [...CATEGORIES]} onCancel={() => setMode(mode.id ? { kind: 'profile', id: mode.id } : { kind: 'home' })} onSaved={(id) => (bump(), setMode({ kind: 'profile', id }))} />
          ) : mode.kind === 'import' ? (
            <ImportPanel onDone={() => (bump(), setMode({ kind: 'home' }))} />
          ) : (
            <AskPanel open={open} />
          )}
        </main>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- dashboard

function Dashboard({ tick, open }: { tick: number; open: (id: number) => void }) {
  const { data: d, error, loading, reload } = useLoad(() => call('contacts.dashboard'), [tick])
  if (loading && !d) return <Loading />
  if (error || !d) return <ErrorNote text={error ?? 'Unavailable.'} retry={reload} />
  const person = (id: number, name: string, photo: string, right: ReactNode, sub?: ReactNode) => (
    <button key={`${id}:${name}:${String(sub)}`} onClick={() => open(id)} className="flex w-full items-center gap-2 border-t border-white/5 py-1.5 text-left first:border-0 hover:text-accent">
      <Avatar c={{ name, photo }} size={26} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] text-ink">{name}</span>
        {sub && <span className="block truncate text-[10.5px] text-faint">{sub}</span>}
      </span>
      {right}
    </button>
  )
  return (
    <div className="space-y-3" data-testid="contacts-dashboard">
      <div className="grid grid-cols-2 gap-4 @2xl:grid-cols-4">
        <Stat large label="Contacts" value={d.total} testid="contacts-total" />
        <Stat label="Personal" value={d.personal} />
        <Stat label="Professional" value={d.professional} />
        <Stat label="Birthdays · 30 days" value={d.upcoming.filter((u) => u.label === 'Birthday' && u.days <= 30).length} />
      </div>
      {d.reminders.length > 0 && (
        <Panel title="Important reminders" testid="contacts-reminders">
          <ul className="space-y-1">
            {d.reminders.map((r, i) => (
              <li key={i}>
                <button className="flex w-full items-start gap-2 text-left text-[12.5px] text-ink hover:text-accent" onClick={() => open(r.contactId)}>
                  <Bell size={12} className="mt-0.5 shrink-0 text-amber" /> {r.text}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div className="grid gap-x-4 gap-y-3 @3xl:grid-cols-2">
        <Panel title="Upcoming birthdays & dates" kicker="next 60 days" testid="contacts-upcoming">
          {d.upcoming.length ? d.upcoming.slice(0, 12).map((u) => person(u.contactId, u.name, u.photo, <span className={`text-[11px] tabular-nums ${u.days <= 7 ? 'text-amber' : 'text-muted'}`}>{daysText(u.days)}</span>, `${u.label === 'Birthday' ? '🎂 ' : ''}${u.label} · ${fmtDay(u.date)}${u.turning ? ` · ${u.label === 'Birthday' ? 'turns' : 'year'} ${u.turning}` : ''}`)) : <Muted>No birthdays or saved dates in the next 60 days.</Muted>}
        </Panel>
        <Panel title="Follow-ups" kicker="from your recorded interactions">
          {d.followUps.length ? d.followUps.map((f) => person(f.contactId, f.name, f.photo, <span className="text-[11px] text-muted">{f.daysSince}d</span>, f.reason)) : <Muted>Nobody is overdue. Suggestions appear once you log interactions (calls, meetings, messages).</Muted>}
        </Panel>
        <Panel title="Recent interactions">
          {d.recentInteractions.length ? d.recentInteractions.map((i) => person(i.contactId, i.name, i.photo, <span className="text-[10.5px] text-faint">{ago(i.occurredAt)}</span>, `${KIND_LABEL[i.kind]}${i.summary ? ` — ${i.summary}` : ''}`)) : <Muted>No interactions logged yet.</Muted>}
        </Panel>
        <Panel title="Recently added">
          {d.recentlyAdded.length ? d.recentlyAdded.map((c) => person(c.id, c.name, c.photo, <span className="text-[10.5px] text-faint">{fmtDay(c.createdAt)}</span>, c.category)) : <Muted>No contacts yet.</Muted>}
        </Panel>
        <Panel title="By relationship">
          {d.byCategory.length ? (
            <div className="flex flex-wrap gap-1.5">
              {d.byCategory.map((c) => (
                <span key={c.category} className="rounded-sm bg-white/[0.04] px-2 py-0.5 text-[11.5px] text-muted ring-1 ring-white/10">
                  {c.category} <span className="text-ink">{c.count}</span>
                </span>
              ))}
            </div>
          ) : (
            <Muted>—</Muted>
          )}
        </Panel>
        <Panel title="Companies" kicker="people you know at each">
          {d.companies.length ? (
            <ul className="space-y-1 text-[12px]">
              {d.companies.slice(0, 10).map((c) => (
                <li key={c.company} className="flex gap-2">
                  <span className="text-ink">{c.company}</span>
                  <span className="text-faint">{c.count}</span>
                  <span className="ml-auto flex gap-1">
                    {c.people.slice(0, 4).map((x) => (
                      <button key={x.id} className="text-[11px] text-accent hover:underline" onClick={() => open(x.id)}>
                        {x.name}
                      </button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Muted>Add a company to a contact to see who you know where.</Muted>
          )}
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- profile

function Profile({ id, tick, onEdit, onDeleted, open, changed }: { id: number; tick: number; onEdit: () => void; onDeleted: () => void; open: (id: number) => void; changed: () => void }) {
  const [n, setN] = useState(0)
  const { data: d, error, loading, reload } = useLoad(() => call('contacts.get', id), [id, tick, n])
  const [busy, setBusy] = useState<string | null>(null)
  const [summary, setSummary] = useState<{ summary: string; at: string; ai: boolean } | null>(null)
  const [ext, setExt] = useState<Extraction | null>(null)
  const [log, setLog] = useState<{ kind: InteractionKind; date: string; summary: string }>({ kind: 'call', date: new Date().toISOString().slice(0, 10), summary: '' })
  useEffect(() => setSummary(null), [id])
  if (loading && !d) return <Loading />
  if (error || !d) return <ErrorNote text={error ?? 'Unavailable.'} retry={reload} />
  const c = d.contact
  const refresh = () => (setN((x) => x + 1), changed())
  const nb = nextOccurrence(c.birthday, new Date())
  const del = async () => {
    if (!window.confirm(`Delete ${c.name}? Their details, notes and ${d.interactions.length} logged interaction(s) will be removed from every device. This can’t be undone.`)) return
    if (await act(() => call('contacts.delete', id), `${c.name} deleted`)) onDeleted()
  }
  const run = async (k: string, f: () => Promise<unknown>) => {
    setBusy(k)
    await f()
    setBusy(null)
  }
  const apply = async (s: Extraction['suggestions'][number]) => {
    const patch: Partial<ContactInput> =
      s.field === 'birthday'
        ? { birthday: s.value }
        : s.field === 'company'
          ? { company: s.value }
          : s.field === 'title'
            ? { title: s.value }
            : s.field === 'location'
              ? { location: s.value }
              : s.field === 'phone'
                ? { phones: [...c.phones, { label: 'phone', value: s.value }] }
                : s.field === 'email'
                  ? { emails: [...c.emails, { label: 'email', value: s.value }] }
                  : s.field === 'tag'
                    ? { tags: [...c.tags, s.value] }
                    : { dates: [...c.dates, { label: s.label || 'Important date', date: s.value }] }
    if (await act(() => call('contacts.update', id, patch), 'Saved to the profile')) {
      setExt((e) => (e ? { ...e, suggestions: e.suggestions.filter((x) => x !== s) } : e))
      refresh()
    }
  }
  const row = (label: string, v: ReactNode) =>
    v ? (
      <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0">
        <span className="text-faint">{label}</span>
        <span className="min-w-0 break-words text-ink">{v}</span>
      </div>
    ) : null
  const sm = summary ?? (c.summary ? { summary: c.summary, at: c.summaryAt ?? c.updatedAt, ai: true } : null)
  return (
    <div className="space-y-3" data-testid="contact-profile">
      <div className="flex flex-wrap items-center gap-4 rounded-md bg-[linear-gradient(135deg,rgba(31,143,255,0.10),rgba(255,255,255,0.015))] p-4 ring-1 ring-white/[0.07] backdrop-blur-sm">
        <Avatar c={c} size={72} />
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-display text-[22px] text-ink" data-testid="contact-name">
            {c.name}
            <button aria-label={c.favorite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => void act(() => call('contacts.update', id, { favorite: !c.favorite })).then(refresh)}>
              <Star size={16} className={c.favorite ? 'fill-amber text-amber' : 'text-faint hover:text-amber'} />
            </button>
          </h2>
          {c.nickname && <div className="text-[12px] text-muted">“{c.nickname}”</div>}
          <div className="text-[12px] text-muted">{[c.title, c.company].filter(Boolean).join(' at ') || c.category}</div>
          <div className="mt-1 flex flex-wrap gap-1">
            <span className="rounded-sm bg-[#1fb5ff]/12 px-1.5 text-[10.5px] text-[#9fd8ff]">{c.category}</span>
            {c.tags.map((t) => (
              <span key={t} className="rounded-sm bg-white/[0.05] px-1.5 text-[10.5px] text-muted">
                #{t}
              </span>
            ))}
          </div>
        </div>
        <div className="ml-auto flex flex-wrap gap-1.5">
          {c.phones[0] && (
            <a className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-[11.5px] text-muted ring-1 ring-white/10 hover:text-ink" href={`tel:${c.phones[0].value.replace(/[^\d+]/g, '')}`}>
              <Phone size={11} /> Call
            </a>
          )}
          {c.phones[0] && (
            <a className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-[11.5px] text-muted ring-1 ring-white/10 hover:text-ink" href={`sms:${c.phones[0].value.replace(/[^\d+]/g, '')}`}>
              <MessageSquare size={11} /> Message
            </a>
          )}
          {c.emails[0] && (
            <a className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-[11.5px] text-muted ring-1 ring-white/10 hover:text-ink" href={`mailto:${c.emails[0].value}`}>
              <Mail size={11} /> Email
            </a>
          )}
          <Btn testid="contact-edit" onClick={onEdit}>
            <Pencil size={11} /> Edit
          </Btn>
          <Btn testid="contact-delete" onClick={() => void del()}>
            <Trash2 size={11} /> Delete
          </Btn>
        </div>
      </div>

      <div className="grid gap-x-4 gap-y-3 @4xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <Panel
            title="AI summary"
            kicker={sm ? `${sm.ai ? 'AI, from your stored records only' : 'built from your records'} · ${ago(sm.at)}` : 'from your stored records only'}
            testid="contact-summary"
            right={
              <Btn testid="contact-summarize" busy={busy === 'sum'} onClick={() => void run('sum', async () => setSummary(await act(() => call('contacts.summarize', id, !!sm))))}>
                <Sparkles size={11} /> {sm ? 'Refresh' : 'Summarise'}
              </Btn>
            }
          >
            {sm ? <p className="text-[12.5px] whitespace-pre-wrap text-ink">{sm.summary}</p> : <Muted>Summarise this profile from its details, notes, interactions and any memories that name {c.name.split(' ')[0]}. Nothing is invented.</Muted>}
          </Panel>
          <Panel title="Contact details">
            {row('Phone', c.phones.length ? c.phones.map((p) => <div key={p.value}><a className="hover:text-accent" href={`tel:${p.value.replace(/[^\d+]/g, '')}`}>{p.value}</a> <span className="text-faint">{p.label}</span></div>) : null)}
            {row('Email', c.emails.length ? c.emails.map((e) => <div key={e.value}><a className="hover:text-accent" href={`mailto:${e.value}`}>{e.value}</a> <span className="text-faint">{e.label}</span></div>) : null)}
            {row('Social', c.socials.length ? c.socials.map((s) => <div key={s.value}><a className="hover:text-accent" href={s.value.startsWith('@') ? undefined : s.value} target="_blank" rel="noreferrer">{s.value}</a> <span className="text-faint">{s.label}</span></div>) : null)}
            {row('Location', c.location)}
            {row('Address', c.address)}
            {!c.phones.length && !c.emails.length && !c.socials.length && !c.location && !c.address && <Muted>No contact details yet.</Muted>}
          </Panel>
          <Panel title="Personal & relationship">
            {row('Birthday', c.birthday ? <>{fmtBirthday(c.birthday)}{nb ? <span className="text-faint"> · {daysText(nb.days)}{nb.years ? ` · turns ${nb.years}` : ''}</span> : null}</> : null)}
            {row('Relationship', c.category)}
            {row('Company', c.company)}
            {row('Job title', c.title)}
            {row('Added', fmtDay(c.createdAt))}
            {row('Last in touch', c.lastInteraction ? `${fmtDay(c.lastInteraction)} (${ago(c.lastInteraction)})` : 'no interactions logged')}
            {row('Reminders', c.remind ? 'Birthday and date reminders on' : 'Reminders off')}
          </Panel>
          <Panel
            title="Notes"
            right={
              c.notes || d.interactions.length ? (
                <Btn testid="contact-extract" busy={busy === 'ext'} onClick={() => void run('ext', async () => setExt(await act(() => call('contacts.extract', id))))}>
                  <Wand2 size={11} /> Extract details
                </Btn>
              ) : undefined
            }
          >
            {c.notes ? <p className="text-[12.5px] whitespace-pre-wrap text-ink">{c.notes}</p> : <Muted>No notes yet. Use Edit to add some.</Muted>}
            {ext && (
              <div className="mt-2 border-t border-white/[0.07] pt-2" data-testid="contact-extraction">
                <div className="text-[10px] tracking-wider text-faint uppercase">{ext.ai ? 'Found in your notes' : 'Found in your notes (pattern match — connect an AI for more)'}</div>
                {ext.suggestions.length === 0 && ext.facts.length === 0 && <Muted>Nothing new to add.</Muted>}
                {ext.suggestions.map((s, i) => (
                  <div key={i} className="flex items-center gap-2 py-0.5 text-[12px]">
                    <span className="w-16 text-faint capitalize">{s.field === 'date' ? s.label || 'date' : s.field}</span>
                    <span className="text-ink">{s.value}</span>
                    <span className="truncate text-[10.5px] text-faint" title={s.evidence}>
                      “{s.evidence}”
                    </span>
                    <button className="ml-auto text-[11px] text-accent hover:underline" onClick={() => void apply(s)}>
                      Add to profile
                    </button>
                  </div>
                ))}
                {ext.facts.map((f, i) => (
                  <div key={i} className="text-[12px] text-muted">
                    • {f.text} <span className="text-[10.5px] text-faint">(“{f.evidence}”)</span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
          {d.memories.length > 0 && (
            <Panel title="In JARVIS memory" kicker="memories that name them">
              <ul className="space-y-0.5 text-[12px] text-ink">
                {d.memories.map((m) => (
                  <li key={m}>• {m}</li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
        <div className="space-y-3">
          <Panel title="Important dates" testid="contact-dates">
            {d.upcoming.length ? (
              d.upcoming.map((u) => (
                <div key={u.label + u.date} className="flex items-center gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0">
                  {u.label === 'Birthday' ? <Cake size={12} className="text-amber" /> : <CalendarPlus size={12} className="text-muted" />}
                  <span className="text-ink">{u.label}</span>
                  <span className="text-muted">{fmtDay(u.date)}</span>
                  <span className={`ml-auto text-[11px] ${u.days <= 7 ? 'text-amber' : 'text-faint'}`}>
                    {daysText(u.days)}
                    {u.turning ? ` · ${u.turning}` : ''}
                  </span>
                </div>
              ))
            ) : (
              <Muted>No birthday or important dates saved.</Muted>
            )}
            {c.birthday && !isWeb() && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Btn testid="contact-to-calendar" busy={busy === 'cal'} onClick={() => void run('cal', () => act(() => call('contacts.toCalendar', id)).then((m) => m && act(async () => undefined, m)))}>
                  <CalendarPlus size={11} /> Add birthday to Calendar
                </Btn>
                <Btn busy={busy === 'rem'} onClick={() => void run('rem', () => act(() => call('contacts.toReminders', id)).then((m) => m && act(async () => undefined, m)))}>
                  <Bell size={11} /> Remind me the day before
                </Btn>
              </div>
            )}
            {c.birthday && <p className="mt-1 text-[10.5px] text-faint">JARVIS also notifies you a week before, the day before and on the day{c.remind ? '' : ' (turned off for this contact)'}.</p>}
          </Panel>
          <Panel title="Interaction timeline" kicker={`${d.interactions.length} logged`} testid="contact-timeline">
            <form
              className="mb-2 grid grid-cols-2 gap-1.5 @xl:grid-cols-[7rem_9rem_minmax(0,1fr)_auto]"
              onSubmit={(e) => {
                e.preventDefault()
                void act(() => call('contacts.addInteraction', { contactId: id, kind: log.kind, occurredAt: `${log.date}T12:00:00`, summary: log.summary }), 'Interaction logged').then((x) => x && (setLog({ ...log, summary: '' }), refresh()))
              }}
            >
              <select aria-label="Interaction type" data-testid="log-kind" className={input} value={log.kind} onChange={(e) => setLog({ ...log, kind: e.target.value as InteractionKind })}>
                {INTERACTION_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
              <input aria-label="Date" data-testid="log-date" type="date" className={input} value={log.date} onChange={(e) => setLog({ ...log, date: e.target.value })} required />
              <input aria-label="What happened" data-testid="log-summary" className={`${input} max-@xl:col-span-2`} placeholder="What happened?" value={log.summary} onChange={(e) => setLog({ ...log, summary: e.target.value })} />
              <button type="submit" data-testid="log-add" className="max-@xl:col-span-2 py-1 rounded-sm bg-[#1f8fff]/20 px-2 text-[11.5px] text-[#bfe0ff] ring-1 ring-[#1f8fff]/40 hover:bg-[#1f8fff]/30">
                <Plus size={11} className="inline" /> Log
              </button>
            </form>
            {d.followUp && <p className="mb-1.5 text-[11.5px] text-amber">{d.followUp.reason}</p>}
            {d.interactions.length ? (
              <ol className="relative ml-1.5 border-l border-white/10">
                {d.interactions.map((i) => (
                  <li key={i.id} className="group relative py-1.5 pl-3.5" data-testid="interaction">
                    <span className="absolute top-2.5 -left-[4.5px] h-2 w-2 rounded-full bg-[#1f8fff]" />
                    <div className="flex items-baseline gap-2 text-[12px]">
                      <span className="text-ink">{KIND_LABEL[i.kind]}</span>
                      <span className="text-[10.5px] text-faint">{fmtDay(i.occurredAt)}</span>
                      <button aria-label="Delete interaction" className="ml-auto text-faint opacity-0 group-hover:opacity-100 hover:text-crimson" onClick={() => window.confirm('Delete this interaction?') && void act(() => call('contacts.deleteInteraction', i.id)).then(refresh)}>
                        <Trash2 size={11} />
                      </button>
                    </div>
                    {i.summary && <p className="text-[12px] text-muted">{i.summary}</p>}
                  </li>
                ))}
              </ol>
            ) : (
              <Muted>Nothing logged yet.</Muted>
            )}
          </Panel>
          <Panel title="Connections & companies" kicker="from shared companies, tags and mentions in your notes">
            {d.connections.length ? (
              d.connections.map((x) => (
                <button key={x.id} onClick={() => open(x.id)} className="flex w-full items-center gap-2 border-t border-white/5 py-1 text-left first:border-0 hover:text-accent">
                  <Avatar c={x} size={22} />
                  <span className="text-[12.5px] text-ink">{x.name}</span>
                  <span className="ml-auto truncate text-[10.5px] text-faint">{x.reason}</span>
                </button>
              ))
            ) : (
              <Muted>{c.company ? `Nobody else you know is recorded at ${c.company}.` : 'No connections recorded.'}</Muted>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- create / edit

function ListEditor({ label, items, onChange, kinds, placeholder, testid }: { label: string; items: Labeled[]; onChange: (x: Labeled[]) => void; kinds: string[]; placeholder: string; testid: string }) {
  return (
    <div>
      <div className="mb-1 text-[10.5px] tracking-wider text-faint uppercase">{label}</div>
      {items.map((it, i) => (
        <div key={i} className="mb-1 grid grid-cols-[6.5rem_minmax(0,1fr)_auto] gap-1">
          <select aria-label={`${label} label`} className={input} value={it.label} onChange={(e) => onChange(items.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))}>
            {[...new Set([...kinds, it.label])].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <input aria-label={label} data-testid={`${testid}-${i}`} className={input} placeholder={placeholder} value={it.value} onChange={(e) => onChange(items.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} />
          <button type="button" aria-label={`Remove ${label}`} className="px-1 text-faint hover:text-crimson" onClick={() => onChange(items.filter((_, k) => k !== i))}>
            <X size={12} />
          </button>
        </div>
      ))}
      <button type="button" data-testid={`${testid}-add`} className="text-[11.5px] text-accent hover:underline" onClick={() => onChange([...items, { label: kinds[0], value: '' }])}>
        + Add {label.toLowerCase().replace(/s$/, '')}
      </button>
    </div>
  )
}

const EMPTY: Required<ContactInput> = { name: '', nickname: '', photo: '', birthday: '', phones: [], emails: [], location: '', address: '', category: 'Friends', company: '', title: '', socials: [], notes: '', tags: [], dates: [], favorite: false, remind: true }

function ContactForm({ id, categories, onCancel, onSaved }: { id: number | null; categories: string[]; onCancel: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState<Required<ContactInput>>(EMPTY)
  const [loaded, setLoaded] = useState(id === null)
  const [tagText, setTagText] = useState('')
  const [noYear, setNoYear] = useState(false)
  const [newCat, setNewCat] = useState('')
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (id === null) return
    void call('contacts.get', id).then((d) => {
      const c = d.contact
      setF({ name: c.name, nickname: c.nickname, photo: c.photo, birthday: c.birthday, phones: c.phones, emails: c.emails, location: c.location, address: c.address, category: c.category, company: c.company, title: c.title, socials: c.socials, notes: c.notes, tags: c.tags, dates: c.dates, favorite: c.favorite, remind: c.remind })
      setNoYear(c.birthday.startsWith('--'))
      setLoaded(true)
    })
  }, [id])
  const set = <K extends keyof ContactInput>(k: K, v: Required<ContactInput>[K]) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    setSaving(true)
    if (newCat.trim()) await act(() => call('contacts.addCategory', newCat.trim()))
    const body: ContactInput = { ...f, category: newCat.trim() || f.category, tags: [...new Set([...f.tags, ...tagText.split(',').map((t) => t.trim()).filter(Boolean)])], phones: f.phones.filter((p) => p.value.trim()), emails: f.emails.filter((p) => p.value.trim()), socials: f.socials.filter((p) => p.value.trim()) }
    const r = await act(() => (id === null ? call('contacts.create', body) : call('contacts.update', id, body)), id === null ? `${f.name} added` : 'Saved')
    setSaving(false)
    if (r) onSaved(r.id)
  }
  if (!loaded) return <Loading />
  const bdayMonthDay = f.birthday.startsWith('--') ? `2000-${f.birthday.slice(2)}` : f.birthday
  return (
    <form
      className="max-w-3xl space-y-3"
      data-testid="contact-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <h3 className="font-display text-[14px] tracking-[0.16em] text-ink uppercase">{id === null ? 'New contact' : `Edit ${f.name}`}</h3>
      <div className="flex items-center gap-3">
        <Avatar c={{ name: f.name || '?', photo: f.photo }} size={64} />
        <div className="flex flex-col gap-1">
          <input ref={fileRef} type="file" accept="image/*" className="hidden" data-testid="contact-photo-input" onChange={(e) => e.target.files?.[0] && void photoFrom(e.target.files[0]).then((p) => set('photo', p), (err) => act(() => Promise.reject(err)))} />
          <Btn onClick={() => fileRef.current?.click()}>
            <Upload size={11} /> {f.photo ? 'Change picture' : 'Upload picture'}
          </Btn>
          {f.photo && (
            <button type="button" className="text-left text-[11px] text-faint hover:text-crimson" onClick={() => set('photo', '')}>
              Remove picture
            </button>
          )}
        </div>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <label className="text-[11px] text-faint">
          Full name *
          <input required data-testid="contact-field-name" className={input} value={f.name} onChange={(e) => set('name', e.target.value)} />
        </label>
        <label className="text-[11px] text-faint">
          Nickname
          <input className={input} value={f.nickname} onChange={(e) => set('nickname', e.target.value)} />
        </label>
        <label className="text-[11px] text-faint">
          Relationship
          <select data-testid="contact-field-category" className={input} value={newCat ? '__new' : f.category} onChange={(e) => (e.target.value === '__new' ? setNewCat(' ') : (setNewCat(''), set('category', e.target.value)))}>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
            <option value="__new">+ New category…</option>
          </select>
          {newCat && <input autoFocus aria-label="New category name" className={`${input} mt-1`} placeholder="Category name" value={newCat.trimStart()} onChange={(e) => setNewCat(e.target.value || ' ')} />}
        </label>
        <label className="text-[11px] text-faint">
          Birthday
          <div className="flex items-center gap-2">
            <input data-testid="contact-field-birthday" type="date" className={input} value={bdayMonthDay} onChange={(e) => set('birthday', e.target.value ? (noYear ? `--${e.target.value.slice(5)}` : e.target.value) : '')} />
            <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted">
              <input type="checkbox" checked={noYear} onChange={(e) => (setNoYear(e.target.checked), f.birthday && set('birthday', e.target.checked ? `--${bdayMonthDay.slice(5)}` : bdayMonthDay.startsWith('2000-') ? '' : bdayMonthDay))} /> year unknown
            </label>
          </div>
        </label>
        <label className="text-[11px] text-faint">
          Company
          <input data-testid="contact-field-company" className={input} value={f.company} onChange={(e) => set('company', e.target.value)} />
        </label>
        <label className="text-[11px] text-faint">
          Job title
          <input className={input} value={f.title} onChange={(e) => set('title', e.target.value)} />
        </label>
        <label className="text-[11px] text-faint">
          Location
          <input className={input} placeholder="City, region" value={f.location} onChange={(e) => set('location', e.target.value)} />
        </label>
        <label className="text-[11px] text-faint">
          Address
          <input className={input} value={f.address} onChange={(e) => set('address', e.target.value)} />
        </label>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <ListEditor label="Phones" testid="contact-phone" items={f.phones} onChange={(x) => set('phones', x)} kinds={['mobile', 'home', 'work', 'other']} placeholder="+1 555 123 4567" />
        <ListEditor label="Emails" testid="contact-email" items={f.emails} onChange={(x) => set('emails', x)} kinds={['personal', 'work', 'school', 'other']} placeholder="name@example.com" />
        <ListEditor label="Social links" testid="contact-social" items={f.socials} onChange={(x) => set('socials', x)} kinds={['instagram', 'linkedin', 'x', 'tiktok', 'website', 'other']} placeholder="https://… or @handle" />
        <div>
          <div className="mb-1 text-[10.5px] tracking-wider text-faint uppercase">Other important dates</div>
          {f.dates.map((d, i) => (
            <div key={i} className="mb-1 grid grid-cols-[minmax(0,1fr)_9rem_auto] gap-1">
              <input aria-label="Date label" className={input} placeholder="Anniversary" value={d.label} onChange={(e) => set('dates', f.dates.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} />
              <input aria-label="Date" type="date" className={input} value={d.date} onChange={(e) => set('dates', f.dates.map((x, k) => (k === i ? { ...x, date: e.target.value } : x)))} />
              <button type="button" aria-label="Remove date" className="px-1 text-faint hover:text-crimson" onClick={() => set('dates', f.dates.filter((_, k) => k !== i))}>
                <X size={12} />
              </button>
            </div>
          ))}
          <button type="button" className="text-[11.5px] text-accent hover:underline" onClick={() => set('dates', [...f.dates, { label: '', date: '' }])}>
            + Add date
          </button>
        </div>
      </div>
      <label className="block text-[11px] text-faint">
        Tags
        <div className="flex flex-wrap items-center gap-1">
          {f.tags.map((t) => (
            <span key={t} className="inline-flex items-center gap-0.5 rounded-sm bg-white/[0.05] px-1.5 text-[11px] text-muted">
              #{t}
              <button type="button" aria-label={`Remove tag ${t}`} onClick={() => set('tags', f.tags.filter((x) => x !== t))}>
                <X size={10} />
              </button>
            </span>
          ))}
          <input data-testid="contact-field-tags" className={`${input} min-w-[12rem] flex-1`} placeholder="Add tags, separated by commas" value={tagText} onChange={(e) => setTagText(e.target.value)} />
        </div>
      </label>
      <label className="block text-[11px] text-faint">
        Personal notes
        <textarea data-testid="contact-field-notes" rows={5} className={input} placeholder="How you met, family, interests, what they’re working on…" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-4 text-[12px] text-muted">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={f.favorite} onChange={(e) => set('favorite', e.target.checked)} /> Favourite
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={f.remind} onChange={(e) => set('remind', e.target.checked)} /> Birthday & date reminders
        </label>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={saving || !f.name.trim()} data-testid="contact-save" className="rounded-sm bg-[#1f8fff]/25 px-3 py-1.5 text-[12px] text-[#d6ecff] ring-1 ring-[#1f8fff]/50 hover:bg-[#1f8fff]/35 disabled:opacity-50">
          {id === null ? 'Add contact' : 'Save changes'}
        </button>
        <Btn onClick={onCancel}>Cancel</Btn>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------- import

function ImportPanel({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('')
  const [rows, setRows] = useState<ImportPreviewRow[] | null>(null)
  const [mode, setMode] = useState<'skip' | 'merge'>('skip')
  const [busy, setBusy] = useState(false)
  const preview = async (t: string) => {
    setText(t)
    setRows(await act(() => call('contacts.importPreview', t)))
  }
  const counts = useMemo(() => ({ ok: rows?.filter((r) => !r.error && !r.duplicateOf).length ?? 0, dup: rows?.filter((r) => r.duplicateOf).length ?? 0, bad: rows?.filter((r) => r.error).length ?? 0 }), [rows])
  return (
    <div className="max-w-4xl space-y-3" data-testid="contacts-import-panel">
      <Panel title="Import contacts" kicker="vCard (.vcf) from Apple or Google Contacts, a CSV spreadsheet, or a JARVIS backup (.json)">
        <input type="file" accept=".vcf,.csv,.json,text/vcard,text/csv,application/json" data-testid="contacts-import-file" onChange={(e) => e.target.files?.[0] && void e.target.files[0].text().then(preview)} className="text-[12px] text-muted" />
        <p className="mt-1 text-[11px] text-faint">Nothing is added until you confirm. Possible duplicates (same name, email or phone) are flagged.</p>
      </Panel>
      {rows && (
        <Panel title={`Preview — ${rows.length} found`} kicker={`${counts.ok} new · ${counts.dup} possible duplicates · ${counts.bad} with problems`}>
          <div className="max-h-[360px] overflow-auto">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-[#0a1220] text-faint">
                <tr>
                  <th className="text-left font-normal">Name</th>
                  <th className="text-left font-normal">Details</th>
                  <th className="text-left font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-white/5" data-testid="import-row">
                    <td className="py-1 text-ink">{r.contact.name}</td>
                    <td className="text-muted">{[r.contact.category, r.contact.company, r.contact.emails?.[0]?.value, r.contact.phones?.[0]?.value, r.contact.birthday].filter(Boolean).join(' · ')}</td>
                    <td className={r.error ? 'text-crimson' : r.duplicateOf ? 'text-amber' : 'text-ok'}>{r.error ?? (r.duplicateOf ? `matches ${r.duplicateOf.name}` : 'new')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
            {counts.dup > 0 && (
              <select aria-label="Duplicates" className={`${input} !w-auto`} value={mode} onChange={(e) => setMode(e.target.value as 'skip' | 'merge')}>
                <option value="skip">Skip possible duplicates</option>
                <option value="merge">Merge them into the existing contact (fills gaps, keeps your data)</option>
              </select>
            )}
            <Btn
              primary
              testid="contacts-import-commit"
              busy={busy}
              disabled={!counts.ok && !(mode === 'merge' && counts.dup)}
              onClick={async () => {
                setBusy(true)
                const r = await act(() => call('contacts.importCommit', text, mode))
                setBusy(false)
                if (r) {
                  await act(async () => undefined, `${r.added} added${r.merged ? ` · ${r.merged} merged` : ''}${r.skipped ? ` · ${r.skipped} skipped` : ''}`)
                  onDone()
                }
              }}
            >
              <Download size={11} /> Import {counts.ok + (mode === 'merge' ? counts.dup : 0)}
            </Btn>
          </div>
        </Panel>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- ask

function AskPanel({ open }: { open: (id: number) => void }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [a, setA] = useState<{ answer: string; contacts: { id: number; name: string }[]; ai: boolean; cached: boolean } | null>(null)
  const ask = async (question: string) => {
    if (!question.trim()) return
    setQ(question)
    setBusy(true)
    setA(await act(() => call('contacts.ask', question)))
    setBusy(false)
  }
  return (
    <div className="max-w-3xl space-y-3" data-testid="contacts-ask-panel">
      <Panel title="Ask about your contacts" kicker="answers come only from what you’ve stored">
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            void ask(q)
          }}
        >
          <input data-testid="contacts-question" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Who do I know at Shopify? Whose birthday is coming up? Who should I follow up with?" />
          <Btn primary testid="contacts-ask-run" busy={busy} onClick={() => void ask(q)}>
            <Sparkles size={11} /> Ask
          </Btn>
        </form>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {['Whose birthday is coming up?', 'Who should I follow up with?', 'Who do I know who works in finance?', 'Which contacts are investors or entrepreneurs?'].map((x) => (
            <button key={x} onClick={() => void ask(x)} className="rounded-sm px-1.5 py-0.5 text-[11px] text-muted ring-1 ring-white/10 hover:text-ink">
              {x}
            </button>
          ))}
        </div>
      </Panel>
      {a && (
        <Panel title="Answer" kicker={a.ai ? (a.cached ? 'AI · stored answer (nothing changed since)' : 'AI · from your contacts only') : 'from your contacts (no AI connected)'} testid="contacts-answer">
          <p className="text-[13px] whitespace-pre-wrap text-ink">{a.answer}</p>
          {a.contacts.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {a.contacts.map((c) => (
                <button key={c.id} onClick={() => open(c.id)} className="rounded-sm bg-white/[0.05] px-1.5 py-0.5 text-[11.5px] text-accent hover:underline">
                  {c.name}
                </button>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  )
}
