// Table arithmetic off the main thread. Receives { id, job }, replies { id, result } or { id, error }. No files, no network.
import { parentPort } from 'node:worker_threads'
import { crunch, type CrunchJob } from './crunch'

parentPort?.on('message', (m: { id: number; job: CrunchJob }) => {
  try {
    parentPort!.postMessage({ id: m.id, result: crunch(m.job) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) })
  }
})
