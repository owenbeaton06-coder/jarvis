// The media archive. What the screens can ask for; the work happens in the services on `jarvis`.
import { dialog, shell } from 'electron'
import { ArchiveService } from '../archive/service'
import { join } from 'node:path'
import { constants as fsConstants, existsSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import type { JarvisApp } from '../app'

export function archiveHandlers(jarvis: JarvisApp) {
  const A = jarvis.archive
  const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x > 0).slice(0, 5000) : [])
  const confirm = async (message: string, detail: string, button: string) => {
    const w = jarvis.window
    const opts: Electron.MessageBoxOptions = { type: 'warning', message, detail, buttons: [button, 'Cancel'], defaultId: 1, cancelId: 1 }
    const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
    return r.response === 0
  }
  const VIDEO_AND_IMAGE = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'avif', 'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']
  return {
    'archive.query': (q: import('@shared/archive').MediaQuery) => A.query(q ?? {}),
    'archive.get': (id: number) => {
      const it = A.get(id, 20000)
      return it ? { ...it, suggestedCollections: A.suggestCollections(id) } : null
    },
    'archive.stats': () => A.stats(),
    'archive.recent': (limit?: number) => A.recent(Math.min(limit ?? 8, 50)),
    'archive.pickFiles': async () => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Add photos and videos to the Archive', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Photos and videos', extensions: VIDEO_AND_IMAGE }] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      return r.canceled || !r.filePaths.length ? null : A.importPaths(r.filePaths, 'upload')
    },
    // Paths the user dropped onto the Archive (the renderer resolves dropped File objects to paths).
    'archive.import': (paths: string[]) => A.importPaths(jarvis.onlyProvided(paths).slice(0, 2000), 'upload'),
    'archive.update': (id: number, patch: Parameters<ArchiveService['update']>[1]) => A.update(id, patch ?? {}),
    'archive.bulk': (list: number[], op: Parameters<ArchiveService['bulk']>[1]) => A.bulk(ids(list), op ?? {}),
    'archive.trash': (list: number[]) => A.trash(ids(list)),
    'archive.restore': (list: number[]) => A.restore(ids(list)),
    'archive.purge': async (list: number[]) => {
      const sel = ids(list)
      if (!sel.length) return 0
      if (!(await confirm(`Permanently delete ${sel.length} item${sel.length === 1 ? '' : 's'}?`, 'This removes JARVIS’s stored copy, thumbnail and details. It cannot be undone. Original files elsewhere on your Mac are not touched.', 'Delete permanently'))) return 0
      return A.purge(sel)
    },
    'archive.emptyTrash': async () => {
      const all = A.trashIds()
      if (!all.length) return 0
      if (!(await confirm(`Empty the Archive Trash (${all.length} item${all.length === 1 ? '' : 's'})?`, 'This permanently removes JARVIS’s stored copies. It cannot be undone. Original files elsewhere on your Mac are not touched.', 'Empty Trash'))) return 0
      return A.purge(all)
    },
    'archive.collections': () => A.collections(),
    'archive.saveCollection': (c: Parameters<ArchiveService['saveCollection']>[0]) => A.saveCollection(c),
    'archive.deleteCollection': (id: number) => A.deleteCollection(id),
    'archive.addToCollection': (cid: number, list: number[]) => A.addToCollection(cid, ids(list)),
    'archive.removeFromCollection': (cid: number, list: number[]) => A.removeFromCollection(cid, ids(list)),
    'archive.folders': () => A.folders(),
    // The folder always comes from the macOS picker: choosing it is the permission.
    'archive.addFolder': async (auto: boolean) => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Choose a folder to import photos and videos from', buttonLabel: 'Import from this folder', properties: ['openDirectory'] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      const folder = A.addFolder(r.filePaths[0], !!auto)
      const result = await A.scanFolder(folder.id)
      return { folder: A.folders().find((f) => f.id === folder.id) ?? folder, result }
    },
    'archive.setFolderAuto': (id: number, auto: boolean) => A.setFolderAuto(id, !!auto),
    'archive.removeFolder': (id: number) => A.removeFolder(id),
    'archive.scanFolder': (id: number) => A.scanFolder(id),
    'archive.reanalyse': (list?: number[]) => A.reanalyse(list ? ids(list) : undefined),
    'archive.describe': (id: number) => A.describe(id),
    'archive.reveal': (id: number) => shell.showItemInFolder(A.originalPath(id)),
    'archive.openOriginal': async (id: number) => {
      const err = await shell.openPath(A.originalPath(id))
      if (err) throw new Error(err)
    },
    'archive.export': async (list: number[]) => {
      const sel = ids(list)
      if (!sel.length) return null
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: `Save ${sel.length} original${sel.length === 1 ? '' : 's'} to…`, buttonLabel: 'Save here', properties: ['openDirectory', 'createDirectory'] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      const dir = r.filePaths[0]
      let saved = 0
      for (const id of sel) {
        const it = A.get(id)
        if (!it) continue
        // Keep the original file name; never overwrite something already there.
        const base = it.originalName.replace(/\.[^.]+$/, '')
        let target = join(dir, it.originalName)
        for (let n = 2; existsSync(target); n++) target = join(dir, `${base} (${n}).${it.ext}`)
        await copyFile(A.originalPath(id), target, fsConstants.COPYFILE_FICLONE)
        saved++
      }
      return { saved, dir }
    },
    'archive.remember': (id: number, note?: string) => A.remember(id, note),
    'archive.saveSnapshot': (jpegBase64: string) => {
      if (typeof jpegBase64 !== 'string' || jpegBase64.length > 40_000_000) throw new Error('Invalid image')
      const stamp = new Date().toISOString().slice(0, 19).replace('T', ' at ').replace(/:/g, '.')
      return A.importBytes(Buffer.from(jpegBase64, 'base64'), `JARVIS Vision ${stamp}.jpg`, 'camera')
    }
  }
}
