// Repository analysis off the main thread: parsing thousands of files must never freeze JARVIS.
// Receives { id, root, prev } and replies { id, result } or { id, error }. Reads files only.
import { parentPort } from 'node:worker_threads'
import { analyzeRepo, type FileRecord } from './analyzer'

parentPort?.on('message', (m: { id: number; root: string; prev: FileRecord[] }) => {
  try {
    parentPort!.postMessage({ id: m.id, result: analyzeRepo(m.root, m.prev) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) })
  }
})
