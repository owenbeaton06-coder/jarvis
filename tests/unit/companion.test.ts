// The ambient desktop companion and Desktop Awareness: positioning, snapping, displays, smart hiding,
// privacy, suggestions, the awareness service's capture guards, context, and Transparent Mode values.
import { describe, expect, it } from 'vitest'
import type { FrontmostInfo, Settings } from '../../src/shared/types'
import { clamp, companionSize, contextLine, displayFor, isPrivate, mayShow, panelBeside, placement, relativeTo, smartHide, snap, suggestionFor, type DisplayLike } from '../../src/main/desktop/logic'
import { DesktopAwareness } from '../../src/main/desktop/awareness'
import { DEFAULT_SETTINGS, parseSettings } from '../../src/main/db/repos/settings'
import { appearanceVars } from '../../src/shared/appearance'
import { turnContext } from '../../src/main/llm/prompts/jarvis'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { harness } from './helpers'

const MAIN: DisplayLike = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 } }
const EXT: DisplayLike = { id: 2, bounds: { x: 1470, y: -200, width: 2560, height: 1440 }, workArea: { x: 1470, y: -175, width: 2560, height: 1415 } }
const front = (o: Partial<FrontmostInfo> = {}): FrontmostInfo => ({ name: 'Xcode', bundleId: 'com.apple.dt.Xcode', pid: 10, windowTitle: 'App.swift', windowId: 77, fullscreen: false, displayId: 1, category: 'public.app-category.developer-tools', secureInput: false, ...o })
const S = (patch: Partial<Settings> = {}): Settings => ({ ...structuredClone(DEFAULT_SETTINGS), ...patch })

describe('companion geometry', () => {
  const size = companionSize('orb', 72)
  it('sizes each style', () => {
    expect(size).toEqual({ width: 100, height: 100 })
    expect(companionSize('icon', 120)).toEqual({ width: 44, height: 44 })
    expect(companionSize('pill', 72).width).toBeGreaterThan(companionSize('pill', 72).height * 2)
    expect(companionSize('orb', 999).width).toBe(160 + 28) // clamped
  })
  it('snaps to each edge and corner, and leaves the middle alone', () => {
    const a = MAIN.workArea
    expect(snap({ x: 20, y: 60 }, size, a)).toEqual({ x: 10, y: 43 }) // top-left corner
    expect(snap({ x: 1470 - 100 - 30, y: 956 - 100 - 20 }, size, a)).toEqual({ x: 1360, y: 846 }) // bottom-right
    expect(snap({ x: 30, y: 400 }, size, a)).toEqual({ x: 10, y: 400 }) // left edge only
    expect(snap({ x: 700, y: 50 }, size, a)).toEqual({ x: 700, y: 43 }) // top edge only
    expect(snap({ x: 700, y: 400 }, size, a)).toEqual({ x: 700, y: 400 })
  })
  it('never leaves the work area', () => {
    expect(clamp({ x: -500, y: 5000 }, size, MAIN.workArea)).toEqual({ x: 0, y: 856 })
  })
  it('finds the display a window is on, even when it straddles or is off-screen', () => {
    expect(displayFor({ x: 1400, y: 300, width: 100, height: 100 }, [MAIN, EXT]).id).toBe(1)
    expect(displayFor({ x: 1500, y: 300, width: 100, height: 100 }, [MAIN, EXT]).id).toBe(2)
    expect(displayFor({ x: 9000, y: 300, width: 100, height: 100 }, [MAIN, EXT]).id).toBe(2)
  })
  it('remembers a position per display and falls back when the preferred display is gone', () => {
    const c = { display: 2, rememberPosition: true, positions: { '2': { x: 40, y: 50 }, '1': { x: 300, y: 300 } } }
    expect(placement(c, [MAIN, EXT], 1, size)).toEqual({ displayId: 2, pos: { x: 1510, y: -125 } })
    // external monitor unplugged: back to the main display at its remembered spot
    expect(placement(c, [MAIN], 1, size)).toEqual({ displayId: 1, pos: { x: 300, y: 333 } })
    // nothing remembered: bottom-right of the work area
    expect(placement({ display: null, rememberPosition: false, positions: {} }, [MAIN], 1, size).pos).toEqual({ x: 1346, y: 832 })
    expect(relativeTo({ x: 1510, y: -125 }, EXT)).toEqual({ x: 40, y: 50 })
  })
  it('opens the command center on the side with room, inside the screen', () => {
    const right = panelBeside({ x: 1350, y: 800, width: 100, height: 100 }, { width: 440, height: 620 }, MAIN.workArea)
    expect(right.x + right.width).toBeLessThanOrEqual(1350)
    expect(right.y + right.height).toBeLessThanOrEqual(956)
    const left = panelBeside({ x: 10, y: 400, width: 100, height: 100 }, { width: 440, height: 620 }, MAIN.workArea)
    expect(left.x).toBe(120)
  })
})

