import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { SecretVault, type Cipher } from '../../src/main/secrets'

// Reversible test cipher; production uses Electron safeStorage.
const xor: Cipher = {
  isAvailable: () => true,
  encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString()
}

describe('secret vault', () => {
  it('never stores plaintext and only exposes a hint', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-'))
    const r = createRepos(join(dir, 's.db'))
    const v = new SecretVault(r.db, xor)
    v.set('anthropic', 'sk-ant-api03-SUPERSECRETVALUE1234')
    const raw = JSON.stringify(r.db.$raw.prepare('SELECT * FROM secrets').all())
    expect(raw).not.toContain('SUPERSECRET')
    expect(v.status().find((s) => s.name === 'anthropic')).toEqual({ name: 'anthropic', configured: true, hint: '1234' })
    expect(new SecretVault(r.db, xor).get('anthropic')).toBe('sk-ant-api03-SUPERSECRETVALUE1234')
    v.clear('anthropic')
    expect(v.get('anthropic')).toBeNull()
  })

  it('refuses to store when secure storage is unavailable', () => {
    const r = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-')), 's.db'))
    const v = new SecretVault(r.db, { ...xor, isAvailable: () => false })
    expect(() => v.set('tavily', 'tvly-abc')).toThrow(/nothing was saved.*Always Allow/)
  })
})
