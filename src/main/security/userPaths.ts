// Which local paths the user actually provided in this session. Paths sent by the window are only
// trusted when the user dropped/picked that file or folder (registered by the preload from the real
// File object) or chose it in one of JARVIS's own dialogs. A page cannot make JARVIS read anything else.
import { existsSync } from 'node:fs'
import { isAbsolute, resolve, sep } from 'node:path'

export class UserPaths {
  private dropped = new Set<string>()
  constructor(private picked: Set<string>) {}

  /** A file or folder the user dropped or picked in the window. */
  grant(path: unknown): boolean {
    if (typeof path !== 'string' || !isAbsolute(path) || !existsSync(path)) return false
    this.dropped.add(resolve(path))
    return true
  }

  /** The path itself, or something inside a dropped folder, or a file chosen in a JARVIS dialog. */
  provided(path: string): boolean {
    if (typeof path !== 'string' || !isAbsolute(path)) return false
    const p = resolve(path)
    if (this.picked.has(p)) return true
    for (const d of this.dropped) if (p === d || p.startsWith(d.endsWith(sep) ? d : d + sep)) return true
    return false
  }

  /** Keep only provided paths. */
  filter(paths: unknown): { ok: string[]; refused: number } {
    const list: unknown[] = Array.isArray(paths) ? paths : []
    const ok = list.filter((p): p is string => typeof p === 'string' && this.provided(p))
    return { ok, refused: list.length - ok.length }
  }
}
