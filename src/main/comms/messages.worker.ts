// Messages database reads off the main process. macOS can hold a file access to another app's data
// (~/Library/Messages) while it shows a permission prompt; doing that here means JARVIS itself never
// freezes. One worker per request; the main process enforces a time limit.
import { parentPort, workerData } from 'node:worker_threads'
import { MessagesStore } from './imessage'

const { path, op, args } = workerData as { path: string | undefined; op: string; args: unknown[] }
try {
  const s = new MessagesStore(path)
  const fn = (s as unknown as Record<string, (...a: unknown[]) => unknown>)[op]
  if (!['access', 'conversations', 'messages', 'incomingAfter', 'maxRowid'].includes(op) || typeof fn !== 'function') throw new Error('Unknown Messages operation.')
  parentPort!.postMessage({ result: fn.apply(s, args) })
} catch (e) {
  parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) })
}
