// The floating companion: a small transparent orb window and a command-center window beside it.
// Both load the same renderer as the main window (#orb / #command) and talk to the same JarvisApp,
// so conversations, tools, approvals and voice are shared, never duplicated.
import { BrowserWindow, globalShortcut, Menu, screen, shell, type Display } from 'electron'
import type { CompanionState, Settings } from '@shared/types'
import type { DesktopAwareness } from './awareness'
import { companionSize, displayFor, panelBeside, placement, relativeTo, smartHide, snap, type DisplayLike, type Rect } from './logic'

export interface CompanionDeps {
  settings: () => Settings
  update: (patch: Partial<Settings>) => void
  preload: string
  load: (w: BrowserWindow, hash: string) => void
  awareness: DesktopAwareness
  locked: () => boolean
  onState: (s: CompanionState) => void
  log: (msg: string, err?: unknown) => void
  /** Native blur is used only when the interface is Glass/Crystal and macOS is not reducing transparency. */
  useVibrancy: () => boolean
  secureWindow: (w: BrowserWindow) => void
  talk: () => void
  openMain: () => void
  openAppearance: () => void
}

const toLike = (d: Display): DisplayLike => ({ id: d.id, workArea: d.workArea, bounds: d.bounds })

export class Companion {
  orb: BrowserWindow | null = null
  panel: BrowserWindow | null = null
  private userHidden = false
  private hiddenBy: string | null = null
  private dimmed = false
  private displayId: number | null = null
  private drag: { offX: number; offY: number; start: { x: number; y: number }; timer: NodeJS.Timeout } | null = null
  private followTimer: NodeJS.Timeout | null = null
  private hotkey = ''
  private offWatch: (() => void) | null = null
  private saveTimer: NodeJS.Timeout | null = null

  constructor(private d: CompanionDeps) {}

  get windows(): BrowserWindow[] {
    return [this.orb, this.panel].filter((w): w is BrowserWindow => !!w && !w.isDestroyed())
  }

  // ---------- lifecycle ----------

  start(): void {
    screen.on('display-removed', this.onDisplays)
    screen.on('display-added', this.onDisplays)
    screen.on('display-metrics-changed', this.onDisplays)
    this.offWatch = this.d.awareness.onChange(() => this.applySmartHide())
    this.apply(null, this.d.settings())
  }

  destroy(): void {
    screen.off('display-removed', this.onDisplays)
    screen.off('display-added', this.onDisplays)
    screen.off('display-metrics-changed', this.onDisplays)
    this.offWatch?.()
    if (this.followTimer) clearInterval(this.followTimer)
    if (this.drag) clearInterval(this.drag.timer)
    if (this.hotkey) globalShortcut.unregister(this.hotkey)
    for (const w of this.windows) w.destroy()
    this.orb = this.panel = null
  }

  /** Apply settings (first run: prev = null). Changes take effect immediately. */
  apply(prev: Settings | null, s: Settings): void {
    const c = s.companion
    if (!prev || prev.companion.hotkey !== c.hotkey) this.registerHotkey(c.hotkey)
    if (!c.enabled || process.platform !== 'darwin') {
      for (const w of this.windows) w.destroy()
      this.orb = this.panel = null
      this.emitState()
      return
    }
    const first = !this.orb
    if (first) this.createOrb()
    const orb = this.orb!
    const size = companionSize(c.style, c.size)
    const b = orb.getBounds()
    if (first || b.width !== size.width || b.height !== size.height || prev?.companion.display !== c.display) this.place()
    for (const w of this.windows) this.floatPolicy(w, s)
    if (this.panel && prev && (prev.transparency.mode !== s.transparency.mode || prev.transparency.nativeBlur !== s.transparency.nativeBlur)) this.panelMaterial(this.panel)
    if (this.followTimer) clearInterval(this.followTimer)
    this.followTimer = c.followCursor ? setInterval(() => this.follow(), 1500) : null
    if (first && !c.showOnLaunch) this.userHidden = true
    this.refreshVisibility()
  }

