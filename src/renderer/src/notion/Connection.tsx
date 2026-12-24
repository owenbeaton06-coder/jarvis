// Connecting, what JARVIS may do, and real checks of each ability.
import { useState } from 'react'
import { Check, ExternalLink, Minus, X } from 'lucide-react'
import type { NotionDiagnostics, NotionItem, NotionOverview } from '@shared/notion'
import { Empty, Panel, when } from '../anomaly/AnomalyCentre'
import { run } from '../files/ui'
import { call } from '../lib/rpc'
import { ItemLine, openInNotion } from './ui'

export function Connection({ d, show }: { d: NotionOverview; show: (i: NotionItem) => void }) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState<NotionDiagnostics | null>(null)
  const diagnose = async () => { setBusy(true); setR(await run(call('nt.diagnose'))); setBusy(false) }
  const connect = async () => {
    setBusy(true)
    const ok = await run(call('plugins.configure', 'notion', { token: token.trim() }), () => 'Notion accepted the token. Reading your pages now.')
    setBusy(false)
    if (!ok) return
    setToken('')
    void run(call('nt.sync'))
    void diagnose()
  }
  const disconnect = () => window.confirm('Disconnect Notion? JARVIS deletes its token and its index of your pages. Nothing changes in Notion.') && void run(call('plugins.disconnect', 'notion'), () => 'Notion is disconnected.').then(() => setR(null))
  const set = (p: Partial<NotionOverview['settings']>) => void run(call('nt.setSettings', p))
  return (
    <div className="grid items-start gap-3 xl:grid-cols-2">
      <Panel title={d.connected ? 'Connected' : 'Connect your Notion'} testid="nt-connect">
        {d.connected ? (
          <div className="space-y-2 text-[13px] text-ink">
            <p>{d.workspace ? <>Workspace: <b>{d.workspace}</b></> : 'The workspace name appears after the first sync.'}{d.bot ? ` · Connection name: ${d.bot}` : ''}</p>
            <p className="text-[12.5px] text-muted">{d.tokenFrom === 'environment' ? 'The token comes from the NOTION_TOKEN environment variable.' : 'The token is stored encrypted on this Mac and is never shown again.'}</p>
            <p className="text-[12.5px] text-muted">To share more pages: open a page in Notion, press ••• at the top right, then Connections, and add your JARVIS connection. Pages inside it are included.</p>
            {d.tokenFrom === 'keychain' && <button className="hud-btn danger text-[12px]" onClick={disconnect} data-testid="nt-disconnect">Disconnect</button>}
          </div>
        ) : (
          <div className="space-y-3 text-[13px] text-ink">
            <ol className="list-decimal space-y-1.5 pl-5">
              <li><button className="inline-flex items-center gap-1 text-accent hover:underline" onClick={() => openInNotion('https://app.notion.com/developers/connections')}>Open Notion’s connections page<ExternalLink size={12} /></button> and press <b>New connection</b>.</li>
              <li>Name it JARVIS, choose <b>API token</b>, and create it.</li>
              <li>Open its <b>Configuration</b> tab. Under Capabilities leave only <b>Read content</b> on.</li>
              <li>Open its <b>Content access</b> tab, press <b>Edit access</b>, and choose the pages JARVIS may read.</li>
              <li>Copy the <b>API token</b> from the Configuration tab and paste it here.</li>
            </ol>
            <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), void connect())}>
              <input type="password" autoComplete="off" className="hud-input min-w-0 flex-1" placeholder="ntn_…" aria-label="Notion API token" value={token} onChange={(e) => setToken(e.target.value)} data-testid="nt-token" />
              <button className="hud-btn primary" type="submit" disabled={busy || !token.trim()} data-testid="nt-connect-go">{busy ? 'Checking…' : 'Connect'}</button>
            </form>
            <p className="text-[12.5px] text-muted">JARVIS checks the token with Notion before keeping it, and stores it encrypted on this Mac. A NOTION_TOKEN environment variable also works when no token is stored here.</p>
          </div>
        )}
      </Panel>
      <Panel title="What JARVIS may do" testid="nt-settings">
        <div className="space-y-2.5 text-[13px] text-ink">
          <Toggle on={d.settings.allowWrites} set={(v) => { if (!v || window.confirm('Allow JARVIS to add pages and text to Notion?\n\nIt still asks you before each change you request in chat. The optional Knowledge Graph export and report export would also work.')) set({ allowWrites: v }) }} label="Allow changes in Notion" note="Off: JARVIS only reads, and refuses every change." testid="nt-writes" />
          <Toggle on={d.settings.keepText} set={(v) => set({ keepText: v })} label="Keep page text on this Mac for search" note="Off: only titles and properties are kept, and pages are still read live when you open them." testid="nt-keep" />
          <label className="flex items-center gap-2">Check for changes
            <select className="hud-input" value={d.settings.every} onChange={(e) => set({ every: Number(e.target.value) })} aria-label="How often to check for changes">{[[0, 'only when I press Sync'], [5, 'every 5 minutes'], [10, 'every 10 minutes'], [30, 'every 30 minutes'], [60, 'every hour']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <p className="text-[12.5px] text-muted">Last full check: {d.lastFull ? when(Date.parse(d.lastFull)) : 'not yet'}. Pages that look sensitive are listed by title only.</p>
        </div>
      </Panel>
      <Panel title="Diagnostics" className="xl:col-span-2" testid="nt-diagnostics" right={<button className="hud-btn !py-0.5 text-[12px]" disabled={busy} onClick={() => void diagnose()} data-testid="nt-diagnose">{busy ? 'Checking…' : 'Run checks'}</button>}>
        {!r && <Empty>Runs one real request for each ability and shows what Notion answered.</Empty>}
        {r?.checks.map((c) => (
          <div key={c.name} className="flex items-start gap-2 border-t border-white/5 py-1.5 text-[13px]">
            {c.ok === null ? <Minus size={14} className="mt-0.5 shrink-0 text-muted" aria-label="Not tried" /> : c.ok ? <Check size={14} className="mt-0.5 shrink-0 text-[#46b58a]" aria-label="Fine" /> : <X size={14} className="mt-0.5 shrink-0 text-[#e0a83a]" aria-label="Needs attention" />}
            <span className="w-44 shrink-0 text-ink">{c.name}</span><span className="min-w-0 text-ink/85">{c.detail}</span>
          </div>
        ))}
        {r && r.unsupported.length > 0 && <p className="mt-2 text-[12.5px] text-muted">Content Notion’s API does not share: {r.unsupported.map((u) => `${u.n} ${u.type.replace(/_/g, ' ')} on ${u.pages} page${u.pages === 1 ? '' : 's'}`).join(', ')}.</p>}
        {r && r.requests.sent > 0 && <p className="mt-1 text-[12.5px] text-muted tabular-nums">Requests since JARVIS started: {r.requests.sent}. Repeated after a limit or hiccup: {r.requests.retried}.</p>}
        {r && r.problems.length > 0 && <div className="mt-2"><h4 className="text-[12.5px] text-muted">Pages not read in full</h4>{r.problems.map((i) => <ItemLine key={i.id} i={i} onOpen={show}><p className="text-[12px] text-[#e0a83a]">{i.note}</p></ItemLine>)}</div>}
      </Panel>
    </div>
  )
}
const Toggle = ({ on, set, label, note, testid }: { on: boolean; set: (v: boolean) => void; label: string; note: string; testid: string }) => (
  <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-[rgb(var(--accent-rgb))]" checked={on} onChange={(e) => set(e.target.checked)} data-testid={testid} /><span>{label}<span className="block text-[12.5px] text-muted">{note}</span></span></label>
)
