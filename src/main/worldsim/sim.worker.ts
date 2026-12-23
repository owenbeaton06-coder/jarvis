// World Simulator runs off the main thread (Monte Carlo over ~200 economies must never freeze JARVIS).
import { parentPort } from 'node:worker_threads'
import { simulate, type Dataset, type ScenarioSpec } from '@shared/worldsim'

parentPort?.on('message', (m: { id: number; ds: Dataset; spec: ScenarioSpec; seed: number }) => {
  try {
    parentPort!.postMessage({ id: m.id, result: simulate(m.ds, m.spec, m.seed) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) })
  }
})
