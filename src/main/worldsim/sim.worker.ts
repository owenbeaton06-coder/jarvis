// World Simulator runs off the main thread (Monte Carlo over ~200 economies must never freeze JARVIS).
import { parentPort } from 'node:worker_threads'
import { simulate, type Dataset, type ScenarioSpec } from '@shared/wsim/core'
import { simulateFuture, type FutureInput } from '@shared/wsim/futures'

let ds: Dataset | null = null
type Job = { id: number; ds: Dataset | null; seed: number } & ({ kind: 'simulate'; spec: ScenarioSpec } | { kind: 'future'; input: FutureInput; unPop: Record<string, Record<number, number>>; temp0: number | null })
parentPort?.on('message', (m: Job) => {
  try {
    if (m.ds) ds = m.ds
    if (!ds) throw new Error('No data set.')
    parentPort!.postMessage({ id: m.id, result: m.kind === 'future' ? simulateFuture(ds, m.unPop, m.temp0, m.input, 150, m.seed) : simulate(ds, m.spec, m.seed) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) })
  }
})
