// Sonic Intelligence tools for the conversation and the Agent Workforce: find past work ("the cinematic
// composition we made last week"), analyse sounds, compose from a sound / MIDI / description, explain and
// edit compositions, render, run laboratory experiments, export, and (with confirmation, because it costs
// plan credits) generate sounds with ElevenLabs. Answers state what was measured and what was generated.
import { z } from 'zod'
import { GENRES, INSTRUMENTS, keyName } from '@shared/sonicTheory'
import { defineTool, type Tool, type ToolContext } from './registry'

const svc = (ctx: ToolContext) => {
  if (!ctx.sonic) throw new Error('Sonic Intelligence runs in the JARVIS Mac app.')
  return ctx.sonic.sonic
}
const genreIds = GENRES.map((g) => g.id) as [string, ...string[]]
const instrumentIds = INSTRUMENTS.map((i) => i.id) as [string, ...string[]]

/** A composition by "#id" or by words in its title/genre (most recent match). */
function composition(ctx: ToolContext, q: string): number {
  const m = /^#?(\d+)$/.exec(q.trim())
  if (m) return Number(m[1])
  const hit = svc(ctx).find(`${q} composition`, 1)[0] ?? svc(ctx).compositions({ limit: 50 }).find((c) => c.title.toLowerCase().includes(q.toLowerCase()))
  if (!hit) throw new Error(`No composition matching “${q}”.`)
  return hit.id
}
function sound(ctx: ToolContext, q: string): number {
  const m = /^#?(\d+)$/.exec(q.trim())
  if (m) return Number(m[1])
  const hit = svc(ctx).find(`${q} sound`, 1)[0]
  if (!hit) throw new Error(`No sound matching “${q}” in Sonic Intelligence.`)
  return hit.id
}
async function project(ctx: ToolContext, name?: string): Promise<number> {
  const s = svc(ctx)
  const all = s.projects()
  const found = name ? all.find((p) => p.title.toLowerCase() === name.toLowerCase()) : all[0]
  return (found ?? s.createProject({ title: name ?? 'Sketches' })).id
}

