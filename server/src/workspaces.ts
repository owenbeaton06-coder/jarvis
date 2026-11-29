// One workspace per signed-in user, opened on first use and closed after 30 idle minutes
// (unless a browser is still connected). Opening is serialized so two requests share one open.
import type { MainEvent } from '../../src/shared/types'
import type { Principal } from './auth'
import type { Workspaces } from './http'
import { Workspace, type WorkspaceDeps } from './workspace'

const IDLE_MS = 30 * 60 * 1000

export class WorkspaceManager implements Workspaces {
  private open = new Map<string, Promise<Workspace>>()
  private timer: NodeJS.Timeout

  constructor(private d: WorkspaceDeps) {
    this.timer = setInterval(() => void this.evict(), 60_000)
    this.timer.unref()
  }

  get(userId: string): Promise<Workspace> {
    let p = this.open.get(userId)
    if (!p) {
      p = (async () => {
        const ws = new Workspace(userId, this.d)
        try {
          await ws.open()
        } catch (e) {
          ws.destroy()
          throw e
        }
        return ws
      })()
      this.open.set(userId, p)
      p.catch(() => this.open.delete(userId))
    }
    return p
  }

  async call(user: Principal, method: string, args: unknown[], timezone?: string): Promise<unknown> {
    const ws = await this.get(user.userId)
    if (timezone) ws.timezone = timezone
    await ws.refreshEntitlements(user.email)
    return ws.call(method, args)
  }

  changed(userId: string): void {
    void this.open.get(userId)?.then((ws) => ws.pullNow())
  }

  keysChanged(userId: string): void {
    void this.open.get(userId)?.then((ws) => ws.loadKeys())
  }

  subscribe(userId: string, listener: (event: unknown) => void): () => void {
    let off: (() => void) | null = null
    let closed = false
    void this.get(userId).then((ws) => {
      if (!closed) off = ws.subscribe(listener as (e: MainEvent) => void)
    }).catch((e) => this.d.log('workspace open failed', e))
    return () => {
      closed = true
      off?.()
    }
  }

  async destroy(userId: string): Promise<void> {
    const p = this.open.get(userId)
    this.open.delete(userId)
    const ws = await p?.catch(() => null)
    if (ws) ws.destroy()
    else new Workspace(userId, this.d).destroy()
  }

  private async evict(): Promise<void> {
    for (const [id, p] of this.open) {
      const ws = await p.catch(() => null)
      if (ws && !ws.watched && Date.now() - ws.lastUsed > IDLE_MS) {
        this.open.delete(id)
        await ws.close().catch(() => undefined)
      }
    }
  }

  async closeAll(): Promise<void> {
    clearInterval(this.timer)
    for (const p of this.open.values()) await (await p.catch(() => null))?.close().catch(() => undefined)
    this.open.clear()
  }
}
