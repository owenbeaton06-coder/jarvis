// yt-dlp for online videos: the official standalone macOS build from the yt-dlp GitHub releases,
// installed only when the user approves it, and only if its SHA-256 matches the release's published
// SHA2-256SUMS. It is used for metadata, captions and single-stream downloads (video-only and
// audio-only, so nothing needs merging — no ffmpeg).
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download'
const ASSET = 'yt-dlp_macos'

export interface YtInfo {
  id: string
  title: string
  uploader: string | null
  duration: number
  uploadDate: string | null
  webpageUrl: string
  description: string
  chapters: { start: number; title: string }[]
  /** Caption track to use: manual first, then automatic; original language, then English. */
  captions: { lang: string; auto: boolean } | null
}

export class YtDlp {
  constructor(
    private dir: string,
    private fetchFn: typeof fetch = fetch
  ) {}

  get path(): string {
    return join(this.dir, 'yt-dlp')
  }

  installed(): boolean {
    return existsSync(this.path)
  }

  /** Download and verify the official build (call only after the user approved it). */
  async install(): Promise<{ version: string; sha256: string }> {
    mkdirSync(this.dir, { recursive: true })
    const sums = await (await this.ok(await this.fetchFn(`${RELEASE}/SHA2-256SUMS`))).text()
    const expected = sums.split('\n').find((l) => l.trim().endsWith(` ${ASSET}`))?.trim().split(/\s+/)[0]
    if (!expected || !/^[0-9a-f]{64}$/.test(expected)) throw new Error('Could not read the official yt-dlp checksum list; nothing was installed.')
    const bin = Buffer.from(await (await this.ok(await this.fetchFn(`${RELEASE}/${ASSET}`))).arrayBuffer())
    const got = createHash('sha256').update(bin).digest('hex')
    if (got !== expected) throw new Error(`yt-dlp download did not match its published checksum (expected ${expected.slice(0, 12)}…, got ${got.slice(0, 12)}…); nothing was installed.`)
    const tmp = `${this.path}.download`
    writeFileSync(tmp, bin)
    chmodSync(tmp, 0o755)
    renameSync(tmp, this.path)
    const version = (await this.run(['--version'], 30_000)).trim()
    return { version, sha256: got }
  }

  private async ok(r: Response): Promise<Response> {
    if (!r.ok) throw new Error(`Download failed (HTTP ${r.status}).`)
    return r
  }

  private run(args: string[], timeoutMs: number, signal?: AbortSignal): Promise<string> {
    if (!this.installed()) return Promise.reject(new Error('NO_YTDLP'))
    return new Promise((resolve, reject) => {
      const p = execFile(this.path, ['--no-warnings', '--no-progress', '--no-playlist', ...args], { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PYTHONWARNINGS: 'ignore' } }, (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).split('\n').filter((l) => /error/i.test(l)).slice(-2).join(' ').slice(0, 400) || err.message))
        else resolve(stdout)
      })
      signal?.addEventListener('abort', () => p.kill('SIGTERM'), { once: true })
    })
  }

  async info(url: string, signal?: AbortSignal): Promise<YtInfo> {
    const d = JSON.parse(await this.run(['-J', '--skip-download', url], 120_000, signal)) as Record<string, unknown>
    const subs = (d.subtitles ?? {}) as Record<string, unknown[]>
    const auto = (d.automatic_captions ?? {}) as Record<string, unknown[]>
    const lang = String(d.language ?? '')
    const pick = (o: Record<string, unknown[]>) => {
      const keys = Object.keys(o).filter((k) => k !== 'live_chat' && o[k]?.length)
      // The video's own language first, then English.
      return keys.find((k) => !!lang && (k === lang || k.startsWith(`${lang}-`))) ?? keys.find((k) => k === 'en' || k.startsWith('en-')) ?? null
    }
    const manual = pick(subs)
    const automatic = manual ? null : (Object.keys(auto).find((k) => k.endsWith('-orig')) ?? pick(auto))
    const up = String(d.upload_date ?? '')
    return {
      id: String(d.id ?? ''),
      title: String(d.title ?? 'Untitled video'),
      uploader: (d.uploader ?? d.channel ?? null) as string | null,
      duration: Number(d.duration ?? 0),
      uploadDate: /^\d{8}$/.test(up) ? `${up.slice(0, 4)}-${up.slice(4, 6)}-${up.slice(6)}` : null,
      webpageUrl: String(d.webpage_url ?? url),
      description: String(d.description ?? '').slice(0, 4000),
      chapters: ((d.chapters ?? []) as { start_time: number; title: string }[]).map((c) => ({ start: Number(c.start_time), title: String(c.title) })),
      captions: manual ? { lang: manual, auto: false } : automatic ? { lang: automatic, auto: true } : null
    }
  }

  /** The chosen caption track as WebVTT text (no media download). */
  async captions(url: string, c: { lang: string; auto: boolean }, outDir: string, signal?: AbortSignal): Promise<string | null> {
    mkdirSync(outDir, { recursive: true })
    await this.run(['--skip-download', c.auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', c.lang, '--sub-format', 'vtt', '-o', join(outDir, 'captions.%(ext)s'), url], 120_000, signal)
    const f = readdirSync(outDir).find((x) => x.startsWith('captions') && x.endsWith('.vtt'))
    if (!f) return null
    return readFileSync(join(outDir, f), 'utf8')
  }

  /** Video-only (for frames) or audio-only (for speech-to-text) single-stream download. */
  async download(url: string, what: 'video' | 'audio', outDir: string, signal?: AbortSignal): Promise<string> {
    mkdirSync(outDir, { recursive: true })
    const fmt = what === 'video' ? 'bv*[ext=mp4][vcodec^=avc1][height<=720]/bv*[ext=mp4][height<=720]/b[ext=mp4][height<=720]/b[ext=mp4]' : 'ba[ext=m4a]/b[ext=mp4]'
    await this.run(['-f', fmt, '-o', join(outDir, `${what}.%(ext)s`), url], 30 * 60_000, signal)
    const f = readdirSync(outDir).find((x) => x.startsWith(`${what}.`) && !x.endsWith('.part'))
    if (!f) throw new Error(`The ${what} download produced no file.`)
    return join(outDir, f)
  }

  version(): Promise<string> {
    return this.run(['--version'], 30_000).then((s) => s.trim())
  }

  sizeMb(): number | null {
    return this.installed() ? Math.round(statSync(this.path).size / 1e6) : null
  }

  remove(): void {
    if (this.installed()) unlinkSync(this.path)
  }
}
