// Where ARCHIVE CENTRE keeps bytes. Only local storage exists today; the interface is what a future
// provider (an external drive, a NAS, cloud storage) would implement. Keys are content-addressed
// ("ab/abcdef….jpg"), so the same file is stored once however many collections it is in.
import { constants } from 'node:fs'
import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface MediaStorage {
  readonly id: string
  /** Store a copy of a file under key (an APFS clone when possible: instant and no extra space). */
  put(srcPath: string, key: string): Promise<void>
  putBytes(bytes: Buffer, key: string): Promise<void>
  /** Absolute path for reading (local providers) or null when the provider has no local file. */
  path(key: string): string
  exists(key: string): Promise<boolean>
  remove(key: string): Promise<void>
  /** The folder shown to the user as the storage location. */
  readonly root: string
}

export class LocalStorage implements MediaStorage {
  readonly id = 'local'
  constructor(readonly root: string) {}

  path(key: string): string {
    if (key.includes('..')) throw new Error('Invalid storage key')
    return join(this.root, key)
  }

  async put(srcPath: string, key: string): Promise<void> {
    const dst = this.path(key)
    await mkdir(dirname(dst), { recursive: true })
    await copyFile(srcPath, dst, constants.COPYFILE_FICLONE)
  }

  async putBytes(bytes: Buffer, key: string): Promise<void> {
    const dst = this.path(key)
    await mkdir(dirname(dst), { recursive: true })
    await writeFile(dst, bytes)
  }

  async exists(key: string): Promise<boolean> {
    return stat(this.path(key)).then(
      () => true,
      () => false
    )
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true })
  }
}
