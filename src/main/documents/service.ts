// DOCUMENT CENTRE: JARVIS's document organizer. It works only inside folders the user authorized for
// organizing (chosen with the macOS folder picker), never follows symbolic links, never overwrites,
// never deletes (duplicates go to the Trash, only with approval), verifies every operation on disk,
// logs everything and can undo a batch.
//
// Two modes: delegated judgment ("organize this for me") plans and carries out ordinary changes on
// its own, holding back only destructive, high-impact or uncertain ones; explicit instructions follow
// exactly what the user asked and stop to ask when a destination is missing or a request is ambiguous.
import { createHash } from 'node:crypto'
import { constants, createReadStream, existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, realpath, rename, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import {
  CATEGORY_FOLDER,
  classify,
  emptyReport,
  inside,
  isDelegation,
  poorlyNamed,
  proposeName,
  versionStem,
  type BatchMode,
  type DocBatch,
  type DocCategory,
  type DocFile,
  type DocFinding,
  type DocFolder,
  type DocOp,
  type DocPreference,
  type FindingKind,
  type NamingStyle,
  type OrgReport
} from '@shared/documents'
import { sensitiveKinds } from '@shared/fileintel'
import type { MainEvent } from '@shared/types'
import type { Db } from '../db/client'
import { now } from '../db/client'

export interface DocDeps {
  db: Db
  homeDir: string
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  /** Text of a document (PDF, Word, Pages, RTF, text…) or throws. */
  readText?: (path: string) => Promise<string>
  /** Move a file to the macOS Trash (recoverable). */
  trash: (path: string) => Promise<void>
  /** AI judgment: categories and descriptive titles for files the rules are unsure about. */
  judge?: (files: { id: string; name: string; folder: string; ext: string; guess: string; text: string }[]) => Promise<{ id: string; category?: string; title?: string }[]>
  /** Why files may not be changed right now (read-only mode), or null. */
  blocked?: () => string | null
  /** Tell the user about new problems. */
  notify?: (title: string, body: string) => void
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', 'Library', '__pycache__', '.venv', 'venv', 'Pods', 'DerivedData', '.Trash'])
const PACKAGE = /\.(app|photoslibrary|musiclibrary|tvlibrary|fcpbundle|lrdata|lrlibrary|bundle|framework|xcodeproj|xcworkspace|pages|numbers|key|rtfd|imovielibrary|logicx)$/i
const PROJECT_MARKERS = ['.git', 'package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml', 'Package.swift', 'Gemfile', 'pom.xml', 'build.gradle', 'Makefile']
const TEXT_EXT = new Set(['pdf', 'doc', 'docx', 'pages', 'rtf', 'txt', 'md', 'odt'])
const MAX_FILES = 4000

export interface ScanResult {
  root: string
  files: DocFile[]
  emptyDirs: string[]
  /** Folders left alone as units (projects, app packages). */
  kept: { path: string; reason: string }[]
  symlinks: string[]
  denied: string[]
  truncated: boolean
}

type OpRow = { id: number; batch_id: number; op_key: string; seq: number; kind: DocOp['kind']; src: string | null; dst: string | null; reason: string; confidence: number; needs_approval: number; approval: string | null; status: DocOp['status']; error: string | null; size: number | null; meta: string | null }

export class DocumentService {
  private scanning = false

  constructor(private d: DocDeps) {}

  private get db() {
    return this.d.db.$raw
  }

  // ---------------------------------------------------------------- authorized folders

  folders(): DocFolder[] {
    const rows = this.db.prepare('SELECT * FROM doc_folders ORDER BY path').all() as { path: string; watch: number; last_scan: string | null; files: number | null }[]
    return rows.map((r) => ({ path: r.path, exists: existsSync(r.path), watch: !!r.watch, lastScan: r.last_scan, files: r.files, openFindings: (this.db.prepare(`SELECT count(*) AS n FROM doc_findings WHERE root = ? AND status = 'open'`).get(r.path) as { n: number }).n }))
  }

  /** `path` must come from the user (the folder picker). The home folder and system folders are refused. */
  async addFolder(path: string, watch = true): Promise<DocFolder[]> {
    const real = await realpath(resolve(path))
    if (real === this.d.homeDir || real === '/' || real === '/Volumes' || real === '/Users' || /^\/(System|Library|Applications|usr|bin|sbin|etc|opt|cores|private\/(?:etc|var\/(?:db|root|log)|tmp$))(\/|$)/.test(real) || inside(join(this.d.homeDir, 'Library'), real)) throw new Error('Choose a specific folder (like Downloads, Desktop or Documents), not your whole home folder or a system folder.')
    const st = await stat(real)
    if (!st.isDirectory()) throw new Error('That is not a folder.')
    this.db.prepare('INSERT INTO doc_folders (path, watch, added_at) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET watch = excluded.watch').run(real, watch ? 1 : 0, now())
    this.changed('folders')
    return this.folders()
  }
  removeFolder(path: string): void {
    this.db.prepare('DELETE FROM doc_folders WHERE path = ?').run(path)
    this.db.prepare(`UPDATE doc_findings SET status = 'resolved', updated_at = ? WHERE root = ? AND status = 'open'`).run(now(), path)
    this.changed('folders')
  }
  setWatch(path: string, watch: boolean): void {
    this.db.prepare('UPDATE doc_folders SET watch = ? WHERE path = ?').run(watch ? 1 : 0, path)
    this.changed('folders')
  }
  roots(): string[] {
    return this.folders().filter((f) => f.exists).map((f) => f.path)
  }
  /** The authorized root containing `p`, or null. */
  rootOf(p: string): string | null {
    return this.roots().find((r) => inside(r, p)) ?? null
  }

  private changed(what: string): void {
    void what
    this.d.emit({ type: 'data-changed', entity: 'documents' })
  }

  // ---------------------------------------------------------------- scanning

  async scan(root: string, o: { readText?: boolean; maxDepth?: number } = {}): Promise<ScanResult> {
    if (!this.roots().includes(root)) throw new Error('That folder is not authorized for Document Centre.')
    const res: ScanResult = { root, files: [], emptyDirs: [], kept: [], symlinks: [], denied: [], truncated: false }
    const walk = async (dir: string, depth: number): Promise<number> => {
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        res.denied.push(dir)
        return 1
      }
      const visible = entries.filter((e) => !e.name.startsWith('.') && e.name !== 'Icon\r')
      if (dir !== root && entries.some((e) => PROJECT_MARKERS.includes(e.name))) {
        res.kept.push({ path: dir, reason: 'a project folder (code or a repository): kept as it is' })
        return 1
      }
      if (!visible.length && dir !== root) {
        res.emptyDirs.push(dir)
        return 0
      }
      let count = 0
      for (const e of visible) {
        if (res.files.length >= MAX_FILES) {
          res.truncated = true
          break
        }
        const p = join(dir, e.name)
        let st
        try {
          st = await lstat(p)
        } catch {
          res.denied.push(p)
          continue
        }
        // Symbolic links are never followed (they could point outside the authorized folder).
        if (st.isSymbolicLink()) {
          res.symlinks.push(p)
          count++
          continue
        }
        if (st.isDirectory()) {
          if (PACKAGE.test(e.name)) {
            if (/\.(pages|numbers|key|rtfd)$/i.test(e.name)) res.files.push(this.fileOf(root, p, st))
            else res.kept.push({ path: p, reason: 'an app or library package: never reorganized' })
            count++
            continue
          }
          if (SKIP_DIRS.has(e.name) || depth >= (o.maxDepth ?? 6)) {
            res.kept.push({ path: p, reason: SKIP_DIRS.has(e.name) ? 'a system or tooling folder' : 'nested too deep to scan' })
            count++
            continue
          }
          count += (await walk(p, depth + 1)) > 0 ? 1 : 0
          continue
        }
        if (!st.isFile()) continue
        res.files.push(this.fileOf(root, p, st))
        count++
      }
      return count
    }
    await walk(root, 0)
    if (o.readText && this.d.readText) {
      for (const f of res.files.filter((x) => TEXT_EXT.has(x.ext.toLowerCase()) && x.size < 25_000_000).slice(0, 400)) {
        try {
          f.text = (await this.d.readText(f.path)).slice(0, 2500)
        } catch {
          /* unreadable or a scan: classify by name */
        }
      }
    }
    this.db.prepare('UPDATE doc_folders SET last_scan = ?, files = ? WHERE path = ?').run(now(), res.files.length, root)
    return res
  }

  private fileOf(root: string, p: string, st: { size: number; mtime: Date; birthtime: Date }): DocFile {
    const name = basename(p)
    return { path: p, rel: relative(root, p), root, name, ext: extname(name).slice(1), size: st.size, mtime: st.mtime.toISOString(), birthtime: (st.birthtime.getTime() > 0 ? st.birthtime : st.mtime).toISOString() }
  }

  /** Identical files (same size, then same SHA-256). */
  async duplicates(files: DocFile[]): Promise<{ keep: string; copies: string[] }[]> {
    const bySize = new Map<number, DocFile[]>()
    for (const f of files) if (f.size > 0) bySize.set(f.size, [...(bySize.get(f.size) ?? []), f])
    const out: { keep: string; copies: string[] }[] = []
    for (const group of bySize.values()) {
      if (group.length < 2) continue
      const byHash = new Map<string, DocFile[]>()
      for (const f of group) {
        const h = await hashFile(f.path).catch(() => null)
        if (h) byHash.set(h, [...(byHash.get(h) ?? []), f])
      }
      for (const same of byHash.values()) {
        if (same.length < 2) continue
        // Keep the copy with the best name, then the one already in a subfolder, then the oldest.
        const ranked = [...same].sort((a, b) => Number(poorlyNamed(a.name)) - Number(poorlyNamed(b.name)) || Number(/\(\d+\)|copy/i.test(a.name)) - Number(/\(\d+\)|copy/i.test(b.name)) || b.rel.split('/').length - a.rel.split('/').length || a.birthtime.localeCompare(b.birthtime))
        out.push({ keep: ranked[0].path, copies: ranked.slice(1).map((f) => f.path) })
      }
    }
    return out
  }

  /** Several versions of the same document in one folder (report v2, report final, report (1)…). */
  versions(files: DocFile[]): { latest: string; older: string[] }[] {
    const groups = new Map<string, DocFile[]>()
    for (const f of files) {
      if (!TEXT_EXT.has(f.ext.toLowerCase()) && !/^(xlsx?|pptx?|numbers|key|csv)$/i.test(f.ext)) continue
      const k = `${dirname(f.path)}\u0000${versionStem(f.name)}\u0000${f.ext.toLowerCase()}`
      if (versionStem(f.name).length < 3) continue
      groups.set(k, [...(groups.get(k) ?? []), f])
    }
    return [...groups.values()].filter((g) => g.length > 1).map((g) => {
      const s = [...g].sort((a, b) => b.mtime.localeCompare(a.mtime))
      return { latest: s[0].path, older: s.slice(1).map((f) => f.path) }
    })
  }

  // ---------------------------------------------------------------- preferences

  prefs(): DocPreference[] {
    return (this.db.prepare('SELECT * FROM doc_prefs ORDER BY kind, match').all() as { id: number; kind: DocPreference['kind']; match: string; value: string; note: string; source: 'learned' | 'user'; created_at: string }[]).map((r) => ({ id: r.id, kind: r.kind, match: r.match, value: r.value, note: r.note, source: r.source, createdAt: r.created_at }))
  }
  setPref(p: { kind: DocPreference['kind']; match: string; value: string; note?: string; source?: 'learned' | 'user' }): DocPreference[] {
    if (p.kind === 'classify') {
      try {
        new RegExp(p.match, 'i')
      } catch {
        throw new Error('That pattern is not valid.')
      }
    }
    // A learned preference never replaces one the user set.
    const existing = this.db.prepare('SELECT source FROM doc_prefs WHERE kind = ? AND match = ?').get(p.kind, p.match) as { source: string } | undefined
    if (existing?.source === 'user' && p.source === 'learned') return this.prefs()
    this.db.prepare('INSERT INTO doc_prefs (kind, match, value, note, source, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(kind, match) DO UPDATE SET value = excluded.value, note = excluded.note, source = excluded.source').run(p.kind, p.match, p.value, p.note ?? '', p.source ?? 'user', now())
    this.changed('prefs')
    return this.prefs()
  }
  deletePref(id: number): void {
    this.db.prepare('DELETE FROM doc_prefs WHERE id = ?').run(id)
    this.changed('prefs')
  }
  resetPrefs(): void {
    this.db.prepare('DELETE FROM doc_prefs').run()
    this.changed('prefs')
  }
  private naming(): NamingStyle {
    return ((this.prefs().find((p) => p.kind === 'naming')?.value as NamingStyle) ?? 'date-title')
  }
  private destination(root: string, cat: DocCategory): string {
    const p = this.prefs().find((x) => x.kind === 'destination' && x.match === cat)
    // A learned destination may be absolute (inside an authorized folder) or relative to the root.
    if (p) return p.value.startsWith('/') && this.rootOf(p.value) ? p.value : join(root, p.value)
    return join(root, CATEGORY_FOLDER[cat])
  }
  private keepFolder(p: string): boolean {
    return this.prefs().some((x) => x.kind === 'keep' && inside(x.match, p))
  }

  // ---------------------------------------------------------------- planning

  /**
   * Plan how to organize `root` with judgment: categorize (rules, then AI for unsure files), choose
   * destinations (learned preferences first), give poorly named documents descriptive names, find
   * duplicates and older versions. Existing subfolders are preserved; files already inside a folder
   * that suits them are left alone.
   */
  async planJudgment(root: string, instruction = '', mode: BatchMode = 'delegated', o: { ai?: boolean } = {}): Promise<DocBatch> {
    const scan = await this.scan(root, { readText: true })
    const prefs = this.prefs()
    const report = emptyReport()
    report.analyzed = scan.files.length
    const ops: DocOp[] = []
    const id = () => `o${ops.length + 1}`
    const usedTargets = new Set<string>()
    const freeName = async (dir: string, name: string) => {
      const ext = extname(name)
      const stem = name.slice(0, name.length - ext.length)
      let cand = join(dir, name)
      for (let n = 2; existsSync(cand) || usedTargets.has(cand); n++) cand = join(dir, `${stem} (${n})${ext}`)
      usedTargets.add(cand)
      return cand
    }

    // Categories (rules), then the AI for files the rules are unsure about or poorly named.
    const cats = new Map(scan.files.map((f) => [f.path, classify(f, prefs)]))
    const titles = new Map<string, string>()
    let planner: DocBatch['planner'] = 'rules'
    if (this.d.judge && o.ai !== false) {
      const unsure = scan.files.filter((f) => (cats.get(f.path)!.confidence < 0.75 || poorlyNamed(f.name)) && !/^(installers|archives|code|video|audio)$/.test(cats.get(f.path)!.category)).slice(0, 60)
      if (unsure.length) {
        try {
          const ans = await this.d.judge(unsure.map((f, i) => ({ id: `f${i}`, name: f.name, folder: dirname(f.rel) === '.' ? '(top level)' : dirname(f.rel), ext: f.ext, guess: cats.get(f.path)!.category, text: sensitiveKinds(f.name, f.text).length ? '' : (f.text ?? '').slice(0, 400) })))
          for (const a of ans) {
            const f = unsure[Number(a.id.slice(1))]
            if (!f) continue
            if (a.category && (CATEGORY_FOLDER as Record<string, string>)[a.category]) cats.set(f.path, { category: a.category as DocCategory, confidence: 0.8, why: 'JARVIS’s judgment' })
            if (a.title && a.title.length > 3) titles.set(f.path, a.title.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 70))
          }
          planner = 'ai'
        } catch (e) {
          this.d.log('documents: AI judgment unavailable, using rules', e)
        }
      }
    }

    for (const k of scan.kept) report.untouched.push({ path: k.path, reason: k.reason })
    for (const s of scan.symlinks) report.untouched.push({ path: s, reason: 'a symbolic link (never followed or moved)' })
    for (const d of scan.denied) report.errors.push({ path: d, error: 'Permission denied (macOS did not let JARVIS read it)' })
    if (scan.truncated) report.attention.push({ path: root, reason: `More than ${MAX_FILES} files: only the first ${MAX_FILES} were analyzed.` })

    const dups = await this.duplicates(scan.files)
    report.duplicates = dups
    const dupCopies = new Set(dups.flatMap((d) => d.copies))
    const vers = this.versions(scan.files.filter((f) => !dupCopies.has(f.path)))
    report.versions = vers
    const olderVersion = new Set(vers.flatMap((v) => v.older))
    const style = this.naming()
    const mkdirs = new Set<string>()

    for (const f of scan.files) {
      if (dupCopies.has(f.path)) continue
      if (this.keepFolder(f.path)) {
        report.untouched.push({ path: f.path, reason: 'in a folder you asked JARVIS to keep as it is' })
        continue
      }
      const c = cats.get(f.path)!
      const parent = dirname(f.path)
      const atTop = parent === root
      // Files already in a subfolder stay there unless that folder is clearly for another category.
      const parentName = basename(parent).toLowerCase()
      const conflicting = !atTop && c.confidence >= 0.85 && Object.entries(CATEGORY_FOLDER).some(([k, v]) => k !== c.category && basename(v).toLowerCase() === parentName)
      let dir = parent
      if (atTop || conflicting) dir = this.destination(root, c.category)
      if (olderVersion.has(f.path)) dir = join(dir, 'Older versions')
      // Only names that say nothing are changed; the user's own descriptive names are kept.
      const newName = poorlyNamed(f.name) ? proposeName(f, style === 'keep' ? 'date-title' : style, titles.get(f.path)) : null
      const target = await freeName(dir, newName ?? f.name)
      if (target === f.path || (dir === parent && !newName)) {
        report.untouched.push({ path: f.path, reason: atTop ? 'already well placed' : 'already in a suitable folder' })
        continue
      }
      if (!existsSync(dir)) {
        // Create each missing folder once, outermost first.
        const chain: string[] = []
        for (let x = dir; !existsSync(x) && inside(root, x) && x !== root; x = dirname(x)) chain.unshift(x)
        for (const x of chain) if (!mkdirs.has(x)) (mkdirs.add(x), ops.push({ id: id(), kind: 'mkdir', from: null, to: x, reason: 'new folder for the organized files', confidence: 1, needsApproval: false, status: 'proposed' }))
      }
      const uncertain = c.confidence < 0.6
      const why = conflicting ? `looks like ${c.category} (${c.why}) but is in “${basename(parent)}”` : olderVersion.has(f.path) ? 'an older version of a newer document in the same folder' : atTop ? `${c.category} (${c.why})` : 'better name'
      ops.push({
        id: id(),
        kind: dirname(target) === parent ? 'rename' : 'move',
        from: f.path,
        to: target,
        reason: `${why}${newName ? `; renamed from “${f.name}”` : ''}`,
        confidence: c.confidence,
        // Under delegated judgment these still need the user: low confidence, or moving a file out of a folder the user made.
        needsApproval: uncertain || conflicting,
        approval: uncertain ? 'JARVIS is not sure what this is' : conflicting ? 'moves a file out of a folder you organized' : undefined,
        category: c.category,
        status: 'proposed'
      })
    }
    // Duplicates go to the Trash only with approval; never deleted outright.
    for (const d of dups) for (const c of d.copies) ops.push({ id: id(), kind: 'trash', from: c, to: null, reason: `identical copy of “${basename(d.keep)}”`, confidence: 1, keep: d.keep, needsApproval: true, approval: 'moves a file to the Trash', status: 'proposed' })
    for (const e of scan.emptyDirs) if (!this.keepFolder(e)) ops.push({ id: id(), kind: 'rmdir', from: e, to: null, reason: 'empty folder', confidence: 1, needsApproval: true, approval: 'removes a folder', status: 'proposed' })
    // Mass moves are high-impact: more than 200 moves at once always ask first.
    if (ops.filter((o) => o.kind === 'move').length > 200) for (const o of ops) if (o.kind === 'move') ((o.needsApproval = true), (o.approval = 'part of a very large reorganization'))
    report.awaitingApproval = ops.filter((o) => o.needsApproval).length
    return this.saveBatch(mode, [root], instruction, planner, ops, report)
  }

  /**
   * Explicit instruction: move (and optionally rename) exactly these files to exactly this folder.
   * Missing destinations are not created unless the user said so; nothing is substituted.
   */
  async planExplicit(o: { files: string[]; destination: string; createDestination?: boolean; rename?: { from: string; to: string }[]; instruction: string }): Promise<DocBatch | { needs: 'destination' | 'files'; message: string; candidates?: string[] }> {
    const dest = resolve(o.destination)
    if (!this.rootOf(dest)) return { needs: 'destination', message: `“${o.destination}” is not inside a folder you authorized for Document Centre (${this.roots().join(', ') || 'none yet'}).` }
    const ops: DocOp[] = []
    const report = emptyReport()
    if (!existsSync(dest)) {
      if (!o.createDestination) return { needs: 'destination', message: `The folder “${dest}” does not exist. Ask the user whether to create it.` }
      ops.push({ id: 'o1', kind: 'mkdir', from: null, to: dest, reason: 'you asked for this folder', confidence: 1, needsApproval: false, status: 'proposed' })
    }
    const missing = o.files.filter((f) => !existsSync(resolve(f)))
    if (missing.length) return { needs: 'files', message: `These files were not found: ${missing.join(', ')}.` }
    for (const f of o.files.map((x) => resolve(x))) {
      if (!this.rootOf(f)) return { needs: 'files', message: `“${f}” is outside the folders authorized for Document Centre.` }
      const r = o.rename?.find((x) => resolve(x.from) === f)
      const to = join(dest, r?.to ?? basename(f))
      report.analyzed++
      if (existsSync(to) && to !== f) {
        report.attention.push({ path: f, reason: `“${basename(to)}” already exists in the destination; not overwritten.` })
        continue
      }
      ops.push({ id: `o${ops.length + 1}`, kind: dirname(to) === dirname(f) ? 'rename' : 'move', from: f, to, reason: 'as you instructed', confidence: 1, needsApproval: false, status: 'proposed' })
    }
    return this.saveBatch('explicit', [this.rootOf(dest)!], o.instruction, 'instruction', ops, report)
  }

  /** A plan made elsewhere in JARVIS (File Intelligence). It is only saved: running it needs `execute` with your approval. */
  planOps(scope: string[], instruction: string, ops: Omit<DocOp, 'id' | 'confidence' | 'status'>[]): DocBatch {
    if (!ops.length) throw new Error('There is nothing to do.')
    const report = emptyReport()
    report.analyzed = ops.filter((o) => o.from).length
    report.awaitingApproval = ops.length
    return this.saveBatch('suggestion', scope, instruction, 'rules', ops.map((o, i) => ({ ...o, id: `o${i + 1}`, confidence: 1, status: 'proposed' as const })), report)
  }

  private saveBatch(mode: BatchMode, scope: string[], instruction: string, planner: DocBatch['planner'], ops: DocOp[], report: OrgReport): DocBatch {
    const t = now()
    const id = Number(this.db.prepare('INSERT INTO doc_batches (mode, scope, instruction, planner, status, report, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(mode, JSON.stringify(scope), instruction.slice(0, 2000), planner, 'planned', JSON.stringify(report), t).lastInsertRowid)
    const ins = this.db.prepare('INSERT INTO doc_ops (batch_id, op_key, seq, kind, src, dst, reason, confidence, needs_approval, approval, status, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    this.db.transaction(() => ops.forEach((o, i) => ins.run(id, o.id, i, o.kind, o.from, o.to, o.reason, o.confidence, o.needsApproval ? 1 : 0, o.approval ?? null, 'proposed', o.category || o.keep ? JSON.stringify({ category: o.category, keep: o.keep }) : null)))()
    this.changed('batches')
    return this.batch(id)
  }

  batch(id: number): DocBatch {
    const b = this.db.prepare('SELECT * FROM doc_batches WHERE id = ?').get(id) as { id: number; mode: BatchMode; scope: string; instruction: string; planner: DocBatch['planner']; status: DocBatch['status']; report: string | null; created_at: string; finished_at: string | null; undone_at: string | null } | undefined
    if (!b) throw new Error('No such organization batch.')
    const ops = (this.db.prepare('SELECT * FROM doc_ops WHERE batch_id = ? ORDER BY seq').all(id) as OpRow[]).map((r) => ({ id: r.op_key, kind: r.kind, from: r.src, to: r.dst, reason: r.reason, confidence: r.confidence, needsApproval: !!r.needs_approval, approval: r.approval ?? undefined, status: r.status, error: r.error, ...(r.meta ? (JSON.parse(r.meta) as { category?: DocCategory; keep?: string }) : {}) }))
    return { id: b.id, mode: b.mode, scope: JSON.parse(b.scope), instruction: b.instruction, planner: b.planner, status: b.status, ops, report: b.report ? JSON.parse(b.report) : null, createdAt: b.created_at, finishedAt: b.finished_at, undoneAt: b.undone_at }
  }
  batches(limit = 30): DocBatch[] {
    return (this.db.prepare('SELECT id FROM doc_batches ORDER BY id DESC LIMIT ?').all(limit) as { id: number }[]).map((r) => this.batch(r.id))
  }
  /** Change one proposed op before running (destination or name) — the user's edit is learned. */
  editOp(batchId: number, opId: string, patch: { to?: string; skip?: boolean }): DocBatch {
    const b = this.batch(batchId)
    if (b.status !== 'planned') throw new Error('This plan has already run.')
    const o = b.ops.find((x) => x.id === opId)
    if (!o) throw new Error('No such step.')
    if (patch.skip !== undefined) this.db.prepare('UPDATE doc_ops SET status = ? WHERE batch_id = ? AND op_key = ?').run(patch.skip ? 'skipped' : 'proposed', batchId, opId)
    if (patch.to) {
      const to = resolve(patch.to)
      if (!this.rootOf(to)) throw new Error('That destination is outside the authorized folders.')
      this.db.prepare('UPDATE doc_ops SET dst = ?, kind = ? WHERE batch_id = ? AND op_key = ?').run(to, o.from && dirname(o.from) === dirname(to) ? 'rename' : o.kind === 'rename' ? 'move' : o.kind, batchId, opId)
      // Learn: this category goes here from now on (relative to the root when possible).
      if (o.category && o.from) {
        const root = this.rootOf(o.from)
        const dir = dirname(to)
        if (root) this.setPref({ kind: 'destination', match: o.category, value: inside(root, dir) ? relative(root, dir) : dir, note: `learned when you moved “${basename(o.from)}”`, source: 'learned' })
      }
    }
    this.changed('batches')
    return this.batch(batchId)
  }
  discard(batchId: number): void {
    this.db.prepare(`UPDATE doc_batches SET status = 'discarded' WHERE id = ? AND status = 'planned'`).run(batchId)
    this.changed('batches')
  }

  // ---------------------------------------------------------------- execution

  /** Every operation is checked against these rules immediately before it runs. */
  private async check(o: DocOp, movedTo: Map<string, string> = new Map()): Promise<string | null> {
    const src = o.from ? resolve(o.from) : null
    const dst = o.to ? resolve(o.to) : null
    if (src && !this.rootOf(src)) return 'outside the authorized folders'
    if (dst && !this.rootOf(dst)) return 'destination outside the authorized folders'
    if (src && this.roots().includes(src)) return 'that is an authorized folder itself'
    if (src) {
      const st = await lstat(src).catch(() => null)
      if (!st) return 'the file no longer exists'
      if (st.isSymbolicLink()) return 'a symbolic link (not moved)'
      // The real location must also be inside an authorized folder (no escaping through a linked parent).
      const real = await realpath(src).catch(() => null)
      if (!real || !this.rootOf(real)) return 'resolves outside the authorized folders'
      if (dst && inside(src, dst)) return 'cannot move a folder into itself'
    }
    if (dst && o.kind !== 'mkdir' && existsSync(dst)) return `“${basename(dst)}” already exists there (never overwritten)`
    if (dst) {
      let p = dirname(dst)
      while (!existsSync(p) && p !== '/') p = dirname(p)
      const real = await realpath(p).catch(() => null)
      if (!real || !this.rootOf(real)) return 'destination resolves outside the authorized folders'
    }
    if (o.kind === 'trash' && src && o.keep) {
      // A copy is only removed while the one being kept is still there and still identical.
      // (An earlier step of the same plan may have moved it.)
      const keep = resolve(movedTo.get(o.keep) ?? o.keep)
      if (keep === src || !existsSync(keep)) return `the copy to keep, “${basename(o.keep)}”, is no longer there`
      if ((await hashFile(src)) !== (await hashFile(keep))) return `it is no longer identical to “${basename(o.keep)}”`
    }
    if (o.kind === 'rmdir' && src && ((await readdir(src).catch(() => ['x'])).filter((n) => n !== '.DS_Store').length > 0)) return 'the folder is not empty any more'
    return null
  }

  /**
   * Run a plan. `delegated`: ordinary steps run without asking; steps marked needsApproval run only
   * if listed in `approve`. Each step is verified on disk before it counts as done.
   */
  async execute(batchId: number, o: { delegated: boolean; approve?: string[]; approveAll?: boolean }): Promise<DocBatch> {
    const no = this.d.blocked?.()
    if (no) throw new Error(no)
    const b = this.batch(batchId)
    if (b.status !== 'planned' && b.status !== 'partial') throw new Error(`This plan is ${b.status}.`)
    this.db.prepare(`UPDATE doc_batches SET status = 'running' WHERE id = ?`).run(batchId)
    const report = b.report ?? emptyReport()
    const approved = new Set(o.approve ?? [])
    const upd = this.db.prepare('UPDATE doc_ops SET status = ?, error = ?, size = ?, at = ? WHERE batch_id = ? AND op_key = ?')
    let pending = 0
    const movedTo = new Map(b.ops.filter((x) => x.status === 'done' && x.from && x.to).map((x) => [x.from!, x.to!]))
    for (const op of b.ops) {
      if (op.status !== 'proposed') continue
      const allowed = op.needsApproval ? o.approveAll || approved.has(op.id) : o.delegated || o.approveAll || approved.has(op.id)
      if (!allowed) {
        pending++
        continue
      }
      const problem = await this.check(op, movedTo)
      if (problem) {
        upd.run('failed', problem, null, now(), batchId, op.id)
        ;(op.kind === 'mkdir' ? report.errors : report.attention).push({ path: op.from ?? op.to ?? '', ...(op.kind === 'mkdir' ? { error: problem } : { reason: problem }) } as never)
        continue
      }
      try {
        const size = await this.apply(op)
        upd.run('done', null, size, now(), batchId, op.id)
        if (op.from && op.to) movedTo.set(op.from, op.to)
        if (op.kind === 'mkdir') report.foldersCreated.push(op.to!)
        else if (op.kind === 'rename') report.renamed.push({ from: op.from!, to: op.to! })
        else if (op.kind === 'move') {
          report.moved.push({ from: op.from!, to: op.to! })
          if (basename(op.from!) !== basename(op.to!)) report.renamed.push({ from: op.from!, to: op.to! })
        }
        if (op.kind === 'move' || op.kind === 'rename') report.organized++
      } catch (e) {
        const msg = e instanceof Error ? (e as NodeJS.ErrnoException).code === 'EACCES' || (e as NodeJS.ErrnoException).code === 'EPERM' ? 'permission denied' : e.message : String(e)
        upd.run('failed', msg, null, now(), batchId, op.id)
        report.errors.push({ path: op.from ?? op.to ?? '', error: msg })
      }
    }
    report.awaitingApproval = pending
    const failed = this.batch(batchId).ops.some((x) => x.status === 'failed')
    const status = pending ? 'partial' : failed ? 'partial' : 'done'
    this.db.prepare('UPDATE doc_batches SET status = ?, report = ?, finished_at = ? WHERE id = ?').run(status, JSON.stringify(report), now(), batchId)
    if (b.mode !== 'explicit') this.learn(batchId)
    this.changed('batches')
    return this.batch(batchId)
  }

  /** Do one operation and verify the result on disk. Returns the moved file's size. */
  private async apply(o: DocOp): Promise<number | null> {
    if (o.kind === 'mkdir') {
      await mkdir(o.to!, { recursive: true })
      if (!(await stat(o.to!)).isDirectory()) throw new Error('The folder was not created.')
      return null
    }
    if (o.kind === 'rmdir') {
      await rmdir(o.from!).catch(async (e) => {
        // A lone .DS_Store is the only thing allowed to be inside an "empty" folder.
        if ((await readdir(o.from!)).every((n) => n === '.DS_Store')) {
          await this.d.trash(join(o.from!, '.DS_Store'))
          await rmdir(o.from!)
        } else throw e
      })
      if (existsSync(o.from!)) throw new Error('The folder is still there.')
      return null
    }
    if (o.kind === 'trash') {
      const size = (await stat(o.from!)).size
      await this.d.trash(o.from!)
      if (existsSync(o.from!)) throw new Error('The file is still there after moving it to the Trash.')
      return size
    }
    const before = await stat(o.from!)
    await mkdir(dirname(o.to!), { recursive: true })
    try {
      await rename(o.from!, o.to!)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
      // Different disks: copy (never over an existing file), verify, then send the original to the Trash.
      await copyFile(o.from!, o.to!, constants.COPYFILE_EXCL)
      if ((await stat(o.to!)).size !== before.size) throw new Error('The copy is incomplete; the original was kept.')
      await this.d.trash(o.from!)
    }
    const after = await stat(o.to!).catch(() => null)
    if (!after || (before.isFile() && after.size !== before.size) || existsSync(o.from!)) throw new Error('The move could not be verified.')
    return before.size
  }

  /** Undo a batch: put every moved file back (newest first), remove folders it created if empty. */
  async undo(batchId: number): Promise<{ restored: number; problems: string[] }> {
    const no = this.d.blocked?.()
    if (no) throw new Error(no)
    const b = this.batch(batchId)
    if (b.undoneAt) throw new Error('This batch was already undone.')
    const problems: string[] = []
    let restored = 0
    for (const o of [...b.ops].reverse()) {
      if (o.status !== 'done') continue
      try {
        if (o.kind === 'move' || o.kind === 'rename') {
          if (!existsSync(o.to!)) throw new Error(`“${basename(o.to!)}” is no longer where JARVIS put it`)
          if (existsSync(o.from!)) throw new Error(`something new is at “${o.from}”; not overwritten`)
          await mkdir(dirname(o.from!), { recursive: true })
          await rename(o.to!, o.from!)
          if (!existsSync(o.from!)) throw new Error('could not verify the restore')
          restored++
        } else if (o.kind === 'mkdir') {
          await rmdir(o.to!).catch(() => problems.push(`kept “${o.to}” (it is not empty)`))
        } else if (o.kind === 'rmdir') {
          await mkdir(o.from!, { recursive: true })
          restored++
        } else if (o.kind === 'trash' && (await this.untrash(batchId, o))) restored++
        else if (o.kind === 'trash') {
          problems.push(`“${basename(o.from!)}” is in the Trash: put it back from Finder (Trash → Put Back)`)
          continue
        }
        this.db.prepare(`UPDATE doc_ops SET status = 'undone' WHERE batch_id = ? AND op_key = ?`).run(batchId, o.id)
      } catch (e) {
        problems.push(e instanceof Error ? e.message : String(e))
      }
    }
    this.db.prepare(`UPDATE doc_batches SET status = 'undone', undone_at = ? WHERE id = ?`).run(now(), batchId)
    this.changed('batches')
    return { restored, problems }
  }

  /** Take a file back out of the Trash when macOS lets JARVIS look there and exactly one file fits by name, ending and size. */
  private async untrash(batchId: number, o: DocOp): Promise<boolean> {
    if (existsSync(o.from!)) return false
    const size = (this.db.prepare('SELECT size FROM doc_ops WHERE batch_id = ? AND op_key = ?').get(batchId, o.id) as { size: number | null }).size
    const bin = join(this.d.homeDir, '.Trash')
    const ext = extname(o.from!)
    const base = basename(o.from!, ext)
    const fits: string[] = []
    for (const n of await readdir(bin).catch(() => [] as string[])) if (n.startsWith(base) && extname(n) === ext && (await stat(join(bin, n)).catch(() => null))?.size === size) fits.push(join(bin, n))
    const exact = fits.length === 1 ? fits[0] : fits.find((f) => basename(f) === basename(o.from!))
    if (!exact) return false
    await mkdir(dirname(o.from!), { recursive: true })
    await rename(exact, o.from!)
    return existsSync(o.from!)
  }

  /** Learn destinations from what ran: each category's folder becomes the default (unless the user set one). */
  private learn(batchId: number): void {
    const b = this.batch(batchId)
    const root = b.scope[0]
    for (const o of b.ops) {
      if (o.status !== 'done' || o.kind !== 'move' || !o.category || !o.to) continue
      const dir = dirname(o.to).replace(/\/Older versions$/, '')
      if (!inside(root, dir)) continue
      const rel = relative(root, dir)
      if (rel && rel !== CATEGORY_FOLDER[o.category]) this.setPref({ kind: 'destination', match: o.category, value: rel, note: 'learned from an approved organization', source: 'learned' })
    }
  }

  // ---------------------------------------------------------------- monitoring

  findings(status: DocFinding['status'] | 'all' = 'open'): DocFinding[] {
    const rows = (status === 'all' ? this.db.prepare('SELECT * FROM doc_findings ORDER BY updated_at DESC LIMIT 200').all() : this.db.prepare('SELECT * FROM doc_findings WHERE status = ? ORDER BY updated_at DESC').all(status)) as { id: number; kind: FindingKind; root: string; title: string; detail: string; paths: string; status: DocFinding['status']; created_at: string; updated_at: string }[]
    return rows.map((r) => ({ id: r.id, kind: r.kind, root: r.root, title: r.title, detail: r.detail, paths: JSON.parse(r.paths), status: r.status, createdAt: r.created_at, updatedAt: r.updated_at }))
  }

  /** Look for organizational problems in every watched folder; notify about new ones. */
  async monitor(): Promise<DocFinding[]> {
    if (this.scanning) return this.findings()
    this.scanning = true
    try {
      const seen = new Set<string>()
      const fresh: string[] = []
      for (const f of this.folders().filter((x) => x.watch && x.exists)) {
        const s = await this.scan(f.path)
        const found: { kind: FindingKind; title: string; detail: string; paths: string[] }[] = []
        const top = s.files.filter((x) => dirname(x.path) === f.path)
        const isDesktop = f.path === join(this.d.homeDir, 'Desktop')
        const isDownloads = f.path === join(this.d.homeDir, 'Downloads')
        if (isDesktop && top.length >= 15) found.push({ kind: 'desktop', title: `${top.length} loose files on your Desktop`, detail: 'Recommended: file them into folders by type and topic, and give unclear names descriptive ones.', paths: top.map((x) => x.path) })
        const stale = top.filter((x) => Date.now() - new Date(x.mtime).getTime() > 14 * 86400_000)
        if (isDownloads && stale.length >= 10) found.push({ kind: 'downloads', title: `${stale.length} downloads older than two weeks`, detail: 'Recommended: sort them into folders; installers and archives you no longer need can go to the Trash with your approval.', paths: stale.map((x) => x.path) })
        if (!isDesktop && !isDownloads) {
          const loose = top.filter((x) => /^(pdf|docx?|pages|rtf|txt|xlsx?|pptx?|numbers|key|csv)$/i.test(x.ext))
          if (loose.length >= 8) found.push({ kind: 'unfiled', title: `${loose.length} documents not in any folder in ${basename(f.path)}`, detail: 'Recommended: file them by topic (finance, school, work…).', paths: loose.map((x) => x.path) })
        }
        const misplaced = s.files.filter((x) => {
          const c = classify(x, this.prefs())
          const pn = basename(dirname(x.path)).toLowerCase()
          return dirname(x.path) !== f.path && c.confidence >= 0.85 && Object.entries(CATEGORY_FOLDER).some(([k, v]) => k !== c.category && basename(v).toLowerCase() === pn)
        })
        if (misplaced.length) found.push({ kind: 'misplaced', title: `${misplaced.length} file${misplaced.length === 1 ? ' that looks' : 's that look'} misplaced`, detail: 'They appear to belong to a different category than the folder they are in.', paths: misplaced.map((x) => x.path) })
        const dups = await this.duplicates(s.files)
        if (dups.length) found.push({ kind: 'duplicates', title: `${dups.reduce((t, d) => t + d.copies.length, 0)} duplicate file${dups.length === 1 ? '' : 's'}`, detail: 'Identical copies. Recommended: keep one, move the copies to the Trash (with your approval).', paths: dups.flatMap((d) => [d.keep, ...d.copies]) })
        const copies = new Set(dups.flatMap((d) => d.copies))
        const vers = this.versions(s.files.filter((x) => !copies.has(x.path)))
        if (vers.length) found.push({ kind: 'versions', title: `${vers.length} document${vers.length === 1 ? ' has' : 's have'} several versions side by side`, detail: 'Recommended: keep the newest in place and move older versions into an “Older versions” folder.', paths: vers.flatMap((v) => [v.latest, ...v.older]) })
        if (s.emptyDirs.length) found.push({ kind: 'empty-folders', title: `${s.emptyDirs.length} empty folder${s.emptyDirs.length === 1 ? '' : 's'}`, detail: 'Recommended: remove them (with your approval).', paths: s.emptyDirs })
        const poor = s.files.filter((x) => poorlyNamed(x.name) && /^(pdf|docx?|pages|rtf|txt|xlsx?|pptx?|jpe?g|png|heic)$/i.test(x.ext))
        if (poor.length >= 3) found.push({ kind: 'poor-names', title: `${poor.length} files with names that say nothing (IMG_1234, Untitled…)`, detail: 'Recommended: rename them from their contents and dates.', paths: poor.map((x) => x.path) })
        for (const x of found) {
          const key = `${x.kind}:${f.path}`
          seen.add(key)
          const ex = this.db.prepare('SELECT id, status, paths FROM doc_findings WHERE key = ?').get(key) as { id: number; status: string; paths: string } | undefined
          if (!ex) {
            this.db.prepare('INSERT INTO doc_findings (key, kind, root, title, detail, paths, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(key, x.kind, f.path, x.title, x.detail, JSON.stringify(x.paths.slice(0, 500)), now(), now())
            fresh.push(x.title)
          } else {
            // A rejected finding stays quiet until the problem grows.
            const grew = x.paths.length > (JSON.parse(ex.paths) as string[]).length
            const reopen = ex.status === 'resolved' || (ex.status === 'rejected' && grew)
            this.db.prepare('UPDATE doc_findings SET title = ?, detail = ?, paths = ?, status = CASE WHEN ? THEN \'open\' ELSE status END, updated_at = ? WHERE id = ?').run(x.title, x.detail, JSON.stringify(x.paths.slice(0, 500)), reopen ? 1 : 0, now(), ex.id)
            if (reopen) fresh.push(x.title)
          }
        }
      }
      // Problems that are gone are resolved.
      for (const r of this.db.prepare(`SELECT id, key FROM doc_findings WHERE status IN ('open','approved')`).all() as { id: number; key: string }[]) if (!seen.has(r.key)) this.db.prepare(`UPDATE doc_findings SET status = 'resolved', updated_at = ? WHERE id = ?`).run(now(), r.id)
      if (fresh.length) this.d.notify?.('Document Centre', fresh.length === 1 ? `${fresh[0]}. Open Document Centre to review.` : `${fresh.length} new organization suggestions: ${fresh.slice(0, 2).join('; ')}…`)
      this.changed('findings')
      return this.findings()
    } finally {
      this.scanning = false
    }
  }

  /** Approve (plan for your review), reject (stay quiet), or delegate (JARVIS fixes it with its judgment). */
  async resolveFinding(id: number, decision: 'approve' | 'reject' | 'delegate', o: { ai?: boolean } = {}): Promise<DocBatch | null> {
    const f = this.findings('all').find((x) => x.id === id)
    if (!f) throw new Error('No such suggestion.')
    if (decision === 'reject') {
      this.db.prepare(`UPDATE doc_findings SET status = 'rejected', updated_at = ? WHERE id = ?`).run(now(), id)
      this.changed('findings')
      return null
    }
    const plan = await this.planJudgment(f.root, `Fix: ${f.title}`, decision === 'delegate' ? 'delegated' : 'suggestion', o)
    // Keep the plan to what the finding is about.
    const relevant = new Set(f.paths)
    for (const o of plan.ops) if (o.from && !relevant.has(o.from) && o.kind !== 'mkdir') this.db.prepare(`UPDATE doc_ops SET status = 'skipped' WHERE batch_id = ? AND op_key = ?`).run(plan.id, o.id)
    this.db.prepare(`UPDATE doc_findings SET status = 'approved', updated_at = ? WHERE id = ?`).run(now(), id)
    const out = decision === 'delegate' ? await this.execute(plan.id, { delegated: true }) : this.batch(plan.id)
    this.changed('findings')
    return out
  }

  /** "Do what you think is best": plan with judgment and carry out the ordinary steps. */
  async organize(root: string, userWords: string, o: { forcePlanOnly?: boolean } = {}): Promise<DocBatch> {
    const delegated = !o.forcePlanOnly && isDelegation(userWords)
    const plan = await this.planJudgment(root, userWords, delegated ? 'delegated' : 'suggestion')
    return delegated ? this.execute(plan.id, { delegated: true }) : plan
  }

  /** Find files by name across the authorized folders (for explicit instructions). */
  async find(query: string, limit = 40): Promise<DocFile[]> {
    const q = query.toLowerCase().trim()
    const glob = /[*?]/.test(q) ? new RegExp(`^${q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i') : null
    const out: DocFile[] = []
    for (const r of this.roots()) {
      const s = await this.scan(r, { maxDepth: 4 })
      for (const f of s.files) if (glob ? glob.test(f.name) : f.name.toLowerCase().includes(q)) out.push(f)
      if (out.length >= limit) break
    }
    return out.slice(0, limit)
  }
}

export async function hashFile(path: string): Promise<string> {
  const h = createHash('sha256')
  for await (const c of createReadStream(path)) h.update(c as Buffer)
  return h.digest('hex')
}
