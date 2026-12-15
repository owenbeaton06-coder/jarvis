// SONIC INTELLIGENCE — Standard MIDI File reading and writing (format 0/1, running status, tempo, time
// signature, program changes, notes). Notes are kept in beats so tempo changes never move them.

export interface Note {
  pitch: number
  start: number
  duration: number
  velocity: number
}
export interface MidiTrack {
  name: string
  channel: number
  program: number
  notes: Note[]
}
export interface MidiSong {
  bpm: number
  meter: [number, number]
  tracks: MidiTrack[]
}

const vlq = (n: number): number[] => {
  const out = [n & 0x7f]
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80)
  return out
}
/** Write a format-1 SMF (480 ticks per beat): a tempo/meter track, then one track per instrument. */
export function writeMidi(song: MidiSong): Buffer {
  const tpq = 480
  const chunk = (id: string, data: number[]) => Buffer.concat([Buffer.from(id, 'ascii'), Buffer.from([(data.length >>> 24) & 255, (data.length >>> 16) & 255, (data.length >>> 8) & 255, data.length & 255]), Buffer.from(data)])
  const usPerBeat = Math.round(60_000_000 / song.bpm)
  const conductor = [0, 0xff, 0x51, 3, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255, 0, 0xff, 0x58, 4, song.meter[0], Math.log2(song.meter[1]), 24, 8, 0, 0xff, 0x2f, 0]
  const tracks = song.tracks.map((t) => {
    const ch = t.channel & 15
    const name = Buffer.from(t.name.slice(0, 60), 'utf8')
    const ev: { tick: number; order: number; bytes: number[] }[] = []
    for (const n of t.notes) {
      const on = Math.max(0, Math.round(n.start * tpq))
      const off = Math.max(on + 1, Math.round((n.start + n.duration) * tpq))
      const p = Math.max(0, Math.min(127, Math.round(n.pitch)))
      ev.push({ tick: on, order: 1, bytes: [0x90 | ch, p, Math.max(1, Math.min(127, Math.round(n.velocity)))] })
      ev.push({ tick: off, order: 0, bytes: [0x80 | ch, p, 0] })
    }
    ev.sort((a, b) => a.tick - b.tick || a.order - b.order)
    const data: number[] = [0, 0xff, 0x03, ...vlq(name.length), ...name, ...(ch === 9 ? [] : [0, 0xc0 | ch, t.program & 127])]
    let last = 0
    for (const e of ev) {
      data.push(...vlq(e.tick - last), ...e.bytes)
      last = e.tick
    }
    data.push(0, 0xff, 0x2f, 0)
    return chunk('MTrk', data)
  })
  const header = chunk('MThd', [0, 1, (tracks.length + 1) >> 8, (tracks.length + 1) & 255, tpq >> 8, tpq & 255])
  return Buffer.concat([header, chunk('MTrk', conductor), ...tracks])
}

/** Read an SMF (format 0 or 1): tempo (first), meter, and notes per track and channel. */
export function readMidi(b: Buffer): MidiSong {
  if (b.toString('ascii', 0, 4) !== 'MThd') throw new Error('Not a MIDI file.')
  const ntrk = b.readUInt16BE(10)
  const div = b.readUInt16BE(12)
  if (div & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported.')
  let o = 8 + b.readUInt32BE(4)
  let bpm = 120
  let meter: [number, number] = [4, 4]
  const byKey = new Map<string, MidiTrack>()
  for (let t = 0; t < ntrk && o + 8 <= b.length; t++) {
    if (b.toString('ascii', o, o + 4) !== 'MTrk') break
    const end = o + 8 + b.readUInt32BE(o + 4)
    let p = o + 8
    let tick = 0
    let status = 0
    let name = `Track ${t + 1}`
    const programs = new Map<number, number>()
    const open = new Map<string, { tick: number; vel: number }>()
    const readVlq = () => {
      let v = 0
      let c: number
      do {
        c = b[p++]
        v = (v << 7) | (c & 0x7f)
      } while (c & 0x80 && p < end)
      return v
    }
    const track = (ch: number) => {
      const k = `${t}:${ch}`
      if (!byKey.has(k)) byKey.set(k, { name: ch === 9 ? `${name} (drums)` : name, channel: ch, program: programs.get(ch) ?? 0, notes: [] })
      return byKey.get(k)!
    }
    while (p < end) {
      tick += readVlq()
      let st = b[p]
      if (st & 0x80) p++
      else st = status
      if (st === 0xff) {
        const type = b[p++]
        const len = readVlq()
        if (type === 0x51 && t <= 1 && bpm === 120) bpm = Math.round((60_000_000 / ((b[p] << 16) | (b[p + 1] << 8) | b[p + 2])) * 100) / 100
        if (type === 0x58) meter = [b[p], Math.pow(2, b[p + 1])]
        if (type === 0x03) name = b.toString('utf8', p, p + len) || name
        p += len
        continue
      }
      if (st === 0xf0 || st === 0xf7) {
        p += readVlq()
        continue
      }
      status = st
      const kind = st & 0xf0
      const ch = st & 15
      const d1 = b[p++]
      const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : b[p++]
      if (kind === 0xc0) programs.set(ch, d1)
      if (kind === 0x90 && d2 > 0) open.set(`${ch}:${d1}`, { tick, vel: d2 })
      else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
        const on = open.get(`${ch}:${d1}`)
        if (on) {
          track(ch).notes.push({ pitch: d1, start: on.tick / div, duration: Math.max(1, tick - on.tick) / div, velocity: on.vel })
          open.delete(`${ch}:${d1}`)
        }
      }
    }
    for (const tr of byKey.values()) if (tr.name.startsWith('Track ') && name) tr.name = tr.channel === 9 ? `${name} (drums)` : name
    o = end
  }
  return { bpm, meter, tracks: [...byKey.values()].filter((t) => t.notes.length) }
}
