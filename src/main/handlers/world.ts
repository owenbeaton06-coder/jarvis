// The World Simulator, World Lab and planet lab. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { dialog } from 'electron'
import { writeFileSync } from 'node:fs'
import type { Handlers } from '../core/handlers'
import type { JarvisApp } from '../app'
import { HISTORY_INPUT } from './common'

export function worldHandlers(jarvis: JarvisApp) {
  return {
    // ---- World Simulator
    'wsim.status': () => {
      const st = jarvis.world.status()
      // First open (or monthly): fetch the World Bank data in the background (free, public).
      if ((st.stale || !st.countries) && !st.refreshing && !process.env.JARVIS_USER_DATA) void jarvis.world.refresh().catch((e) => jarvis.log('world sim refresh failed', e))
      return jarvis.world.status()
    },
    'wsim.refresh': () => jarvis.world.refresh(),
    'wsim.map': (key: string, year?: number) => jarvis.world.map(z.string().max(40).parse(key), z.number().int().min(1).max(2100).optional().parse(year)),
    'wsim.country': (iso3: string) => jarvis.world.country(z.string().length(3).parse(iso3)),
    'wsim.countries': () => jarvis.world.dataset().countries,
    'wsim.presets': () => jarvis.world.presets(),
    'wsim.run': (spec: import('@shared/wsim/core').ScenarioSpec, save?: boolean) => jarvis.world.run(spec, save !== false),
    'wsim.plan': (text: string) => jarvis.world.plan(z.string().min(3).max(1000).parse(text)),
    'wsim.list': () => jarvis.world.list(),
    'wsim.get': (id: number) => jarvis.world.get(z.number().int().positive().parse(id)),
    'wsim.delete': (id: number) => jarvis.world.remove(z.number().int().positive().parse(id)),
    'wsim.notes': (id: number, notes: string) => jarvis.world.setNotes(z.number().int().positive().parse(id), z.string().max(4000).parse(notes)),
    'wsim.compare': (ids: number[]) => jarvis.world.compare(z.array(z.number().int().positive()).max(6).parse(ids)),
    'wsim.implications': (id: number) => { const r = jarvis.world.get(z.number().int().positive().parse(id)).result; return r ? jarvis.world.implications(r) : [] },
    'wsim.explain': (id: number, q?: string) => jarvis.world.explain(z.number().int().positive().parse(id), q ? z.string().max(1000).parse(q) : undefined),
    // World Simulator 2: the lab.
    'wlab.defaults': () => jarvis.worldLab.defaults(),
    'wlab.trade': (iso3) => jarvis.worldLab.trade(z.string().length(3).parse(iso3)),
    'wlab.flows': (product, iso3) => jarvis.worldLab.flows(z.string().max(40).parse(product), z.string().length(3).optional().parse(iso3 ?? undefined)),
    'wlab.supply': (supplier, product, loss, years) => jarvis.worldLab.supply(z.string().length(3).parse(supplier), z.string().max(40).parse(product), z.number().min(0.05).max(1).parse(loss), z.number().int().min(1).max(10).parse(years)),
    'wlab.power': (weights) => jarvis.worldLab.power(z.record(z.string().max(30), z.number().min(0).max(10)).parse(weights)),
    'wlab.futures': (inputs) => jarvis.worldLab.futures(inputs),
    'wlab.history': (input) => jarvis.worldLab.history(HISTORY_INPUT.parse(input)),
    'wlab.historyYear': (year) => jarvis.worldLab.historyYear(z.number().int().min(1).max(2030).parse(year)),
    'wlab.timeline': () => jarvis.worldLab.timeline(),
    'wlab.worlds': () => jarvis.worldLab.worlds(),
    'wlab.world': (id) => jarvis.worldLab.world(z.number().int().positive().parse(id)),
    'wlab.saveWorld': (world, id) => jarvis.worldLab.saveWorld(world, id),
    'wlab.deleteWorld': (id) => jarvis.worldLab.deleteWorld(z.number().int().positive().parse(id)),
    'wlab.runWorld': (id, spec) => jarvis.worldLab.runWorld(z.number().int().positive().parse(id), spec),
    'wlab.projects': () => jarvis.worldLab.projects(),
    'wlab.saveProject': (name, description, id) => jarvis.worldLab.saveProject(z.string().max(120).parse(name), z.string().max(2000).optional().parse(description ?? undefined), id ?? undefined),
    'wlab.deleteProject': (id) => jarvis.worldLab.deleteProject(z.number().int().positive().parse(id)),
    'wlab.update': (id, p) => jarvis.worldLab.update(z.number().int().positive().parse(id), z.object({ name: z.string().max(120).optional(), description: z.string().max(2000).optional(), notes: z.string().max(4000).optional(), projectId: z.number().int().positive().nullable().optional() }).parse(p)),
    'wlab.duplicate': (id) => jarvis.worldLab.duplicate(z.number().int().positive().parse(id)),
    'wlab.runs': () => jarvis.worldLab.runs(),
    'wlab.analyse': (id) => jarvis.worldLab.analyse(z.number().int().positive().parse(id)),
    'wlab.suggest': () => jarvis.worldLab.suggest(),
    'wlab.command': (text) => jarvis.worldLab.command(z.string().min(3).max(1000).parse(text)),
    'wlab.report': (id) => jarvis.worldLab.report(z.number().int().positive().parse(id)),
    'wlab.export': async (id, format) => {
      const f = z.enum(['md', 'csv', 'json']).parse(format)
      const body = jarvis.worldLab.export(z.number().int().positive().parse(id), f)
      const w = jarvis.window
      const name = jarvis.world.get(id).name.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 80) || 'scenario'
      const opts: Electron.SaveDialogOptions = { title: 'Export', defaultPath: join(homedir(), 'Documents', `${name}.${f}`), filters: [{ name: f.toUpperCase(), extensions: [f] }] }
      const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return null
      writeFileSync(r.filePath, body)
      return r.filePath
    },
    // ---- Exoplanet Research Laboratory
    'lab.overview': () => (jarvis.enrichLab(), { ...jarvis.lab.overview(), refreshing: jarvis.labRefreshing }),
    'lab.feed': (q?: import('../science/lab').FeedQuery) => jarvis.lab.feed(z.object({ q: z.string().max(200).optional(), kinds: z.array(z.enum(['confirmed', 'toi', 'koi', 'jarvis'])).optional(), stages: z.array(z.enum(['new', 'investigating', 'promising', 'follow_up', 'false_positive', 'confirmed'])).optional(), distMax: z.number().optional(), radiusMin: z.number().optional(), radiusMax: z.number().optional(), periodMin: z.number().optional(), periodMax: z.number().optional(), sort: z.enum(['significance', 'habitability', 'distance', 'recent', 'radius', 'period']).optional(), collection: z.boolean().optional(), offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(500).optional() }).parse(q ?? {})),
    'lab.detail': (key: string) => jarvis.lab.detail(z.string().max(200).parse(key)),
    'lab.setStage': (key: string, stage: string, reason: string) => jarvis.lab.setStage(z.string().max(200).parse(key), z.enum(['new', 'investigating', 'promising', 'follow_up', 'false_positive', 'confirmed']).parse(stage), z.string().max(1000).parse(reason ?? '')),
    'lab.acceptRecommendation': (key: string) => jarvis.lab.acceptRecommendation(z.string().max(200).parse(key)),
    'lab.save': (key: string, on: boolean, note?: string) => jarvis.lab.save(z.string().max(200).parse(key), !!on, z.string().max(1000).optional().parse(note) ?? ''),
    'lab.compare': (keys: string[]) => jarvis.lab.compare(z.array(z.string().max(200)).max(6).parse(keys)),
    'lab.habitability': (o?: { includeFalse?: boolean; minConfidence?: number; limit?: number; kinds?: ('confirmed' | 'toi' | 'koi' | 'jarvis')[] }) => jarvis.lab.habitabilityIndex(o ?? {}),
    'lab.weights': () => jarvis.lab.weights(),
    'lab.setWeights': (w: Partial<import('@shared/science/lab').Weights>) => jarvis.lab.setWeights(w ?? {}),
    'lab.missions': () => jarvis.lab.missions(),
    'lab.templates': () => jarvis.lab.templates(),
    'lab.suggest': () => jarvis.lab.suggestMissions(),
    'lab.createMission': (o: { template?: string; text?: string }) => jarvis.lab.createMission(z.object({ template: z.string().max(60).optional(), text: z.string().max(1000).optional() }).parse(o ?? {})),
    'lab.rerunMission': (id: number) => jarvis.lab.runMission(z.number().int().positive().parse(id)),
    'lab.deleteMission': (id: number) => jarvis.lab.deleteMission(z.number().int().positive().parse(id)),
    'lab.weekly': () => jarvis.lab.weekly(true),
    'lab.weeklyArchive': () => jarvis.lab.weeklyArchive(),
    'lab.report': (key: string, ai: boolean) => jarvis.lab.report(z.string().max(200).parse(key), !!ai),
    'lab.reports': () => jarvis.lab.reports(),
    'lab.reportGet': (id: number) => jarvis.lab.reportGet(z.number().int().positive().parse(id)),
    'lab.refresh': () => jarvis.lab.refresh()
  } satisfies Partial<Handlers>
}
