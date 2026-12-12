// Video watching: caption parsing, frame selection, the full pipeline on a real video (rendered here with
// the native helper: three slides and spoken narration) with the real native frames/OCR/audio, and the
// downloader's checksum gate. Model calls (speech-to-text, vision, summary) are stand-ins.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { NativeBridge } from '../../src/main/integrations/native'
import { NeedsDownloader, VideoService } from '../../src/main/video/service'
import { YtDlp } from '../../src/main/video/ytdlp'
import { parseVtt, pickFrameTimes, subjectOf } from '@shared/video'

const BIN = join(__dirname, '../../resources/bin/jarvis-native')
const dir = mkdtempSync(join(tmpdir(), 'jarvis-video-'))
const VIDEO = join(dir, 'guide.mp4')

beforeAll(() => {
  execFileSync('say', ['-o', join(dir, 'narr.m4a'), '--file-format=m4af', 'Welcome to the solar panel installation guide. First, mount the rails on the roof. Second, attach the panels with the clamps. Finally, connect the inverter and test the output.'])
  const plan = { out: VIDEO, width: 1280, height: 720, fps: 24, durationMs: 11000, text: [{ start: 0, end: 3700, body: 'STEP 1: MOUNT THE RAILS', size: 72 }, { start: 3700, end: 7400, body: 'STEP 2: ATTACH PANELS', size: 72 }, { start: 7400, end: 11000, body: 'STEP 3: CONNECT INVERTER', size: 72 }], audio: [{ path: join(dir, 'narr.m4a'), start: 0, in: 0, out: 11000 }] }
  execFileSync(BIN, ['video-render', JSON.stringify(plan)], { timeout: 120000 })
}, 180000)

describe('captions and frame selection', () => {
  it('reads YouTube rolling captions once, in order, with times', () => {
    const vtt = `WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nhello and welcome\n\n00:00:02.000 --> 00:00:04.000\nhello and welcome\nto the <00:00:02.500><c>solar</c> guide\n\n00:00:04.000 --> 00:00:06.000\nto the solar guide\nfirst mount the rails\n`
    expect(parseVtt(vtt)).toEqual([
      { start: 0, end: 2, text: 'hello and welcome' },
      { start: 2, end: 4, text: 'to the solar guide' },
      { start: 4, end: 6, text: 'first mount the rails' }
    ])
  })

  it('spreads frames evenly, adds the strongest scene changes and chapter starts, never too close', () => {
    const scenes = Array.from({ length: 300 }, (_, i) => ({ t: i * 2, diff: i === 50 || i === 200 ? 0.6 : 0.01 }))
    const t = pickFrameTimes({ duration: 600, scenes, chapters: [0, 305], max: 16 })
    expect(t.length).toBeLessThanOrEqual(16)
    expect(t).toEqual([...t].sort((a, b) => a - b))
    expect(t.some((x) => Math.abs(x - 100.5) < 1)).toBe(true) // scene change at 100 s
    expect(t.some((x) => Math.abs(x - 306) < 1)).toBe(true) // chapter start
    for (let i = 1; i < t.length; i++) expect(t[i] - t[i - 1]).toBeGreaterThanOrEqual(2)
  })
})

