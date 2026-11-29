import type { Rpc, RpcMethod } from '@shared/api'

export function call<M extends RpcMethod>(method: M, ...args: Parameters<Rpc[M]>): Promise<Awaited<ReturnType<Rpc[M]>>> {
  return window.jarvis.call(method, ...args)
}

/** Strip Electron's "Error invoking remote method 'rpc': Error: " prefix. */
export function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}
