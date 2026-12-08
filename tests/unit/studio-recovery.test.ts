// REPAIR (job engine recovery): a paid generation interrupted while it was being submitted must never be
// submitted again automatically — the provider may already have accepted and charged for it.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { ArchiveService } from '../../src/main/archive/service'
import { LocalStorage } from '../../src/main/archive/storage'
import { NativeBridge } from '../../src/main/integrations/native'
import { StudioService } from '../../src/main/studio/service'
import { CreativeDirector } from '../../src/main/studio/director'
import type { MediaProvider } from '../../src/main/studio/providers'
import { DEFAULT_ARCHIVE_SETTINGS } from '../../src/shared/archive'

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-studio-rec-'))
  const repos = createRepos(join(dir, 'a.db'))
  const native = new NativeBridge(join(dir, 'no-native')) // never invoked here
  const archive = new ArchiveService({ db: repos.db, storage: new LocalStorage(join(dir, 'archive')), native, settings: () => ({ ...DEFAULT_ARCHIVE_SETTINGS, analysis: { ...DEFAULT_ARCHIVE_SETTINGS.analysis, onDevice: false } }), emit: () => undefined, log: () => undefined })
  const calls = { submit: 0 }
  const p: MediaProvider = {
    id: 'mock',
    name: 'Mock Video',
    kind: 'video',
    local: false,
    docs: '',
    secret: 'mock',
    verified: 'test',
    models: [{ id: 'm1', label: 'Mock 1', capabilities: ['text-to-video'], durations: [2, 4], ratios: { '16:9': '1280:720' }, usdPerSecond: 0.5 }],
    configured: () => true,
    test: async () => 'ok',
    submit: async () => (calls.submit++, { id: `task-${calls.submit}`, estimateUsd: 1 }),
    poll: async () => ({ status: 'running', progress: 0.5 }),
    cancel: async () => undefined
  }
  const svc = new StudioService({
    db: repos.db,
    archive,
    director: new CreativeDirector({ complete: async () => '{}', preferences: async () => [] }),
    providers: () => [p],
    settings: () => ({ disabled: [], confirmAboveUsd: 0, monthlyUsd: 25 }),
    jobs: { create: () => ({ id: 'e1' }), cancel: () => undefined },
    native,
    dataDir: dir,
    emit: () => undefined,
    log: () => undefined,
    pollMs: 5
  })
  return { svc, calls }
}

describe('REPAIR studio recovery', () => {
  it('never resubmits a generation interrupted while it was being submitted', async () => {
    const t = rig()
    const proj = t.svc.create({ name: 'Crash' })
    const job = t.svc.queueGeneration({ projectId: proj.id, kind: 'video', provider: 'mock', model: 'm1', prompt: 'a fox', seconds: 2, confirm: true })
    // JARVIS died inside prov.submit(): status "submitting", no provider id saved.
    ;(t.svc as unknown as { setJob: (id: number, patch: { status: string }) => void }).setJob(job.id, { status: 'submitting' })
    await expect(t.svc.run(job.id, new AbortController().signal)).rejects.toMatchObject({ permanent: true, message: expect.stringMatching(/may or may not have been accepted/) })
    expect(t.calls.submit).toBe(0)
    expect(t.svc.job(job.id).status).toBe('failed')
  })

  it('a normally queued generation still submits exactly once', async () => {
    const t = rig()
    const proj = t.svc.create({ name: 'Ok' })
    const job = t.svc.queueGeneration({ projectId: proj.id, kind: 'video', provider: 'mock', model: 'm1', prompt: 'a fox', seconds: 2, confirm: true })
    const ac = new AbortController()
    const run = t.svc.run(job.id, ac.signal)
    await new Promise((r) => setTimeout(r, 20))
    ac.abort()
    await run.catch(() => undefined)
    expect(t.calls.submit).toBe(1)
    expect(t.svc.job(job.id).providerJobId).toBe('task-1')
  })
})
