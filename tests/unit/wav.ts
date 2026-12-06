import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Synthesize speech with macOS `say` into 16 kHz mono int16 PCM. */
export function sayPcm(text: string, voice = 'Daniel', rate?: number): Int16Array {
  const f = join(mkdtempSync(join(tmpdir(), 'jarvis-say-')), 'a.wav')
  const args = ['-v', voice, '-o', f, '--file-format=WAVE', '--data-format=LEI16@16000']
  if (rate) args.push('-r', String(rate))
  // `say` occasionally hangs (it depends on the system speech service). A synchronous call with no
  // timeout froze the whole test worker; time out and retry once instead.
  try {
    execFileSync('/usr/bin/say', [...args, '--', text], { timeout: 20000 })
  } catch {
    execFileSync('/usr/bin/say', [...args, '--', text], { timeout: 20000 })
  }
  return parseWav(readFileSync(f))
}

export function parseWav(buf: Buffer): Int16Array {
  let off = 12
  while (off < buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === 'data') {
      const data = buf.subarray(off + 8, off + 8 + size)
      return new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
    }
    off += 8 + size + (size % 2)
  }
  throw new Error('no data chunk')
}

export function silence(seconds: number, noise = 30): Int16Array {
  const a = new Int16Array(Math.round(16000 * seconds))
  for (let i = 0; i < a.length; i++) a[i] = Math.round((Math.random() * 2 - 1) * noise)
  return a
}

export function concat(...parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export function scale(a: Int16Array, gain: number): Int16Array {
  return Int16Array.from(a, (v) => Math.max(-32768, Math.min(32767, Math.round(v * gain))))
}
