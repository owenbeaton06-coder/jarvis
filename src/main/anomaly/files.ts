// Reading folders for file-integrity monitoring. Read-only. Symlinks are not followed.
import { createHash } from 'node:crypto'
import { closeSync, openSync, readFileSync, readSync } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileRow } from '@shared/anomaly'

const SKIP = new Set(['node_modules', '.git', '.Trash', 'DerivedData', '.cache', '.venv', '__pycache__'])
export const MAX_FILES = 20_000
const HASH_FILES = 3000
const HASH_BYTES = 20 * 1024 * 1024

export const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')
export const hashFile = (p: string): string | null => {
  try {
    return sha(readFileSync(p))
  } catch {
    return null
  }
}
/** Lists a folder. Small folders are also fingerprinted, so a change that keeps size and date is still seen. */
export async function scanFolder(root: string, before: Map<string, FileRow>): Promise<{ files: Map<string, FileRow>; truncated: boolean; hashed: boolean }> {
  const files = new Map<string, FileRow>()
  let truncated = false
  const walk = async (dir: string, top: boolean): Promise<void> => {
    let es
    try {
      es = await readdir(dir, { withFileTypes: true })
    } catch (e) {
      // An unreadable or missing root must not look like "every file was deleted".
      if (top) throw new Error(`Can’t read ${root}: ${(e as NodeJS.ErrnoException).code ?? 'error'}`, { cause: e })
      return
    }
    for (const e of es) {
      if (files.size >= MAX_FILES) return void (truncated = true)
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) await walk(p, false)
      } else if (e.isFile() && e.name !== '.DS_Store') {
        const s = await lstat(p).catch(() => null)
        if (s) files.set(p, { path: p, size: s.size, mtime: Math.round(s.mtimeMs), mode: s.mode, hash: null })
      }
    }
  }
  await walk(root, true)
  const hashed = files.size <= HASH_FILES
  if (hashed)
    for (const f of files.values()) {
      if (f.size > HASH_BYTES) continue
      const b = before.get(f.path)
      f.hash = b?.hash && b.size === f.size && b.mtime === f.mtime ? b.hash : await readFile(f.path).then(sha, () => null)
    }
  return { files, truncated, hashed }
}
/** Program file? Mac binaries and scripts, by their first bytes. */
export function isProgram(p: string): boolean {
  let fd: number | null = null
  try {
    fd = openSync(p, 'r')
    const b = Buffer.alloc(4)
    if (readSync(fd, b, 0, 4, 0) < 4) return false
    return ['cffaedfe', 'cefaedfe', 'cafebabe', 'feedfacf', 'feedface'].includes(b.toString('hex')) || b.toString('latin1', 0, 2) === '#!'
  } catch {
    return false
  } finally {
    if (fd !== null) closeSync(fd)
  }
}
