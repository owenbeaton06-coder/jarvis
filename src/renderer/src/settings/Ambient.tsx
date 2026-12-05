// Appearance (Transparent Mode and visual customization) and the Companion (floating orb, command
// center, displays, smart hiding, Desktop Awareness). Every change applies immediately in every window.
import { TRANSPARENCY_LEVELS } from '@shared/appearance'
import { useEffect, useRef, useState } from 'react'
import { Eye, Monitor, Plus, X } from 'lucide-react'
import type { CompanionState, InterfaceMode, QuickActionId, Settings as S, SmartHideAction, Surface } from '@shared/types'
import { updateSettings } from '../state/store'
import { call } from '../lib/rpc'
import { H, Row, Seg, Sub, Toggle } from './Settings'
import { QUICK_ACTIONS } from '../companion/CommandRoot'

/** A slider that shows its value live and saves at most ~7 times a second while dragging. */
function Range(p: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  const [v, setV] = useState(p.value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => setV(p.value), [p.value])
  const change = (n: number) => {
    setV(n)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => p.onChange(n), 140)
  }
  return (
    <div className="flex items-center gap-3 pt-1.5">
      <input type="range" min={p.min} max={p.max} step={p.step} value={v} onChange={(e) => change(Number(e.target.value))} className="w-56 accent-[var(--accent)]" />
      <span className="data w-14 text-[12.5px] text-muted">{p.format ? p.format(v) : v}</span>
    </div>
  )
}

const pct = (v: number) => `${Math.round(v * 100)}%`
const SURFACE_LABEL: Record<Surface, string> = { orb: 'Floating orb', command: 'Command center', conversation: 'Conversation', settings: 'Settings', notifications: 'Notifications', tools: 'Tool windows & panels' }

export function AppearanceSection({ s }: { s: S }) {
  const a = s.appearance
  const t = s.transparency
  const [env, setEnv] = useState<{ reduceTransparency: boolean; vibrancy: boolean } | null>(null)
  useEffect(() => void call('appearance.env').then(setEnv, () => undefined), [t.mode, t.nativeBlur])
  const setA = (patch: Partial<S['appearance']>) => updateSettings({ appearance: { ...a, ...patch } })
  const setT = (patch: Partial<S['transparency']>) => updateSettings({ transparency: { ...t, ...patch } })
  return (
    <>
      <H sub="Changes apply immediately to the main window, the floating orb and the command center.">Appearance</H>
      <Row label="Transparent Mode" hint="Off is the classic opaque HUD. Subtle lets a little of the desktop through; Balanced shows it through frosted panels; High is almost clear, with outlines and shadows keeping text readable. Also switchable from the top bar.">
        <Seg<InterfaceMode> value={t.mode} options={[{ id: 'standard', label: 'Off' }, ...TRANSPARENCY_LEVELS]} onChange={(v) => setT(v === 'standard' ? { mode: v } : { mode: v, level: v })} />
      </Row>
      {env?.reduceTransparency && (
        <div className="mb-3 rounded-sm border border-amber/40 bg-amber/10 px-3 py-2 text-[13px] text-amber">
          macOS “Reduce transparency” is on, so JARVIS stays opaque (Standard) until you turn it off in System Settings → Accessibility → Display.
        </div>
      )}
      <Row label="Native blur" hint="Subtle and Balanced: frost the desktop behind JARVIS with macOS’s own material. Off shows the desktop sharp behind a light tint. High always shows it unblurred.">
        <Toggle value={t.nativeBlur} onChange={(v) => setT({ nativeBlur: v })} label="macOS vibrancy" />
      </Row>
      <Row label="Panel blur" hint="Blur radius inside JARVIS (panels over the HUD). macOS’s native blur has a fixed strength; this controls JARVIS’s own layers.">
        <Range value={t.blur} min={0} max={40} step={1} onChange={(v) => setT({ blur: v })} format={(v) => `${v}px`} />
      </Row>
      <Sub>Background opacity per surface</Sub>
      <p className="mb-2 text-[12.5px] text-muted">Applies in Glass and Crystal; Standard is always fully opaque. Text never drops below a readable minimum.</p>
      {(Object.keys(SURFACE_LABEL) as Surface[]).map((sf) => (
        <Row key={sf} label={SURFACE_LABEL[sf]}>
          <Range value={t.opacity[sf]} min={0.1} max={1} step={0.05} format={pct} onChange={(v) => setT({ opacity: { ...t.opacity, [sf]: v } })} />
        </Row>
      ))}
      <Sub>Look</Sub>
      <Row label="Theme">
        <Seg value={a.theme} options={[{ id: 'arc', label: 'Arc lab' }, { id: 'mark', label: 'Mark armor' }, { id: 'stealth', label: 'Stealth' }]} onChange={(v) => setA({ theme: v })} />
      </Row>
      <Row label="Accent">
        <div className="flex flex-wrap items-center gap-1.5">
          <Seg value={a.accent} options={[{ id: 'azure', label: 'Holo blue' }, { id: 'cyan', label: 'Arc cyan' }, { id: 'amber', label: 'Gold titanium' }, { id: 'crimson', label: 'Hot rod red' }, { id: 'custom', label: 'Custom' }]} onChange={(v) => setA({ accent: v })} />
          {a.accent === 'custom' && <input type="color" value={a.customAccent} onChange={(e) => setA({ customAccent: e.target.value })} className="h-8 w-10 cursor-pointer rounded-sm border border-white/10 bg-transparent" aria-label="Custom accent colour" />}
        </div>
      </Row>
      <Row label="Glow">
        <Range value={t.glow} min={0} max={1.5} step={0.05} format={pct} onChange={(v) => setT({ glow: v })} />
      </Row>
      <Row label="Shadows">
        <Range value={t.shadow} min={0} max={1.5} step={0.05} format={pct} onChange={(v) => setT({ shadow: v })} />
      </Row>
      <Row label="Corner radius">
        <Range value={t.radius} min={0} max={24} step={1} format={(v) => `${v}px`} onChange={(v) => setT({ radius: v })} />
      </Row>
      <Row label="Animation intensity" hint="Low also slows the orb’s animations and renders the core at 30 fps.">
        <Seg value={a.intensity} options={[{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }]} onChange={(v) => setA({ intensity: v })} />
      </Row>
      <Row label="Reduce motion">
        <Toggle value={a.reduceMotion} onChange={(v) => setA({ reduceMotion: v })} label="Calm, still animations (also follows macOS Reduce motion)" />
      </Row>
    </>
  )
}

