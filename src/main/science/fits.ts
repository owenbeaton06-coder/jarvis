// A minimal, defensive FITS reader for TESS light-curve files (primary header + BINTABLE).
// Downloaded files are untrusted input: only header cards and fixed-width numeric columns are read;
// sizes are bounds-checked; nothing in a file is ever executed.

export interface FitsTable {
  header: Record<string, string | number | boolean>
  primary: Record<string, string | number | boolean>
  rows: number
  columns: Record<string, Float64Array>
}

const BLOCK = 2880
const FORMS: Record<string, { size: number; read: (v: DataView, o: number) => number }> = {
  D: { size: 8, read: (v, o) => v.getFloat64(o, false) },
  E: { size: 4, read: (v, o) => v.getFloat32(o, false) },
  J: { size: 4, read: (v, o) => v.getInt32(o, false) },
  K: { size: 8, read: (v, o) => Number(v.getBigInt64(o, false)) },
  I: { size: 2, read: (v, o) => v.getInt16(o, false) },
  B: { size: 1, read: (v, o) => v.getUint8(o) },
  L: { size: 1, read: (v, o) => (v.getUint8(o) === 84 ? 1 : 0) }
}

function readHeader(buf: Buffer, start: number): { cards: Record<string, string | number | boolean>; end: number } {
  const cards: Record<string, string | number | boolean> = {}
  let pos = start
  for (let blocks = 0; blocks < 200; blocks++) {
    if (pos + BLOCK > buf.length) throw new Error('Truncated FITS header.')
    for (let k = 0; k < 36; k++) {
      const card = buf.toString('latin1', pos + k * 80, pos + k * 80 + 80)
      const key = card.slice(0, 8).trim()
      if (key === 'END') return { cards, end: pos + BLOCK }
      if (card[8] !== '=') continue
      let raw = card.slice(10)
      let val: string | number | boolean
      const q = raw.trim()
      if (q.startsWith("'")) {
        const m = q.match(/^'((?:[^']|'')*)'/)
        val = (m ? m[1].replace(/''/g, "'") : '').trim()
      } else {
        raw = q.split('/')[0].trim()
        val = raw === 'T' ? true : raw === 'F' ? false : Number.isFinite(Number(raw)) && raw !== '' ? Number(raw) : raw
      }
      cards[key] = val
    }
    pos += BLOCK
  }
  throw new Error('FITS header too long.')
}

const dataSize = (h: Record<string, string | number | boolean>) => {
  const naxis = Number(h.NAXIS ?? 0)
  if (!naxis) return 0
  let n = Math.abs(Number(h.BITPIX ?? 8)) / 8
  for (let a = 1; a <= naxis; a++) n *= Number(h[`NAXIS${a}`] ?? 0)
  return n + Number(h.PCOUNT ?? 0)
}

/** Reads the first BINTABLE extension (or the one named `extname`), returning numeric columns. */
export function readFitsTable(buf: Buffer, wanted: string[], extname = 'LIGHTCURVE'): FitsTable {
  if (buf.length < BLOCK || !buf.toString('latin1', 0, 6).startsWith('SIMPLE')) throw new Error('Not a FITS file.')
  const p = readHeader(buf, 0)
  let pos = p.end + Math.ceil(dataSize(p.cards) / BLOCK) * BLOCK
  for (let hdu = 1; hdu < 20 && pos < buf.length; hdu++) {
    const h = readHeader(buf, pos)
    const size = dataSize(h.cards)
    if (h.cards.XTENSION === 'BINTABLE' && (!extname || h.cards.EXTNAME === extname)) {
      const rowLen = Number(h.cards.NAXIS1)
      const rows = Number(h.cards.NAXIS2)
      if (!(rowLen > 0 && rows >= 0 && rows < 5_000_000) || h.end + rowLen * rows > buf.length) throw new Error('FITS table size is inconsistent with the file.')
      const n = Number(h.cards.TFIELDS)
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      const cols: Record<string, Float64Array> = {}
      let off = 0
      for (let c = 1; c <= n; c++) {
        const name = String(h.cards[`TTYPE${c}`] ?? '').trim()
        const form = String(h.cards[`TFORM${c}`] ?? '').trim()
        const m = form.match(/^(\d*)([A-Z])/)
        if (!m) throw new Error(`Unsupported column format ${form}.`)
        const rep = m[1] ? Number(m[1]) : 1
        const f = FORMS[m[2]]
        const width = (f?.size ?? (m[2] === 'A' ? 1 : 0)) * rep
        if (!width) throw new Error(`Unsupported column type ${m[2]}.`)
        if (wanted.includes(name) && f && rep === 1) {
          const arr = new Float64Array(rows)
          for (let r = 0; r < rows; r++) arr[r] = f.read(view, h.end + r * rowLen + off)
          cols[name] = arr
        }
        off += width
      }
      if (off !== rowLen) throw new Error('FITS column widths do not match the row length.')
      return { header: h.cards, primary: p.cards, rows, columns: cols }
    }
    pos = h.end + Math.ceil(size / BLOCK) * BLOCK
  }
  throw new Error(`No ${extname || 'BINTABLE'} extension found.`)
}
