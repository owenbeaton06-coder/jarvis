// Reading what is inside files. Office and OpenDocument files are zip archives of XML and are read here
// directly, so Excel and PowerPoint work without Microsoft Office and without any outside service.
import { execFile } from 'node:child_process'
import { mkdtemp, open, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { inflateRaw } from 'node:zlib'
import { analyzeTable, extOf, parseCsv, typeOf, type ReadState, type TableInfo } from '@shared/fileintel'
import type { NativeBridge } from '../integrations/native'

const inflate = promisify(inflateRaw) as (b: Buffer, o: { maxOutputLength: number }) => Promise<Buffer>
const run = promisify(execFile)
const MAX_PART = 80 * 1024 * 1024

export class ReadError extends Error {
  constructor(public state: ReadState, message: string) {
    super(message)
  }
}
export interface ReadResult { text: string; tables: { name: string; rows: string[][] }[]; ocr: boolean; note: string | null }
const plain = (text: string, x: Partial<ReadResult> = {}): ReadResult => ({ text, tables: [], ocr: false, note: null, ...x })

// ---------------------------------------------------------------- zip

interface Entry { name: string; method: number; packed: number; size: number; at: number; encrypted: boolean }
export class Zip {
  private constructor(private fh: FileHandle, readonly entries: Entry[]) {}
  static async open(path: string): Promise<Zip> {
    const fh = await open(path, 'r')
    try {
      const { size } = await fh.stat()
      const tail = Buffer.alloc(Math.min(size, 65_557))
      await fh.read(tail, 0, tail.length, size - tail.length)
      const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
      if (e < 0 || e + 22 > tail.length) throw new ReadError('corrupt', 'The file is damaged or incomplete.')
      const n = tail.readUInt16LE(e + 10), len = tail.readUInt32LE(e + 12), start = tail.readUInt32LE(e + 16)
      if (start + len > size || len > 64 * 1024 * 1024) throw new ReadError('corrupt', 'The file is damaged or uses an unsupported format.')
      const dir = Buffer.alloc(len)
      await fh.read(dir, 0, len, start)
      const entries: Entry[] = []
      for (let i = 0, p = 0; i < n && p + 46 <= len; i++) {
        if (dir.readUInt32LE(p) !== 0x02014b50) throw new ReadError('corrupt', 'The file is damaged.')
        const nl = dir.readUInt16LE(p + 28)
        entries.push({ name: dir.toString('utf8', p + 46, p + 46 + nl), method: dir.readUInt16LE(p + 10), packed: dir.readUInt32LE(p + 20), size: dir.readUInt32LE(p + 24), at: dir.readUInt32LE(p + 42), encrypted: !!(dir.readUInt16LE(p + 8) & 1) })
        p += 46 + nl + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32)
      }
      return new Zip(fh, entries)
    } catch (e) {
      await fh.close()
      throw e
    }
  }
  has(name: string): boolean {
    return this.entries.some((e) => e.name === name)
  }
  async bytes(name: string): Promise<Buffer | null> {
    const e = this.entries.find((x) => x.name === name)
    if (!e) return null
    if (e.encrypted) throw new ReadError('locked', 'The file is password protected.')
    if (e.size > MAX_PART || e.packed > MAX_PART) throw new ReadError('large', 'A part of this file is too large to read.')
    const head = Buffer.alloc(30)
    await this.fh.read(head, 0, 30, e.at)
    if (head.readUInt32LE(0) !== 0x04034b50) throw new ReadError('corrupt', 'The file is damaged.')
    const raw = Buffer.alloc(e.packed)
    await this.fh.read(raw, 0, e.packed, e.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28))
    if (e.method === 0) return raw
    if (e.method !== 8) throw new ReadError('unsupported', 'The file uses a compression JARVIS cannot read.')
    try {
      return await inflate(raw, { maxOutputLength: MAX_PART })
    } catch {
      throw new ReadError('corrupt', 'The file is damaged.')
    }
  }
  async text(name: string): Promise<string> {
    return (await this.bytes(name))?.toString('utf8') ?? ''
  }
  close(): Promise<void> {
    return this.fh.close()
  }
}

// ---------------------------------------------------------------- XML text

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const code = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '')
export const decode = (s: string): string => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? code(parseInt(h, 16)) : d ? code(Number(d)) : (ENT[n as string] ?? m)))
const strip = (x: string) => decode(x.replace(/<[^>]+>/g, ''))
export const htmlText = (h: string): string => strip(h.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<(?:br|\/p|\/div|\/h\d|\/li|\/tr)\b[^>]*>/gi, '\n').replace(/<\/t[dh]>/gi, '\t')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

