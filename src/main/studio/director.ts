// The Creative Director: JARVIS's production intelligence for the Video Creation Centre. It drafts
// (concept, script, storyboard, continuity, prompt improvements, audio placement) through the existing
// AI provider; everything it returns is a proposal the user edits and approves. Remembered creative
// preferences inform it, but the project's own instructions always win.
import { CATEGORY_LABEL, newScene, newShot, uid, type Concept, type Continuity, type Project, type Scene, type Script, type ScriptBlock } from '@shared/studio'

export interface DirectorDeps {
  complete: (p: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }) => Promise<string>
  /** Remembered creative preferences relevant to video (from JARVIS Memory). */
  preferences: () => Promise<string[]>
}

const SYSTEM = `You are the Creative Director of J.A.R.V.I.S.'s Video Creation Centre: an experienced film director, screenwriter and editor.
- Produce practical, shootable plans for AI video generation and editing: concrete visuals, clear camera language, realistic durations.
- Respect the requested format (aspect ratio, platform, length). Short-form vertical video needs a hook in the first 2 seconds.
- Never depict real, identifiable people doing things they did not do, never create deceptive content, nothing sexual involving minors, nothing hateful.
- The user's instructions and project settings override any remembered preference.
- Reply with JSON only, exactly in the requested shape. No markdown fences, no commentary.`

