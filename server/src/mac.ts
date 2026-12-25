// The Mac link: passes a request from a signed-in browser to that same user's Mac and waits for its
// answer. A Mac is reachable only over a socket that proved its device credential, and it decides for
// itself what to allow. If it cannot be reached the request fails; nothing is ever assumed to have run.
import { randomUUID } from 'node:crypto'
import { macAccessSchema, macResultSchema, macRpcResultSchema, readableFromAnotherDevice, remoteTool, type MacAccess, type MacStatus } from '../../src/shared/mobile'

interface Link {
  deviceId: string
  name: string
  access: MacAccess
  send(msg: unknown): void
  pending: Map<string, { done: (r: { ok: boolean; text: string; data?: unknown }) => void; fail: (e: Error) => void }>
}
export class MacLinkError extends Error {
  readonly statusCode = 409
}

export class MacLinks {
  private links = new Map<string, Link[]>()
  constructor(
    private changed: (userId: string) => void = () => undefined,
    private timeoutMs = 45_000
  ) {}

  attach(userId: string, o: { deviceId: string; name: string; access: MacAccess; send: (msg: unknown) => void }): { receive: (msg: unknown) => void; close: () => void } {
    const link: Link = { ...o, pending: new Map() }
    this.links.set(userId, [...(this.links.get(userId) ?? []).filter((l) => l.deviceId !== o.deviceId), link])
    this.changed(userId)
    return {
      receive: (msg) => {
        const r = macResultSchema.safeParse(msg)
        if (r.success) {
          link.pending.get(r.data.id)?.done(r.data)
          return
        }
        const q = macRpcResultSchema.safeParse(msg)
        if (q.success) {
          link.pending.get(q.data.id)?.done({ ok: q.data.ok, text: q.data.error ?? '', data: q.data.data })
          return
        }
        const a = macAccessSchema.safeParse(msg)
        if (a.success) {
          link.access = a.data.access
          this.changed(userId)
        }
      },
      close: () => this.remove(userId, link)
    }
  }

  private remove(userId: string, link: Link): void {
    const left = (this.links.get(userId) ?? []).filter((l) => l !== link)
    if (left.length) this.links.set(userId, left)
    else this.links.delete(userId)
    for (const p of link.pending.values()) p.fail(new MacLinkError('The connection to your Mac dropped before it answered, so it is not known whether this ran. Check the Mac.'))
    link.pending.clear()
    this.changed(userId)
  }

  /** A revoked Mac is cut off at once. */
  drop(userId: string, deviceId: string): void {
    for (const l of this.links.get(userId) ?? []) if (l.deviceId === deviceId) this.remove(userId, l)
  }

  status(userId: string): MacStatus {
    const l = this.links.get(userId)?.at(-1)
    return { online: !!l, name: l?.name ?? null, access: l?.access ?? 'off' }
  }

  /** Read a Mac screen's data (the Mac checks again what it allows). */
  async read(userId: string, method: string, args: unknown[]): Promise<unknown> {
    if (!readableFromAnotherDevice(method, args)) throw new MacLinkError('That cannot be read from your Mac on another device.')
    const l = this.links.get(userId)?.at(-1)
    if (!l) throw new MacLinkError('Your Mac is not connected.')
    if (l.access === 'off') throw new MacLinkError('Your Mac does not share its screens with other devices (JARVIS on the Mac: Settings → Account → Your other devices).')
    const id = randomUUID()
    const r = await new Promise<{ ok: boolean; text: string; data?: unknown }>((resolve, reject) => {
      const timer = setTimeout(() => end(() => reject(new MacLinkError('Your Mac did not answer in time.'))), Math.min(this.timeoutMs, 25_000))
      const end = (f: () => void) => {
        clearTimeout(timer)
        l.pending.delete(id)
        f()
      }
      l.pending.set(id, { done: (x) => end(() => resolve(x)), fail: (e) => end(() => reject(e)) })
      l.send({ type: 'mac-rpc', id, method, args })
    })
    if (!r.ok) throw new MacLinkError(r.text || 'Your Mac could not show that.')
    return r.data
  }

  async request(userId: string, tool: string, input: unknown): Promise<string> {
    const t = remoteTool(tool)
    if (!t) throw new MacLinkError('That cannot be done on your Mac from another device.')
    const l = this.links.get(userId)?.at(-1)
    if (!l) throw new MacLinkError('Your Mac is not connected, so nothing was done. JARVIS has to be open on the Mac, signed in and online.')
    if (l.access === 'off') throw new MacLinkError(`${l.name} does not accept requests from other devices, so nothing was done. Turn it on in JARVIS on the Mac: Settings → Account → Your other devices.`)
    if (t.kind === 'action' && l.access !== 'actions') throw new MacLinkError(`${l.name} only lets other devices look, not act, so nothing was done. Change it in JARVIS on the Mac: Settings → Account → Your other devices.`)
    const args = t.schema.parse(input ?? {})
    const id = randomUUID()
    const r = await new Promise<{ ok: boolean; text: string }>((resolve, reject) => {
      const timer = setTimeout(() => end(() => reject(new MacLinkError('Your Mac did not answer in time, so it is not known whether this ran. Check the Mac.'))), this.timeoutMs)
      const end = (f: () => void) => {
        clearTimeout(timer)
        l.pending.delete(id)
        f()
      }
      l.pending.set(id, { done: (x) => end(() => resolve(x)), fail: (e) => end(() => reject(e)) })
      l.send({ type: 'mac-request', id, tool, input: args, expiresAt: Date.now() + this.timeoutMs })
    })
    if (!r.ok) throw new MacLinkError(r.text || 'Your Mac refused the request.')
    return r.text
  }
}