const HIDE_OPTS: { id: SmartHideAction; label: string }[] = [
  { id: 'none', label: 'Stay' },
  { id: 'dim', label: 'Dim' },
  { id: 'hide', label: 'Hide' }
]

export function CompanionSection({ s }: { s: S }) {
  const c = s.companion
  const aw = s.awareness
  const [st, setSt] = useState<CompanionState | null>(null)
  const [apps, setApps] = useState<{ name: string; bundleId: string }[]>([])
  const [screenPerm, setScreenPerm] = useState<string>('')
  useEffect(() => {
    void call('companion.state').then(setSt, () => undefined)
    const off = window.jarvis.on((e) => e.type === 'companion-state' && setSt(e.state))
    void call('system.permissions').then((ps) => setScreenPerm(ps.find((p) => p.id === 'screen')?.status ?? ''), () => undefined)
    return off
  }, [])
  const setC = (patch: Partial<S['companion']>) => updateSettings({ companion: { ...c, ...patch } })
  const setAw = (patch: Partial<S['awareness']>) => updateSettings({ awareness: { ...aw, ...patch } })
  const loadApps = () => void call('system.mac').then((o) => setApps((o.apps ?? []).map((x) => ({ name: x.name, bundleId: x.bundleId })).filter((x) => x.bundleId && !aw.excluded.includes(x.bundleId))), () => undefined)

  return (
    <>
      <H sub="A floating JARVIS that lives on your desktop: click it for the command center, drag it anywhere, right-click for options.">Companion</H>
      <Row label="Floating companion">
        <div className="flex flex-wrap items-center gap-3">
          <Toggle value={c.enabled} onChange={(v) => setC({ enabled: v })} label="Show the companion" />
          {c.enabled && st && (
            <button className="hud-btn" onClick={() => void call('companion.visible', !st.visible)}>
              {st.visible ? 'Hide now' : 'Show now'}
            </button>
          )}
          {st?.hiddenBy && <span className="text-[12.5px] text-muted">Hidden for {st.hiddenBy}</span>}
        </div>
      </Row>
      <Row label="Style">
        <Seg value={c.style} options={[{ id: 'orb', label: 'Animated orb' }, { id: 'minimal', label: 'Minimal orb' }, { id: 'pill', label: 'Floating pill' }, { id: 'icon', label: 'Compact icon' }]} onChange={(v) => setC({ style: v })} />
      </Row>
      <Row label="Orb size">
        <Range value={c.size} min={40} max={160} step={2} format={(v) => `${v}px`} onChange={(v) => setC({ size: v })} />
      </Row>
      <Row label="Shortcut" hint="Shows or hides the companion from anywhere (Electron accelerator, e.g. Control+Alt+J).">
        <input className="hud-input !w-56" defaultValue={c.hotkey} onBlur={(e) => e.target.value.trim() !== c.hotkey && setC({ hotkey: e.target.value.trim() })} />
      </Row>
      <Row label="Behaviour">
        <div className="space-y-1">
          <Toggle value={c.alwaysOnTop} onChange={(v) => setC({ alwaysOnTop: v })} label="Always on top of other windows" />
          <Toggle value={c.allSpaces} onChange={(v) => setC({ allSpaces: v })} label="On every desktop (Space)" />
          <Toggle value={c.showOnLaunch} onChange={(v) => setC({ showOnLaunch: v })} label="Show when JARVIS starts" />
          <Toggle value={c.rememberPosition} onChange={(v) => setC({ rememberPosition: v })} label="Remember position (per display)" />
          <Toggle value={c.snap} onChange={(v) => setC({ snap: v })} label="Snap to screen edges and corners" />
        </div>
      </Row>
      <Row label="Display" hint="Where the companion lives. If that display is disconnected it moves to your main display, and comes back when it returns.">
        <div className="space-y-1.5">
          <select className="hud-input !w-64" value={c.display ?? ''} onChange={(e) => setC({ display: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Main display</option>
            {st?.displays.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
                {d.primary ? ' (main)' : ''}
              </option>
            ))}
          </select>
          <Toggle value={c.followCursor} onChange={(v) => setC({ followCursor: v })} label="Follow the display I am using (where the pointer is)" />
          {st && st.displays.length > 1 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {st.displays.map((d) => (
                <button key={d.id} className={`hud-btn flex items-center gap-1.5 ${d.id === st.displayId ? 'primary' : ''}`} onClick={() => void call('companion.moveToDisplay', d.id)}>
                  <Monitor size={12} /> Move to {d.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </Row>
      <Sub>Smart hiding</Sub>
      <p className="mb-2 text-[12.5px] text-muted">When the app in front fills the companion’s display. macOS fullscreen Spaces already keep the companion out; this also covers borderless games, presentations and video players. It comes back on its own afterwards.</p>
      {(['games', 'video', 'presentations', 'fullscreen'] as const).map((k) => (
        <Row key={k} label={{ games: 'Games', video: 'Fullscreen video', presentations: 'Presentations', fullscreen: 'Other fullscreen apps' }[k]}>
          <Seg value={c.smartHide[k]} options={HIDE_OPTS} onChange={(v) => setC({ smartHide: { ...c.smartHide, [k]: v } })} />
        </Row>
      ))}
      <Sub>Quick actions</Sub>
      <Row label="In the command center">
        <div className="flex flex-wrap gap-1.5 pt-1">
          {(Object.keys(QUICK_ACTIONS) as QuickActionId[]).map((id) => {
            const on = c.quickActions.includes(id)
            return (
              <button key={id} className={`hud-btn ${on ? 'primary' : ''}`} onClick={() => setC({ quickActions: on ? c.quickActions.filter((x) => x !== id) : [...c.quickActions, id] })}>
                {QUICK_ACTIONS[id].label}
              </button>
            )
          })}
        </div>
      </Row>

      <H sub="Optional. Off by default. JARVIS only knows what you allow here, and nothing is recorded.">Desktop awareness</H>
      <Row
        label="Mode"
        hint={
          aw.mode === 'off'
            ? 'JARVIS does not observe your desktop. (Smart hiding still checks whether the app in front is fullscreen, on this Mac only.)'
            : aw.mode === 'app'
              ? 'JARVIS knows which app and window are in front and adds that to what it knows when you ask it something. No screen content is captured.'
              : 'Also lets JARVIS take one screenshot of the window you were using, only when answering you, after showing you a confirmation card. The screenshot goes to your AI provider and is not saved. The orb shows an eye while this is on.'
        }
      >
        <Seg value={aw.mode} options={[{ id: 'off', label: 'Off' }, { id: 'app', label: 'Application' }, { id: 'screen', label: 'Screen' }]} onChange={(v) => setAw({ mode: v })} />
      </Row>
      {aw.mode === 'screen' && screenPerm !== 'granted' && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-sm border border-amber/40 bg-amber/10 px-3 py-2 text-[13px] text-amber">
          <Eye size={13} /> Screen awareness needs macOS Screen Recording permission (currently {screenPerm || 'unknown'}).
          <button className="hud-btn" onClick={() => void call('system.requestPermission', 'screen').then((p) => setScreenPerm(p.status))}>
            Open settings
          </button>
        </div>
      )}
      <Row label="Suggestions" hint="Small hints in the companion when you switch to an app JARVIS can help with (coding, email, spreadsheets, Safari…). Decided on this Mac; nothing is sent.">
        <Seg value={aw.suggestions} options={[{ id: 'off', label: 'Off' }, { id: 'occasional', label: 'Occasional' }, { id: 'frequent', label: 'Frequent' }]} onChange={(v) => setAw({ suggestions: v })} />
      </Row>
      <Row label="Private apps" hint="Never observed or captured. Password managers, Keychain, System Settings and any app with a password field in focus are always private.">
        <div className="space-y-1.5 pt-1">
          {aw.excluded.map((b) => (
            <div key={b} className="flex items-center gap-2 text-[13px]">
              <span className="data">{b}</span>
              <button className="text-muted hover:text-crimson" onClick={() => setAw({ excluded: aw.excluded.filter((x) => x !== b) })} aria-label={`Remove ${b}`}>
                <X size={12} />
              </button>
            </div>
          ))}
          <div className="flex items-center gap-1.5">
            <select className="hud-input !w-64" value="" onFocus={loadApps} onChange={(e) => e.target.value && setAw({ excluded: [...aw.excluded, e.target.value] })}>
              <option value="">Add a running app…</option>
              {apps.map((x) => (
                <option key={x.bundleId} value={x.bundleId}>
                  {x.name}
                </option>
              ))}
            </select>
            <Plus size={13} className="text-muted" />
          </div>
        </div>
      </Row>
    </>
  )
}