function json<T>(text: string): T {
  const s = text.replace(/```(?:json)?/g, '')
  const start = s.search(/[[{]/)
  if (start < 0) throw new Error('The Creative Director did not return a plan. Try again.')
  const open = s[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inStr = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === open) depth++
    else if (c === close && --depth === 0) return JSON.parse(s.slice(start, i + 1)) as T
  }
  throw new Error('The Creative Director’s plan was cut off. Try again.')
}

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const n = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)

export class CreativeDirector {
  constructor(private d: DirectorDeps) {}

  private async ask<T>(prompt: string, maxTokens: number, signal?: AbortSignal): Promise<T> {
    const prefs = await this.d.preferences().catch(() => [])
    const full = `${prefs.length ? `The user's remembered creative preferences (use when they fit; the project's instructions win):\n${prefs.map((p) => `- ${p}`).join('\n')}\n\n` : ''}${prompt}`
    let last: unknown
    for (let i = 0; i < 2; i++) {
      try {
        return json<T>(await this.d.complete({ system: SYSTEM, prompt: full, maxTokens, signal }))
      } catch (e) {
        last = e
      }
    }
    throw last instanceof Error ? last : new Error(String(last))
  }

  private brief(p: Project): string {
    return `Project: "${p.name}" — ${CATEGORY_LABEL[p.category]}, ${p.aspect}, ${p.resolution}, ${p.fps} fps.${p.description ? `\nDescription: ${p.description}` : ''}${p.concept.idea ? `\nIdea: ${p.concept.idea}` : ''}${p.concept.logline ? `\nLogline: ${p.concept.logline}\nAudience: ${p.concept.audience}\nTone: ${p.concept.tone}\nTarget length: ${p.concept.targetSec} s` : ''}`
  }

  /** Idea → concept (logline, audience, tone, format, target length). */
  async concept(p: Project, idea: string, signal?: AbortSignal): Promise<Concept & { title: string }> {
    const o = await this.ask<Record<string, unknown>>(
      `${this.brief(p)}\n\nDevelop this idea into a concept: ${idea}\n\nJSON: {"title": short working title, "logline": one sentence, "audience": who it is for, "tone": a few words, "format": how it is structured (e.g. "3-act short", "listicle with 5 beats"), "targetSec": total seconds (number), "notes": key creative choices and open questions in 2-4 sentences}`,
      900,
      signal
    )
    return { idea, title: str(o.title, 120) || p.name, logline: str(o.logline, 400), audience: str(o.audience, 200), tone: str(o.tone, 200), format: str(o.format, 200), targetSec: n(o.targetSec, 60, 5, 3600), notes: str(o.notes, 1500) }
  }

  /** Concept → editable script (headings, action, dialogue, narration, sound and music cues, timings). */
  async script(p: Project, signal?: AbortSignal): Promise<Script> {
    const o = await this.ask<{ title?: string; blocks?: Record<string, unknown>[] }>(
      `${this.brief(p)}${p.concept.notes ? `\nNotes: ${p.concept.notes}` : ''}\n\nWrite the script. JSON: {"title": string, "blocks": [{"type": "heading"|"action"|"dialogue"|"narration"|"sound"|"music"|"note", "text": string, "character"?: string (dialogue only), "sec"?: estimated seconds}]}. Start each scene with a "heading" block (e.g. "EXT. BEACH — SUNSET"). Keep total timing near ${p.concept.targetSec || 60} seconds.`,
      3500,
      signal
    )
    const types = ['heading', 'action', 'dialogue', 'narration', 'sound', 'music', 'note']
    const blocks: ScriptBlock[] = (o.blocks ?? [])
      .filter((b) => types.includes(String(b.type)) && str(b.text))
      .slice(0, 300)
      .map((b) => ({ id: uid('b'), type: b.type as ScriptBlock['type'], text: str(b.text, 4000), ...(b.character ? { character: str(b.character, 80) } : {}), ...(typeof b.sec === 'number' ? { sec: n(b.sec, 3, 0.5, 600) } : {}) }))
    if (!blocks.length) throw new Error('The Creative Director returned an empty script. Try again.')
    return { title: str(o.title, 160) || p.name, blocks, updatedAt: new Date().toISOString() }
  }

  /** Script → storyboard (scenes and shots with camera, lighting, environment and generation prompts) and continuity. */
  async storyboard(p: Project, signal?: AbortSignal): Promise<{ scenes: Scene[]; continuity: Continuity }> {
    const script = p.script.blocks.map((b) => `${b.type.toUpperCase()}${b.character ? ` (${b.character})` : ''}${b.sec ? ` [${b.sec}s]` : ''}: ${b.text}`).join('\n')
    const o = await this.ask<{ style?: Record<string, unknown>; items?: Record<string, unknown>[]; scenes?: Record<string, unknown>[] }>(
      `${this.brief(p)}\n\nScript:\n${script || '(no script yet: plan from the concept)'}\n\nBreak this into a storyboard for AI video generation. JSON: {"style": {"visual": overall visual style, "palette": colour palette, "lighting": lighting style, "camera": camera language, "grade": colour grade}, "items": [{"kind": "character"|"environment"|"prop", "name": string, "description": precise appearance/clothing/look to keep consistent}], "scenes": [{"name": string, "description": string, "location": string, "narration": spoken narration for this scene or "", "dialogue": dialogue or "", "sfx": sound effects or "", "music": music direction or "", "shots": [{"description": what we see, "camera": angle/lens, "movement": camera movement, "lighting": string, "environment": string, "characters": [names from items], "sec": seconds (2-10), "prompt": a complete, self-contained generation prompt including style, subject, action, setting, camera and lighting (repeat character descriptions; do not refer to other shots), "negativePrompt": things to avoid or ""}]}]}. 2–6 shots per scene. Fictional characters only unless the user supplied references.`,
      6000,
      signal
    )
    const items = (o.items ?? []).slice(0, 40).map((i) => ({ id: uid('ci'), kind: (['character', 'environment', 'prop'].includes(String(i.kind)) ? i.kind : 'prop') as 'character', name: str(i.name, 80), description: str(i.description, 800), referenceIds: [], consent: 'fictional' as const }))
    const byName = new Map(items.map((i) => [i.name.toLowerCase(), i.id]))
    const scenes = (o.scenes ?? []).slice(0, 60).map((s) =>
      newScene({
        name: str(s.name, 120) || 'Scene',
        description: str(s.description, 1500),
        location: str(s.location, 200),
        narration: str(s.narration, 3000),
        dialogue: str(s.dialogue, 3000),
        sfx: str(s.sfx, 500),
        music: str(s.music, 500),
        shots: ((s.shots as Record<string, unknown>[]) ?? []).slice(0, 12).map((h) =>
          newShot({
            description: str(h.description, 1000),
            camera: str(h.camera, 200),
            movement: str(h.movement, 200),
            lighting: str(h.lighting, 200),
            environment: str(h.environment, 300),
            characters: ((h.characters as unknown[]) ?? []).map((c) => byName.get(String(c).toLowerCase())).filter((x): x is string => !!x),
            sec: n(h.sec, 4, 1, 20),
            prompt: str(h.prompt, 2000),
            negativePrompt: str(h.negativePrompt, 500)
          })
        )
      })
    )
    if (!scenes.length) throw new Error('The Creative Director returned no scenes. Try again.')
    const st = o.style ?? {}
    return { scenes, continuity: { items, style: { visual: str(st.visual, 300), palette: str(st.palette, 200), lighting: str(st.lighting, 200), camera: str(st.camera, 200), grade: str(st.grade, 200) } } }
  }

  /** Improve a generation prompt; the original is kept and the result is shown for approval. */
  async enhance(prompt: string, ctx: { project?: Project; kind: 'video' | 'image'; continuity?: string }, signal?: AbortSignal): Promise<{ prompt: string; negative: string; changes: string[]; missing: string[] }> {
    const o = await this.ask<Record<string, unknown>>(
      `${ctx.project ? `${this.brief(ctx.project)}\n` : ''}${ctx.continuity ? `Keep consistent with: ${ctx.continuity}\n` : ''}Improve this ${ctx.kind} generation prompt for clarity and visual direction (subject, action, setting, composition, camera angle and movement, lens, lighting, mood, style). Keep the user's intent exactly; do not add real people or brands.\n\nPrompt: ${prompt}\n\nJSON: {"prompt": the optimized prompt (under 900 characters), "negative": things to avoid or "", "changes": [short list of what you improved], "missing": [questions about information that would help, if any]}`,
      1200,
      signal
    )
    return { prompt: str(o.prompt, 1000) || prompt, negative: str(o.negative, 500), changes: ((o.changes as unknown[]) ?? []).map((x) => str(x, 200)).filter(Boolean).slice(0, 8), missing: ((o.missing as unknown[]) ?? []).map((x) => str(x, 200)).filter(Boolean).slice(0, 6) }
  }

  /** Where narration, music and sound effects should go, from scene timing and content. */
  async audioPlan(p: Project, signal?: AbortSignal): Promise<{ type: 'voice' | 'music' | 'sfx'; sceneId: string; startSec: number; durationSec: number; text: string }[]> {
    let t = 0
    const scenes = p.storyboard.scenes.map((s) => {
      const d = s.shots.reduce((a, b) => a + b.sec, 0)
      const line = `${s.id} @${t}s for ${d}s: ${s.name}. ${s.description}${s.narration ? ` Narration: ${s.narration}` : ''}${s.sfx ? ` SFX: ${s.sfx}` : ''}${s.music ? ` Music: ${s.music}` : ''}`
      t += d
      return line
    })
    const o = await this.ask<{ cues?: Record<string, unknown>[] }>(
      `${this.brief(p)}\n\nScenes:\n${scenes.join('\n')}\n\nRecommend audio placement. JSON: {"cues": [{"type": "voice"|"music"|"sfx", "sceneId": id from above, "startSec": seconds from the start of the video, "durationSec": number, "text": the narration to speak (voice), or a description of the music/sound effect to create}]}. Narration lines must fit their scene's time (about 2.5 words per second).`,
      2500,
      signal
    )
    const ids = new Set(p.storyboard.scenes.map((s) => s.id))
    return (o.cues ?? [])
      .filter((c) => ['voice', 'music', 'sfx'].includes(String(c.type)) && ids.has(String(c.sceneId)) && str(c.text))
      .slice(0, 80)
      .map((c) => ({ type: c.type as 'voice', sceneId: String(c.sceneId), startSec: n(c.startSec, 0, 0, 36000), durationSec: n(c.durationSec, 5, 0.5, 600), text: str(c.text, 3000) }))
  }
}