describe('smart hiding', () => {
  const rules = DEFAULT_SETTINGS.companion.smartHide
  it('only reacts to fullscreen apps on the companion’s display', () => {
    expect(smartHide(front(), 1, rules).action).toBe('none')
    expect(smartHide(front({ fullscreen: true, displayId: 2 }), 1, rules).action).toBe('none')
  })
  it('classifies games, presentations and video, with a generic fallback', () => {
    expect(smartHide(front({ fullscreen: true, category: 'public.app-category.action-games', bundleId: 'com.valve.game' }), 1, rules)).toEqual({ action: 'hide', reason: 'games' })
    expect(smartHide(front({ fullscreen: true, bundleId: 'com.apple.iWork.Keynote' }), 1, rules)).toEqual({ action: 'hide', reason: 'presentations' })
    expect(smartHide(front({ fullscreen: true, bundleId: 'com.apple.Safari' }), 1, rules)).toEqual({ action: 'hide', reason: 'video' })
    expect(smartHide(front({ fullscreen: true }), 1, rules)).toEqual({ action: 'dim', reason: 'fullscreen' })
    expect(smartHide(front({ fullscreen: true, bundleId: 'com.jarvis.assistant' }), 1, rules).action).toBe('none')
  })
  it('follows the settings', () => {
    expect(smartHide(front({ fullscreen: true, bundleId: 'com.apple.Safari' }), 1, { ...rules, video: 'none' }).action).toBe('none')
  })
})

describe('desktop awareness privacy', () => {
  const aw = DEFAULT_SETTINGS.awareness
  it('treats password managers, Keychain, System Settings, user exclusions and secure input as private', () => {
    for (const b of ['com.1password.1password', 'com.apple.keychainaccess', 'com.apple.systempreferences', 'com.apple.Passwords']) expect(isPrivate(front({ bundleId: b }), aw)).toBe(true)
    expect(isPrivate(front({ secureInput: true }), aw)).toBe(true)
    expect(isPrivate(front({ bundleId: 'com.tinyspeck.slackmacgap' }), { excluded: ['com.tinyspeck.slackmacgap'] })).toBe(true)
    expect(isPrivate(front(), aw)).toBe(false)
  })
  it('adds nothing to the context when off; the app (and window) when on; never a private app’s details', () => {
    expect(contextLine(front(), { ...aw, mode: 'off' })).toBeNull()
    expect(contextLine(front(), { ...aw, mode: 'app' })).toBe('Active app: Xcode (com.apple.dt.Xcode), window “App.swift”')
    expect(contextLine(front(), { ...aw, mode: 'screen' })).toMatch(/look_at_screen/)
    expect(contextLine(front({ bundleId: 'com.1password.1password', windowTitle: 'Bank login' }), { ...aw, mode: 'app' })).toBe('Active app: a private app (not observed)')
  })
  it('puts the line in the per-message context', () => {
    const ctx = turnContext({ now: new Date(), timezone: 'UTC', location: null, memories: [], voice: false, desktop: 'Active app: Xcode (com.apple.dt.Xcode)' })
    expect(ctx).toMatch(/Active app: Xcode/)
    expect(turnContext({ now: new Date(), timezone: 'UTC', location: null, memories: [], voice: false })).not.toMatch(/Active app/)
  })
})

