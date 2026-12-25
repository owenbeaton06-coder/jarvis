// Requests from the user's other signed-in devices (through the JARVIS server). This Mac decides: its own
// "Your other devices" setting, the short list in shared/mobile.ts, and the tool's normal permission.
import { macRequestSchema, macRpcSchema, readableFromAnotherDevice, remoteTool, type MacAccess } from '@shared/mobile'
import { RPC_METHODS } from '@shared/api'
import type { ToolRegistry } from '../tools/registry'

export class RemoteRequests {
  private seen = new Set<string>()
  constructor(private d: { access: () => MacAccess; registry: () => ToolRegistry; locked: () => boolean; now?: () => number; rpc?: (method: string, args: unknown[]) => Promise<unknown> }) {}

  /** Another device reads one of this Mac's screens (never anything that changes something). */
  async handleRpc(msg: unknown): Promise<{ type: 'mac-rpc-result'; id: string; ok: boolean; data?: unknown; error?: string } | null> {
    const p = macRpcSchema.safeParse(msg)
    if (!p.success) return null
    const { id, method, args } = p.data
    const no = (error: string) => ({ type: 'mac-rpc-result' as const, id, ok: false, error })
    if (this.d.locked()) return no('JARVIS is signed out on the Mac.')
    if (this.d.access() === 'off') return no('This Mac does not share its screens with other devices.')
    if (!this.d.rpc || !readableFromAnotherDevice(method, args) || !(RPC_METHODS as readonly string[]).includes(method)) return no('This Mac does not share that.')
    try {
      const data = JSON.parse(JSON.stringify((await this.d.rpc(method, args)) ?? null))
      return JSON.stringify(data).length > 7_000_000 ? no('That screen has too much data to send.') : { type: 'mac-rpc-result', id, ok: true, data }
    } catch (e) {
      return no(e instanceof Error ? e.message.slice(0, 500) : 'It could not be read.')
    }
  }

  /** Handle one message; returns the answer to send back, or null when it isn't a request. */
  async handle(msg: unknown): Promise<{ type: 'mac-result'; id: string; ok: boolean; text: string } | null> {
    const p = macRequestSchema.safeParse(msg)
    if (!p.success) return null
    const { id, tool, input, expiresAt } = p.data
    const no = (text: string) => ({ type: 'mac-result' as const, id, ok: false, text })
    if (this.seen.has(id)) return null // never run the same request twice
    this.seen.add(id)
    if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value!)
    if (expiresAt < (this.d.now?.() ?? Date.now()) - 60_000) return no('The request arrived too late, so nothing was done.')
    if (this.d.locked()) return no('JARVIS is signed out on the Mac, so nothing was done.')
    const t = remoteTool(tool)
    const access = this.d.access()
    if (!t) return no('This Mac does not allow that from another device.')
    if (access === 'off' || (t.kind === 'action' && access !== 'actions')) return no('This Mac’s settings do not allow that from another device, so nothing was done.')
    const args = t.schema.safeParse(input)
    if (!args.success) return no('The request was not valid, so nothing was done.')
    const r = await this.d.registry().execute(tool, args.data, { conversationId: 0, remoteApproved: t.kind === 'action' })
    if (r.status !== 'ok') return no(r.status === 'denied' ? `Not done: ${r.content}` : r.content)
    return { type: 'mac-result', id, ok: true, text: r.content.slice(0, 60_000) || 'Done.' }
  }
}
