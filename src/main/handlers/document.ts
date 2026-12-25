// Documents: tidying folders. What the screens can ask for; the work happens in the services on `jarvis`.
import { join } from 'node:path'
import { homedir } from 'node:os'
import { dialog, shell } from 'electron'
import { DocumentService } from '../documents/service'
import type { JarvisApp } from '../app'

export function documentHandlers(jarvis: JarvisApp) {
  const D = jarvis.documents
  return {
    'documents.folders': () => D.folders(),
    // Dev checks only (not in RPC_METHODS, so the window cannot call it): authorize a folder without the picker.
    'documents.devAddFolder': (path: string) => D.addFolder(path),
    'documents.addFolder': async () => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Choose a folder JARVIS may organize', buttonLabel: 'Allow organizing', properties: ['openDirectory'], defaultPath: join(homedir(), 'Downloads') }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      const out = await D.addFolder(r.filePaths[0])
      jarvis.watchDocuments()
      return out
    },
    'documents.removeFolder': (path: string) => (D.removeFolder(path), jarvis.watchDocuments()),
    'documents.setWatch': (path: string, w: boolean) => (D.setWatch(path, !!w), jarvis.watchDocuments()),
    'documents.plan': (root: string, instruction?: string) => D.planJudgment(root, String(instruction ?? ''), 'suggestion'),
    'documents.organize': (root: string, words: string) => D.organize(root, String(words ?? '')),
    'documents.execute': (id: number, o: { delegated: boolean; approve?: string[]; approveAll?: boolean }) => D.execute(id, o ?? { delegated: false }),
    'documents.editOp': (id: number, op: string, patch: { to?: string; skip?: boolean }) => D.editOp(id, op, patch ?? {}),
    'documents.discard': (id: number) => D.discard(id),
    'documents.undo': (id: number) => D.undo(id),
    'documents.batches': () => D.batches(40),
    'documents.batch': (id: number) => D.batch(id),
    'documents.findings': () => D.findings(),
    'documents.monitor': () => D.monitor(),
    'documents.resolve': (id: number, d: 'approve' | 'reject' | 'delegate') => D.resolveFinding(id, d),
    'documents.prefs': () => D.prefs(),
    'documents.setPref': (p: Parameters<DocumentService['setPref']>[0]) => D.setPref({ ...p, source: 'user' }),
    'documents.deletePref': (id: number) => D.deletePref(id),
    'documents.resetPrefs': () => D.resetPrefs(),
    'documents.reveal': (path: string) => {
      if (!D.rootOf(path)) throw new Error('Outside the authorized folders.')
      shell.showItemInFolder(path)
    }
  }
}