describe('watching a video file', () => {
  function rig() {
    const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-vdb-')), 'db.sqlite'))
    const notes: { id: number; title: string; body: string }[] = []
    const memories: string[] = []
    const prompts: string[] = []
    let sttCalls = 0
    const svc = new VideoService({
      db: repos.db.$raw,
      dir: join(dir, 'store'),
      yt: new YtDlp(join(dir, 'no-bin')),
      native: new NativeBridge(BIN),
      transcriber: () => ({
        transcribe: async (pcm) => {
          sttCalls++
          expect(pcm.length).toBeGreaterThan(16000 * 10) // ~11 s of 16 kHz audio
          return 'Welcome to the solar panel installation guide. First, mount the rails on the roof. Second, attach the panels with the clamps. Finally, connect the inverter.'
        }
      }),
      vision: () => ({ analyze: async (frames) => ({ answer: frames.map((f) => `${f.label.replace('frame at ', '')} — A title card with white text on black.`).join('\n') }) }),
      complete: async (p) => {
        prompts.push(p.prompt)
        if (p.prompt.includes('Question:') && p.prompt.includes('Relevant evidence')) return 'At 0:05 it says to attach the panels with the clamps.'
        return JSON.stringify({ summary: 'A short guide to installing solar panels in three steps: rails, panels, inverter.', keyPoints: [{ t: '0:01', text: 'Mount the rails' }, { t: '0:05', text: 'Attach the panels with clamps' }, { t: '0:09', text: 'Connect the inverter' }], topics: ['solar', 'installation'], answer: p.prompt.includes('Question:') ? 'Three steps [0:01] [0:05] [0:09].' : null })
      },
      aiReady: () => true,
      saveNote: (title, body) => (notes.push({ id: notes.length + 1, title, body }), notes.length),
      updateNote: (id, title, body) => Object.assign(notes[id - 1], { title, body }),
      remember: async (t) => void memories.push(t),
      context: async () => ({ profile: ['objective: install solar at the cottage'], goals: ['Cottage solar project'], memories: ['The cottage roof faces south'] }),
      progress: () => undefined,
      log: () => undefined
    })
    return { svc, notes, memories, prompts, stt: () => sttCalls }
  }

  it('transcribes, reads on-screen text, describes frames, summarises, and keeps it in Notes and memory', async () => {
    const r = rig()
    const out = await r.svc.watch(VIDEO, { question: 'How many steps are there?' })
    const v = out.video
    expect(v).toMatchObject({ status: 'ready', transcriptSource: 'speech-to-text', title: 'guide.mp4' })
    expect(v.durationSec).toBeCloseTo(11, 0)
    expect(v.transcript[0].text).toMatch(/mount the rails/)
    expect(r.stt()).toBe(1)
    const ocr = v.frames.map((f) => f.ocr).join(' | ')
    expect(ocr).toMatch(/STEP 1: MOUNT THE RAILS/)
    expect(ocr).toMatch(/STEP 3: CONNECT INVERTER/)
    expect(v.frames.every((f) => f.description === 'A title card with white text on black.')).toBe(true)
    expect(v.keyPoints.map((k) => k.t)).toEqual([1, 5, 9])
    expect(out.answer).toMatch(/Three steps/)
    // The evidence sent for understanding interleaves what was said and shown (and is marked untrusted).
    expect(r.prompts[0]).toMatch(/SAID: Welcome to the solar panel/)
    expect(r.prompts[0]).toMatch(/ON-SCREEN TEXT: STEP 2: ATTACH PANELS/)
    expect(r.notes[0].title).toBe('Video: guide.mp4')
    expect(r.notes[0].body).toMatch(/## Summary[\s\S]*## Key points[\s\S]*\[0:05\] Attach the panels[\s\S]*## Transcript/)
    expect(r.memories[0]).toMatch(/Watched the video “guide.mp4”.*Notes → “Video: guide.mp4”/)
    // Asking again reuses what was watched (no new transcription).
    const again = await r.svc.watch(VIDEO, { question: 'What do you attach with clamps?' })
    expect(again.reused).toBe(true)
    expect(again.answer).toMatch(/0:05/)
    expect(r.stt()).toBe(1)
    expect(r.svc.find('guide')!.id).toBe(v.id)
    expect(r.svc.find('the last video')!.id).toBe(v.id)
  }, 120000)

  it('adapts to a vision model that takes fewer images per request', async () => {
    const r = rig()
    const calls: number[] = []
    ;(r.svc as unknown as { d: { vision: () => unknown } }).d.vision = () => ({
      analyze: async (frames: { label: string }[]) => {
        calls.push(frames.length)
        if (frames.length > 2) throw new Error('Provider error 400: Too many images provided.  This model supports up to 2 images')
        return { answer: frames.map((f) => `${f.label.replace('frame at ', '')} — A slide.`).join('\n') }
      }
    })
    const v = (await r.svc.watch(VIDEO, { refresh: true })).video
    expect(calls[0]).toBe(3)
    expect(calls.slice(1).every((n) => n <= 2)).toBe(true)
    expect(v.frames.every((f) => f.description === 'A slide.')).toBe(true)
    expect(v.gaps.some((g) => /could not be described/.test(g))).toBe(false)
  }, 120000)

  it('long videos: the summary is built from the whole video, not just the start', async () => {
    const r = rig()
    const finals: string[] = []
    ;(r.svc as unknown as { d: { complete: (p: { prompt: string }) => Promise<string> } }).d.complete = async (p) => {
      if (p.prompt.includes('Return {"summary"')) {
        finals.push(p.prompt)
        return JSON.stringify({ summary: 'ok', keyPoints: [], topics: [] })
      }
      // Notes/condense steps echo the times they were given (one line each).
      const times = [...p.prompt.matchAll(/\[(\d+:\d{2}(?::\d{2})?)\]/g)].map((m) => m[1])
      return [...new Set(times)].filter((_, k) => k % 8 === 0).map((t) => `- [${t}] point at ${t} with some detail about what happened`).join('\n')
    }
    const transcript = Array.from({ length: 1700 }, (_, k) => ({ start: k * 5, end: k * 5 + 5, text: `Sentence number ${k} about the topic being discussed at length in this long interview.` }))
    const understand = (r.svc as unknown as { understand: (i: object) => Promise<{ summary: string }> }).understand.bind(r.svc)
    await understand({ title: 'Long talk', channel: null, description: '', chapters: [], transcript, frames: [], step: () => undefined })
    expect(finals).toHaveLength(1)
    const last = [...finals[0].matchAll(/\[(\d+):(\d{2}):(\d{2})\]/g)].map((m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]))
    expect(Math.max(...last)).toBeGreaterThan(7500) // reaches the end (~2 h 21 m), not cut at the start
  }, 120000)

  it('key points span the whole video even when the model only picks early moments', async () => {
    const r = rig()
    ;(r.svc as unknown as { d: { complete: (p: { prompt: string }) => Promise<string> } }).d.complete = async (p) => {
      if (p.prompt.includes('Return {"summary"')) return JSON.stringify({ summary: 'ok', keyPoints: [{ t: '0:30', text: 'Opening' }, { t: '5:00', text: 'Early point' }], topics: [] })
      const times = [...p.prompt.matchAll(/\[(\d+:\d{2}(?::\d{2})?)\]/g)].map((m) => m[1])
      return [...new Set(times)].filter((_, k) => k % 10 === 0).map((t) => `- [${t}] ** Something specific happened at ${t}`).join('\n')
    }
    const transcript = Array.from({ length: 1700 }, (_, k) => ({ start: k * 5, end: k * 5 + 5, text: `Sentence number ${k} about the topic being discussed.` }))
    const understand = (r.svc as unknown as { understand: (i: object) => Promise<{ keyPoints: { t: number }[] }> }).understand.bind(r.svc)
    const out = await understand({ title: 'Long talk', channel: null, description: '', chapters: [], transcript, frames: [], step: () => undefined })
    const t = out.keyPoints.map((k) => k.t)
    expect(t[0]).toBe(30)
    const end = 1699 * 5
    for (let k = 0; k < 8; k++) expect(t.some((x) => x >= (k * end) / 8 && x < ((k + 1) * end) / 8)).toBe(true) // every eighth has one
    expect(t).toEqual([...t].sort((a, b) => a - b))
    expect(out.keyPoints.every((k) => !/\*\*/.test((k as { text: string }).text))).toBe(true) // markdown stripped
  }, 120000)

  it('library: cards with a real thumbnail and subject; detail with frame thumbnails; personal "apply it" items', async () => {
    const r = rig()
    const { video } = await r.svc.watch(VIDEO, { refresh: true })
    const cards = await r.svc.cards()
    const c = cards.find((x) => x.id === video.id)!
    expect(c.thumb).toMatch(/^data:image\/jpeg;base64,/)
    expect(c.subject).toBeTruthy()
    expect(c).not.toHaveProperty('transcript')
    const d = (await r.svc.detail(video.id))!
    expect(d.frameThumbs.length).toBe(video.frames.length)
    expect(d.frameThumbs.every((f) => f.src?.startsWith('data:image/jpeg'))).toBe(true)
    expect(d.applications).toBeNull()
    let seen = ''
    ;(r.svc as unknown as { d: { complete: (p: { prompt: string }) => Promise<string> } }).d.complete = async (p) => {
      seen = p.prompt
      return JSON.stringify({ items: [{ action: 'Plan the cottage rail layout', why: 'Step 1 of the video; your solar project', goal: 'Cottage solar project', effort: '1 hour', firstStep: 'Measure the south roof' }, { action: 'Buy clamps', why: 'Step 2', goal: 'A goal you do not have', effort: null, firstStep: null }] })
    }
    const apps = await r.svc.applications(video.id)
    expect(seen).toMatch(/objective: install solar at the cottage/)
    expect(seen).toMatch(/Active goals: Cottage solar project/)
    expect(apps.items[0]).toMatchObject({ goal: 'Cottage solar project', firstStep: 'Measure the south roof' })
    expect(apps.items[1].goal).toBeNull() // never invents a goal the user does not have
    expect(apps.origin).toBe('ai')
    expect(apps.basedOn.join(' ')).toMatch(/1 active goal/)
    // Saved: opening it again does not regenerate.
    seen = ''
    expect((await r.svc.applications(video.id)).items).toHaveLength(2)
    expect(seen).toBe('')
    expect((await r.svc.detail(video.id))!.applications!.items).toHaveLength(2)
    expect(subjectOf(['podcast booking strategies', 'looks-maxing and surgery'], 'I Tried to Have a Serious Conversation')).toBe('Business')
    expect(subjectOf([], 'Untitled')).toBe('Other')
  }, 120000)

  it('online videos wait for the downloader the user approves; a missing file is reported', async () => {
    const r = rig()
    await expect(r.svc.watch('https://www.youtube.com/watch?v=jNQXAC9IVRw')).rejects.toBeInstanceOf(NeedsDownloader)
    await expect(r.svc.watch('/nope/missing.mp4')).rejects.toThrow(/No video at/)
  })
})

describe('the downloader is installed only if it matches the published checksum', () => {
  const fake = (body: string, sum: string) =>
    (async (url: string) => new Response(String(url).endsWith('SHA2-256SUMS') ? `${sum}  yt-dlp_macos\nabc  yt-dlp.exe\n` : body)) as unknown as typeof fetch
  it('refuses a mismatch and installs a match', async () => {
    const binDir = mkdtempSync(join(tmpdir(), 'jarvis-ytbin-'))
    const script = '#!/bin/sh\necho 2026.12.01\n'
    const bad = new YtDlp(binDir, fake(script, 'f'.repeat(64)))
    await expect(bad.install()).rejects.toThrow(/did not match its published checksum/)
    expect(existsSync(join(binDir, 'yt-dlp'))).toBe(false)
    const good = new YtDlp(binDir, fake(script, createHash('sha256').update(script).digest('hex')))
    expect(await good.install()).toMatchObject({ version: '2026.12.01' })
    expect(good.installed()).toBe(true)
  })
})