const byNumber = (re: RegExp) => (a: Entry, b: Entry) => Number(re.exec(a.name)?.[1] ?? 0) - Number(re.exec(b.name)?.[1] ?? 0)

async function docx(z: Zip): Promise<ReadResult> {
  const para = (x: string) => strip(x.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<w:delText[\s\S]*?<\/w:delText>/g, '').replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, ''))
  let out = ''
  for (const part of ['word/document.xml', 'word/footnotes.xml']) {
    const xml = await z.text(part)
    out += xml.split(/<\/w:p>/).map((p) => { const t = para(p).trim(); return t && /<w:numPr>/.test(p) ? `• ${t}` : t }).join('\n')
  }
  const tables = [...(await z.text('word/document.xml')).matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].slice(0, 20).map((t, i) => ({ name: `Table ${i + 1}`, rows: t[0].split(/<\/w:tr>/).slice(0, -1).map((r) => r.split(/<\/w:tc>/).slice(0, -1).map((c) => para(c).trim())) }))
  return plain(out.replace(/\n{3,}/g, '\n\n'), { tables })
}

async function pptx(z: Zip): Promise<ReadResult> {
  const re = /^ppt\/slides\/slide(\d+)\.xml$/
  const out: string[] = []
  const paras = (x: string) => x.split(/<\/a:p>/).map((p) => strip([...p.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => m[1]).join(''))).map((s) => s.trim()).filter(Boolean)
  for (const e of z.entries.filter((x) => re.test(x.name)).sort(byNumber(re))) {
    const n = re.exec(e.name)![1]
    const rel = /notesSlides\/(notesSlide\d+\.xml)/.exec(await z.text(`ppt/slides/_rels/slide${n}.xml.rels`))?.[1]
    const notes = rel ? paras(await z.text(`ppt/notesSlides/${rel}`)).filter((l) => !/^\d+$/.test(l)) : []
    out.push(`--- Page ${n} ---`, ...paras(await z.text(e.name)), ...(notes.length ? [`Notes: ${notes.join(' ')}`] : []), '')
  }
  return plain(out.join('\n'))
}

const colOf = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
async function xlsx(z: Zip): Promise<ReadResult> {
  const shared = (await z.text('xl/sharedStrings.xml')).split(/<\/si>/).slice(0, -1).map((s) => strip([...s.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')))
  // Excel stores dates as numbers; only the cell's style says that a number is a date.
  const styles = await z.text('xl/styles.xml')
  const custom = new Set([...styles.matchAll(/<numFmt\s[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].filter((m) => /[ymd]/i.test(m[2].replace(/&quot;.*?&quot;|\[[^\]]*\]|\\./g, ''))).map((m) => m[1]))
  const isDate = [...(/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '').matchAll(/<xf\s[^>]*?numFmtId="(\d+)"/g)].map((m) => (Number(m[1]) >= 14 && Number(m[1]) <= 17) || m[1] === '22' || custom.has(m[1]))
  const book = await z.text('xl/workbook.xml')
  const old = /date1904="(?:1|true)"/.test(book)
  const rels = new Map([...(await z.text('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\s[^>]*>/g)].map((m) => [/\bId="([^"]+)"/.exec(m[0])?.[1] ?? '', /\bTarget="([^"]+)"/.exec(m[0])?.[1] ?? '']))
  const tables: ReadResult['tables'] = []
  for (const m of [...book.matchAll(/<sheet\s[^>]*>/g)].slice(0, 40)) {
    const target = rels.get(/r:id="([^"]+)"/.exec(m[0])?.[1] ?? '') ?? ''
    const xml = await z.text(target.startsWith('/') ? target.slice(1) : `xl/${target}`)
    const rows: string[][] = []
    for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      if (rows.length >= 20_000) break
      const row: string[] = []
      for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = /\br="([A-Z]+\d+)"/.exec(c[1])?.[1]
        const i = at ? colOf(at) : row.length
        if (i > 300) continue
        const t = /\bt="(\w+)"/.exec(c[1])?.[1]
        const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? ''
        while (row.length < i) row.push('')
        const s = Number(/\bs="(\d+)"/.exec(c[1])?.[1] ?? -1)
        row[i] = t === 's' ? (shared[Number(v)] ?? '') : t === 'inlineStr' ? strip(/<is>([\s\S]*?)<\/is>/.exec(c[2] ?? '')?.[1] ?? '') : t === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : !t && v && isDate[s] && Number(v) > 0 ? new Date(Math.round((Number(v) - (old ? 24107 : 25569)) * 864e5)).toISOString().slice(0, 10) : decode(v)
      }
      rows.push(row)
    }
    tables.push({ name: decode(/\bname="([^"]*)"/.exec(m[0])?.[1] ?? `Sheet ${tables.length + 1}`), rows })
  }
  return plain(tables.map((t) => `--- ${t.name} ---\n${tableText(t.rows)}`).join('\n\n'), { tables })
}
const tableText = (rows: string[][]) => rows.map((r) => r.filter((c) => c.trim()).join(' | ')).filter(Boolean).join('\n')

async function odf(z: Zip, ext: string): Promise<ReadResult> {
  if (/<manifest:encryption-data/.test(await z.text('META-INF/manifest.xml'))) throw new ReadError('locked', 'The file is password protected.')
  const xml = (await z.text('content.xml')).replace(/<text:tab\/>/g, '\t').replace(/<text:line-break\/>/g, '\n').replace(/<text:s(?:\s[^>]*)?\/>/g, ' ')
  if (ext === 'ods') {
    const tables = [...xml.matchAll(/<table:table\s[^>]*table:name="([^"]*)"[^>]*>([\s\S]*?)<\/table:table>/g)].map((t) => ({
      name: decode(t[1]),
      rows: [...t[2].matchAll(/<table:table-row\b[^>]*?(?:\/>|>([\s\S]*?)<\/table:table-row>)/g)].slice(0, 20_000).map((r) =>
        [...(r[1] ?? '').matchAll(/<table:table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/g)].flatMap((c) => {
          const n = Math.min(50, Number(/number-columns-repeated="(\d+)"/.exec(c[1])?.[1] ?? 1))
          return Array<string>(n).fill(/office:value="([^"]*)"/.exec(c[1])?.[1] ?? strip(c[2] ?? '').trim())
        })
      )
    }))
    return plain(tables.map((t) => `--- ${t.name} ---\n${tableText(t.rows)}`).join('\n\n'), { tables })
  }
  return plain(xml.split(/<\/text:(?:p|h)>/).map((p) => strip(p).trim()).join('\n'))
}

function legacyOffice(b: Buffer): boolean {
  return b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))
}

