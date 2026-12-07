// Looksmaxxing Intelligence tools (personal presentation and care). No tool here can switch on the
// camera or send a photo anywhere: photos are taken by the user in the workspace, and any cloud
// processing asks for consent there. Advice is about care and style, never about judging appearance.
import { z } from 'zod'
import { defineTool, type Tool, type ToolContext } from './registry'
import type { LooksService } from '../looks/service'
import { HAIR_TERMS, ROUTINE_TEMPLATES, WELLNESS_GUIDE } from '@shared/looks/catalog'

const svc = (ctx: ToolContext): LooksService => {
  if (!ctx.looks) throw new Error('Looksmaxxing Intelligence runs in the JARVIS Mac app.')
  return ctx.looks
}
const open = (ctx: ToolContext, tab: string) => ctx.emit({ type: 'navigate', target: 'view:looks' as never, tab })

export const looksTools: Tool[] = [
  defineTool({
    name: 'looks_overview',
    description: 'Looksmaxxing Intelligence overview: today’s personal-care routines (done/due), the user’s stated preferences (hair, skin type, style), saved hairstyles, wardrobe size and insights. Use for “what’s on my grooming routine today”, “how’s my skincare going”.',
    schema: z.object({}),
    risk: 'safe',
    category: 'looks',
    describe: () => ({ title: 'Personal-care overview', detail: '' }),
    run: async (_i, ctx) => {
      const d = svc(ctx).dashboard()
      const p = d.profile
      return [
        `Routines: ${d.routines.map((r) => `${r.name} (${r.frequency}${r.reminder ? ` at ${r.reminder}` : ''}; ${r.doneToday ? 'done today' : 'not done today'}${r.rate30 !== null ? `; ${Math.round(r.rate30 * 100)}% of planned in 30 days` : ''})`).join('; ') || 'none yet'}.`,
        `Due today: ${d.dueToday.map((r) => r.name).join(', ') || 'nothing'}.`,
        `Preferences the user gave: hair ${p.hairTexture ?? '?'} / ${p.hairLength ?? '?'} length, maintenance ${p.maintenance ?? '?'}, skin ${p.skinType ?? '?'}, styles ${p.styles.join(', ') || '?'}, sensitivities ${p.sensitivities.join(', ') || 'none given'}${p.faceShape ? `, kept face-shape estimate: ${p.faceShape}` : ''}.`,
        `Saved hairstyles: ${d.hairstyles.map((h) => h.name).join(', ') || 'none'}. Wardrobe: ${d.wardrobeCount} items, ${d.outfitCount} outfits.`,
        d.insights.length ? `Insights: ${d.insights.join(' ')}` : ''
      ].filter(Boolean).join('\n')
    }
  }),
  defineTool({
    name: 'looks_hairstyles',
    description: 'Hairstyle suggestions from the user’s stated hair texture, preferred length, maintenance and (if they kept one) face-shape estimate, each with what to tell a barber and how to style it. Can also explain haircut terms. Never comment on attractiveness.',
    schema: z.object({ texture: z.enum(['straight', 'wavy', 'curly', 'coily']).optional(), length: z.enum(['short', 'medium', 'long']).optional(), maintenance: z.enum(['low', 'medium', 'high']).optional(), remember: z.boolean().default(false).describe('true only if the user asked to remember these hair preferences'), terms: z.boolean().default(false) }),
    risk: 'safe',
    category: 'looks',
    describe: () => ({ title: 'Hairstyle suggestions', detail: '' }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      if (i.remember && (i.texture || i.length || i.maintenance)) s.setProfile({ ...(i.texture ? { hairTexture: i.texture } : {}), ...(i.length ? { hairLength: i.length } : {}), ...(i.maintenance ? { maintenance: i.maintenance } : {}) })
      const before = s.profile()
      const recs = i.remember ? s.recommendations() : (await import('@shared/looks/catalog')).recommendHairstyles({ shape: before.faceShape, texture: i.texture ?? before.hairTexture, length: i.length ?? before.hairLength, maintenance: i.maintenance ?? before.maintenance }, 6)
      const lines = recs.map((h) => `• ${h.name} — ${h.description}${h.reasons.length ? ` (${h.reasons.join('; ')})` : ''}\n  Tell the barber: ${h.barber}\n  Styling: ${h.styling}`)
      if (i.terms) lines.push('', 'Haircut terms:', ...HAIR_TERMS.map((t) => `• ${t.term}: ${t.meaning}`))
      open(ctx, 'hair')
      return lines.join('\n')
    }
  }),
  defineTool({
    name: 'looks_save_hairstyle',
    description: 'Save a hairstyle reference to Looksmaxxing Intelligence (a catalogue style key from looks_hairstyles, or a name with a web link found by research).',
    schema: z.object({ name: z.string().max(80).optional(), catalog_key: z.string().max(40).optional(), url: z.string().url().optional(), notes: z.string().max(500).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'looks',
    describe: (i) => ({ title: 'Save hairstyle reference', detail: i.name ?? i.catalog_key ?? '' }),
    run: async (i, ctx) => {
      const h = svc(ctx).saveHairstyle({ name: i.name, catalogKey: i.catalog_key ?? null, url: i.url ?? null, notes: i.notes })
      return `Saved “${h.name}” to your hairstyle references.`
    }
  }),
  defineTool({
    name: 'looks_routine',
    description: `Personal-care routines (skin, hair, grooming, oral, nails, fragrance, wellness), tracked with reminders as Performance habits. op "list"; "create" from a template (${ROUTINE_TEMPLATES.map((t) => t.key).join(', ')}) or custom (name, steps, frequency, reminder HH:MM); "complete" (mark today done); "archive". Wellness routines never include weight, diet or body-fat targets.`,
    schema: z.object({ op: z.enum(['list', 'create', 'complete', 'undo', 'archive']), id: z.number().int().optional(), template: z.string().max(40).optional(), name: z.string().max(80).optional(), area: z.enum(['skin', 'hair', 'grooming', 'oral', 'nails', 'fragrance', 'wellness']).optional(), steps: z.array(z.string().max(200)).max(20).optional(), frequency: z.enum(['daily', 'weekly', 'weekdays']).optional(), times_per_week: z.number().int().min(1).max(7).optional(), days: z.array(z.number().int().min(0).max(6)).optional(), reminder: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'looks',
    escalate: (i) => i.op === 'archive',
    describe: (i) => ({ title: `Personal-care routine: ${i.op}`, detail: i.name ?? i.template ?? (i.id ? `#${i.id}` : '') }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      if (i.op === 'list') return s.routines().map((r) => `#${r.id} ${r.name} [${r.area}] — ${r.frequency}${r.reminder ? ` at ${r.reminder}` : ''}; ${r.doneToday ? 'done today' : 'not done today'}; steps: ${r.steps.join(' → ')}`).join('\n') || 'No routines yet.'
      if (i.op === 'create') {
        const r = s.createRoutine({ template: i.template, name: i.name, area: i.area, steps: i.steps, frequency: i.frequency, target: i.times_per_week, days: i.days, reminder: i.reminder })
        open(ctx, 'grooming')
        return `Created “${r.name}” (${r.frequency}${r.reminder ? `, reminder at ${r.reminder}` : ''}). It is tracked in Performance Intelligence and appears in the daily briefing when due.`
      }
      if (!i.id) throw new Error('Which routine? Give its id from list.')
      if (i.op === 'archive') {
        s.archiveRoutine(i.id)
        return `Archived routine #${i.id} (its history is kept).`
      }
      const r = s.completeRoutine(i.id, i.op === 'complete')
      return `${r.name}: ${r.doneToday ? 'marked done for today' : 'unmarked for today'}.`
    }
  }),
  defineTool({
    name: 'looks_ingredients',
    description: 'Explain a skincare/haircare product’s ingredient list: what each recognised ingredient generally does, irritation considerations, matches with sensitivities the user told JARVIS, and where it fits in a routine. Educational, not medical advice.',
    schema: z.object({ ingredients: z.string().min(3).max(20000) }),
    risk: 'safe',
    category: 'looks',
    describe: () => ({ title: 'Analyse ingredients', detail: '' }),
    run: async (i, ctx) => {
      const r = svc(ctx).analyzeText(i.ingredients)
      const known = r.ingredients.filter((x) => x.info).map((x) => `• ${x.name}: ${x.info!.does}${x.info!.note ? ` (${x.info!.note})` : ''}`)
      return [`${r.ingredients.length} ingredients, ${r.recognised} recognised.`, `Routine placement: ${r.placement}`, r.considerations.length ? `Considerations:\n${r.considerations.map((c) => `• ${c}`).join('\n')}` : 'No notable irritation considerations among recognised ingredients.', known.length ? `Recognised ingredients:\n${known.join('\n')}` : '', 'This is general information, not medical advice; for reactions or persistent skin problems see a pharmacist or doctor.'].filter(Boolean).join('\n\n')
    }
  }),
  defineTool({
    name: 'looks_wardrobe',
    description: 'The user’s digital wardrobe: op "list" items; "outfits" for an occasion (everyday, work, interview, date, party, formal-event, gym, outdoors) built from their own items; "check" how a set of item ids works together (colour coordination). About colours and dress level only.',
    schema: z.object({ op: z.enum(['list', 'outfits', 'check']), occasion: z.enum(['everyday', 'work', 'interview', 'date', 'party', 'formal-event', 'gym', 'outdoors']).optional(), season: z.enum(['warm', 'cold', 'any']).optional(), ids: z.array(z.number().int()).max(10).optional() }),
    risk: 'safe',
    category: 'looks',
    describe: (i) => ({ title: `Wardrobe: ${i.op}`, detail: i.occasion ?? '' }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      if (i.op === 'list') return s.wardrobe().map((w) => `#${w.id} ${w.name} — ${w.category}, ${w.colorNames.join('/')}, ${w.formality}, ${w.pattern}`).join('\n') || 'The wardrobe is empty; add items in Looksmaxxing Intelligence → Style & Wardrobe.'
      if (i.op === 'check') {
        const r = s.checkCombination(i.ids ?? [])
        return `${r.harmony.rating} (${r.harmony.scheme}): ${r.harmony.notes.join(' ')}`
      }
      const ideas = s.outfitIdeas(i.occasion ?? 'everyday', i.season ?? 'any')
      open(ctx, 'style')
      return ideas.map((o, n) => `${n + 1}. ${o.names.join(' + ')} — ${o.harmony.scheme}; ${o.why.join(' ')}`).join('\n') || 'No complete outfit for that occasion from the current wardrobe (it needs at least a top and bottom, or a dress, at that dress level).'
    }
  }),
  defineTool({
    name: 'looks_research_product',
    description: 'Research a grooming, skincare, haircare or clothing product objectively (ingredients/materials, price range and retailers, independent reviews, who it suits) with Web Intelligence in JARVIS’s visible browser.',
    schema: z.object({ query: z.string().min(3).max(200) }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'looks',
    describe: (i) => ({ title: 'Research product', detail: i.query }),
    run: async (i, ctx) => {
      const r = await svc(ctx).researchProduct(i.query)
      return `Started research task #${r.taskId} in Web Intelligence; results (with sources) appear there and in Research when it finishes.`
    }
  }),
  defineTool({
    name: 'looks_preference',
    description: 'Remember a personal-care or style preference the user explicitly asked JARVIS to remember (e.g. “I prefer fragrance-free products”, “I like a low-maintenance short cut”). Stored in long-term memory under personal care, where they can view, edit or delete it.',
    schema: z.object({ text: z.string().min(3).max(500), sensitivity: z.string().max(60).optional().describe('an ingredient to flag in future analyses, only if the user said so') }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'looks',
    describe: (i) => ({ title: 'Remember personal-care preference', detail: i.text }),
    run: async (i, ctx) => {
      const s = svc(ctx)
      if (i.sensitivity) s.setProfile({ sensitivities: [...new Set([...s.profile().sensitivities, i.sensitivity])] })
      return s.rememberPreference(i.text)
    }
  }),
  defineTool({
    name: 'looks_report',
    description: 'Weekly or monthly personal-care progress: routine consistency, saved styles and wardrobe. About habits, never appearance. Also returns general wellness guidance when asked.',
    schema: z.object({ period: z.enum(['week', 'month']).default('week'), wellness: z.boolean().default(false) }),
    risk: 'safe',
    category: 'looks',
    describe: (i) => ({ title: `Personal-care ${i.period} report`, detail: '' }),
    run: async (i, ctx) => {
      const r = svc(ctx).report(i.period)
      return i.wellness ? `${r.text}\n\nWellness guidance:\n${WELLNESS_GUIDE.map((g) => `${g.topic}: ${g.points.join(' ')}`).join('\n')}` : r.text
    }
  }),
  defineTool({
    name: 'looks_open',
    description: 'Open Looksmaxxing Intelligence at a module: dashboard, camera (guided photo capture — the user starts the camera themselves), face (face-shape estimate), hair, skin, grooming, style, wellness, products, progress, privacy.',
    schema: z.object({ module: z.enum(['dashboard', 'camera', 'face', 'hair', 'skin', 'grooming', 'style', 'wellness', 'products', 'progress', 'privacy']).default('dashboard') }),
    risk: 'safe',
    category: 'looks',
    describe: (i) => ({ title: 'Open Looksmaxxing Intelligence', detail: i.module }),
    run: async (i, ctx) => {
      open(ctx, i.module)
      return i.module === 'camera' ? 'Opened Camera Analysis. The camera stays off until the user presses Start camera there.' : `Opened Looksmaxxing Intelligence → ${i.module}.`
    }
  })
]
