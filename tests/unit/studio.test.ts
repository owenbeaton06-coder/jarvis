// VIDEO CREATION CENTRE: projects and persistence, versions, approvals, the Creative Director's
// parsing, generation jobs against a mock provider (spending and consent guards, restart recovery
// without resubmitting, failures, output validation, archiving with provenance), and real renders
// through the native AVFoundation renderer with validation and Archive integration.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { ArchiveService } from '../../src/main/archive/service'
import { LocalStorage } from '../../src/main/archive/storage'
import { NativeBridge } from '../../src/main/integrations/native'
import { StudioService } from '../../src/main/studio/service'
import { CreativeDirector } from '../../src/main/studio/director'
import { macVoice, type MediaProvider, type Polled } from '../../src/main/studio/providers'
import { studioTools } from '../../src/main/tools/studio'
import { DEFAULT_ARCHIVE_SETTINGS } from '../../src/shared/archive'
import { audioGainAt, emptyTimeline, frameSize, newClip, screenPrompt, splitClip, validateTimeline, type StudioSettings } from '../../src/shared/studio'
import type { MainEvent } from '../../src/shared/types'

const native = new NativeBridge(join(__dirname, '../../resources/bin/jarvis-native'))
const real = process.platform === 'darwin' && native.available

function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const crc = (b: Buffer) => {
    let c = ~0
    for (const x of b) {
      c ^= x
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    return ~c >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}

/** A mock paid video provider: async jobs, scripted poll results, counts submissions. */
function mockProvider(video: () => Buffer, script: Polled[] = [{ status: 'running', progress: 0.5 }]) {
  const calls = { submit: 0, poll: 0, cancel: 0 }
  let i = 0
  const p: MediaProvider = {
    id: 'mock',
    name: 'Mock Video',
    kind: 'video',
    local: false,
    docs: '',
    secret: 'mock',
    verified: 'test',
    models: [{ id: 'm1', label: 'Mock 1', capabilities: ['text-to-video', 'image-to-video'], durations: [2, 4], ratios: { '16:9': '1280:720', '9:16': '720:1280' }, usdPerSecond: 0.5 }],
    configured: () => true,
    test: async () => 'ok',
    submit: async () => (calls.submit++, { id: `task-${calls.submit}`, estimateUsd: 1 }),
    poll: async () => {
      calls.poll++
      const s = script[i++]
      return s ?? { status: 'succeeded', outputs: [{ bytes: video(), ext: 'mp4' }], costUsd: 0.99 }
    },
    cancel: async () => void calls.cancel++
  }
  return { p, calls }
}

function setup(providers: MediaProvider[] = [], settings: Partial<StudioSettings> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-studio-'))
  const repos = createRepos(join(dir, 'a.db'))
  const events: MainEvent[] = []
  const archive = new ArchiveService({ db: repos.db, storage: new LocalStorage(join(dir, 'archive')), native, settings: () => ({ ...DEFAULT_ARCHIVE_SETTINGS, analysis: { ...DEFAULT_ARCHIVE_SETTINGS.analysis, onDevice: false } }), emit: (e) => events.push(e), log: () => undefined })
  const prompts: string[] = []
  let reply = '{}'
  const director = new CreativeDirector({ complete: async (p) => (prompts.push(p.prompt), reply), preferences: async () => ['Video production preference: warm film grain, slow push-ins.'] })
  const engine: { title: string; payload: Record<string, unknown> }[] = []
  const svc = new StudioService({
    db: repos.db,
    archive,
    director,
    providers: () => providers,
    settings: () => ({ disabled: [], confirmAboveUsd: 0, monthlyUsd: 25, ...settings }),
    jobs: { create: (n) => (engine.push(n), { id: `e${engine.length}` }), cancel: () => undefined },
    native,
    dataDir: dir,
    emit: (e) => events.push(e),
    log: () => undefined,
    pollMs: 5
  })
  return { dir, repos, archive, svc, events, engine, prompts, setReply: (r: string) => (reply = r) }
}

describe('timeline model', () => {
  it('splits clips, computes frame sizes, ducks music under voice and validates', () => {
    const c = newClip({ trackId: 'v1', mediaId: 1, start: 1000, out: 4000, label: 'a', speed: 2 })
    const [a, b] = splitClip(c, 2000)!
    expect([a.start, a.in, a.out, b.start, b.in, b.out]).toEqual([1000, 0, 2000, 2000, 2000, 4000])
    expect(frameSize('9:16', '1080p')).toEqual({ width: 1080, height: 1920 })
    expect(frameSize('21:9', '1080p')).toEqual({ width: 2560, height: 1080 })
    const tl = emptyTimeline()
    const music = newClip({ trackId: 'a2', mediaId: 2, start: 0, out: 10000, label: 'm' })
    tl.clips.push(music, newClip({ trackId: 'a1', mediaId: 3, start: 3000, out: 2000, label: 'v' }))
    expect(audioGainAt(tl, music, 1000)).toBeCloseTo(1)
    expect(audioGainAt(tl, music, 4000)).toBeCloseTo(Math.pow(10, -10 / 20)) // ducked 10 dB under the voice
    expect(validateTimeline(tl, () => false).map((i) => i.level)).toContain('error')
    expect(screenPrompt('a deepfake of my teacher').block).toMatch(/non-consensual/)
    expect(screenPrompt('a video of my friend skating').likeness).toBe(true)
    expect(screenPrompt('a fox running through snow at dawn')).toEqual({ block: null, likeness: false })
  })
})

describe('projects, versions and approvals', () => {
  it('persist, reopen, version, duplicate and go through the gates', () => {
    const t = setup()
    const p = t.svc.create({ name: 'Hockey Hype', category: 'tiktok', idea: 'A hype reel for my team' })
    expect(p).toMatchObject({ aspect: '9:16', status: 'concept', resolution: '1080p', fps: 30 })
    expect(t.archive.collections().map((c) => c.name)).toEqual(['Video · Hockey Hype'])
    const r = t.svc.save(p.id, { script: { title: 'Hype', blocks: [{ id: 'b1', type: 'narration', text: 'Game day.' }], updatedAt: null } })
    expect(r.revision).toBe(2)
    const v = t.svc.snapshot(p.id, 'Before rewrite')
    t.svc.save(p.id, { script: { title: 'Hype', blocks: [], updatedAt: null } })
    expect(t.svc.restoreVersion(p.id, v.id).script.blocks[0].text).toBe('Game day.')
    // Reopen from the database.
    const again = new StudioService({ ...(t.svc as unknown as { d: ConstructorParameters<typeof StudioService>[0] }).d })
    expect(again.get(p.id).script.blocks[0].text).toBe('Game day.')
    // Approvals: JARVIS cannot approve; required stages cannot be skipped; approving advances status.
    expect(() => t.svc.decide(p.id, 'concept', 'approved', '', 'jarvis')).toThrow(/Only you/)
    expect(() => t.svc.decide(p.id, 'concept', 'skipped')).toThrow(/cannot be skipped/)
    t.svc.decide(p.id, 'concept', 'approved')
    expect(t.svc.get(p.id).status).toBe('planning')
    expect(t.svc.gateOpen(p.id, 'concept')).toBe(true)
    expect(t.svc.gateOpen(p.id, 'plan')).toBe(false)
    t.svc.decide(p.id, 'generation', 'skipped')
    expect(t.svc.gates(p.id).generation).toBe('skipped')
    const d = t.svc.duplicate(p.id)
    expect(d.name).toBe('Hockey Hype (copy)')
    expect(d.collectionId).not.toBe(p.collectionId)
    t.svc.trash(p.id)
    expect(t.svc.list().map((x) => x.id)).toEqual([d.id])
    expect(t.svc.list({ trash: true }).map((x) => x.id)).toEqual([p.id])
    t.svc.restore(p.id)
    expect(() => t.svc.purge(p.id)).toThrow(/Trash first/)
  })

  it('a stale autosave from the editor does not erase what a background job wrote into a shot', () => {
    const t = setup()
    const p = t.svc.create({ name: 'Merge' })
    const shot = { id: 'sh', description: 'd', camera: '', movement: '', lighting: '', environment: '', characters: [], sec: 2, prompt: 'p', negativePrompt: '', referenceIds: [], mediaIds: [] as number[], status: 'none' as const }
    const board = { scenes: [{ id: 'sc', name: 'S', description: '', location: '', narration: '', dialogue: '', sfx: '', music: '', thumbId: null, approved: false, shots: [shot] }], updatedAt: null }
    t.svc.save(p.id, { storyboard: board })
    // The job finishes: the shot gets its media.
    t.svc.save(p.id, { storyboard: { ...board, scenes: [{ ...board.scenes[0], shots: [{ ...shot, mediaIds: [42], status: 'ready' as const }] }] } }, { fromJob: true })
    // The editor autosaves its older copy with an edited description.
    t.svc.save(p.id, { storyboard: { ...board, scenes: [{ ...board.scenes[0], shots: [{ ...shot, description: 'edited' }] }] } })
    expect(t.svc.get(p.id).storyboard.scenes[0].shots[0]).toMatchObject({ description: 'edited', mediaIds: [42], status: 'ready' })
  })

  it('the Creative Director drafts from JSON, uses remembered preferences, and keeps the user’s continuity', async () => {
    const t = setup()
    const p = t.svc.create({ name: 'Untitled production', idea: 'A short film about a lighthouse keeper' })
    t.setReply('Sure! {"title":"The Last Light","logline":"A keeper tends a light no ship needs.","audience":"film fans","tone":"melancholic","format":"3 scenes","targetSec":45,"notes":"Quiet."}')
    const d = await t.svc.develop(p.id, 'A short film about a lighthouse keeper')
    expect(d.name).toBe('The Last Light')
    expect(d.concept.targetSec).toBe(45)
    expect(t.prompts[0]).toMatch(/warm film grain/)
    t.setReply('{"title":"x","blocks":[{"type":"heading","text":"EXT. CLIFF — DUSK"},{"type":"dialogue","character":"Keeper","text":"Still here.","sec":2},{"type":"bogus","text":"dropped"}]}')
    const s = await t.svc.writeScript(p.id)
    expect(s.script.blocks.map((b) => b.type)).toEqual(['heading', 'dialogue'])
    t.svc.save(p.id, { continuity: { items: [{ id: 'k', kind: 'character', name: 'Keeper', description: 'my version', referenceIds: [7], consent: 'fictional' }], style: { visual: 'mine', palette: '', lighting: '', camera: '', grade: '' } } })
    t.setReply('{"style":{"visual":"theirs","palette":"teal and amber"},"items":[{"kind":"character","name":"Keeper","description":"old man"},{"kind":"environment","name":"Lighthouse","description":"white tower"}],"scenes":[{"name":"Dusk","description":"","shots":[{"description":"wide","characters":["Keeper"],"sec":5,"prompt":"a lighthouse at dusk"}]}]}')
    const b = await t.svc.buildStoryboard(p.id)
    expect(b.storyboard.scenes[0].shots[0]).toMatchObject({ sec: 5, prompt: 'a lighthouse at dusk', characters: ['k'], referenceIds: [7] })
    expect(b.continuity.items.find((i) => i.name === 'Keeper')).toMatchObject({ description: 'my version', referenceIds: [7] })
    expect(b.continuity.style).toMatchObject({ visual: 'mine', palette: 'teal and amber' })
    t.setReply('not json at all')
    await expect(t.svc.writeScript(p.id)).rejects.toThrow(/did not return/)
  })
})

describe.skipIf(!real)('generation and rendering (real files, native renderer)', () => {
  // A real 2-second MP4, made with the native renderer from a still (used as the mock provider's output).
  const base = mkdtempSync(join(tmpdir(), 'jarvis-studio-src-'))
  const still = join(base, 'still.png')
  const clip = join(base, 'clip.mp4')
  const voice = join(base, 'voice.aiff')
  function makeClip() {
    if (existsSync(clip)) return readFileSync(clip)
    writeFileSync(still, png(320, 180, [30, 120, 220]))
    execFileSync(join(__dirname, '../../resources/bin/jarvis-native'), ['video-render', JSON.stringify({ out: clip, width: 640, height: 360, fps: 24, durationMs: 2000, video: [{ id: 'a', path: still, kind: 'image', start: 0, in: 0, out: 2000, speed: 1, z: 0, x: 0, y: 0, scale: 1, rotation: 0, crop: { l: 0, t: 0, r: 0, b: 0 }, opacity: 1, brightness: 0, contrast: 1, saturation: 1, fadeIn: 0, fadeOut: 0, transition: null, keyframes: [] }], text: [], audio: [] })])
    return readFileSync(clip)
  }

  it('guards spending and consent, resumes after a restart without paying twice, validates and archives', async () => {
    const { p: prov, calls } = mockProvider(makeClip, [{ status: 'running', progress: 0.3 }, { status: 'running', progress: 0.6 }])
    const t = setup([prov], { monthlyUsd: 3 })
    const p = t.svc.create({ name: 'Reel', category: 'youtube' })
    const q = { projectId: p.id, kind: 'video' as const, provider: 'mock', model: 'm1', prompt: 'a fox running through snow', seconds: 4 }
    expect(() => t.svc.queueGeneration(q)).toThrow(/needs your confirmation.*\$2\.00/)
    expect(() => t.svc.queueGeneration({ ...q, aspect: '1:1', confirm: true })).toThrow(/cannot make 1:1/)
    expect(() => t.svc.queueGeneration({ ...q, prompt: 'make a video of my friend dancing', confirm: true })).toThrow(/consent/)
    expect(() => t.svc.queueGeneration({ ...q, prompt: 'a deepfake of a politician', confirm: true })).toThrow(/non-consensual/)
    const job = t.svc.queueGeneration({ ...q, confirm: true })
    expect(job).toMatchObject({ status: 'queued', estimateUsd: 2 })
    expect(t.engine[0].payload).toEqual({ studioJobId: job.id })
    // First attempt: interrupted after submitting (app quit). The provider id is already saved.
    const ac = new AbortController()
    const first = t.svc.run(job.id, ac.signal)
    await new Promise((r) => setTimeout(r, 2))
    ac.abort()
    await first.catch(() => undefined)
    expect(t.svc.job(job.id)).toMatchObject({ providerJobId: 'task-1', status: 'running' })
    // Second attempt (after restart): resumes polling, never submits again.
    const res = await t.svc.run(job.id, new AbortController().signal)
    expect(calls.submit).toBe(1)
    expect(res.verified).toBe(true)
    const done = t.svc.job(job.id)
    expect(done.status).toBe('succeeded')
    expect(done.request.actualUsd).toBe(0.99)
    const item = t.archive.get(done.outputIds[0])!
    expect(item).toMatchObject({ kind: 'video', status: 'ready', source: 'generated', width: 640, height: 360 })
    expect(item.provenance).toMatchObject({ generated: true, provider: 'Mock Video', model: 'm1', prompt: 'a fox running through snow', project: { id: p.id, name: 'Reel' } })
    expect(item.collections).toContain(t.svc.get(p.id).collectionId)
    expect(t.svc.assets(p.id).map((a) => a.role)).toEqual(['generated'])
    // Budget: $0.99 spent of $3, another $2 job would pass, a third would not.
    expect(t.svc.monthSpend()).toBe(0.99)
    t.svc.queueGeneration({ ...q, confirm: true })
    expect(() => t.svc.queueGeneration({ ...q, confirm: true })).toThrow(/monthly studio budget/)
  }, 60_000)

  it('handles provider failures and rejects outputs that are not what was asked for', async () => {
    const bad = mockProvider(() => Buffer.from('not a video at all'), [])
    const fail = mockProvider(makeClip, [{ status: 'failed', error: 'Content moderation' }])
    fail.p.id = 'fail'
    const t = setup([bad.p, fail.p])
    const p = t.svc.create({ name: 'X' })
    t.svc.save(p.id, { storyboard: { scenes: [{ id: 'sc', name: 'S', description: '', location: '', narration: '', dialogue: '', sfx: '', music: '', thumbId: null, approved: true, shots: [{ id: 'sh', description: '', camera: '', movement: '', lighting: '', environment: '', characters: [], sec: 2, prompt: 'p', negativePrompt: '', referenceIds: [], mediaIds: [], status: 'none' }] }], updatedAt: null } })
    const j1 = t.svc.queueGeneration({ projectId: p.id, kind: 'video', provider: 'fail', model: 'm1', prompt: 'a cat', seconds: 2, shotId: 'sh', sceneId: 'sc', confirm: true })
    await expect(t.svc.run(j1.id, new AbortController().signal)).rejects.toMatchObject({ message: expect.stringMatching(/Content moderation/), permanent: true })
    expect(t.svc.job(j1.id).status).toBe('failed')
    // The engine must not retry it: a re-run refuses instead of submitting (and paying) again.
    await expect(t.svc.run(j1.id, new AbortController().signal)).rejects.toMatchObject({ permanent: true })
    expect(fail.calls.submit).toBe(1)
    expect(t.svc.get(p.id).storyboard.scenes[0].shots[0].status).toBe('failed')
    const j2 = t.svc.queueGeneration({ projectId: p.id, kind: 'video', provider: 'mock', model: 'm1', prompt: 'a cat', seconds: 2, confirm: true })
    await expect(t.svc.run(j2.id, new AbortController().signal)).rejects.toThrow(/did not pass validation/)
    // Cancel: marks it cancelled and asks the provider to cancel.
    const j3 = t.svc.queueGeneration({ projectId: p.id, kind: 'video', provider: 'mock', model: 'm1', prompt: 'a dog', seconds: 2, confirm: true })
    t.svc.cancelJob(j3.id)
    expect((await t.svc.run(j3.id, new AbortController().signal)).result).toMatch(/Cancelled/)
  }, 60_000)

  it('renders a real MP4 from the timeline (video, still, text, voice), validates it and files it in the Archive', async () => {
    makeClip()
    execFileSync('/usr/bin/say', ['-o', voice, '--', 'Previously, on JARVIS.'], { timeout: 20000 })
    const t = setup()
    const p = t.svc.create({ name: 'Render Test', aspect: '16:9', resolution: '720p' })
    const { ids } = await t.svc.importFiles(p.id, [clip, still, voice], 'footage')
    await t.archive.idle()
    expect(ids).toHaveLength(3)
    const [v, s, a] = ids
    const tl = emptyTimeline()
    tl.clips.push(
      newClip({ trackId: 'v1', mediaId: v, start: 0, out: 2000, label: 'clip', source: 'video', transition: null }),
      newClip({ trackId: 'v1', mediaId: s, start: 2000, out: 1500, label: 'still', source: 'image', transition: { type: 'crossfade', ms: 500 } }),
      newClip({ trackId: 't1', mediaId: null, start: 200, out: 2000, label: 'Title', text: { body: 'Render Test', size: 72, color: '#ffffff', weight: 'bold', align: 'center', box: false, subtitle: false } }),
      newClip({ trackId: 'a1', mediaId: a, start: 300, out: 1500, label: 'voice', source: 'audio', fadeOut: 300 })
    )
    t.svc.save(p.id, { timeline: tl })
    expect(t.svc.check(p.id)).toMatchObject({ issues: [], durationMs: 3500 })
    expect(() => t.svc.queueRender(p.id, { quality: 'final' })).toThrow(/needs your approval/)
    const job = t.svc.queueRender(p.id, { quality: 'preview' })
    const r = await t.svc.run(job.id, new AbortController().signal)
    expect(r.result).toMatch(/Rendered 1280×720/)
    const out = t.archive.get(t.svc.job(job.id).outputIds[0])!
    expect(out).toMatchObject({ kind: 'video', width: 1280, height: 720, hasAudio: true, status: 'ready' })
    expect(out.durationMs).toBeGreaterThan(3400)
    expect(out.provenance).toMatchObject({ provider: 'JARVIS renderer (AVFoundation)', role: 'export', project: { name: 'Render Test' } })
    expect(t.svc.assets(p.id).find((x) => x.id === out.id)?.role).toBe('preview')
    expect(t.svc.list()[0].durationMs).toBe(3500)
    // Final render after approval; status completes.
    t.svc.decide(p.id, 'final-render', 'approved')
    const fj = t.svc.queueRender(p.id, { quality: 'final' })
    await t.svc.run(fj.id, new AbortController().signal)
    expect(t.svc.get(p.id).status).toBe('complete')
    // A missing media item stops the next render with a clear reason.
    t.archive.trash([s])
    expect(t.svc.check(p.id).issues.map((i) => i.message).join(' ')).toMatch(/missing from the Archive/)
    mkdirSync(join(t.dir, 'x'), { recursive: true })
  }, 120_000)

  it('makes a real voiceover with a free macOS voice, validates it and places it on the timeline', async () => {
    const t = setup([macVoice()])
    const p = t.svc.create({ name: 'VO' })
    // Local and free: no cost confirmation needed.
    const j = t.svc.queueGeneration({ projectId: p.id, kind: 'voice', provider: 'mac-voice', model: 'say', prompt: 'Then, south, to Big Sur.', voice: 'Daniel', placeAt: 2500 })
    expect(j.estimateUsd).toBe(0)
    await t.svc.run(j.id, new AbortController().signal)
    const done = t.svc.job(j.id)
    expect(done.status).toBe('succeeded')
    const it = t.archive.get(done.outputIds[0])!
    expect(it).toMatchObject({ kind: 'audio', ext: 'm4a', status: 'ready', provenance: { generated: false, provider: 'macOS voices (on this Mac)', prompt: 'Then, south, to Big Sur.' } })
    expect(it.durationMs).toBeGreaterThan(800)
    const clip = t.svc.get(p.id).timeline.clips[0]
    expect(clip).toMatchObject({ trackId: 'a1', start: 2500, mediaId: it.id, source: 'audio' })
  }, 60_000)

  it('the Brain cannot generate before the storyboard is approved', async () => {
    const t = setup([mockProvider(makeClip).p])
    const p = t.svc.create({ name: 'Y' })
    const ctx = { studio: t.svc, emit: () => undefined } as never
    const gen = studioTools.find((x) => x.name === 'studio_generate')!
    expect(String(await gen.run({ id: p.id, kind: 'video', provider: 'mock', model: 'm1', prompt: 'x' }, ctx))).toMatch(/storyboard has not been approved/)
    const draft = studioTools.find((x) => x.name === 'studio_draft')!
    expect(String(await draft.run({ id: p.id, what: 'script' }, ctx))).toMatch(/concept has not been approved/)
  })
})

describe('Brain routing', () => {
  it('sends video production requests to the studio tools', async () => {
    const { routeGroups } = await import('../../src/main/llm/toolRouter')
    for (const q of ['make a 30 second video about my hockey team', 'help me make a TikTok for my bakery', 'render the final cut', 'write a storyboard for my short film', 'add a voiceover to the trailer']) expect(routeGroups(q, 'standby').has('studio'), q).toBe(true)
    expect(routeGroups('what is the weather today', 'standby').has('studio')).toBe(false)
  })
})

describe('rate limits', () => {
  it('stop floods of generation requests', async () => {
    const { RATE } = await import('../../src/main/studio/service')
    const t = setup([mockProvider(() => Buffer.alloc(0)).p], { monthlyUsd: 1000 })
    const p = t.svc.create({ name: 'Flood' })
    const q = { projectId: p.id, kind: 'video' as const, provider: 'mock', model: 'm1', prompt: 'waves at dawn', seconds: 2, confirm: true }
    for (let i = 0; i < RATE.perMinute; i++) t.svc.queueGeneration(q)
    expect(() => t.svc.queueGeneration(q)).toThrow(/at most 6 generations a minute/)
  })
})
