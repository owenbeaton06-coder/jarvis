// Envelope for stored API keys: AES-256-GCM under the server's master key, with the user id and
// key name bound in as associated data so a ciphertext cannot be replayed into another account.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export class SecretBox {
  private key: Buffer
  constructor(masterKeyBase64: string) {
    const key = Buffer.from(masterKeyBase64, 'base64')
    if (key.length !== 32) throw new Error('JARVIS_MASTER_KEY must be 32 bytes, base64-encoded (generate one with: openssl rand -base64 32).')
    this.key = key
  }

  seal(plain: string, context: string): string {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.key, iv)
    c.setAAD(Buffer.from(context))
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
    return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${body.toString('base64')}`
  }

  open(sealed: string, context: string): string {
    const [v, iv, tag, body] = sealed.split('.')
    if (v !== 'v1' || !iv || !tag || body === undefined) throw new Error('unrecognised ciphertext')
    const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'))
    d.setAAD(Buffer.from(context))
    d.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8')
  }
}
