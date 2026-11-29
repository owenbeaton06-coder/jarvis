// Live fan-out of "something changed" to every connection a user has open (Macs and browsers).
export interface Subscriber {
  deviceId: string | null
  send(msg: unknown): void
}

export class Bus {
  private subs = new Map<string, Set<Subscriber>>()

  add(userId: string, s: Subscriber): () => void {
    let set = this.subs.get(userId)
    if (!set) this.subs.set(userId, (set = new Set()))
    set.add(s)
    return () => {
      set!.delete(s)
      if (!set!.size) this.subs.delete(userId)
    }
  }

  publish(userId: string, msg: unknown, exceptDevice?: string | null): void {
    for (const s of this.subs.get(userId) ?? []) {
      if (exceptDevice && s.deviceId === exceptDevice) continue
      try {
        s.send(msg)
      } catch {
        /* closed socket */
      }
    }
  }

  count(userId: string): number {
    return this.subs.get(userId)?.size ?? 0
  }
}
