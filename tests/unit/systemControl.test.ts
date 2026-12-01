import { describe, expect, it } from 'vitest'
import { harness } from './helpers'
import { axPolicy, settingsUrl } from '../../src/main/system/controller'
import { PermissionManager } from '../../src/main/system/permissions'
import { routeGroups } from '../../src/main/llm/toolRouter'
import type { NativeBridge } from '../../src/main/integrations/native'

const waitPending = async (h: ReturnType<typeof harness>) => {
  for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
}

describe('macOS system control', () => {
  it('reads real displays, appearance and Wi-Fi from the helper', async () => {
    const h = harness()
    const d = await h.registry.execute('get_system_status', { section: 'display' }, { conversationId: 1 })
    expect(d.content).toMatch(/\d+×\d+ px/)
    expect(d.content).toMatch(/no public API/)
    const a = await h.registry.execute('get_system_status', { section: 'appearance' }, { conversationId: 1 })
    expect(a.content).toMatch(/Appearance: (light|dark)/)
    const w = await h.registry.execute('get_system_status', { section: 'wifi' }, { conversationId: 1 })
    expect(w.status).toBe('ok')
  })

  it('opens the right System Settings pages', async () => {
    const h = harness()
    await h.registry.execute('open_system_settings', { pane: 'wifi' }, { conversationId: 1 })
    await h.registry.execute('open_system_settings', { pane: 'camera' }, { conversationId: 1 })
    expect(h.opened).toEqual(['x-apple.systempreferences:com.apple.wifi-settings-extension', 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera'])
    expect(settingsUrl('notifications', 'com.apple.Safari')).toMatch(/Notifications-Settings\.extension\?id=com\.apple\.Safari$/)
  })

  it('turning Wi-Fi off is a sensitive change: danger card with why, setting and undo; denial changes nothing', async () => {
    const h = harness()
    const p = h.registry.execute('set_wifi_power', { on: false, reason: 'test' }, { conversationId: 1 })
    await waitPending(h)
    const card = h.approvals.list()[0]
    expect(card).toMatchObject({ danger: true, level: 3, why: 'test', setting: 'Wi-Fi power' })
    expect(card.reversible).toBeTruthy()
    h.approvals.respondOldest(false)
    expect((await p).status).toBe('denied')
  })

  it('quitting an app always asks', async () => {
    const h = harness()
    h.repos.settings.update({ permissions: { quit_application: 'auto' } })
    const p = h.registry.execute('quit_application', { app: 'Finder' }, { conversationId: 1 })
    await waitPending(h)
    expect(h.approvals.list()[0].level).toBe(3)
    h.approvals.respondOldest(false)
    expect((await p).status).toBe('denied')
  })

  it('accessibility actions ask by default and logs never contain typed text', async () => {
    const h = harness()
    const p = h.registry.execute('execute_accessibility_action', { app: 'TextEdit', action: 'set_value', element: 'w0.0.0', value: 'secret words' }, { conversationId: 1 })
    await waitPending(h)
    expect(h.approvals.list()[0].level).toBe(2)
    h.approvals.respondOldest(false)
    await p
    expect(JSON.stringify(h.repos.activity.list(10))).not.toMatch(/secret words/)
  })

  it('rejects malformed element paths', async () => {
    const h = harness()
    const r = await h.registry.execute('execute_accessibility_action', { app: 'TextEdit', action: 'press', element: 'rm -rf /' }, { conversationId: 1 })
    expect(r.isError).toBe(true)
  })
})

describe('accessibility policy', () => {
  it('blocks JARVIS itself, credential stores and auth dialogs, even for reading', () => {
    for (const b of ['com.jarvis.assistant', 'com.apple.keychainaccess', 'com.1password.1password', 'com.apple.SecurityAgent']) expect(axPolicy(b, false)).toBeTruthy()
  })
  it('lets terminals be read but never operated', () => {
    expect(axPolicy('com.apple.Terminal', false)).toBeNull()
    expect(axPolicy('com.apple.Terminal', true)).toMatch(/terminals/)
  })
  it('keeps privacy and security panes of System Settings off limits, but allows ordinary panes', () => {
    expect(axPolicy('com.apple.systempreferences', true, 'Privacy & Security')).toMatch(/only by you/)
    expect(axPolicy('com.apple.systempreferences', true, 'Accessibility')).toBeTruthy()
    expect(axPolicy('com.apple.systempreferences', true, 'Displays')).toBeNull()
    expect(axPolicy('com.apple.TextEdit', true, 'Untitled')).toBeNull()
  })
})

describe('permission manager', () => {
  const fakeNative = (o: Partial<Record<string, string>>) =>
    ({ available: true, privacy: async () => ({ accessibility: 'denied', screen: 'denied', bluetooth: o.bluetooth ?? 'unknown', location: 'denied', automationSystemEvents: o.automation ?? 'not-running' }), access: async () => ({ calendar: o.calendar ?? 'granted', reminders: 'restricted' }), requestAccess: async () => ({}), bluetooth: async () => ({}), requestLocation: async () => ({}) }) as unknown as NativeBridge

  it('classifies into authorized / not authorized / needs attention / not checkable', async () => {
    const opened: string[] = []
    const pm = new PermissionManager({ native: fakeNative({}), mediaStatus: (k) => (k === 'camera' ? 'granted' : 'not-determined'), askMedia: async () => true, axTrusted: () => false, pingSystemEvents: async () => undefined, openExternal: async (u) => void opened.push(u) })
    const list = await pm.list()
    const by = Object.fromEntries(list.map((p) => [p.id, p]))
    expect(by.camera.state).toBe('authorized')
    expect(by.microphone).toMatchObject({ state: 'not-authorized', canRequest: true })
    expect(by.accessibility).toMatchObject({ state: 'not-authorized', canRequest: false })
    expect(by.reminders.state).toBe('needs-attention')
    expect(by.files.state).toBe('not-supported')
    expect(list.every((p) => p.description && p.mechanism && p.checkedAt)).toBe(true)
  })

  it('never grants: a decided permission just opens System Settings', async () => {
    const opened: string[] = []
    let prompted = false
    const pm = new PermissionManager({ native: fakeNative({}), mediaStatus: () => 'denied', askMedia: async () => ((prompted = true), true), axTrusted: () => false, pingSystemEvents: async () => undefined, openExternal: async (u) => void opened.push(u) })
    const r = await pm.request('camera')
    expect(r.action).toBe('opened-settings')
    expect(prompted).toBe(false)
    expect(opened[0]).toMatch(/Privacy_Camera/)
  })
})

describe('routing', () => {
  it('sends system and accessibility tools only when the request needs them', () => {
    expect(routeGroups('switch to dark mode', 'standby').has('system')).toBe(true)
    expect(routeGroups('connect my AirPods', 'standby').has('system')).toBe(true)
    expect(routeGroups('click the Save button in Pages', 'standby').has('accessibility')).toBe(true)
    expect(routeGroups('add milk to my tasks', 'standby').has('accessibility')).toBe(false)
  })
})