export const sonicTools: Tool[] = [
  defineTool({
    name: 'sonic_find',
    description: 'Find past Sonic Intelligence work by description and time: compositions, sounds and projects (e.g. “the cinematic composition we created last week”, “the beep from yesterday”, “jazz pieces”). Returns ids, titles, dates and what each is.',
    schema: z.object({ query: z.string().min(1).max(300) }),
    risk: 'safe',
    category: 'sonic',
    describe: (i) => ({ title: 'Find audio work', detail: i.query }),
    run: async (i, ctx) => {
      const r = svc(ctx).find(i.query, 8)
      if (!r.length) return `Nothing in Sonic Intelligence matches “${i.query}”.`
      return r.map((x) => `${x.kind} #${x.id} “${x.title}” (project #${x.projectId}, ${new Date(x.createdAt).toLocaleString()}): ${x.detail}`).join('\n')
    }
  }),
  defineTool({
    name: 'sonic_analyze',
    description: 'The measured analysis of a sound in Sonic Intelligence (by #id or name): pitch (Hz, note, cents), sound type (heuristic, labelled), level and LUFS, spectrum (partials, centroid, waveform shape), envelope, onsets, tempo, key, and what a composer could do with it.',
    schema: z.object({ sound: z.string().min(1).max(120) }),
    risk: 'safe',
    category: 'sonic',
    describe: (i) => ({ title: 'Analyse a sound', detail: i.sound }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const id = sound(ctx, i.sound)
      let a = s.analysis(id)
      if (!a) {
        const j = await s.wait(s.reanalyze(id).jobId)
        if (j.status !== 'completed') return `Analysis did not finish: ${j.error ?? j.status}.`
        a = s.analysis(id)!
      }
      const asset = s.asset(id)
      return [
        `“${asset.name}” (#${id}): ${a.identity.type} — ${a.identity.reasons.join('; ')}. (${a.identity.label})`,
        `Duration ${a.duration.toFixed(2)} s, ${a.sampleRate} Hz, ${a.channels} channel(s). Peak ${a.level.peakDb.toFixed(1)} dBFS, ${a.level.lufs.toFixed(1)} LUFS, crest ${a.level.crestDb.toFixed(1)} dB${a.level.clipping.count ? `, ${a.level.clipping.count} clipped samples` : ''}.`,
        a.pitch.f0 ? `Pitch: ${a.pitch.f0.toFixed(2)} Hz = ${a.pitch.note} (${a.pitch.cents! >= 0 ? '+' : ''}${a.pitch.cents} cents), confidence ${a.pitch.confidence.toFixed(2)}.` : 'No stable pitch.',
        `Spectrum: ${a.spectrum.shape}; centroid ${Math.round(a.spectrum.centroid)} Hz; partials ${a.spectrum.partials.slice(0, 6).map((p) => `${p.freq.toFixed(0)} Hz (${p.db.toFixed(0)} dB)`).join(', ') || 'none'}.`,
        `Envelope: attack ${(a.time.envelope.attack * 1000).toFixed(0)} ms, release ${(a.time.envelope.release * 1000).toFixed(0)} ms; ${a.time.onsets.length} onset(s); tempo ${a.time.tempo.bpm ? `${a.time.tempo.bpm} BPM` : a.time.tempo.note}.`,
        a.harmony.keyName && a.harmony.keyConfidence >= 0.1 ? `Key estimate: ${a.harmony.keyName} (confidence ${a.harmony.keyConfidence.toFixed(2)}).` : '',
        a.interpretation.length ? `Interpretation: ${a.interpretation.join(' ')}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'sonic_compose',
    description: `Compose an original piece with Sonic Intelligence, locally on this Mac: from a sound in the library (it becomes the motif, tonic and an instrument), from a MIDI idea, or from a description. Renders, mixes and masters it, and returns the composition id and how it was made. Genres: ${GENRES.map((g) => g.id).join(', ')}. Never reproduces existing songs.`,
    schema: z.object({
      sound: z.string().max(120).optional().describe('sound or MIDI file in the library (#id or name) to build from'),
      description: z.string().max(1000).optional().describe('style, mood, instruments, tempo, length'),
      genre: z.enum(genreIds).optional(),
      seconds: z.number().min(10).max(600).optional(),
      complexity: z.number().min(0).max(1).optional(),
      instruments: z.array(z.enum(instrumentIds)).max(10).optional(),
      title: z.string().max(120).optional(),
      project: z.string().max(120).optional()
    }),
    risk: 'safe',
    category: 'sonic',
    describe: (i) => ({ title: 'Compose music', detail: [i.genre, i.description, i.sound].filter(Boolean).join(' · ') }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const assetId = i.sound ? sound(ctx, i.sound) : null
      const pid = assetId ? s.asset(assetId).projectId : await project(ctx, i.project)
      const j = await s.wait(s.startComposition({ projectId: pid, assetId, direction: i.description ?? null, title: i.title ?? null, params: { genre: i.genre, duration: i.seconds, complexity: i.complexity, instrumentation: i.instruments } }).jobId)
      if (j.status !== 'completed') return `Composition ${j.status}: ${j.error ?? j.step}`
      const c = s.composition(Number(j.result!.compositionId))
      return [`Composed “${c.title}” (#${c.id}) — ${keyName(c.doc.key)}, ${c.doc.bpm} BPM, ${c.doc.meter[0]}/${c.doc.meter[1]}, ${c.doc.tracks.length} tracks, ${c.renderReport ? `${c.renderReport.seconds.toFixed(0)} s mastered to ${c.renderReport.lufs.toFixed(1)} LUFS` : 'not rendered'}. Open it in Sonic Intelligence → Composition Studio.`, ...c.doc.explain, ...c.licence.notes].join('\n')
    }
  }),
  defineTool({
    name: 'sonic_explain',
    description: 'Explain a Sonic Intelligence composition (#id or words from its title): form and progressions, every track (instrument, role, note count, mix), how each of the seven Sonic Engineer agents contributed, the comparison with the original sound, licensing, and revision history.',
    schema: z.object({ composition: z.string().min(1).max(120) }),
    risk: 'safe',
    category: 'sonic',
    describe: (i) => ({ title: 'Explain a composition', detail: i.composition }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const c = s.composition(composition(ctx, i.composition))
      const cmp = s.compare(c.id)
      return [
        `“${c.title}” (#${c.id}, revision ${c.revision}): ${keyName(c.doc.key)}, ${c.doc.bpm} BPM, ${c.doc.meter[0]}/${c.doc.meter[1]}, genre ${c.doc.params.genre}.`,
        `Form: ${c.doc.sections.map((x) => `${x.name} ${x.bars} bars (${x.progression.join('–')})`).join('; ')}.`,
        `Tracks: ${c.doc.tracks.map((t) => `${t.id} ${t.name} [${t.role}] ${t.notes.length} notes, ${t.mix.gainDb} dB, pan ${t.mix.pan}${t.mix.mute ? ', muted' : ''}${t.mix.solo ? ', solo' : ''}`).join('; ')}.`,
        `How it was made:\n${c.pipeline.map((p) => `• ${p.agent} — ${p.stage}: ${p.detail}`).join('\n')}`,
        cmp.notes.length ? `Original vs final: ${cmp.notes.join(' ')}` : '',
        `Licensing: ${c.licence.notes.join(' ')}`,
        `Revisions: ${s.revisions(c.id).slice(0, 6).map((r) => `${r.n}${r.label ? ` “${r.label}”` : ''} ${r.note}`).join('; ')}`
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'sonic_edit',
    description: 'Edit a Sonic Intelligence composition (each edit is a new revision; undo is available): change a track’s mix (gainDb, pan, mute, solo, reverb, delay), its instrument, regenerate a track or a section, transpose, change tempo, set the loudness target, or recompose with a different genre/complexity/length. Re-render afterwards to hear it.',
    schema: z.object({
      composition: z.string().min(1).max(120),
      action: z.enum(['mix', 'instrument', 'regenerate', 'regenerateSection', 'transpose', 'tempo', 'loudness', 'recompose', 'undo', 'redo']),
      track: z.string().max(80).optional().describe('track id (t1…) or words from its name'),
      section: z.string().max(80).optional().describe('section id (s1…) or name'),
      gainDb: z.number().min(-60).max(12).optional(),
      pan: z.number().min(-1).max(1).optional(),
      mute: z.boolean().optional(),
      solo: z.boolean().optional(),
      reverb: z.number().min(0).max(1).optional(),
      delay: z.number().min(0).max(1).optional(),
      instrument: z.enum(instrumentIds).optional(),
      semitones: z.number().int().min(-12).max(12).optional(),
      bpm: z.number().min(30).max(240).optional(),
      lufs: z.number().min(-30).max(-6).optional(),
      genre: z.enum(genreIds).optional(),
      complexity: z.number().min(0).max(1).optional(),
      seconds: z.number().min(10).max(600).optional()
    }),
    risk: 'safe',
    category: 'sonic',
    describe: (i) => ({ title: 'Edit composition', detail: `${i.action} ${i.track ?? i.section ?? ''}` }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const id = composition(ctx, i.composition)
      const c = s.composition(id)
      const tr = () => {
        const t = c.doc.tracks.find((x) => x.id === i.track || x.name.toLowerCase().includes((i.track ?? '').toLowerCase()))
        if (!i.track || !t) throw new Error(`Which track? ${c.doc.tracks.map((x) => `${x.id} ${x.name}`).join(', ')}`)
        return t.id
      }
      const sec = () => {
        const x = c.doc.sections.find((y) => y.id === i.section || y.name.toLowerCase() === (i.section ?? '').toLowerCase())
        if (!i.section || !x) throw new Error(`Which section? ${c.doc.sections.map((y) => `${y.id} ${y.name}`).join(', ')}`)
        return x.id
      }
      let r
      switch (i.action) {
        case 'mix':
          r = s.edit(id, { type: 'mix', trackId: tr(), mix: Object.fromEntries(Object.entries({ gainDb: i.gainDb, pan: i.pan, mute: i.mute, solo: i.solo, reverb: i.reverb, delay: i.delay }).filter(([, v]) => v !== undefined)) })
          break
        case 'instrument':
          if (!i.instrument) throw new Error('Which instrument?')
          r = s.edit(id, { type: 'instrument', trackId: tr(), instrument: i.instrument })
          break
        case 'regenerate':
          r = s.edit(id, { type: 'regenerate', trackId: tr(), sectionId: i.section ? sec() : null })
          break
        case 'regenerateSection':
          r = s.edit(id, { type: 'regenerateSection', sectionId: sec() })
          break
        case 'transpose':
          r = s.edit(id, { type: 'transpose', semitones: i.semitones ?? 0 })
          break
        case 'tempo':
          r = s.edit(id, { type: 'tempo', bpm: i.bpm ?? c.doc.bpm })
          break
        case 'loudness':
          r = s.edit(id, { type: 'master', master: { targetLufs: i.lufs ?? -14 } })
          break
        case 'recompose':
          r = s.edit(id, { type: 'recompose', params: Object.fromEntries(Object.entries({ genre: i.genre, complexity: i.complexity, duration: i.seconds }).filter(([, v]) => v !== undefined)) })
          break
        case 'undo':
          r = s.undo(id)
          break
        case 'redo':
          r = s.redo(id)
          break
      }
      const last = s.revisions(id).find((x) => x.current)
      return `“${r.title}” is now at revision ${r.revision}${last ? ` (${last.note})` : ''}. Render it to hear the change (sonic_render).`
    }
  }),
  defineTool({
    name: 'sonic_render',
    description: 'Render (synthesize, mix and master) a Sonic Intelligence composition’s current revision on this Mac and report loudness, true peak and per-track levels.',
    schema: z.object({ composition: z.string().min(1).max(120) }),
    risk: 'safe',
    category: 'sonic',
    describe: (i) => ({ title: 'Render composition', detail: i.composition }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const id = composition(ctx, i.composition)
      const j = await s.wait(s.render(id).jobId)
      if (j.status !== 'completed') return `Render ${j.status}: ${j.error ?? j.step}`
      const rep = s.composition(id).renderReport!
      return `Rendered ${rep.seconds.toFixed(1)} s: ${rep.lufs.toFixed(1)} LUFS, true peak ${rep.truePeakDb.toFixed(1)} dBTP, ${rep.clipping.count} clipped samples. ${rep.notes.join(' ')}`
    }
  }),
  defineTool({
    name: 'sonic_experiment',
    description: 'Run a Sound Laboratory experiment on a sound in the library and explain the mathematics: fft-roundtrip, stft-roundtrip, phase-scramble, additive-resynthesis, filter (type, freq, q, gain), convolve-room (seconds), resample (rate), time-stretch (factor), pitch-shift (semitones), synth (method: additive | subtractive | fm | wavetable | granular). The result is saved as a new sound.',
    schema: z.object({ sound: z.string().min(1).max(120), experiment: z.enum(['fft-roundtrip', 'stft-roundtrip', 'phase-scramble', 'additive-resynthesis', 'filter', 'convolve-room', 'resample', 'time-stretch', 'pitch-shift', 'synth']), params: z.record(z.string().max(20), z.union([z.number(), z.string().max(40)])).optional() }),
    risk: 'safe',
    category: 'sonic',
    describe: (i) => ({ title: 'Sound experiment', detail: `${i.experiment} on ${i.sound}` }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const j = await s.wait(s.experiment(sound(ctx, i.sound), i.experiment, i.params ?? {}).jobId)
      if (j.status !== 'completed') return `Experiment ${j.status}: ${j.error ?? j.step}`
      return [...(j.result!.explain as string[]), `Measurements: ${JSON.stringify(j.result!.metrics)}`, `Saved as sound #${String(j.result!.assetId)}.`].join('\n')
    }
  }),
  defineTool({
    name: 'sonic_import',
    description: 'Add an audio or MIDI file on this Mac to Sonic Intelligence (WAV, MP3, FLAC, AAC/M4A, AIFF, CAF, MIDI) and analyse it. State the rights if known (own / licensed / public-domain / unknown).',
    schema: z.object({ path: z.string().min(2).max(1000), project: z.string().max(120).optional(), rights: z.enum(['own', 'licensed', 'public-domain', 'unknown']).optional() }),
    risk: 'confirm',
    category: 'sonic',
    describe: (i) => ({ title: 'Import audio', detail: i.path }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const pid = await project(ctx, i.project)
      const r = await s.importFile({ projectId: pid, path: i.path, licence: i.rights ? { status: i.rights, holder: i.rights === 'own' ? 'You' : '', terms: 'Stated in conversation.' } : null })
      if (r.jobId) await s.wait(r.jobId)
      const a = r.asset.format === 'wav' ? s.analysis(r.asset.id) : null
      return `Imported “${r.asset.name}” as sound #${r.asset.id}${a ? `: ${a.identity.type}, ${a.pitch.note ?? 'unpitched'}, ${a.duration.toFixed(2)} s` : ''}.`
    }
  }),
  defineTool({
    name: 'sonic_export',
    description: 'Export a Sonic Intelligence composition to ~/Music/JARVIS: wav (16-bit), wav24, m4a (AAC), midi, or stems (one WAV per track plus the mix). MP3 is not available (no encoder on macOS).',
    schema: z.object({ composition: z.string().min(1).max(120), format: z.enum(['wav', 'wav24', 'm4a', 'midi', 'stems']) }),
    risk: 'confirm',
    category: 'sonic',
    describe: (i) => ({ title: 'Export composition', detail: `${i.composition} → ${i.format}` }),
    run: async (i, ctx) => {
      const r = await svc(ctx).exportComposition(composition(ctx, i.composition), { format: i.format })
      return [`Exported:\n${r.files.join('\n')}`, ...r.notes].join('\n')
    }
  }),
  defineTool({
    name: 'sonic_generate',
    description: 'Generate a sound effect (elevenlabs-sfx, 0.5–30 s) or instrumental music (elevenlabs-music, 3 s–10 min) with ElevenLabs into Sonic Intelligence, then analyse it. Uses credits from the user’s ElevenLabs plan, so it always asks first. Original prompts only (no reproducing existing songs).',
    schema: z.object({ model: z.enum(['elevenlabs-sfx', 'elevenlabs-music']), prompt: z.string().min(3).max(2000), seconds: z.number().min(0.5).max(600).optional(), project: z.string().max(120).optional() }),
    risk: 'always-confirm',
    category: 'sonic',
    describe: (i) => ({ title: 'Generate audio (ElevenLabs, uses credits)', detail: `${i.model}: ${i.prompt}` }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      const j = await s.wait(s.generate({ projectId: await project(ctx, i.project), model: i.model, prompt: i.prompt, seconds: i.seconds ?? null }).jobId)
      if (j.status !== 'completed') return `Generation ${j.status}: ${j.error ?? j.step}`
      const a = s.asset(Number(j.result!.assetId))
      return `Generated “${a.name}” (sound #${a.id}) with ${a.model}. Licence: ${a.licence.terms}`
    }
  })
]
