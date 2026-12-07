// Electron-side helpers for Looksmaxxing Intelligence: image normalisation (decode, crop, downscale,
// re-encode as JPEG — which drops EXIF/GPS metadata), encryption at rest with a key protected by the
// macOS Keychain (safeStorage), and the OpenAI Images edit client used for hairstyle previews.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { nativeImage, safeStorage } from 'electron'
import type Database from 'better-sqlite3'

export function normalizeImage(bytes: Buffer, o: { maxSide?: number; crop?: { x: number; y: number; width: number; height: number } } = {}): { jpeg: Buffer; width: number; height: number } {
  let img = nativeImage.createFromBuffer(bytes)
  if (img.isEmpty()) throw new Error('unsupported image')
  if (o.crop) {
    const s = img.getSize()
    const c = { x: Math.max(0, Math.round(o.crop.x)), y: Math.max(0, Math.round(o.crop.y)), width: 0, height: 0 }
    c.width = Math.max(1, Math.min(s.width - c.x, Math.round(o.crop.width)))
    c.height = Math.max(1, Math.min(s.height - c.y, Math.round(o.crop.height)))
    img = img.crop(c)
  }
  const s = img.getSize()
  const max = o.maxSide ?? 1600
  if (Math.max(s.width, s.height) > max) img = s.width >= s.height ? img.resize({ width: max, quality: 'best' }) : img.resize({ height: max, quality: 'best' })
  const out = img.getSize()
  return { jpeg: img.toJPEG(88), width: out.width, height: out.height }
}

/** AES-256-GCM with a random key kept in the database, itself encrypted by the OS keychain. */
export function atRestCipher(db: Database.Database): { protect: (b: Buffer) => Buffer; unprotect: (b: Buffer) => Buffer } {
  const row = db.prepare("SELECT value FROM looks_settings WHERE key = 'key'").get() as { value: string } | undefined
  let key: Buffer
  if (row) key = Buffer.from(safeStorage.decryptString(Buffer.from(row.value, 'base64')), 'base64')
  else {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is not available on this Mac.')
    key = randomBytes(32)
    db.prepare("INSERT INTO looks_settings (key, value) VALUES ('key', ?)").run(safeStorage.encryptString(key.toString('base64')).toString('base64'))
  }
  return {
    protect: (b) => {
      const iv = randomBytes(12)
      const c = createCipheriv('aes-256-gcm', key, iv)
      const body = Buffer.concat([c.update(b), c.final()])
      return Buffer.concat([Buffer.from('LKS1'), iv, c.getAuthTag(), body])
    },
    unprotect: (b) => {
      if (b.subarray(0, 4).toString() !== 'LKS1') throw new Error('Unrecognised photo file.')
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(4, 16))
      d.setAuthTag(b.subarray(16, 32))
      return Buffer.concat([d.update(b.subarray(32)), d.final()])
    }
  }
}

/** OpenAI Images edit (image + optional mask): only the unmasked (transparent) region may change. */
export function openAiImageEdit(key: () => string | null, model = 'gpt-image-2') {
  return {
    available: (): { ok: true; provider: string } | { ok: false; why: string } => (key() ? { ok: true, provider: `OpenAI Images (${model})` } : { ok: false, why: 'Add an OpenAI API key in Settings → Providers (the same key Studio uses for images).' }),
    async edit(image: Buffer, mask: Buffer | null, prompt: string): Promise<Buffer> {
      const k = key()
      if (!k) throw new Error('No OpenAI API key is configured.')
      const form = new FormData()
      form.append('model', model)
      form.append('prompt', prompt)
      form.append('image', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'photo.jpg')
      if (mask) form.append('mask', new Blob([new Uint8Array(mask)], { type: 'image/png' }), 'mask.png')
      form.append('n', '1')
      const r = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { authorization: `Bearer ${k}` }, body: form, signal: AbortSignal.timeout(180000) })
      if (!r.ok) {
        const t = await r.text().catch(() => '')
        throw new Error(`OpenAI image editing failed (${r.status}): ${t.slice(0, 300)}`)
      }
      const o = (await r.json()) as { data?: { b64_json?: string; url?: string }[] }
      const b = o.data?.[0]
      if (b?.b64_json) return Buffer.from(b.b64_json, 'base64')
      if (b?.url) return Buffer.from(await (await fetch(b.url)).arrayBuffer())
      throw new Error('OpenAI returned no image.')
    }
  }
}