  private floatPolicy(w: BrowserWindow, s: Settings): void {
    // "floating" stays above ordinary windows but below system UI. Never shown over other apps'
    // fullscreen Spaces (respecting fullscreen video, games and presentations by default).
    w.setAlwaysOnTop(s.companion.alwaysOnTop, 'floating')
    w.setVisibleOnAllWorkspaces(s.companion.allSpaces, { visibleOnFullScreen: false, skipTransformProcessType: true })
  }

  private secure(w: BrowserWindow): BrowserWindow {
    this.d.secureWindow(w)
    return w
  }

  private createOrb(): void {
    const c = this.d.settings().companion
    const size = companionSize(c.style, c.size)
    const w = new BrowserWindow({
      ...size,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      acceptFirstMouse: true,
      title: 'JARVIS',
      webPreferences: { preload: this.d.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: true }
    })
    this.secure(w)
    w.on('closed', () => (this.orb = null))
    this.d.load(w, 'orb')
    this.orb = w
  }

  private panelMaterial(w: BrowserWindow): void {
    if (this.d.useVibrancy()) {
      w.setVibrancy('hud')
      w.setBackgroundColor('#00000000')
    } else {
      w.setVibrancy(null)
      w.setBackgroundColor('#06121c')
    }
  }

  private createPanel(): BrowserWindow {
    const s = this.d.settings()
    const w = new BrowserWindow({
      width: s.companion.panel.width,
      height: s.companion.panel.height,
      minWidth: 340,
      minHeight: 420,
      show: false,
      frame: false,
      roundedCorners: true,
      hasShadow: true,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      title: 'JARVIS',
      webPreferences: { preload: this.d.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: true }
    })
    this.secure(w)
    this.panelMaterial(w)
    this.floatPolicy(w, s)
    w.on('resized', () => {
      if (this.saveTimer) clearTimeout(this.saveTimer)
      this.saveTimer = setTimeout(() => {
        if (w.isDestroyed()) return
        const [width, height] = w.getSize()
        this.d.update({ companion: { ...this.d.settings().companion, panel: { width, height } } })
      }, 600)
    })
    w.on('hide', () => this.emitState())
    w.on('closed', () => {
      this.panel = null
      this.emitState()
    })
    this.d.load(w, 'command')
    this.panel = w
    return w
  }

  // ---------- placement and displays ----------

  private displays(): DisplayLike[] {
    return screen.getAllDisplays().map(toLike)
  }

  /** Put the orb where it belongs: the remembered position on the preferred (or given) display. */
  place(onDisplay?: number): void {
    const orb = this.orb
    if (!orb) return
    const c = this.d.settings().companion
    const size = companionSize(c.style, c.size)
    const p = placement(c, this.displays(), screen.getPrimaryDisplay().id, size, onDisplay)
    orb.setBounds({ ...p.pos, ...size })
    this.displayId = p.displayId
    this.repositionPanel()
    this.emitState()
  }

  moveToDisplay(id: number): void {
    this.place(id)
    this.remember()
  }

  private onDisplays = (): void => {
    const orb = this.orb
    if (!orb) return
    const ds = this.displays()
    // The display the orb was on is gone: go to the preferred display (or primary) at its remembered spot.
    if (this.displayId !== null && !ds.some((d) => d.id === this.displayId)) this.place()
    else if (this.displayId !== null) this.place(this.displayId)
  }

  private follow(): void {
    if (this.drag || !this.orb) return
    const pt = screen.getCursorScreenPoint()
    const d = screen.getDisplayNearestPoint(pt)
    if (d.id !== this.displayId) this.place(d.id)
  }

