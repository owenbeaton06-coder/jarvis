// This Mac: voice, camera, windows, permissions and the companion. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import { BrowserWindow, app, dialog, nativeTheme, shell, systemPreferences } from 'electron'
import { JARVIS_VOICE, PROFILES } from '../voice/engine/identity'
import { DEFAULT_ENGINE_SETTINGS } from '../voice/engine/engine'
import type { MainEvent } from '@shared/types'
import { pronounce } from '../voice/engine/pronunciation'
import { phonemizeBritish } from '../voice/engine/kokoro'
import { listMacVoices } from '../voice/tts'
import { basename, join } from 'node:path'
import { homedir } from 'node:os'
import { writeFileSync } from 'node:fs'
import type { Handlers } from '../core/handlers'
import type { JarvisApp } from '../app'
import { PERMISSION_IDS, SETTINGS_PANES, SYSTEM_CONTROL, VOICE_SAMPLES } from './common'

export function macHandlers(jarvis: JarvisApp) {
  const r = jarvis.repos
  return {
    'system.snapshot': () => jarvis.monitor.snapshot(),
    'system.detail': () => jarvis.monitor.detail(),
    'system.history': (sinceMs) => jarvis.monitor.samples(z.number().int().positive().max(3_600_000).optional().parse(sinceMs)),
    'system.refresh': async () => (await jarvis.monitor.tick(), jarvis.monitor.detail()),
    'system.monitorFocus': (on) => jarvis.monitor.focus(!!on),
    'system.mac': () => jarvis.mac.overview(),
    'system.permissions': () => jarvis.permissions.list(),
    'system.requestPermission': async (id) => {
      const r = await jarvis.permissions.request(PERMISSION_IDS.parse(id))
      jarvis.repos.activity.log({ tool: 'request_permission', args: { permission: id }, status: 'ok', approvedBy: 'user', result: r.action })
      return r.info
    },
    'system.openSettings': async (pane, app) => {
      await jarvis.mac.openSettings(SETTINGS_PANES.parse(pane), app ? z.string().regex(/^[\w.-]+$/).parse(app) : undefined)
    },
    'system.focusShortcuts': () => jarvis.mac.focusShortcuts(),
    'system.control': (c) => jarvis.systemControl(SYSTEM_CONTROL.parse(c)),
    'voice.start': () => (process.env.JARVIS_NO_MIC ? Promise.reject(new Error('Microphone disabled for this session (JARVIS_NO_MIC)')) : jarvis.startVoice()),
    'voice.stop': () => jarvis.stopVoice(),
    'voice.audio': (buf) => {
      if (jarvis.voice) void jarvis.voice.push(new Int16Array(buf))
    },
    'voice.pushToTalk': (active) => jarvis.pushToTalk(active),
    'voice.stopSpeaking': () => {
      jarvis.speech.stop()
      jarvis.voice?.playbackFinished()
    },
    'voice.speak': (text) => jarvis.speech.say(text),
    'voice.services': () => jarvis.voiceServices.status(),
    'voice.testTts': async () => {
      const st = await jarvis.voiceServices.verifyTts()
      // Audible confirmation through the real pipeline (uses the fallback voice if the test failed).
      jarvis.speech.say(st.state === 'online' ? 'Voice systems online. All circuits are, I am pleased to report, behaving themselves.' : 'Voice test failed. I am using the on-device voice for now.')
      return st
    },
    'voice.testStt': () => jarvis.voiceServices.verifyStt(),
    // ---------------- JARVIS Voice Engine ----------------
    'voice.engine': () => ({ identity: { name: JARVIS_VOICE.name, direction: JARVIS_VOICE.direction, description: JARVIS_VOICE.description, version: JARVIS_VOICE.version }, profiles: Object.values(PROFILES), installed: { standard: jarvis.voiceModels.installed('standard'), high: jarvis.voiceModels.installed('high') }, missingBytes: { standard: jarvis.voiceModels.missingBytes('standard'), high: jarvis.voiceModels.missingBytes('high') }, downloading: jarvis.voiceModels.downloading, progress: jarvis.voiceModels.progress, stats: jarvis.voiceEngine.stats(), settings: { ...DEFAULT_ENGINE_SETTINGS, ...jarvis.settings.voice.engine }, active: jarvis.settings.voice.tts === 'jarvis' }),
    'voice.installEngine': async (quality) => {
      const q = z.enum(['standard', 'high']).parse(quality ?? 'standard')
      let last = 0
      await jarvis.voiceModels.install(q, () => {
        if (Date.now() - last > 300) (last = Date.now()), jarvis.emit({ type: 'data-changed', entity: 'settings' })
      })
      jarvis.emit({ type: 'data-changed', entity: 'settings' })
      return jarvis.voiceServices.verifyTts()
    },
    'voice.testEngine': async (profile, text) => {
      const p = z.enum(['conversation', 'briefing', 'critical', 'casual', 'research']).parse(profile ?? jarvis.settings.voice.engine.profile)
      const t = z.string().min(1).max(600).optional().parse(text) ?? VOICE_SAMPLES[p]
      if (!jarvis.voiceEngine.ready()) throw new Error('Install the JARVIS voice first (Settings → Voice).')
      const t0 = Date.now()
      const clip = await jarvis.voiceEngine.synthesize(t, undefined, { profile: p })
      jarvis.speech.playClip(clip.audio, clip.mime, t)
      return { ms: Date.now() - t0, stats: jarvis.voiceEngine.stats() }
    },
    'voice.pronunciations': () => jarvis.pronunciations(),
    'voice.addPronunciation': (o) => {
      const v = z.object({ term: z.string().min(1).max(80), say: z.string().max(200).nullable().optional(), ipa: z.string().max(200).nullable().optional(), category: z.enum(['name', 'company', 'technical', 'science', 'ticker', 'hockey', 'acronym', 'other']).optional() }).parse(o)
      if (!v.say?.trim() && !v.ipa?.trim()) throw new Error('Give a respelling or IPA.')
      jarvis.repos.db.$raw.prepare('INSERT INTO voice_pronunciations (term, say, ipa, category, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(term) DO UPDATE SET say = excluded.say, ipa = excluded.ipa, category = excluded.category').run(v.term.trim(), v.say?.trim() || null, v.ipa?.trim().replace(/^\/|\/$/g, '') || null, v.category ?? 'other', new Date().toISOString())
      return jarvis.pronunciations()
    },
    'voice.removePronunciation': (term) => {
      jarvis.repos.db.$raw.prepare('DELETE FROM voice_pronunciations WHERE term = ?').run(z.string().max(80).parse(term))
      return jarvis.pronunciations()
    },
    'voice.previewPronunciation': async (text) => {
      const spoken = pronounce(z.string().min(1).max(600).parse(text), jarvis.pronunciations())
      return { spoken, phonemes: await phonemizeBritish(spoken) }
    },
    'voice.voices': async () => {
      const all = await listMacVoices()
      const seen = new Set<string>()
      return all.filter((v) => v.locale.startsWith('en') && !seen.has(v.name) && seen.add(v.name))
    },
    'voice.playback': (state, gen) => {
      if (gen !== jarvis.speech.currentGen) return
      if (state === 'started') {
        if (jarvis.voice) jarvis.voice.playbackStarted()
        else jarvis.emit({ type: 'assistant-state', state: 'speaking' })
      } else if (jarvis.voice) jarvis.voice.playbackFinished()
      else jarvis.emit({ type: 'assistant-state', state: 'idle' })
    },
    'voice.status': () => jarvis.voiceStatus,
    // The Mac listens through its own microphone pipeline (voice.start / push-to-talk).
    'voice.transcribe': () => Promise.reject(new Error('Not used in the Mac app.')),
    'voice.micPermission': () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted'),
    'app.pickFolder': async () => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
      const res = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      return res.canceled ? null : (res.filePaths[0] ?? null)
    },
    'vision.status': () => jarvis.vision.status(jarvis.cameraPermission()),
    'vision.requestPermission': async () => {
      if (process.platform === 'darwin' && jarvis.cameraPermission() === 'not-determined') await systemPreferences.askForMediaAccess('camera')
      jarvis.vision.reset()
      return jarvis.cameraPermission()
    },
    'vision.ask': async (question, frames) => {
      if (jarvis.visionSession.paused) throw new Error('Visual analysis is paused. Resume it to ask about the camera.')
      const a = await jarvis.vision.analyze(frames, question)
      // Part of the conversation, so follow-ups have context; the frames themselves are not kept.
      const id = jarvis.orchestrator.resolveConversation(jarvis.lastConversation ?? undefined)
      jarvis.repos.conversations.addMessage(id, { role: 'user', text: `📷 ${question}`, content: [{ type: 'text', text: `[Asked while showing the camera] ${question}` }] })
      jarvis.repos.conversations.addMessage(id, { role: 'assistant', text: a.answer, content: [{ type: 'text', text: a.answer }], meta: { tools: [{ id: 'vision', name: 'camera_look', input: { question }, status: 'ok', summary: `Analysed by ${a.model}` }] } })
      jarvis.emit({ type: 'data-changed', entity: 'conversations' })
      return a
    },
    'vision.session': (st) => {
      jarvis.visionSession = { active: !!st.active, paused: !!st.paused, device: st.device ?? null }
    },
    'vision.frame': (id, frames, error) => {
      const w = jarvis.frameWaiters.get(id)
      if (!w) return
      jarvis.frameWaiters.delete(id)
      if (frames?.length) w.resolve(frames.slice(0, 2))
      else w.reject(new Error(error || 'The camera did not return a frame.'))
    },
    'vision.saveSnapshot': async (jpeg) => {
      if (typeof jpeg !== 'string' || jpeg.length > 20_000_000) throw new Error('That snapshot is too large.')
      const w = jarvis.window
      const opts: Electron.SaveDialogOptions = { title: 'Save snapshot', defaultPath: join(homedir(), 'Pictures', `JARVIS Vision ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.jpg`), filters: [{ name: 'JPEG', extensions: ['jpg'] }] }
      const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return null
      writeFileSync(r.filePath, Buffer.from(jpeg, 'base64'))
      return r.filePath
    },
    'browser.state': () => jarvis.browser.state(),
    'browser.setMode': (mode) => {
      jarvis.repos.settings.update({ browser: { ...jarvis.settings.browser, mode } })
      return jarvis.browser.state()
    },
    'browser.pause': (p) => {
      jarvis.browser.setPaused(p)
      if (p) jarvis.orchestrator.cancel()
      return jarvis.browser.state()
    },
    'app.pickFile': () => jarvis.pickFile(),
    'app.exportPdf': async (html, suggestedName) => {
      if (typeof html !== 'string' || html.length > 5_000_000) throw new Error('That document is too large to export.')
      const w = jarvis.window
      const opts: Electron.SaveDialogOptions = { title: 'Export as PDF', defaultPath: join(homedir(), 'Downloads', basename(suggestedName).replace(/\.pdf$/i, '') + '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] }
      const target = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
      if (target.canceled || !target.filePath) return null
      // A hidden, script-free window renders the document; nothing in it can run or reach the network.
      const printer = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, offscreen: true, partition: 'pdf-export' } })
      try {
        // Its own in-memory session, so blocking the network here never affects JARVIS itself.
        printer.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, cb) => cb({ cancel: true }))
        await printer.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
        const pdf = await printer.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
        writeFileSync(target.filePath, pdf)
        r.activity.log({ tool: 'export_pdf', args: { name: basename(target.filePath) }, status: 'ok', approvedBy: 'user', result: `Saved ${basename(target.filePath)}` })
        return target.filePath
      } finally {
        printer.destroy()
      }
    },
    'app.openExternal': async (url) => {
      const u = new URL(url)
      if (u.protocol === 'https:' || u.protocol === 'http:') await shell.openExternal(u.toString())
    },
    'app.info': () => ({ version: app.getVersion(), dataDir: jarvis.paths.dataDir, platform: process.platform }),
    'app.update': (check?: unknown) => (check === true && jarvis.updates ? jarvis.updates.check() : (jarvis.updates?.status() ?? { current: app.getVersion(), latest: null, available: false, checkedAt: null, url: null, notes: [], error: app.isPackaged ? null : 'Update checks run in the installed app.' })),
    'companion.state': () => jarvis.companion?.state() ?? { visible: false, expanded: false, displayId: null, displays: [], hiddenBy: null, dimmed: false },
    'companion.drag': (phase) => {
      if (phase === 'start') {
        jarvis.companion?.dragStart()
        return { moved: false }
      }
      return jarvis.companion?.dragEnd() ?? { moved: false }
    },
    'companion.expand': (open) => {
      if (open === undefined) jarvis.companion?.toggleExpanded()
      else if (open) jarvis.companion?.expand()
      else jarvis.companion?.collapse()
    },
    'companion.visible': (show) => {
      if (show) jarvis.companion?.show()
      else jarvis.companion?.hide()
    },
    'companion.moveToDisplay': (id) => jarvis.companion?.moveToDisplay(z.number().int().parse(id)),
    'companion.menu': () => jarvis.companion?.menu(),
    'companion.suggestion': () => jarvis.awareness.suggestion,
    'companion.dismissSuggestion': () => jarvis.awareness.dismissSuggestion(),
    'companion.level': (level) => jarvis.emit({ type: 'tts-level', level: Math.max(0, Math.min(1, Number(level) || 0)) }),
    'companion.action': async (id) => {
      const a = z.enum(['open-calendar', 'system', 'finance', 'memory', 'tasks', 'appearance', 'main']).parse(id)
      if (a === 'open-calendar') {
        const err = await shell.openPath('/System/Applications/Calendar.app')
        if (err) throw new Error(err)
        return
      }
      jarvis.showMain?.()
      const target = { system: 'workspace:system', finance: 'workspace:finance', memory: 'deck:memory', tasks: 'deck:tasks', appearance: 'settings:appearance', main: null }[a]
      if (target) jarvis.emit({ type: 'navigate', target: target as Extract<MainEvent, { type: 'navigate' }>['target'] })
    },
    'appearance.env': () => ({ reduceTransparency: process.platform === 'darwin' && nativeTheme.prefersReducedTransparency, vibrancy: jarvis.useVibrancy() }),
    'app.openPrivacy': async (pane) => {
      const anchor = { microphone: 'Privacy_Microphone', calendars: 'Privacy_Calendars', reminders: 'Privacy_Reminders', automation: 'Privacy_Automation', screen: 'Privacy_ScreenCapture', camera: 'Privacy_Camera' }[pane]
      await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${anchor}`)
    }
  } satisfies Partial<Handlers>
}
