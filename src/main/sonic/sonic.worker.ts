// SONIC INTELLIGENCE worker: runs one heavy operation (analysis, render, laboratory experiment) off the
// main process. One worker per job; cancelling a job terminates its worker. It gets no credentials and no
// database — only the bytes and parameters it is sent.
import { parentPort } from 'node:worker_threads'
import { runOp, type OpName } from './ops'

parentPort!.on('message', (m: { op: OpName; payload: unknown }) => {
  try {
    let last = 0
    const result = runOp(
      m.op,
      m.payload,
      (p, step) => {
        const now = Date.now()
        if (now - last > 150 || p >= 1) {
          last = now
          parentPort!.postMessage({ progress: p, step })
        }
      },
      () => false
    )
    parentPort!.postMessage({ result })
  } catch (e) {
    parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) })
  }
})
