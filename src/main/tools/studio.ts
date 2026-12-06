// VIDEO CREATION CENTRE tools: how the Brain runs a production collaboratively. JARVIS can start
// projects, draft the concept/script/storyboard, report state and problems, queue generation (always
// with the user's approval and the estimated cost on the approval card), render (after the user
// approved the final-render stage) and open the studio. It cannot approve stages on the user's behalf,
// publish anything, or spend without approval.
import { z } from 'zod'
import { CATEGORIES, CATEGORY_LABEL, STAGES, estimateUsd, storyboardSec, timelineDuration, type Aspect } from '@shared/studio'
import { defineTool, type Tool, type ToolContext } from './registry'

const st = (ctx: ToolContext) => {
  if (!ctx.studio) throw new Error('The Video Creation Centre runs in the JARVIS Mac app.')
  return ctx.studio
}
const ASPECT = z.enum(['16:9', '9:16', '1:1', '4:5', '21:9'])

function summary(ctx: ToolContext, id: number): string {
  const s = st(ctx)
  const p = s.get(id)
  const g = s.gates(id)
  const jobs = s.jobs(id, 20)
  const active = jobs.filter((j) => ['queued', 'submitting', 'running', 'downloading'].includes(j.status))
  const failed = jobs.filter((j) => j.status === 'failed').slice(0, 3)
  const shots = p.storyboard.scenes.flatMap((x) => x.shots)
  return [
    `Project #${p.id} “${p.name}” — ${CATEGORY_LABEL[p.category]}, ${p.aspect} ${p.resolution} ${p.fps} fps, status ${p.status}.`,
    p.concept.logline ? `Concept: ${p.concept.logline} (${p.concept.tone}; ~${p.concept.targetSec}s).` : 'No concept yet.',
    `Script: ${p.script.blocks.length} block(s). Storyboard: ${p.storyboard.scenes.length} scene(s), ${shots.length} shot(s), ~${Math.round(storyboardSec(p.storyboard))}s; ${shots.filter((x) => x.status === 'ready').length} shot(s) have footage.`,
    `Timeline: ${p.timeline.clips.length} clip(s), ${(timelineDuration(p.timeline) / 1000).toFixed(1)}s.`,
    `Approvals: ${STAGES.map((x) => `${x.label} ${g[x.id] ?? 'pending'}`).join(', ')}.`,
    active.length ? `Running: ${active.map((j) => `#${j.id} ${j.kind} (${j.provider}, ${j.status}${j.progress ? ` ${Math.round(j.progress * 100)}%` : ''})`).join('; ')}.` : 'No jobs running.',
    failed.length ? `Recent failures: ${failed.map((j) => `#${j.id} ${j.kind}: ${j.error}`).join('; ')}.` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export const studioTools: Tool[] = [
  defineTool({
    name: 'studio_projects',
    description: 'List the user’s video projects (Video Creation Centre) with status, or give the full production state of one project (concept, script, storyboard, timeline, approvals, running and failed jobs).',
    schema: z.object({ id: z.number().int().positive().optional() }),
    risk: 'safe',
    category: 'studio',
    describe: () => ({ title: 'Video projects', detail: '' }),
    run: async (i, ctx) => {
      if (i.id) return summary(ctx, i.id)
      const list = st(ctx).list()
      return list.length ? list.map((p) => `#${p.id} “${p.name}” — ${CATEGORY_LABEL[p.category]}, ${p.status}, ${(p.durationMs / 1000).toFixed(0)}s cut, ${p.assets} asset(s)${p.activeJobs ? `, ${p.activeJobs} job(s) running` : ''}, updated ${p.updatedAt.slice(0, 10)}`).join('\n') : 'No video projects yet.'
    }
  }),
  defineTool({
    name: 'studio_start',
    description: 'Start a new video production from the user’s idea: creates the project and drafts a concept (logline, audience, tone, format, length) for the user to review. Use for “make a video about…”, “help me make a TikTok…”. Then show it with studio_open.',
    schema: z.object({ idea: z.string().min(3).max(3000), name: z.string().max(120).optional(), category: z.enum(CATEGORIES).optional(), aspect: ASPECT.optional() }),
    risk: 'safe',
    category: 'studio',
    describe: (i) => ({ title: 'Start a video project', detail: i.idea.slice(0, 120) }),
    run: async (i, ctx) => {
      const s = st(ctx)
      const p = s.create({ name: i.name ?? 'Untitled production', category: i.category, aspect: i.aspect as Aspect | undefined, idea: i.idea })
      const d = await s.develop(p.id, i.idea, ctx.signal)
      ctx.emit({ type: 'studio-open', projectId: p.id, section: 'storyboard' })
      return { text: `Created project #${d.id} “${d.name}”. Concept (awaiting the user's approval): ${d.concept.logline} Audience: ${d.concept.audience}. Tone: ${d.concept.tone}. Format: ${d.concept.format}, ~${d.concept.targetSec}s. ${d.concept.notes}\nNext: the user approves the concept, then you can write the script (studio_draft).`, summary: 'Video project started' }
    }
  }),
  defineTool({
    name: 'studio_draft',
    description: 'Have the Creative Director draft the next creative document for a project: "script" (editable, needs the concept), "storyboard" (scenes, shots, prompts and continuity from the script), or "audio" (where narration, music and effects should go). The user reviews and approves each stage in the studio.',
    schema: z.object({ id: z.number().int().positive(), what: z.enum(['script', 'storyboard', 'audio']) }),
    risk: 'safe',
    category: 'studio',
    describe: (i) => ({ title: `Draft the ${i.what}`, detail: `project #${i.id}` }),
    run: async (i, ctx) => {
      const s = st(ctx)
      if (i.what === 'script') {
        if (!s.gateOpen(i.id, 'concept')) return 'The concept has not been approved yet. Ask the user to review and approve it in the Video Creation Centre (Storyboard Studio) first.'
        const p = await s.writeScript(i.id, ctx.signal)
        ctx.emit({ type: 'studio-open', projectId: i.id, section: 'storyboard' })
        return `Script drafted: ${p.script.blocks.length} blocks, ~${Math.round(p.script.blocks.reduce((t, b) => t + (b.sec ?? 0), 0))}s. The user can edit it, then approve the production plan.`
      }
      if (i.what === 'storyboard') {
        if (!s.gateOpen(i.id, 'plan')) return 'The production plan (script) has not been approved yet. Ask the user to approve it first.'
        const p = await s.buildStoryboard(i.id, ctx.signal)
        ctx.emit({ type: 'studio-open', projectId: i.id, section: 'storyboard' })
        return `Storyboard drafted: ${p.storyboard.scenes.length} scenes, ${p.storyboard.scenes.reduce((t, x) => t + x.shots.length, 0)} shots, ~${Math.round(storyboardSec(p.storyboard))}s, ${p.continuity.items.length} continuity item(s). The user should review and approve it before any footage is generated.`
      }
      const cues = await s.audioPlan(i.id, ctx.signal)
      return cues.length ? `Audio plan:\n${cues.map((c) => `• ${c.type} at ${c.startSec}s for ${c.durationSec}s: ${c.text}`).join('\n')}\nThe user can create these in the Audio Studio.` : 'No audio cues were suggested (is there a storyboard?).'
    }
  }),
  defineTool({
    name: 'studio_generate',
    description: 'Generate footage or a still for a storyboard shot (or a free prompt) with a configured provider. Costs money with paid providers: the approval card shows the estimate and the user must approve. Requires the storyboard stage to be approved. Use studio_providers first to see what is configured.',
    schema: z.object({
      id: z.number().int().positive(),
      kind: z.enum(['video', 'image']),
      provider: z.string().max(40),
      model: z.string().max(60),
      shotId: z.string().max(40).optional(),
      prompt: z.string().max(2000).optional().describe('Defaults to the shot’s prompt plus continuity'),
      seconds: z.number().int().min(1).max(15).optional()
    }),
    risk: 'always-confirm',
    category: 'studio',
    describe: (i, ctx) => {
      const s = st(ctx)
      const m = s.providerInfo().find((p) => p.id === i.provider)?.models.find((x) => x.id === i.model)
      const est = estimateUsd(m, { seconds: i.kind === 'video' ? i.seconds ?? m?.durations?.[0] : undefined, images: i.kind === 'image' ? 1 : undefined })
      return { title: `Generate ${i.kind} with ${i.provider} ${i.model}`, detail: `${est !== null ? `Estimated cost $${est.toFixed(2)}` : 'Paid generation (no published per-item price)'} · project #${i.id}${i.shotId ? ` · shot ${i.shotId}` : ''}`, why: 'Uses paid provider credits.', danger: true }
    },
    run: async (i, ctx) => {
      const s = st(ctx)
      if (!s.gateOpen(i.id, 'storyboard')) return 'The storyboard has not been approved yet. Ask the user to approve it before generating footage.'
      const p = s.get(i.id)
      const shot = p.storyboard.scenes.flatMap((x) => x.shots.map((sh) => ({ sh, scene: x }))).find((x) => x.sh.id === i.shotId)
      const prompt = i.prompt ?? (shot ? [shot.sh.prompt || shot.sh.description, s.continuityText(p, shot.sh.characters)].filter(Boolean).join('. ') : '')
      if (!prompt) return 'Give a prompt or a shotId from the storyboard.'
      // Approved on the card above: that is the user's confirmation of this paid job.
      const j = s.queueGeneration({ projectId: i.id, kind: i.kind, provider: i.provider, model: i.model, prompt, negativePrompt: shot?.sh.negativePrompt, seconds: i.seconds ?? shot?.sh.sec, sceneId: shot?.scene.id, shotId: shot?.sh.id, referenceIds: shot?.sh.referenceIds, confirm: true, origin: 'jarvis' })
      return { text: `Queued job #${j.id} (${j.provider} ${j.model}${j.estimateUsd !== null ? `, est. $${j.estimateUsd.toFixed(2)}` : ''}). It runs in the background; check with studio_projects. Do not say it is done until it succeeds.`, summary: 'Generation queued' }
    }
  }),
  defineTool({
    name: 'studio_providers',
    description: 'Which generation providers are configured for the Video Creation Centre (video, image, voice, sound, music), their models, durations, aspect ratios and published prices.',
    schema: z.object({}),
    risk: 'safe',
    category: 'studio',
    describe: () => ({ title: 'Studio providers', detail: '' }),
    run: async (_i, ctx) =>
      st(ctx)
        .providerInfo()
        .map((p) => `${p.id} (${p.name}): ${p.configured ? (p.enabled ? 'ready' : 'switched off') : 'not configured (needs an API key in Settings → Plugins & Integrations)'}. Models: ${p.models.map((m) => `${m.id} [${m.capabilities.join(', ')}${m.durations ? `; ${m.durations.join('/')}s` : ''}${m.ratios ? `; ${Object.keys(m.ratios).join(' ')}` : ''}${m.usdPerSecond !== undefined ? `; $${m.usdPerSecond}/s` : m.usdPerImage !== undefined ? `; $${m.usdPerImage}/image` : ''}]`).join(', ')}`)
        .join('\n')
  }),
  defineTool({
    name: 'studio_render',
    description: 'Render a project’s timeline to an MP4 in the background: "preview" (720p, any time) or "final" (full resolution; the user must have approved the Final render stage). The finished file is validated and saved to the Archive.',
    schema: z.object({ id: z.number().int().positive(), quality: z.enum(['preview', 'final']).default('preview') }),
    risk: 'confirm',
    category: 'studio',
    describe: (i) => ({ title: `Render ${i.quality}`, detail: `project #${i.id}` }),
    run: async (i, ctx) => {
      const s = st(ctx)
      const c = s.check(i.id)
      const errors = c.issues.filter((x) => x.level === 'error')
      if (errors.length) return `Cannot render yet: ${errors.map((e) => e.message).join(' ')}`
      const j = s.queueRender(i.id, { quality: i.quality, origin: 'jarvis' })
      return { text: `Render job #${j.id} started (${(c.durationMs / 1000).toFixed(1)}s). It will be in the Archive when it finishes and passes validation.`, summary: 'Render started' }
    }
  }),
  defineTool({
    name: 'studio_open',
    description: 'Open the Video Creation Centre on the user’s screen, optionally at a project and a section (overview, ai, editor, storyboard, audio, media, settings).',
    schema: z.object({ id: z.number().int().positive().optional(), section: z.enum(['overview', 'ai', 'editor', 'storyboard', 'audio', 'media', 'settings']).optional() }),
    risk: 'safe',
    category: 'studio',
    describe: () => ({ title: 'Open the Video Creation Centre', detail: '' }),
    run: async (i, ctx) => {
      ctx.emit({ type: 'studio-open', projectId: i.id, section: i.section })
      return 'Opened.'
    }
  }),
  defineTool({
    name: 'studio_remember_preference',
    description: 'Remember a creative preference the user stated for future videos (e.g. “I like warm film grain and slow push-ins”, “my Reels always have bold captions”). Project instructions still override it.',
    schema: z.object({ preference: z.string().min(3).max(300) }),
    risk: 'safe',
    category: 'studio',
    describe: (i) => ({ title: 'Remember a creative preference', detail: i.preference }),
    run: async (i, ctx) => st(ctx).rememberPreference(i.preference)
  })
]