describe('suggestions', () => {
  const aw = { ...DEFAULT_SETTINGS.awareness, mode: 'app' as const }
  it('offers context-appropriate help, nothing for unknown or private apps or when off', () => {
    expect(suggestionFor(front(), aw)?.kind).toBe('code')
    expect(suggestionFor(front({ name: 'Mail', bundleId: 'com.apple.mail' }), aw)?.kind).toBe('email')
    expect(suggestionFor(front({ name: 'Numbers', bundleId: 'com.apple.iWork.Numbers' }), aw)?.kind).toBe('sheet')
    expect(suggestionFor(front({ name: 'Safari', bundleId: 'com.apple.Safari' }), aw)?.prompt).toMatch(/Safari/)
    expect(suggestionFor(front({ bundleId: 'com.example.unknown' }), aw)).toBeNull()
    expect(suggestionFor(front({ secureInput: true }), aw)).toBeNull()
    expect(suggestionFor(front(), { ...aw, suggestions: 'off' })).toBeNull()
    expect(suggestionFor(front(), { ...aw, mode: 'off' })).toBeNull()
  })
  it('with screen awareness, the prompt asks JARVIS to look at the window', () => {
    expect(suggestionFor(front(), { ...aw, mode: 'screen' })?.prompt).toMatch(/^Look at my Xcode window/)
  })
  it('rate-limits', () => {
    const h = new Map([['com.apple.dt.Xcode', 1000]])
    expect(mayShow('occasional', h, 1000, 'com.apple.dt.Xcode', 1000 + 10 * 60e3)).toBe(false)
    expect(mayShow('occasional', h, 1000, 'com.apple.dt.Xcode', 1000 + 31 * 60e3)).toBe(true)
    expect(mayShow('occasional', new Map(), 1000, 'com.apple.mail', 1000 + 60e3)).toBe(false) // 5-minute global gap
    expect(mayShow('frequent', h, 1000, 'com.apple.dt.Xcode', 1000 + 4 * 60e3)).toBe(true)
    expect(mayShow('off', new Map(), 0, 'x', 1e12)).toBe(false)
  })
})

describe('DesktopAwareness service', () => {
  const make = (s: Settings, screen = 'granted') => {
    const captures: number[] = []
    const shown: unknown[] = []
    const a = new DesktopAwareness({
      bin: '/nonexistent',
      settings: () => s,
      log: () => undefined,
      screenStatus: () => screen,
      captureWindow: async (id) => (captures.push(id), 'JPEGDATA'),
      onSuggestion: (x) => shown.push(x),
      onCapture: () => undefined
    })
    return { a, captures, shown }
  }
  it('uses the last app outside JARVIS (you type in JARVIS)', () => {
    const { a } = make(S({ awareness: { mode: 'app', suggestions: 'off', excluded: [] } }))
    a.update(front())
    a.update(front({ name: 'JARVIS', bundleId: 'com.jarvis.assistant', windowTitle: null }))
    expect(a.context()).toMatch(/Xcode/)
  })
  it('captures only in Screen mode, with permission, for a non-private window', async () => {
    const off = make(S({ awareness: { mode: 'app', suggestions: 'off', excluded: [] } }))
    off.a.update(front())
    await expect(off.a.captureFront()).rejects.toThrow(/Screen awareness is off/)
    expect(off.captures).toHaveLength(0)

    const noPerm = make(S({ awareness: { mode: 'screen', suggestions: 'off', excluded: [] } }), 'denied')
    noPerm.a.update(front())
    await expect(noPerm.a.captureFront()).rejects.toThrow(/Screen Recording permission is denied/)

    const priv = make(S({ awareness: { mode: 'screen', suggestions: 'off', excluded: ['com.apple.dt.Xcode'] } }))
    priv.a.update(front())
    await expect(priv.a.captureFront()).rejects.toThrow(/private app/)

    const pw = make(S({ awareness: { mode: 'screen', suggestions: 'off', excluded: [] } }))
    pw.a.update(front())
    pw.a.update(front({ name: 'JARVIS', bundleId: 'com.jarvis.assistant', secureInput: true }))
    await expect(pw.a.captureFront()).rejects.toThrow(/password field/)
    expect(pw.captures).toHaveLength(0)

    const ok = make(S({ awareness: { mode: 'screen', suggestions: 'off', excluded: [] } }))
    ok.a.update(front())
    const r = await ok.a.captureFront()
    expect(ok.captures).toEqual([77]) // exactly that window, not the screen
    expect(r.frame.label).toMatch(/Xcode window “App.swift”/)
  })
  it('only runs the watcher when something needs it', () => {
    const s = S()
    expect(make({ ...s, awareness: { ...s.awareness, mode: 'off' }, companion: { ...s.companion, enabled: false } }).a.needed()).toBe(false)
    expect(make({ ...s, awareness: { ...s.awareness, mode: 'app' } }).a.needed()).toBe(process.platform === 'darwin')
  })
  it('emits a suggestion on app switch and clears it for apps without one', () => {
    const { a, shown } = make(S({ awareness: { mode: 'app', suggestions: 'frequent', excluded: [] } }))
    a.update(front())
    expect(a.suggestion?.text).toMatch(/code/i)
    a.update(front({ name: 'Finder', bundleId: 'com.apple.finder' }))
    expect(a.suggestion).toBeNull()
    expect(shown.at(-1)).toBeNull()
  })
})

