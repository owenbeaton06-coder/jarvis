// Settings → Archive: where media is stored, what analysis runs (and where), which JARVIS branches may
// use the library, and the folders the user authorized for import.
import { useEffect, useState, type ReactNode } from 'react'
import { FolderPlus, Library, RefreshCw, Trash2 } from 'lucide-react'
import { DEFAULT_ARCHIVE_SETTINGS, formatBytes, type ArchiveFolder, type ArchiveSettings, type ArchiveStats } from '@shared/archive'
import type { Settings as S } from '@shared/types'
import { call } from '../lib/rpc'
import { updateSettings, useStore } from '../state/store'
import { importSummary, run } from '../archive/shared'

function Row({ label, hint, children }: { label: string; hint: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[200px_1fr] items-start gap-4 border-b border-white/5 py-3">
      <div>
        <div className="text-[13.5px] text-ink">{label}</div>
        <div className="text-[11.5px] text-muted">{hint}</div>
      </div>
      <div className="pt-0.5">{children}</div>
    </div>
  )
}

const Toggle = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) => (
  <label className="flex items-center gap-2 text-[13px]">
    <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /> {label}
  </label>
)

export function ArchiveSection({ s }: { s: S }) {
  const a: ArchiveSettings = { analysis: { ...DEFAULT_ARCHIVE_SETTINGS.analysis, ...s.archive?.analysis }, access: { ...DEFAULT_ARCHIVE_SETTINGS.access, ...s.archive?.access } }
  const set = (patch: { analysis?: Partial<ArchiveSettings['analysis']>; access?: Partial<ArchiveSettings['access']> }) => void updateSettings({ archive: { analysis: { ...a.analysis, ...patch.analysis }, access: { ...a.access, ...patch.access } } })
  const [stats, setStats] = useState<ArchiveStats | null>(null)
  const [folders, setFolders] = useState<ArchiveFolder[]>([])
  const [busy, setBusy] = useState<number | 'add' | null>(null)
  const refresh = () => {
    void call('archive.stats').then(setStats, () => undefined)
    void call('archive.folders').then(setFolders, () => undefined)
  }
  useEffect(refresh, [])
  useEffect(() => window.jarvis.on((e) => e.type === 'archive-changed' && refresh()), [])
  const destination = s.provider === 'anthropic' ? 'Anthropic' : s.provider === 'openai' ? 'OpenAI' : s.provider === 'groq' ? 'GroqCloud' : 'your AI provider'

  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <Library size={18} className="text-accent" />
        <h2 className="font-display text-[15px] tracking-[0.2em] text-ink uppercase">Archive Centre</h2>
      </div>
      <p className="mb-4 text-[13px] text-muted">
        Your media library. Imported photos and videos are copied into JARVIS’s storage on this Mac (your originals are never changed or moved). Nothing is uploaded anywhere unless you turn on AI descriptions below.{' '}
        <button className="text-accent underline decoration-dotted" onClick={() => useStore.setState({ settingsOpen: false, centerView: 'archive', workspace: null })}>
          Open the Archive
        </button>
      </p>

      <Row label="Storage" hint="Originals, thumbnails and previews, named by content so nothing is stored twice.">
        <div className="text-[12.5px] text-ink/90">{stats ? `${stats.total} item(s) · ${formatBytes(stats.bytes)}` : '…'}</div>
        <div className="mt-0.5 text-[11.5px] break-all text-faint">{stats?.storageDir}</div>
      </Row>

      <Row label="On-device analysis" hint="macOS Vision on this Mac: labels (car, beach, hockey…), faces (counted, never identified) and the text in images. Free and private; runs in the background after import.">
        <div className="flex flex-col gap-1.5">
          <Toggle on={a.analysis.onDevice} onChange={(v) => set({ analysis: { onDevice: v } })} label="Analyse new media on this Mac" />
          <Toggle on={a.analysis.ocr} onChange={(v) => set({ analysis: { ocr: v } })} label="Read text in images (used for search and financial screenshots)" />
          <button className="hud-btn mt-1 w-fit !text-[11px]" disabled={!a.analysis.onDevice} onClick={() => void run(call('archive.reanalyse'), (n) => (n ? `Analysing ${n} item(s) on this Mac.` : 'Everything is already analysed.'))}>
            Analyse items not yet analysed
          </button>
        </div>
      </Row>

      <Row label="AI descriptions" hint={<>Written by your AI vision model. This sends the image (a 640-pixel thumbnail) to {destination}. Off by default.</>}>
        <div className="flex flex-col gap-1.5 text-[13px]">
          {(
            [
              ['off', 'Off: no media leaves this Mac'],
              ['manual', 'On request: a “Describe with AI” button in the viewer'],
              ['auto', 'Automatically for every new photo (uses your AI provider’s quota)']
            ] as const
          ).map(([v, label]) => (
            <label key={v} className="flex items-center gap-2">
              <input type="radio" name="arc-cloud" checked={a.analysis.cloud === v} onChange={() => set({ analysis: { cloud: v } })} /> {label}
            </label>
          ))}
        </div>
      </Row>

      <Row label="Branch access" hint="Which parts of JARVIS may search and open your media. Turning one off blocks its tools immediately.">
        <div className="flex flex-col gap-1.5">
          <Toggle on={a.access.assistant} onChange={(v) => set({ access: { assistant: v } })} label="Chat and voice (find, show and organise media)" />
          <Toggle on={a.access.intelligence} onChange={(v) => set({ access: { intelligence: v } })} label="Intelligence Centre (visual references for research)" />
          <Toggle on={a.access.finance} onChange={(v) => set({ access: { finance: v } })} label="Financial Intelligence (financial screenshots and documents)" />
          <Toggle on={a.access.memory} onChange={(v) => set({ access: { memory: v } })} label="Memory (remember references to media, never the files)" />
        </div>
      </Row>

      <Row label="Authorized folders" hint="Only folders you choose here are read. “Auto-import” watches a folder (e.g. Desktop for screenshots) and adds new photos and videos as they appear.">
        <div className="flex flex-col gap-2">
          {folders.map((f) => (
            <div key={f.id} className="rounded-sm border border-white/8 bg-black/20 px-2.5 py-2">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink" title={f.path}>
                  {f.path}
                </span>
                <button className="text-muted hover:text-accent disabled:opacity-40" title="Import new media now" aria-label="Scan now" disabled={busy !== null || !f.exists} onClick={async () => (setBusy(f.id), await run(call('archive.scanFolder', f.id), (r) => importSummary(r)), setBusy(null), refresh())}>
                  <RefreshCw size={13} className={busy === f.id ? 'animate-spin' : ''} />
                </button>
                <button className="text-muted hover:text-crimson" title="Stop using this folder (imported media stays)" aria-label="Remove folder" onClick={() => void run(call('archive.removeFolder', f.id)).then(refresh)}>
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="mt-1 flex items-center gap-3 text-[11px] text-faint">
                <label className="flex items-center gap-1.5 text-muted">
                  <input type="checkbox" checked={f.auto} onChange={(e) => void run(call('archive.setFolderAuto', f.id, e.target.checked)).then(refresh)} /> Auto-import
                </label>
                <span>{f.imported} imported</span>
                <span>{f.lastScan ? `last checked ${new Date(f.lastScan).toLocaleString()}` : 'not scanned yet'}</span>
                {!f.exists && <span className="text-amber">folder not found</span>}
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <button className="hud-btn flex w-fit items-center gap-1.5 !text-[11px]" disabled={busy !== null} onClick={async () => (setBusy('add'), await run(call('archive.addFolder', true), (r) => (r ? importSummary(r.result) : null)), setBusy(null), refresh())}>
              <FolderPlus size={12} /> {busy === 'add' ? 'Importing…' : 'Add a folder (auto-import)'}
            </button>
          </div>
        </div>
      </Row>
    </div>
  )
}
