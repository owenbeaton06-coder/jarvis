// System dashboard: live macOS state (Wi-Fi, Bluetooth, sound, displays, appearance, battery, storage,
// apps) and JARVIS's privacy permissions. Every value is read from macOS; a change made here is the
// user's own click, applied through the same MacSystemController the AI uses, and read back.
import { useEffect, useState, type ReactNode } from 'react'
import { AppWindow, Battery, Bluetooth, CheckCircle2, Loader2, Monitor, Moon, RefreshCw, Settings2, ShieldAlert, ShieldCheck, ShieldOff, ShieldQuestion, Sun, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react'
import type { BluetoothStatus, MacSystemOverview, PermissionInfo, PermissionState, SettingsPane, SystemControl } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { WsHeader } from './Workspaces'

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(0)} GB`

function Card({ icon, title, pane, children }: { icon: ReactNode; title: string; pane?: SettingsPane; children: ReactNode }) {
  return (
    <section className="rounded-sm border border-white/8 bg-white/[0.02] p-3.5">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="text-accent">{icon}</span>
        <h3 className="font-display text-[11px] tracking-[0.18em] text-accent uppercase">{title}</h3>
        {pane && (
          <button className="ml-auto text-muted hover:text-accent" title="Open in System Settings" onClick={() => void call('system.openSettings', pane)}>
            <Settings2 size={13} />
          </button>
        )}
      </div>
      <div className="space-y-1.5 text-[13.5px]">{children}</div>
    </section>
  )
}

const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="flex gap-3">
    <span className="w-24 shrink-0 text-muted">{k}</span>
    <span className="min-w-0 flex-1 text-ink">{v}</span>
  </div>
)

const STATE: Record<PermissionState, { label: string; icon: ReactNode; cls: string }> = {
  authorized: { label: 'Authorized', icon: <ShieldCheck size={14} />, cls: 'text-accent' },
  'not-authorized': { label: 'Not authorized', icon: <ShieldOff size={14} />, cls: 'text-amber' },
  'needs-attention': { label: 'Needs attention', icon: <ShieldAlert size={14} />, cls: 'text-crimson' },
  'not-supported': { label: 'Not checkable', icon: <ShieldQuestion size={14} />, cls: 'text-muted' }
}

export function SystemWorkspace() {
  const web = window.jarvis.platform === 'web'
  const [o, setO] = useState<MacSystemOverview | null>(null)
  const [perms, setPerms] = useState<PermissionInfo[] | null>(null)
  const [bt, setBt] = useState<BluetoothStatus | null>(null)
  const [focus, setFocus] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  const refresh = () => {
    void call('system.mac').then(setO, (e) => toast(errText(e), 'error'))
    void call('system.permissions').then(setPerms, () => undefined)
  }
  useEffect(() => {
    if (web) return
    refresh()
    void call('system.focusShortcuts').then(setFocus, () => undefined)
    const t = setInterval(() => void call('system.mac').then(setO, () => undefined), 8000)
    // Coming back from System Settings: re-read permissions and state.
    const onFocus = () => refresh()
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => (clearInterval(t), window.removeEventListener('focus', onFocus), document.removeEventListener('visibilitychange', onFocus))
  }, [])

  const control = async (c: SystemControl, label: string) => {
    setBusy(label)
    try {
      const r = await call('system.control', c)
      if (r.bluetooth) setBt(r.bluetooth)
      toast(r.message)
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  const request = async (p: PermissionInfo) => {
    setBusy(p.id)
    try {
      const info = await call('system.requestPermission', p.id)
      setPerms((xs) => xs?.map((x) => (x.id === info.id ? info : x)) ?? null)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  if (web)
    return (
      <>
        <WsHeader title="System" />
        <p className="p-6 text-[14px] text-muted">System control runs in the JARVIS Mac app.</p>
      </>
    )
  if (!o) return <Loader2 className="m-6 animate-spin text-accent" />
  const w = o.wifi
  const b = bt ?? o.bluetooth
  const a = o.audio

  return (
    <>
      <WsHeader
        title="System"
        sub="Live from macOS. Changes you make here apply at once; JARVIS’s own changes follow the approval levels (read-only runs, ordinary controls run, sensitive changes always ask)."
        right={
          <button className="hud-btn flex items-center gap-1.5" onClick={refresh}>
            <RefreshCw size={12} /> Refresh
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Card icon={w?.power ? <Wifi size={15} /> : <WifiOff size={15} />} title="Wi-Fi" pane="wifi">
            {!w ? <Row k="Status" v={o.errors.wifi ?? 'Unavailable'} /> : !w.present ? <Row k="Status" v="No Wi-Fi hardware" /> : (
              <>
                <Row k="Status" v={!w.power ? 'Off' : w.connected ? 'Connected' : 'On, not connected'} />
                {w.connected && <Row k="Network" v={w.ssid ?? <span className="text-muted">Hidden by macOS · <button className="text-accent underline" onClick={() => void request(perms!.find((p) => p.id === 'location')!)}>allow Location</button></span>} />}
                {w.connected && <Row k="Signal" v={`${w.rssi} dBm · ${w.band} ch ${w.channel} · ${w.txRateMbps} Mbps`} />}
                <button className={`hud-btn ${w.power ? 'danger' : 'primary'} mt-1`} disabled={!!busy} onClick={() => (w.power ? confirm('Turn Wi-Fi off? The Mac will go offline.') && control({ kind: 'wifi-power', on: false }, 'wifi') : control({ kind: 'wifi-power', on: true }, 'wifi'))}>
                  Turn Wi-Fi {w.power ? 'off' : 'on'}
                </button>
              </>
            )}
          </Card>

          <Card icon={<Bluetooth size={15} />} title="Bluetooth" pane="bluetooth">
            {!b ? <Row k="Status" v={o.errors.bluetooth ?? 'Unavailable'} /> : b.authorization !== 'granted' ? (
              <>
                <Row k="Access" v={b.authorization === 'denied' ? 'Blocked for JARVIS' : 'Not yet allowed'} />
                <button className="hud-btn mt-1" onClick={() => void request(perms!.find((p) => p.id === 'bluetooth')!)}>
                  {b.authorization === 'denied' ? 'Open settings' : 'Allow Bluetooth access'}
                </button>
              </>
            ) : (
              <>
                <Row k="Power" v={b.power ? 'On' : 'Off'} />
                {b.devices.map((d) => (
                  <div key={d.address} className="flex items-center gap-2">
                    <span className={`h-1.5 w-1.5 rounded-full ${d.connected ? 'bg-accent' : 'bg-white/20'}`} />
                    <span className="min-w-0 flex-1 truncate">{d.name} <span className="text-faint">· {d.kind}</span></span>
                    <button className="text-[12px] text-accent hover:underline" disabled={!!busy} onClick={() => (d.connected && d.kind === 'input' && !confirm(`Disconnect ${d.name}? It may be your keyboard or mouse.`) ? undefined : control({ kind: 'bluetooth', device: d.address, connect: !d.connected }, d.address))}>
                      {busy === d.address ? '…' : d.connected ? 'Disconnect' : 'Connect'}
                    </button>
                  </div>
                ))}
                {!b.devices.length && <Row k="Devices" v="None paired" />}
                {b.nearby && <Row k="Nearby" v={b.nearby.map((d) => d.name).join(', ') || 'None found'} />}
                <button className="hud-btn mt-1" disabled={!!busy || !b.power} onClick={() => control({ kind: 'bluetooth-scan' }, 'scan')}>
                  {busy === 'scan' ? 'Scanning…' : 'Scan nearby'}
                </button>
              </>
            )}
          </Card>

          <Card icon={a?.output?.muted ? <VolumeX size={15} /> : <Volume2 size={15} />} title="Sound" pane="sound">
            {!a ? <Row k="Status" v={o.errors.audio ?? 'Unavailable'} /> : (
              (['output', 'input'] as const).map((dir) => {
                const cur = dir === 'output' ? a.output : a.input
                const list = dir === 'output' ? a.outputs : a.inputs
                return (
                  <div key={dir} className="space-y-1">
                    <select className="hud-input !py-1 text-[13px]" value={cur?.uid ?? ''} onChange={(e) => control({ kind: 'audio-device', direction: dir, device: e.target.value }, dir)} aria-label={`${dir} device`}>
                      {list.map((d) => (
                        <option key={d.uid} value={d.uid}>
                          {dir === 'output' ? 'Output' : 'Input'}: {d.name}
                        </option>
                      ))}
                    </select>
                    {cur?.volumeSettable && (
                      <div className="flex items-center gap-2">
                        <input type="range" min={0} max={100} defaultValue={cur.volume ?? 0} key={`${cur.uid}-${cur.volume}`} className="flex-1 accent-[var(--accent)]" onMouseUp={(e) => control({ kind: 'volume', direction: dir, level: Number((e.target as HTMLInputElement).value) }, dir)} onKeyUp={(e) => control({ kind: 'volume', direction: dir, level: Number((e.target as HTMLInputElement).value) }, dir)} aria-label={`${dir} volume`} />
                        <span className="w-9 text-right text-[12px] text-muted">{cur.volume}%</span>
                        {cur.muted !== null && (
                          <button className="text-muted hover:text-accent" title={cur.muted ? 'Unmute' : 'Mute'} onClick={() => control({ kind: 'volume', direction: dir, mute: !cur.muted }, dir)}>
                            {cur.muted ? <VolumeX size={14} className="text-amber" /> : <Volume2 size={14} />}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </Card>

          <Card icon={<Monitor size={15} />} title="Displays & appearance" pane="displays">
            {o.displays?.map((d) => <Row key={d.id} k={d.builtIn ? 'Built-in' : 'External'} v={`${d.name} · ${d.pixels.width}×${d.pixels.height} · ${d.refreshHz} Hz${d.hdr ? ' · HDR' : ''}`} />) ?? <Row k="Displays" v={o.errors.displays ?? 'Unavailable'} />}
            <Row k="Brightness" v={<span className="text-muted">No public macOS API; use the keys or <button className="text-accent underline" onClick={() => void call('system.openSettings', 'displays')}>Displays</button></span>} />
            {o.appearance && (
              <div className="flex items-center gap-1.5 pt-1">
                <span className="w-24 shrink-0 text-muted">Appearance</span>
                {(['light', 'dark'] as const).map((m) => (
                  <button key={m} className={`hud-btn flex items-center gap-1 ${o.appearance!.mode === m ? 'primary' : ''}`} disabled={!!busy} onClick={() => control({ kind: 'appearance', mode: m }, 'appearance')}>
                    {m === 'light' ? <Sun size={12} /> : <Moon size={12} />} {m}
                  </button>
                ))}
                {o.appearance.automatic && <span className="text-[12px] text-faint">Auto</span>}
              </div>
            )}
          </Card>

          <Card icon={<Battery size={15} />} title="Power & storage" pane="battery">
            <Row k="Battery" v={o.battery ? `${o.battery.percent}% · ${o.battery.charging ? 'charging' : o.battery.charged ? 'charged' : 'on battery'}${o.battery.timeRemaining ? ` · ${Math.floor(o.battery.timeRemaining / 60)}h ${o.battery.timeRemaining % 60}m` : ''}` : 'No battery'} />
            <Row k="Power" v={o.power.source === 'ac' ? 'Power adapter' : o.power.source === 'battery' ? 'Battery' : 'Unknown'} />
            {o.storage && (
              <>
                <Row k="Storage" v={`${gb(o.storage.total - o.storage.used)} free of ${gb(o.storage.total)}`} />
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full bg-accent" style={{ width: `${Math.round((o.storage.used / o.storage.total) * 100)}%` }} />
                </div>
              </>
            )}
          </Card>

          <Card icon={<Moon size={15} />} title="Focus" pane="focus">
            <p className="text-[12.5px] text-muted">macOS does not let apps read or set Focus directly. JARVIS runs your Shortcuts that use “Set Focus”.</p>
            {focus.length ? (
              <div className="flex flex-wrap gap-1.5">
                {focus.map((f) => (
                  <button key={f} className="hud-btn" disabled={!!busy} onClick={() => control({ kind: 'focus', name: f }, 'focus')}>
                    {f}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[12.5px] text-faint">No Focus shortcuts yet: create one in Shortcuts with “Focus” in its name.</p>
            )}
          </Card>

          <Card icon={<AppWindow size={15} />} title="Running applications">
            <div className="max-h-56 space-y-1 overflow-y-auto scroll-thin">
              {o.apps?.map((ap) => (
                <div key={ap.bundleId || ap.name} className="flex items-center gap-2">
                  <span className={`min-w-0 flex-1 truncate ${ap.active ? 'text-accent' : ''}`}>{ap.name}</span>
                  {!ap.active && (
                    <button className="text-[12px] text-accent hover:underline" onClick={() => control({ kind: 'activate', app: ap.bundleId || ap.name }, 'app')}>
                      Show
                    </button>
                  )}
                  {ap.bundleId !== 'com.jarvis.assistant' && (
                    <button className="text-[12px] text-crimson/80 hover:underline" onClick={() => confirm(`Quit ${ap.name}? If it has unsaved work it will ask you first.`) && control({ kind: 'quit', app: ap.bundleId || ap.name }, 'app')}>
                      Quit
                    </button>
                  )}
                </div>
              )) ?? <Row k="Apps" v={o.errors.apps ?? 'Unavailable'} />}
            </div>
          </Card>

          <section className="rounded-sm border border-white/8 bg-white/[0.02] p-3.5 md:col-span-2">
            <div className="mb-2.5 flex items-center gap-2">
              <ShieldCheck size={15} className="text-accent" />
              <h3 className="font-display text-[11px] tracking-[0.18em] text-accent uppercase">Permissions</h3>
              <button className="ml-auto text-muted hover:text-accent" title="Privacy & Security" onClick={() => void call('system.openSettings', 'privacy')}>
                <Settings2 size={13} />
              </button>
            </div>
            <p className="mb-2 text-[12.5px] text-muted">JARVIS never grants itself anything. “Allow” shows macOS’s own prompt when macOS still offers one; otherwise it opens the right System Settings page for you to decide.</p>
            {!perms ? <Loader2 className="animate-spin text-accent" /> : (
              <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
                {(['needs-attention', 'not-authorized', 'authorized', 'not-supported'] as PermissionState[]).flatMap((st) =>
                  perms.filter((p) => p.state === st).map((p) => (
                    <div key={p.id} className="flex items-start gap-2">
                      <span className={`mt-0.5 ${STATE[p.state].cls}`} title={STATE[p.state].label}>{STATE[p.state].icon}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="text-ink">{p.label}</span>
                          <span className={`text-[11px] ${STATE[p.state].cls}`}>{STATE[p.state].label}{p.status !== 'granted' && p.state !== 'not-supported' ? ` · ${p.status}` : ''}</span>
                        </div>
                        <div className="text-[12px] text-muted">{p.error ?? p.description}</div>
                      </div>
                      {p.state !== 'authorized' && p.state !== 'not-supported' && (
                        <button className="hud-btn shrink-0 !px-2 !py-0.5 text-[12px]" disabled={busy === p.id} onClick={() => void request(p)} title={p.mechanism}>
                          {busy === p.id ? '…' : p.canRequest ? 'Allow' : 'Open settings'}
                        </button>
                      )}
                      {p.state === 'authorized' && <CheckCircle2 size={13} className="mt-1 shrink-0 text-accent/60" />}
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  )
}