describe('Transparent Mode values', () => {
  const env = { reduceTransparency: false, vibrancy: true }
  it('Standard is fully opaque whatever the sliders say', () => {
    const v = appearanceVars(S(), env)
    expect(v.mode).toBe('standard')
    expect(v.vars['--alpha-conversation']).toBe('1.000')
    expect(v.vars['--bg-alpha']).toBe('1')
  })
  it('Glass and Crystal get more transparent, never below a readable floor', () => {
    const base = S()
    const glass = appearanceVars({ ...base, transparency: { ...base.transparency, mode: 'glass' } }, env).vars
    const crystal = appearanceVars({ ...base, transparency: { ...base.transparency, mode: 'crystal', opacity: { ...base.transparency.opacity, conversation: 0.1 } } }, env).vars
    expect(Number(glass['--alpha-conversation'])).toBeLessThan(1)
    expect(Number(crystal['--alpha-conversation'])).toBe(0.08)
    expect(Number(crystal['--bg-alpha'])).toBeLessThan(Number(glass['--bg-alpha']))
  })
  it('macOS Reduce transparency forces Standard', () => {
    const base = S()
    expect(appearanceVars({ ...base, transparency: { ...base.transparency, mode: 'crystal' } }, { reduceTransparency: true, vibrancy: false }).mode).toBe('standard')
  })
  it('custom accent and limits', () => {
    const base = S()
    const v = appearanceVars({ ...base, appearance: { ...base.appearance, accent: 'custom', customAccent: '#ff8800' }, transparency: { ...base.transparency, blur: 99, radius: 50 } }, env).vars
    expect(v['--accent-rgb']).toBe('255, 136, 0')
    expect(v['--blur']).toBe('40px')
    expect(v['--radius']).toBe('24px')
  })
  it('persists through the settings store with defaults for older settings', () => {
    const old = parseSettings(JSON.stringify({ appearance: { theme: 'arc', accent: 'cyan', reduceMotion: false, intensity: 'medium' } }))
    expect(old.transparency.mode).toBe('standard')
    expect(old.companion.enabled).toBe(true)
    expect(old.awareness.mode).toBe('off') // opt-in
    const h = harness()
    h.repos.settings.update({ transparency: { ...h.repos.settings.get().transparency, mode: 'glass', blur: 22 } })
    expect(h.repos.settings.get().transparency).toMatchObject({ mode: 'glass', blur: 22 })
  })
})

describe('screen tool', () => {
  it('routes "look at my screen" to the vision tools', () => {
    expect(routeGroups('look at my screen and help with this code', 'standby').has('vision')).toBe(true)
  })
  it('look_at_screen asks first and says what is sent where', async () => {
    const h = harness()
    let captured = 0
    ;(h.registry as unknown as { services: Record<string, unknown> }).services.screen = {
      enabled: () => true,
      destination: () => 'GroqCloud (qwen/qwen3.8-27b)',
      capture: async () => ((captured += 1), { frame: { data: 'x', mediaType: 'image/jpeg', label: 'Xcode window' }, app: 'Xcode' }),
      analyze: async () => ({ answer: 'A Swift file.', model: 'qwen', ms: 1, frames: 1 })
    }
    const run = h.registry.execute('look_at_screen', { question: 'what is this?' }, { conversationId: 1 })
    for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 5))
    expect(h.approvals.list()[0].detail).toMatch(/sent to GroqCloud \(qwen\/qwen3.8-27b\).*not saved/)
    expect(captured).toBe(0) // nothing captured before the user agrees
    h.approvals.respondOldest(true)
    expect((await run).content).toMatch(/A Swift file/)
    expect(captured).toBe(1)
  })
  it('is refused cleanly when Screen awareness is off', async () => {
    const h = harness()
    h.repos.settings.update({ permissions: { look_at_screen: 'auto' } })
    ;(h.registry as unknown as { services: Record<string, unknown> }).services.screen = { enabled: () => false, destination: () => '', capture: async () => { throw new Error('must not capture') }, analyze: async () => { throw new Error('no') } }
    const r = await h.registry.execute('look_at_screen', { question: 'what is this?' }, { conversationId: 1 })
    expect(r.content).toMatch(/Screen awareness is off/)
  })
})