  private remember(): void {
    const orb = this.orb
    if (!orb) return
    const c = this.d.settings().companion
    const b = orb.getBounds()
    const d = displayFor(b, this.displays())
    this.displayId = d.id
    if (c.rememberPosition) this.d.update({ companion: { ...c, positions: { ...c.positions, [String(d.id)]: relativeTo(b, d) } } })
    this.emitState()
  }

  // ---------- dragging (the main process follows the cursor; the renderer only says start/end) ----------

  dragStart(): void {
    const orb = this.orb
    if (!orb) return
    const cur = screen.getCursorScreenPoint()
    const [x, y] = orb.getPosition()
    if (this.drag) clearInterval(this.drag.timer)
    const timer = setInterval(() => {
      if (!this.orb || !this.drag) return
      const p = screen.getCursorScreenPoint()
      this.orb.setPosition(p.x - this.drag.offX, p.y - this.drag.offY)
    }, 16)
    this.drag = { offX: cur.x - x, offY: cur.y - y, start: cur, timer }
  }

  /** Ends a drag; returns whether it moved (a press without movement is a click). */
  dragEnd(): { moved: boolean } {
    const g = this.drag
    const orb = this.orb
    if (!g || !orb) return { moved: false }
    clearInterval(g.timer)
    this.drag = null
    const p = screen.getCursorScreenPoint()
    const moved = Math.hypot(p.x - g.start.x, p.y - g.start.y) > 4
    if (!moved) {
      orb.setPosition(g.start.x - g.offX, g.start.y - g.offY)
      return { moved }
    }
    const c = this.d.settings().companion
    const b = orb.getBounds()
    const d = displayFor(b, this.displays())
    if (c.snap) {
      const s = snap(b, b, d.workArea)
      orb.setBounds({ ...b, ...s }, true)
    }
    this.remember()
    this.repositionPanel()
    return { moved }
  }

  // ---------- expand / collapse ----------

  private repositionPanel(): void {
    const p = this.panel
    if (!p || !this.orb || !p.isVisible()) return
    const orbB = this.orb.getBounds()
    const d = displayFor(orbB, this.displays())
    p.setBounds(panelBeside(orbB, { width: p.getBounds().width, height: p.getBounds().height }, d.workArea))
  }

  expand(): void {
    if (this.d.locked() || !this.orb) return
    const p = this.panel ?? this.createPanel()
    const orbB = this.orb.getBounds()
    const d = displayFor(orbB, this.displays())
    const target: Rect = panelBeside(orbB, this.d.settings().companion.panel, d.workArea)
    if (!p.isVisible()) {
      // Grow out of the orb: start at the orb's bounds, then animate to the panel (macOS animates setBounds).
      p.setBounds({ x: orbB.x, y: orbB.y, width: Math.max(orbB.width, 340), height: Math.max(orbB.height, 420) })
      p.show()
      p.setBounds(target, true)
    } else p.setBounds(target, true)
    p.focus()
    this.emitState()
  }

  collapse(): void {
    this.panel?.hide()
    this.emitState()
  }

  toggleExpanded(): void {
    if (this.panel?.isVisible()) this.collapse()
    else this.expand()
  }

  // ---------- visibility ----------

  toggle(): void {
    if (!this.d.settings().companion.enabled) {
      this.d.update({ companion: { ...this.d.settings().companion, enabled: true, showOnLaunch: true } })
      this.userHidden = false
      return
    }
    this.userHidden = !this.userHidden
    this.refreshVisibility()
  }

  show(): void {
    this.userHidden = false
    this.refreshVisibility()
  }

  hide(): void {
    this.userHidden = true
    this.refreshVisibility()
  }

  private applySmartHide(): void {
    const r = smartHide(this.d.awareness.current, this.displayId, this.d.settings().companion.smartHide)
    const by = r.action === 'hide' ? r.reason : null
    const dim = r.action === 'dim'
    if (by === this.hiddenBy && dim === this.dimmed) return
    this.hiddenBy = by
    this.dimmed = dim
    this.refreshVisibility()
  }

