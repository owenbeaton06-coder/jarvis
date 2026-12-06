// Test fixtures for Scientific Intelligence: synthetic TESS-like light curves (with injected transits,
// eclipsing-binary signatures, variability) written as real FITS files, and a mock of the public APIs.

/** Deterministic pseudo-random normal numbers. */
export function rng(seed = 1) {
  let s = seed >>> 0
  const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) + 0.5) / 4294967296
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u())
}

export interface Synth {
  days?: number
  t0?: number
  cadenceMin?: number
  noisePpm?: number
  period?: number
  depthPpm?: number
  durationH?: number
  epoch?: number
  oddEvenPpm?: number // extra depth on even transits (eclipsing binary)
  secondaryPpm?: number
  sinePeriod?: number
  sineAmpPpm?: number
  centroidShift?: number // pixels during transit
  seed?: number
  gapDays?: [number, number]
}

export function synthLightCurve(o: Synth) {
  const n = rng(o.seed ?? 7)
  const days = o.days ?? 27
  const t0 = o.t0 ?? 2000
  const dt = (o.cadenceMin ?? 2) / 1440
  const N = Math.floor(days / dt)
  const time = new Float64Array(N)
  const flux = new Float64Array(N)
  const err = new Float64Array(N)
  const q = new Float64Array(N)
  const cx = new Float64Array(N)
  const cy = new Float64Array(N)
  const noise = (o.noisePpm ?? 400) / 1e6
  for (let i = 0; i < N; i++) {
    const t = t0 + i * dt
    time[i] = t
    let f = 1 + n() * noise
    let inT = false
    if (o.period && o.depthPpm) {
      const ph = ((t - (o.epoch ?? t0 + 1.3)) / o.period) % 1
      const phase = ph < 0 ? ph + 1 : ph
      const dist = Math.min(phase, 1 - phase) * o.period
      const k = Math.round((t - (o.epoch ?? t0 + 1.3)) / o.period)
      if (dist < (o.durationH ?? 3) / 48) {
        f -= (o.depthPpm + (k % 2 === 0 ? o.oddEvenPpm ?? 0 : 0)) / 1e6
        inT = true
      }
      if (o.secondaryPpm) {
        const d2 = Math.abs(phase - 0.5) * o.period
        if (d2 < (o.durationH ?? 3) / 48) f -= o.secondaryPpm / 1e6
      }
    }
    if (o.sinePeriod) f += ((o.sineAmpPpm ?? 0) / 1e6) * Math.sin((2 * Math.PI * t) / o.sinePeriod)
    flux[i] = f * 1000
    err[i] = noise * 1000
    q[i] = o.gapDays && t - t0 > o.gapDays[0] && t - t0 < o.gapDays[1] ? 128 : 0
    cx[i] = 500 + n() * 0.002 + (inT ? o.centroidShift ?? 0 : 0)
    cy[i] = 600 + n() * 0.002
  }
  return { time, flux, err, quality: q, cx, cy }
}

/** Writes a minimal but valid FITS file: primary header + LIGHTCURVE binary table. */
export function writeFits(lc: ReturnType<typeof synthLightCurve>, hdr: { tic: number; sector: number; radius?: number; teff?: number; tmag?: number; ra?: number; dec?: number }): Buffer {
  const card = (k: string, v: string | number | boolean) => {
    const val = typeof v === 'string' ? `'${v.padEnd(8)}'` : typeof v === 'boolean' ? (v ? 'T' : 'F') : String(v)
    return `${k.padEnd(8)}= ${val.padStart(typeof v === 'string' ? 0 : 20)}`.padEnd(80).slice(0, 80)
  }
  const block = (cards: string[]) => {
    const s = [...cards, 'END'.padEnd(80)].join('')
    return Buffer.from(s.padEnd(Math.ceil(s.length / 2880) * 2880, ' '), 'latin1')
  }
  const prim = block([card('SIMPLE', true), card('BITPIX', 8), card('NAXIS', 0), card('EXTEND', true), card('TICID', hdr.tic), card('SECTOR', hdr.sector), card('OBJECT', `TIC ${hdr.tic}`), card('RA_OBJ', hdr.ra ?? 100.5), card('DEC_OBJ', hdr.dec ?? -30.25), card('TESSMAG', hdr.tmag ?? 9.5), card('TEFF', hdr.teff ?? 5600), card('RADIUS', hdr.radius ?? 1.0)])
  const cols: [string, 'D' | 'E' | 'J', ArrayLike<number>][] = [['TIME', 'D', lc.time], ['PDCSAP_FLUX', 'E', lc.flux], ['PDCSAP_FLUX_ERR', 'E', lc.err], ['QUALITY', 'J', lc.quality], ['MOM_CENTR1', 'D', lc.cx], ['MOM_CENTR2', 'D', lc.cy]]
  const size = { D: 8, E: 4, J: 4 }
  const rowLen = cols.reduce((a, c) => a + size[c[1]], 0)
  const N = lc.time.length
  const ext = block([card('XTENSION', 'BINTABLE'), card('BITPIX', 8), card('NAXIS', 2), card('NAXIS1', rowLen), card('NAXIS2', N), card('PCOUNT', 0), card('GCOUNT', 1), card('TFIELDS', cols.length), ...cols.flatMap((c, i) => [card(`TTYPE${i + 1}`, c[0]), card(`TFORM${i + 1}`, c[1])]), card('EXTNAME', 'LIGHTCURVE')])
  const data = Buffer.alloc(Math.ceil((rowLen * N) / 2880) * 2880)
  for (let r = 0; r < N; r++) {
    let o = r * rowLen
    for (const [, f, arr] of cols) {
      if (f === 'D') data.writeDoubleBE(arr[r], o)
      else if (f === 'E') data.writeFloatBE(arr[r], o)
      else data.writeInt32BE(arr[r], o)
      o += size[f]
    }
  }
  return Buffer.concat([prim, ext, data])
}

export function arxivXml(total: number, entries: { id: string; title: string; summary: string; published: string; doi?: string }[]) {
  return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom"><opensearch:totalResults>${total}</opensearch:totalResults>${entries.map((e) => `<entry><id>http://arxiv.org/abs/${e.id}v1</id><title>${e.title}</title><summary>${e.summary}</summary><published>${e.published}T00:00:00Z</published><author><name>A. Astronomer</name></author><author><name>B. Observer</name></author>${e.doi ? `<arxiv:doi>${e.doi}</arxiv:doi>` : ''}<category term="astro-ph.EP"/></entry>`).join('')}</feed>`
}
