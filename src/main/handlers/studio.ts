// Studio: video projects. What the screens can ask for; the work happens in the services on `jarvis`.
import { StudioService } from '../studio/service'
import { dialog } from 'electron'
import type { JarvisApp } from '../app'

export function studioHandlers(jarvis: JarvisApp) {
  const S = jarvis.studio
  const media = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'gif', 'tif', 'tiff', 'mp4', 'mov', 'm4v', 'webm', 'mp3', 'm4a', 'wav', 'aiff', 'aif', 'aac', 'caf', 'flac']
  const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x > 0).slice(0, 2000) : [])
  return {
    'studio.list': (o?: { archived?: boolean; trash?: boolean }) => S.list(o ?? {}),
    'studio.get': (id: number) => S.get(id),
    'studio.create': (p: Parameters<StudioService['create']>[0]) => S.create(p),
    'studio.save': (id: number, patch: Parameters<StudioService['save']>[1]) => S.save(id, patch ?? {}, { fromJob: false }),
    'studio.versions': (id: number) => S.versions(id),
    'studio.snapshot': (id: number, label: string) => S.snapshot(id, String(label || 'Saved version')),
    'studio.restoreVersion': (id: number, v: number) => S.restoreVersion(id, v),
    'studio.duplicate': (id: number) => S.duplicate(id),
    'studio.setArchived': (id: number, a: boolean) => S.setArchived(id, !!a),
    'studio.trash': (id: number) => S.trash(id),
    'studio.restore': (id: number) => S.restore(id),
    'studio.purge': async (id: number) => {
      const p = S.get(id)
      const w = jarvis.window
      const opts: Electron.MessageBoxOptions = { type: 'warning', message: `Permanently delete the project “${p.name}”?`, detail: 'Its plan, timeline, versions and approval history are deleted. Its media stays in the Archive (in the collection “Video · …”). This cannot be undone.', buttons: ['Delete project', 'Cancel'], defaultId: 1, cancelId: 1 }
      const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
      if (r.response !== 0) return false
      S.purge(id)
      return true
    },
    'studio.approvals': (id: number) => ({ approvals: S.approvals(id), gates: S.gates(id) }),
    'studio.decide': (id: number, stage: Parameters<StudioService['decide']>[1], decision: Parameters<StudioService['decide']>[2], note?: string) => S.decide(id, stage, decision, note ?? '', 'user'),
    'studio.develop': (id: number, idea: string) => S.develop(id, String(idea ?? '').slice(0, 4000)),
    'studio.writeScript': (id: number) => S.writeScript(id),
    'studio.buildStoryboard': (id: number) => S.buildStoryboard(id),
    'studio.enhance': (prompt: string, o: Parameters<StudioService['enhance']>[1]) => S.enhance(String(prompt ?? '').slice(0, 4000), o),
    'studio.audioPlan': (id: number) => S.audioPlan(id),
    'studio.rememberPreference': (text: string) => S.rememberPreference(String(text ?? '').slice(0, 500)),
    'studio.assets': (id: number) => S.assets(id),
    'studio.link': (id: number, list: number[], role: string) => S.link(id, ids(list), String(role || 'footage')),
    'studio.unlink': (id: number, list: number[]) => S.unlink(id, ids(list)),
    'studio.importFiles': async (id: number, role: string) => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Add media to this video project', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video, images and audio', extensions: media }] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      return r.canceled || !r.filePaths.length ? null : S.importFiles(id, r.filePaths, String(role || 'footage'))
    },
    'studio.importPaths': (id: number, paths: string[], role: string) => S.importFiles(id, jarvis.onlyProvided(paths).slice(0, 500), String(role || 'footage')),
    'studio.saveRecording': (id: number, wav: string, name: string) => {
      if (typeof wav !== 'string' || wav.length > 400_000_000) throw new Error('Invalid recording')
      return S.importBytes(id, Buffer.from(wav, 'base64'), `${String(name || 'Recording').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 80)}.wav`, 'dialogue', { generated: false })
    },
    'studio.providers': () => S.providerInfo(),
    'studio.voices': async (pid: string) => (await S.provider(pid).voices?.()) ?? [],
    'studio.spend': () => ({ month: S.monthSpend(), limit: jarvis.settings.studio?.monthlyUsd ?? 25 }),
    'studio.generate': (q: Parameters<StudioService['queueGeneration']>[0]) => S.queueGeneration({ ...q, origin: 'user' }),
    'studio.jobs': (pid?: number) => S.jobs(pid),
    'studio.cancelJob': (id: number) => S.cancelJob(id),
    'studio.check': (id: number) => S.check(id),
    'studio.render': (id: number, q: 'final' | 'preview') => S.queueRender(id, { quality: q === 'final' ? 'final' : 'preview' }),
    'studio.peaks': (mid: number) => jarvis.archive.peaks(mid, 1200),
    'studio.append': (id: number, list: number[], at?: number) => S.appendToTimeline(id, ids(list), at),
    'studio.overview': () => S.overview()
  }
}