  refreshVisibility(): void {
    const orb = this.orb
    if (!orb) return this.emitState()
    const visible = !this.userHidden && !this.hiddenBy && !this.d.locked()
    if (visible) {
      if (!orb.isVisible()) orb.showInactive() // never steals focus from what the user is doing
      orb.setOpacity(this.dimmed ? 0.28 : 1)
    } else {
      orb.hide()
      this.panel?.hide()
    }
    this.emitState()
  }

  private registerHotkey(accel: string): void {
    if (this.hotkey) globalShortcut.unregister(this.hotkey)
    this.hotkey = ''
    if (!accel) return
    try {
      if (globalShortcut.register(accel, () => this.toggle())) this.hotkey = accel
      else this.d.log(`companion shortcut ${accel} is in use by another app`)
    } catch (e) {
      this.d.log(`invalid companion shortcut ${accel}`, e)
    }
  }

  state(): CompanionState {
    const primary = screen.getPrimaryDisplay().id
    return {
      visible: !!this.orb?.isVisible(),
      expanded: !!this.panel?.isVisible(),
      displayId: this.displayId,
      displays: screen.getAllDisplays().map((d, i) => ({ id: d.id, label: d.label || `Display ${i + 1}`, primary: d.id === primary })),
      hiddenBy: this.hiddenBy,
      dimmed: this.dimmed
    }
  }

  private emitState(): void {
    this.d.onState(this.state())
  }

  /** The orb's native right-click menu. */
  menu(): void {
    const orb = this.orb
    if (!orb) return
    const s = this.d.settings()
    const c = s.companion
    const setC = (patch: Partial<typeof c>) => this.d.update({ companion: { ...this.d.settings().companion, ...patch } })
    const st = this.state()
    Menu.buildFromTemplate([
      { label: this.panel?.isVisible() ? 'Close Command Center' : 'Open Command Center', click: () => this.toggleExpanded() },
      { label: 'Talk to JARVIS', click: () => this.d.talk() },
      { type: 'separator' },
      {
        label: 'Style',
        submenu: (['orb', 'minimal', 'pill', 'icon'] as const).map((id) => ({ label: { orb: 'Animated orb', minimal: 'Minimal orb', pill: 'Floating pill', icon: 'Compact icon' }[id], type: 'radio' as const, checked: c.style === id, click: () => setC({ style: id }) }))
      },
      ...(st.displays.length > 1
        ? [{ label: 'Move to Display', submenu: st.displays.map((d) => ({ label: `${d.label}${d.primary ? ' (main)' : ''}`, type: 'radio' as const, checked: d.id === st.displayId, click: () => this.moveToDisplay(d.id) })) }]
        : []),
      { label: 'Always on Top', type: 'checkbox', checked: c.alwaysOnTop, click: () => setC({ alwaysOnTop: !c.alwaysOnTop }) },
      { label: 'Snap to Edges', type: 'checkbox', checked: c.snap, click: () => setC({ snap: !c.snap }) },
      { type: 'separator' },
      { label: 'Open JARVIS', click: () => this.d.openMain() },
      { label: 'Appearance Settings…', click: () => this.d.openAppearance() },
      { label: `Hide Companion${this.hotkey ? ` (${this.hotkey.replace('Control', '⌃').replace('Alt', '⌥').replace('Shift', '⇧').replace('Command', '⌘').replace(/\+/g, '')})` : ''}`, click: () => this.hide() }
    ]).popup({ window: orb })
  }

  /** Re-apply the command center's material (Transparent Mode or macOS Reduce transparency changed). */
  refreshMaterial(): void {
    if (this.panel && !this.panel.isDestroyed()) this.panelMaterial(this.panel)
  }

  openCalendarApp(): Promise<string> {
    return shell.openPath('/System/Applications/Calendar.app')
  }
}
