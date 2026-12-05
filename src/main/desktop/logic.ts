// Pure decisions for the desktop companion and Desktop Awareness (no Electron imports, unit-tested):
// edge snapping, display choice and position memory, smart hiding, privacy exclusions, suggestions.
import type { AwarenessSettings, CompanionSettings, CompanionStyle, FrontmostInfo, SmartHideAction } from '@shared/types'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
export interface Pt {
  x: number
  y: number
}
export interface DisplayLike {
  id: number
  workArea: Rect
  bounds: Rect
}

export const JARVIS_BUNDLE = 'com.jarvis.assistant'

/** Window size for a companion style. The orb window has a margin for its glow. */
export function companionSize(style: CompanionStyle, size: number): { width: number; height: number } {
  const s = Math.round(Math.max(40, Math.min(160, size)))
  if (style === 'pill') return { width: Math.round(s * 2.9), height: Math.round(s * 0.72) + 16 }
  if (style === 'icon') return { width: 44, height: 44 }
  return { width: s + 28, height: s + 28 }
}

export function clamp(p: Pt, size: { width: number; height: number }, area: Rect): Pt {
  return {
    x: Math.round(Math.min(Math.max(p.x, area.x), area.x + area.width - size.width)),
    y: Math.round(Math.min(Math.max(p.y, area.y), area.y + area.height - size.height))
  }
}

/** Snap to the nearest edge(s) when within `threshold` px; corners snap on both axes. */
export function snap(p: Pt, size: { width: number; height: number }, area: Rect, threshold = 56, margin = 10): Pt {
  const c = clamp(p, size, area)
  const left = c.x - area.x
  const right = area.x + area.width - (c.x + size.width)
  const top = c.y - area.y
  const bottom = area.y + area.height - (c.y + size.height)
  let { x, y } = c
  if (left <= threshold && left <= right) x = area.x + margin
  else if (right <= threshold) x = area.x + area.width - size.width - margin
  if (top <= threshold && top <= bottom) y = area.y + margin
  else if (bottom <= threshold) y = area.y + area.height - size.height - margin
  return { x, y }
}

export const containsPt = (r: Rect, p: Pt) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height

/** The display a window belongs to: the one containing its centre, else the nearest. */
export function displayFor(rect: Rect, displays: DisplayLike[]): DisplayLike {
  const c = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  const inside = displays.find((d) => containsPt(d.bounds, c))
  if (inside) return inside
  const dist = (d: DisplayLike) => Math.hypot(d.bounds.x + d.bounds.width / 2 - c.x, d.bounds.y + d.bounds.height / 2 - c.y)
  return [...displays].sort((a, b) => dist(a) - dist(b))[0]
}

/** Where the companion goes: the preferred display if connected (else the primary), at the position
 *  remembered for that display (else the default: bottom-right of its work area). */
export function placement(settings: Pick<CompanionSettings, 'display' | 'positions' | 'rememberPosition'>, displays: DisplayLike[], primaryId: number, size: { width: number; height: number }, onDisplay?: number): { displayId: number; pos: Pt } {
  const want = onDisplay ?? settings.display ?? primaryId
  const d = displays.find((x) => x.id === want) ?? displays.find((x) => x.id === primaryId) ?? displays[0]
  const rel = settings.rememberPosition ? settings.positions[String(d.id)] : undefined
  const pos = rel ? { x: d.workArea.x + rel.x, y: d.workArea.y + rel.y } : { x: d.workArea.x + d.workArea.width - size.width - 24, y: d.workArea.y + d.workArea.height - size.height - 24 }
  return { displayId: d.id, pos: clamp(pos, size, d.workArea) }
}

export const relativeTo = (p: Pt, d: DisplayLike): Pt => ({ x: Math.round(p.x - d.workArea.x), y: Math.round(p.y - d.workArea.y) })

/** Command center beside the orb, on the side with more room, kept inside the work area. */
export function panelBeside(orb: Rect, panel: { width: number; height: number }, area: Rect, gap = 10): Rect {
  const roomRight = area.x + area.width - (orb.x + orb.width)
  const roomLeft = orb.x - area.x
  const x = roomRight >= panel.width + gap || roomRight >= roomLeft ? orb.x + orb.width + gap : orb.x - panel.width - gap
  const y = orb.y + orb.height / 2 - panel.height / 2
  const width = Math.min(panel.width, area.width)
  const height = Math.min(panel.height, area.height)
  return { ...clamp({ x, y }, { width, height }, area), width, height }
}

// ---- Smart hiding ----

const PRESENTATION = new Set(['com.apple.iWork.Keynote', 'com.microsoft.Powerpoint', 'com.apple.Keynote'])
const VIDEO = new Set(['com.apple.QuickTimePlayerX', 'com.apple.TV', 'org.videolan.vlc', 'com.colliderli.iina', 'com.netflix.Netflix', 'com.apple.Safari', 'com.google.Chrome', 'org.mozilla.firefox', 'company.thebrowser.Browser', 'com.microsoft.edgemac', 'com.brave.Browser', 'tv.plex.player'])