// ---------------------------------------------------------------- one entry point

export interface ReadOptions { native: Pick<NativeBridge, 'available' | 'pdfText' | 'pdfOcr' | 'readText'>; ocr: boolean; platform?: NodeJS.Platform }

/** Text (and tables) of any supported file. Throws ReadError with the reason when there is nothing to read. Images are handled in batches elsewhere. */
export async function readAny(path: string, o: ReadOptions): Promise<ReadResult> {
  const ext = extOf(path)
  const type = typeOf(path)
  const mac = (o.platform ?? process.platform) === 'darwin'
  if (ext === 'pdf') {
    const h = await head(path, 1024)
    if (!h.includes('%PDF')) throw new ReadError('corrupt', 'This is not a valid PDF.')
    if (!o.native.available) throw new ReadError('unsupported', 'Reading PDFs needs the JARVIS helper, which runs on a Mac.')
    let r
    try {
      r = await o.native.pdfText(path)
    } catch {
      throw new ReadError('corrupt', 'This PDF is damaged.')
    }
    if (r.locked) throw new ReadError('locked', 'The PDF is password protected.')
    // Page markers alone mean there is no text layer: it is a scan.
    if (r.text.replace(/--- Page \d+ ---/g, '').trim().length > 15) return plain(r.text)
    if (!o.ocr) throw new ReadError('no-text', 'A scanned PDF. Text recognition is turned off.')
    const s = await o.native.pdfOcr(path)
    if (!s.text.trim()) throw new ReadError('no-text', 'No text was found in this PDF.')
    return plain(s.text, { ocr: true, note: s.read < s.pages ? `Text was recognised on the first ${s.read} of ${s.pages} pages.` : null })
  }
  if (/^(?:docx|docm|xlsx|xlsm|pptx|pptm|odt|ods|odp|epub|zip|pages|numbers|key)$/.test(ext)) {
    if (ext !== 'zip' && legacyOffice(await head(path, 8))) throw new ReadError('locked', 'The file is password protected.')
    const z = await Zip.open(path)
    try {
      if (ext === 'zip') return plain(`Contents:\n${z.entries.filter((e) => !e.name.endsWith('/') && !e.name.startsWith('__MACOSX')).slice(0, 3000).map((e) => e.name).join('\n')}`)
      if (/^doc/.test(ext)) return need(await docx(z), z.has('word/document.xml'))
      if (/^xls/.test(ext)) return need(await xlsx(z), z.has('xl/workbook.xml'))
      if (/^ppt/.test(ext)) return need(await pptx(z), z.has('ppt/presentation.xml'))
      if (/^od/.test(ext)) return need(await odf(z, ext), z.has('content.xml'))
      if (ext === 'epub') {
        const parts = z.entries.filter((e) => /\.x?html?$/i.test(e.name)).slice(0, 300)
        const out: string[] = []
        for (const e of parts) out.push(htmlText(await z.text(e.name)))
        return need(plain(out.join('\n\n')), parts.length > 0)
      }
      // Pages, Numbers and Keynote keep their text in a private format; they include a picture of the first page.
      const pic = await z.bytes('preview.jpg').catch(() => null)
      if (!pic || !o.ocr || !o.native.available) throw new ReadError('unsupported', 'Apple’s format cannot be read directly. Export it as PDF or Word to search inside.')
      const dir = await mkdtemp(join(tmpdir(), 'jarvis-fi-'))
      try {
        const f = join(dir, 'preview.jpg')
        await writeFile(f, pic, { mode: 0o600 })
        const text = await o.native.readText(f)
        if (!text.trim()) throw new ReadError('no-text', 'No text was found on the first page.')
        return plain(text, { ocr: true, note: 'Only the first page could be read. Export it as PDF or Word to search all of it.' })
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    } finally {
      await z.close()
    }
  }
  if (/^(?:doc|rtf)$/.test(ext)) {
    if (!mac) throw new ReadError('unsupported', 'Older Word and RTF files can be read only on a Mac.')
    try {
      const { stdout } = await run('/usr/bin/textutil', ['-convert', 'txt', '-stdout', path], { timeout: 60_000, maxBuffer: MAX_PART })
      return need(plain(stdout), true)
    } catch (e) {
      if (e instanceof ReadError) throw e
      throw new ReadError('corrupt', 'The file is damaged or not really a Word document.')
    }
  }
  if (/^(?:tar|tgz|gz|bz2|xz)$/.test(ext) && /\.(?:tar|tgz|tar\.(?:gz|bz2|xz))$/i.test(path)) {
    try {
      const { stdout } = await run('tar', ['-tf', path], { timeout: 60_000, maxBuffer: MAX_PART })
      return plain(`Contents:\n${stdout.split('\n').slice(0, 3000).join('\n')}`)
    } catch {
      throw new ReadError('corrupt', 'The archive is damaged.')
    }
  }
  if (type === 'archive' || type === 'video' || type === 'audio') throw new ReadError('no-text', type === 'archive' ? 'The contents of this kind of archive are not listed.' : 'Found by name, date and size.')
  if (type === 'spreadsheet' && !/^[ct]sv$/.test(ext)) throw new ReadError('unsupported', 'The old Excel format (.xls) cannot be read. Save it as .xlsx.')
  if (type === 'presentation') throw new ReadError('unsupported', 'The old PowerPoint format (.ppt) cannot be read. Save it as .pptx.')
  const b = await readFile(path)
  let text: string
  if (b[0] === 0xff && b[1] === 0xfe) text = b.toString('utf16le', 2)
  else {
    if (b.subarray(0, 8000).includes(0)) throw new ReadError(type === 'other' ? 'unsupported' : 'corrupt', type === 'other' ? 'Not a document JARVIS can read.' : 'The file does not contain readable text.')
    text = b.toString('utf8').replace(/^\ufeff/, '')
  }
  if (/^html?$/.test(ext)) text = htmlText(text)
  if (/^[ct]sv$/.test(ext)) return need(plain(text, { tables: [{ name: 'Table', rows: parseCsv(text) }] }), true)
  return need(plain(text), true)
}
function need(r: ReadResult, valid: boolean): ReadResult {
  if (!valid) throw new ReadError('corrupt', 'The file is damaged or not really this type.')
  if (!r.text.trim()) throw new ReadError('no-text', 'There is no text inside.')
  return r
}
async function head(path: string, n: number): Promise<Buffer> {
  const fh = await open(path, 'r')
  try {
    const b = Buffer.alloc(n)
    const { bytesRead } = await fh.read(b, 0, n, 0)
    return b.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}
export const tableInfo = (r: ReadResult): TableInfo[] => r.tables.filter((t) => t.rows.length > 1).slice(0, 12).map((t) => analyzeTable(t.name, t.rows))
