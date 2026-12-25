// Tools: the design and engineering workshops. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import { ToolsService } from '../tools-studio/service'
import { dialog } from 'electron'
import { basename, join } from 'node:path'
import { homedir } from 'node:os'
import type { JarvisApp } from '../app'

export function toolsHandlers(jarvis: JarvisApp) {
  const T = jarvis.toolsStudio
  const id = (v: unknown) => z.number().int().positive().parse(v)
  const tool = (v: unknown) => z.enum(['design3d', 'video', 'looks', 'graphic', 'product', 'architecture', 'presentation', 'document']).parse(v)
  const exts: Record<string, Electron.FileFilter[]> = { glb: [{ name: 'glTF binary', extensions: ['glb'] }], gltf: [{ name: 'glTF', extensions: ['gltf'] }], obj: [{ name: 'Wavefront OBJ', extensions: ['obj'] }], stl: [{ name: 'STL', extensions: ['stl'] }], png: [{ name: 'PNG image', extensions: ['png'] }], jpg: [{ name: 'JPEG image', extensions: ['jpg', 'jpeg'] }], jarvis3d: [{ name: 'JARVIS 3D project', extensions: ['jarvis3d'] }] }
  return {
    'tools.dashboard': () => T.dashboard(),
    'tools.setFavorite': (t: string, on: boolean) => T.setFavorite(tool(t), !!on),
    'tools.projects': (o?: { tool?: string; includeArchived?: boolean; q?: string }) => T.projects({ tool: o?.tool ? tool(o.tool) : undefined, includeArchived: !!o?.includeArchived, q: o?.q ? String(o.q).slice(0, 80) : undefined }),
    'tools.project': (pid: number) => T.project(id(pid)),
    'tools.createProject': (p: { tool: string; name: string; description?: string; data?: unknown }) => T.createProject({ ...p, tool: tool(p?.tool) }),
    'tools.saveProject': (pid: number, p: Parameters<ToolsService['saveProject']>[1]) => T.saveProject(id(pid), p ?? {}),
    'tools.versions': (pid: number) => T.versions(id(pid)),
    'tools.restoreVersion': (pid: number, vid: number) => T.restoreVersion(id(pid), id(vid)),
    'tools.duplicateProject': (pid: number) => T.duplicateProject(id(pid)),
    'tools.archiveProject': (pid: number, on: boolean) => T.archiveProject(id(pid), !!on),
    'tools.deleteProject': (pid: number) => T.deleteProject(id(pid)),
    'tools.event': (t: string, kind: string, detail?: string, pid?: number | null) => T.event(tool(t), z.string().max(40).parse(kind), String(detail ?? '').slice(0, 200), pid ?? null),
    'tools.setContext': (c: { tool: string; projectId: number | null; selection?: string[]; view?: string | null } | null) => T.setContext(c ? { ...c, tool: tool(c.tool) } : null),
    'tools.generate': (text: string, o?: { image?: { base64: string; mediaType: 'image/jpeg' | 'image/png' } | null; projectId?: number | null }) => T.generateProject(z.string().max(2000).parse(text ?? ''), o ?? {}),
    'tools.assist': (pid: number, message: string, selection?: string[]) => T.assist(id(pid), z.string().max(2000).parse(message), (selection ?? []).map(String).slice(0, 50)),
    'tools.assets': (kind?: string) => T.assets(kind as never),
    'tools.assetData': (aid: number) => T.assetData(id(aid)),
    'tools.deleteAsset': (aid: number) => T.deleteAsset(id(aid)),
    'tools.importAsset': async (projectId?: number | null) => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Import into 3D Design Studio', properties: ['openFile', 'multiSelections'], filters: [{ name: '3D models and textures', extensions: ['glb', 'gltf', 'obj', 'stl', 'fbx', 'png', 'jpg', 'jpeg', 'webp'] }] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled) return []
      const { readFileSync, statSync } = await import('node:fs')
      return r.filePaths.slice(0, 20).map((p) => {
        if (statSync(p).size > 200 * 1024 * 1024) throw new Error(`${basename(p)} is larger than 200 MB.`)
        return T.addAsset(readFileSync(p), basename(p), { source: 'import', projectId: projectId ?? null })
      })
    },
    'tools.addAssetBytes': (name: string, base64: string, projectId?: number | null) => {
      if (typeof base64 !== 'string' || base64.length > 280_000_000) throw new Error('Too large.')
      return T.addAsset(Buffer.from(base64, 'base64'), z.string().max(160).parse(name), { source: 'generated', projectId: projectId ?? null })
    },
    'tools.saveExport': async (name: string, format: string, base64: string) => {
      const f = z.enum(['glb', 'gltf', 'obj', 'stl', 'png', 'jpg', 'jarvis3d']).parse(format)
      if (typeof base64 !== 'string' || base64.length > 400_000_000) throw new Error('The export is too large.')
      const w = jarvis.window
      const opts: Electron.SaveDialogOptions = { title: 'Export', defaultPath: join(homedir(), 'Downloads', `${String(name).replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 80) || 'design'}.${f}`), filters: exts[f] }
      const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return null
      const { writeFileSync } = await import('node:fs')
      writeFileSync(r.filePath, Buffer.from(base64, 'base64'))
      T.event('design3d', 'exported', f)
      return r.filePath
    },
    'tools.openProjectFile': async () => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Open a JARVIS 3D project', properties: ['openFile'], filters: exts.jarvis3d }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      const { readFileSync, statSync } = await import('node:fs')
      if (statSync(r.filePaths[0]).size > 8 * 1024 * 1024) throw new Error('That project file is too large.')
      const j = JSON.parse(readFileSync(r.filePaths[0], 'utf8'))
      return T.createProject({ tool: 'design3d', name: String(j?.name ?? basename(r.filePaths[0], '.jarvis3d')), data: j })
    },
    'tools.sendToVideo': (videoProjectId: number, pngBase64: string, name: string) => T.sendToVideo(id(videoProjectId), z.string().max(60_000_000).parse(pngBase64), String(name ?? 'Render'))
  }
}