export type HideReason = 'games' | 'video' | 'presentations' | 'fullscreen'

/** What to do about the app in front. Fullscreen is decided by macOS window geometry; anything the
 *  heuristics cannot classify falls back to the generic fullscreen rule. */
export function smartHide(front: FrontmostInfo | null, companionDisplay: number | null, rules: CompanionSettings['smartHide']): { action: SmartHideAction; reason: HideReason | null } {
  if (!front || !front.fullscreen || front.bundleId === JARVIS_BUNDLE) return { action: 'none', reason: null }
  if (companionDisplay !== null && front.displayId !== null && front.displayId !== companionDisplay) return { action: 'none', reason: null }
  const reason: HideReason = front.category?.includes('games') ? 'games' : PRESENTATION.has(front.bundleId) ? 'presentations' : VIDEO.has(front.bundleId) ? 'video' : 'fullscreen'
  return { action: rules[reason], reason }
}

// ---- Privacy ----

/** Never observed or captured, whatever the settings: credentials and the system's auth surfaces. */
const ALWAYS_PRIVATE = /^(com\.apple\.keychainaccess|com\.apple\.Passwords|com\.apple\.SecurityAgent|com\.apple\.loginwindow|com\.apple\.LocalAuthentication.*|com\.1password\..*|com\.agilebits\..*|com\.bitwarden\..*|com\.lastpass\..*|com\.dashlane\..*|org\.keepassxc\..*|com\.apple\.systempreferences)$/i

export function isPrivate(front: FrontmostInfo | null, a: Pick<AwarenessSettings, 'excluded'>): boolean {
  if (!front) return true
  return front.secureInput || ALWAYS_PRIVATE.test(front.bundleId) || a.excluded.includes(front.bundleId)
}

/** The line added to JARVIS's per-message context (or null when nothing may be shared). */
export function contextLine(front: FrontmostInfo | null, a: AwarenessSettings): string | null {
  if (a.mode === 'off' || !front || !front.bundleId) return null
  if (isPrivate(front, a)) return 'Active app: a private app (not observed)'
  return `Active app: ${front.name} (${front.bundleId})${front.windowTitle ? `, window “${front.windowTitle.slice(0, 120)}”` : ''}${a.mode === 'screen' ? '. Screen awareness is on: use look_at_screen if seeing the window would help.' : ''}`
}

// ---- Suggestions ----

const KINDS: [RegExp, string, string, string][] = [
  // bundle id pattern, kind, suggestion text, prompt
  [/^(com\.apple\.dt\.Xcode|com\.microsoft\.VSCode|com\.todesktop\.230313mzl4w4u92|com\.jetbrains\..*|dev\.zed\.Zed|com\.sublimetext\..*)$/, 'code', 'Coding? Ask about this code', 'Help me with the code I am working on in {app}.'],
  [/^(com\.apple\.mail|com\.microsoft\.Outlook|com\.readdle\.smartemail.*|com\.superhuman\..*)$/, 'email', 'Writing an email? I can help draft it', 'Help me draft or review the email I am writing in {app}.'],
  [/^(com\.apple\.iWork\.Numbers|com\.microsoft\.Excel)$/, 'sheet', 'Spreadsheet help', 'Help me with the spreadsheet I have open in {app}: formulas, analysis or charts.'],
  [/^(com\.apple\.Safari)$/, 'browser', 'Summarize this page?', 'Summarize the page I have open in Safari.'],
  [/^(com\.apple\.iWork\.Pages|com\.microsoft\.Word)$/, 'writing', 'Help with this document', 'Help me with the document I am writing in {app}.'],
  [/^(com\.apple\.iWork\.Keynote|com\.microsoft\.Powerpoint)$/, 'slides', 'Help with these slides', 'Help me improve the presentation I am working on in {app}.'],
  [/^(com\.apple\.iCal)$/, 'calendar', 'Check your schedule', "What's on my schedule today and tomorrow?"]
]

export function suggestionFor(front: FrontmostInfo | null, a: AwarenessSettings): { kind: string; text: string; prompt: string } | null {
  if (a.mode === 'off' || a.suggestions === 'off' || !front || isPrivate(front, a)) return null
  const k = KINDS.find(([re]) => re.test(front.bundleId))
  if (!k) return null
  let prompt = k[3].replace('{app}', front.name)
  // With screen awareness JARVIS can actually see the window; without it, it works from what you tell it.
  if (a.mode === 'screen' && k[1] !== 'browser' && k[1] !== 'calendar') prompt = `Look at my ${front.name} window and ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`
  return { kind: k[1], text: k[2], prompt }
}

/** Rate limit: "occasional" = an app at most every 30 min and anything at most every 5 min;
 *  "frequent" = an app at most every 3 min. */
export function mayShow(freq: AwarenessSettings['suggestions'], history: Map<string, number>, lastAny: number, bundleId: string, now: number): boolean {
  if (freq === 'off') return false
  const lastApp = history.get(bundleId) ?? 0
  if (freq === 'frequent') return now - lastApp > 3 * 60e3
  return now - lastApp > 30 * 60e3 && now - lastAny > 5 * 60e3
}
