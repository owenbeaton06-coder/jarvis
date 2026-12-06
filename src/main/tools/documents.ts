// DOCUMENT CENTRE tools: how the Brain organizes files. "Organize this / do what you think is best"
// → documents_organize with the user's own words (delegation is checked in those words, not assumed).
// Specific instructions → documents_move, which follows them exactly and stops to ask when a
// destination is missing. Every reply is built from the verified report; nothing is claimed early.
import { z } from 'zod'
import { basename } from 'node:path'
import type { DocBatch, OrgReport } from '@shared/documents'
import { defineTool, type Tool, type ToolContext } from './registry'

const dc = (ctx: ToolContext) => {
  if (!ctx.documents) throw new Error('Document Centre runs in the JARVIS Mac app.')
  return ctx.documents
}
const short = (p: string) => p.replace(/^\/Users\/[^/]+/, '~')
const list = (xs: string[], n = 6) => xs.slice(0, n).join('; ') + (xs.length > n ? `; and ${xs.length - n} more` : '')

export function reportText(b: DocBatch): string {
  const r: OrgReport = b.report!
  const pending = b.ops.filter((o) => o.status === 'proposed')
  return [
    `Batch #${b.id} (${b.mode}${b.planner === 'ai' ? ', with JARVIS’s judgment' : ''}): analyzed ${r.analyzed} file(s); organized ${r.organized} (verified on disk).`,
    r.foldersCreated.length ? `Folders created: ${list(r.foldersCreated.map(short))}.` : '',
    r.renamed.length ? `Renamed: ${list(r.renamed.map((x) => `${basename(x.from)} → ${basename(x.to)}`))}.` : '',
    r.duplicates.length ? `Duplicates: ${list(r.duplicates.map((d) => `${basename(d.keep)} ×${d.copies.length + 1}`))}.` : '',
    r.versions.length ? `Several versions: ${list(r.versions.map((v) => basename(v.latest)))} (older ones go to “Older versions”).` : '',
    pending.length ? `Waiting for the user’s approval (${pending.length}): ${list(pending.map((o) => `${o.kind} ${basename(o.from ?? o.to ?? '')} — ${o.approval ?? o.reason}`))}.` : '',
    r.attention.length ? `Needs attention: ${list(r.attention.map((a) => `${basename(a.path)}: ${a.reason}`))}.` : '',
    r.untouched.length ? `Left untouched: ${r.untouched.length} (e.g. ${list(r.untouched.map((u) => `${basename(u.path)}: ${u.reason}`), 3)}).` : '',
    r.errors.length ? `Errors: ${list(r.errors.map((e) => `${basename(e.path)}: ${e.error}`))}.` : '',
    b.status === 'done' || b.status === 'partial' ? `It can be undone (documents_undo ${b.id}).` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export const documentTools: Tool[] = [
  defineTool({
    name: 'documents_status',
    description: 'Document Centre: the folders JARVIS may organize, open organization suggestions (clutter, duplicates, old versions, misplaced files, poor names) and recent batches.',
    schema: z.object({}),
    risk: 'safe',
    category: 'documents',
    describe: () => ({ title: 'Document Centre status', detail: '' }),
    run: async (_i, ctx) => {
      const d = dc(ctx)
      const folders = d.folders()
      if (!folders.length) return 'No folders are authorized for Document Centre yet. The user adds them in Document Centre (folder picker). Do not organize anything until they do.'
      const f = d.findings()
      const b = d.batches(3)
      return [
        `Authorized folders: ${folders.map((x) => `${short(x.path)}${x.watch ? ' (watched)' : ''}${x.exists ? '' : ' — missing'}`).join(', ')}.`,
        f.length ? `Suggestions:\n${f.map((x) => `#${x.id} ${x.title} in ${short(x.root)} — ${x.detail}`).join('\n')}` : 'No open suggestions.',
        b.length ? `Recent batches: ${b.map((x) => `#${x.id} ${x.mode} ${x.status} (${x.report?.organized ?? 0} organized)`).join('; ')}.` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'documents_organize',
    description:
      'Organize an authorized folder with JARVIS’s judgment: categorize, create folders, give poorly named files descriptive names, file older versions, find duplicates. Pass the user’s exact words in userWords: only if they delegated ("do what you think is best", "organize/clean up my …", "use your judgment") does it carry out the ordinary changes; otherwise it only makes a plan. Deleting (Trash), removing folders, and uncertain or high-impact moves always wait for the user’s approval.',
    schema: z.object({ folder: z.string().max(500).describe('An authorized folder (absolute path or ~/…)'), userWords: z.string().max(1000) }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'documents',
    describe: (i) => ({ title: 'Organize a folder', detail: `${i.folder}\n“${i.userWords}”`, reversible: 'Yes: every batch can be undone in Document Centre.' }),
    run: async (i, ctx) => {
      const d = dc(ctx)
      const path = i.folder.replace(/^~(?=\/|$)/, ctx.homeDir ?? '~')
      const root = d.roots().find((r) => r === path) ?? d.rootOf(path)
      if (!root) return `“${i.folder}” is not authorized for Document Centre. Authorized: ${d.roots().map(short).join(', ') || 'none'}. Ask the user to add it in Document Centre.`
      const b = await d.organize(root, i.userWords)
      ctx.emit({ type: 'navigate', target: 'view:documents' as never, tab: String(b.id) })
      if (b.status === 'planned') return { text: `Plan only (the user did not hand over judgment): ${b.ops.length} step(s) proposed, nothing changed yet. They can review it in Document Centre, or tell you to go ahead.\n${reportText(b)}`, summary: 'Organization planned' }
      return { text: `Organized ${b.report!.organized} file(s).\n${reportText(b)}`, summary: `Organized ${b.report!.organized} files` }
    }
  }),
  defineTool({
    name: 'documents_move',
    description:
      'Follow a specific instruction exactly: move (and optionally rename) these files to this folder. Use documents_find first to get exact paths. If the destination folder does not exist, this returns without changing anything: ask the user whether to create it, then call again with createDestination: true. Never substitute a different destination.',
    schema: z.object({
      files: z.array(z.string().max(1000)).min(1).max(500),
      destination: z.string().max(1000),
      createDestination: z.boolean().default(false),
      rename: z.array(z.object({ from: z.string().max(1000), to: z.string().max(255) })).max(500).optional(),
      instruction: z.string().max(1000).describe('The user’s instruction, for the activity log')
    }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'documents',
    describe: (i) => ({ title: `Move ${i.files.length} file(s)`, detail: `→ ${i.destination}${i.createDestination ? ' (create it)' : ''}`, reversible: 'Yes: undo in Document Centre.' }),
    run: async (i, ctx) => {
      const d = dc(ctx)
      const home = (p: string) => p.replace(/^~(?=\/|$)/, ctx.homeDir ?? '~')
      const plan = await d.planExplicit({ files: i.files.map(home), destination: home(i.destination), createDestination: i.createDestination, rename: i.rename?.map((r) => ({ from: home(r.from), to: r.to })), instruction: i.instruction })
      if ('needs' in plan) return plan.message
      const b = await d.execute(plan.id, { delegated: false, approveAll: true })
      return { text: reportText(b), summary: `Moved ${b.report!.organized} file(s)` }
    }
  }),
  defineTool({
    name: 'documents_find',
    description: 'Find files by name (or a pattern like *.pdf) inside the folders authorized for Document Centre. Returns exact paths for documents_move.',
    schema: z.object({ query: z.string().min(1).max(200) }),
    risk: 'safe',
    category: 'documents',
    describe: (i) => ({ title: 'Find files', detail: i.query }),
    run: async (i, ctx) => {
      const f = await dc(ctx).find(i.query)
      return f.length ? f.map((x) => `${x.path} (${(x.size / 1024).toFixed(0)} KB, modified ${x.mtime.slice(0, 10)})`).join('\n') : 'No matching files in the authorized folders.'
    }
  }),
  defineTool({
    name: 'documents_approve',
    description: 'Carry out steps of a batch that were waiting for approval (e.g. move duplicates to the Trash, remove empty folders, uncertain moves), after the user approved them. Use "all" only if the user approved everything.',
    schema: z.object({ batchId: z.number().int().positive(), steps: z.union([z.literal('all'), z.array(z.string().max(20)).max(500)]) }),
    risk: 'always-confirm',
    category: 'documents',
    describe: (i, ctx) => {
      const b = dc(ctx).batch(i.batchId)
      const ops = b.ops.filter((o) => o.status === 'proposed' && (i.steps === 'all' || i.steps.includes(o.id)))
      const trash = ops.filter((o) => o.kind === 'trash').length
      return { title: `Approve ${ops.length} step(s)`, detail: ops.slice(0, 12).map((o) => `${o.kind} ${basename(o.from ?? o.to ?? '')}`).join('\n'), danger: trash > 0, why: trash ? `${trash} file(s) go to the Trash (recoverable from Finder).` : undefined }
    },
    run: async (i, ctx) => {
      const d = dc(ctx)
      const b = await d.execute(i.batchId, { delegated: false, approveAll: i.steps === 'all', approve: i.steps === 'all' ? [] : i.steps })
      return { text: reportText(b), summary: 'Approved steps done' }
    }
  }),
  defineTool({
    name: 'documents_undo',
    description: 'Undo an organization batch (default: the most recent): moves files back where they were and removes folders it created if they are empty.',
    schema: z.object({ batchId: z.number().int().positive().optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'documents',
    describe: (i) => ({ title: 'Undo organization', detail: i.batchId ? `batch #${i.batchId}` : 'most recent batch' }),
    run: async (i, ctx) => {
      const d = dc(ctx)
      const id = i.batchId ?? d.batches(10).find((b) => (b.status === 'done' || b.status === 'partial') && !b.undoneAt)?.id
      if (!id) return 'There is nothing to undo.'
      const r = await d.undo(id)
      return `Restored ${r.restored} item(s) from batch #${id}.${r.problems.length ? ` Notes: ${r.problems.join('; ')}.` : ''}`
    }
  }),
  defineTool({
    name: 'documents_suggestions',
    description: 'Act on an organization suggestion from monitoring: "approve" (make a plan for the user to review), "delegate" (fix it with JARVIS’s judgment now; risky steps still wait), or "reject" (stop suggesting it).',
    schema: z.object({ id: z.number().int().positive(), decision: z.enum(['approve', 'delegate', 'reject']) }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'documents',
    describe: (i) => ({ title: `${i.decision} suggestion`, detail: `#${i.id}` }),
    run: async (i, ctx) => {
      const b = await dc(ctx).resolveFinding(i.id, i.decision)
      return b ? reportText(b) : 'Suggestion dismissed; JARVIS will only raise it again if the problem grows.'
    }
  }),
  defineTool({
    name: 'documents_preferences',
    description: 'The user’s organization preferences: list them, set one ("put receipts in Finance/Receipts" → destination receipts=Finance/Receipts; "name files with the date first" → naming=date-title; "never touch my Clients folder" → keep), remove one, or reset all.',
    schema: z.object({
      action: z.enum(['list', 'set', 'remove', 'reset']),
      kind: z.enum(['destination', 'naming', 'keep', 'classify']).optional(),
      match: z.string().max(300).optional().describe('destination: a category; naming: "*"; keep: a folder path; classify: a file-name pattern'),
      value: z.string().max(300).optional().describe('destination: folder (relative to the authorized folder); naming: keep | title | date-title | title-date; classify: a category'),
      id: z.number().int().optional()
    }),
    risk: 'safe',
    category: 'documents',
    describe: (i) => ({ title: 'Organization preferences', detail: i.action }),
    run: async (i, ctx) => {
      const d = dc(ctx)
      if (i.action === 'reset') return (d.resetPrefs(), 'All organization preferences were reset.')
      if (i.action === 'remove' && i.id) return (d.deletePref(i.id), 'Removed.')
      if (i.action === 'set') {
        if (!i.kind || !i.match || (i.kind !== 'keep' && !i.value)) return 'Give kind, match and value.'
        d.setPref({ kind: i.kind, match: i.kind === 'naming' ? '*' : i.match, value: i.value ?? 'keep', source: 'user' })
      }
      const p = d.prefs()
      return p.length ? p.map((x) => `#${x.id} ${x.kind}: ${x.match} → ${x.value} (${x.source})`).join('\n') : 'No preferences yet.'
    }
  })
]
