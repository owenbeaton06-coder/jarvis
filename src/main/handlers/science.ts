// Science: candidates, papers and data. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import { ScienceService } from '../science/service'
import type { JarvisApp } from '../app'

export function scienceHandlers(jarvis: JarvisApp) {
  const S = jarvis.science
  const id = (v: unknown) => z.number().int().positive().parse(v)
  return {
    'science.overview': () => ({ ...S.overview(), current: S.current_(), calibration: S.calibration() }),
    'science.settings': () => S.settings(),
    'science.setSettings': (p: Parameters<ScienceService['setSettings']>[0]) => S.setSettings(p ?? {}),
    'science.runNow': async () => ({ ran: await S.tick(5) }),
    'science.candidates': (f?: Parameters<ScienceService['candidates']>[0]) => S.candidates(f ?? {}),
    'science.candidate': (cid: number) => S.candidate(id(cid)),
    'science.report': (cid: number, ai?: boolean) => S.report(id(cid), !!ai),
    'science.run': (rid: number) => S.run(id(rid)),
    'science.runs': (limit?: number) => S.runs(Math.min(500, limit ?? 100)),
    'science.datasets': (tic: number) => S.datasets(id(tic)),
    'science.search': (q?: Parameters<ScienceService['searchLibrary']>[0]) => S.searchLibrary(q ?? {}),
    'science.document': (did: number) => S.document(id(did)),
    'science.tasks': (status?: 'queued' | 'running' | 'done' | 'failed' | 'skipped') => S.tasks(status),
    'science.retryTask': (tid: number) => S.retryTask(id(tid)),
    'science.events': (limit?: number) => S.events(Math.min(500, limit ?? 100)),
    'science.investigate': (tic: number) => S.investigateTic(id(tic)),
    'science.reset': () => S.reset()
  }
}
