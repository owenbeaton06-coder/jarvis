// REPAIR (security): renderer-supplied paths are trusted only when the user provided them.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UserPaths } from '../../src/main/security/userPaths'
import { RPC_METHODS, TEST_ONLY_RPC } from '../../src/shared/api'

describe('REPAIR user-provided paths', () => {
  it('trusts dropped files and folders (and their contents) and dialog picks, nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-paths-'))
    mkdirSync(join(dir, 'folder'))
    writeFileSync(join(dir, 'folder', 'a.txt'), 'a')
    writeFileSync(join(dir, 'b.txt'), 'b')
    const picked = new Set<string>()
    const u = new UserPaths(picked)
    expect(u.provided(join(homedir(), '.ssh/id_ed25519'))).toBe(false)
    expect(u.grant('relative/path')).toBe(false)
    expect(u.grant(join(dir, 'missing.txt'))).toBe(false)
    expect(u.grant(join(dir, 'folder'))).toBe(true)
    expect(u.provided(join(dir, 'folder', 'a.txt'))).toBe(true)
    expect(u.provided(join(dir, 'folder', '..', 'b.txt'))).toBe(false) // ../ does not escape the dropped folder
    expect(u.provided(join(dir, 'folder-sibling', 'x'))).toBe(false) // prefix match is per path segment
    picked.add(join(dir, 'b.txt'))
    expect(u.provided(join(dir, 'b.txt'))).toBe(true)
    expect(u.filter([join(dir, 'folder', 'a.txt'), '/etc/passwd', 42])).toEqual({ ok: [join(dir, 'folder', 'a.txt')], refused: 2 })
  })

  it('app.grantPath is gone, and test-only debug methods are listed separately so production refuses them', () => {
    expect(RPC_METHODS as string[]).not.toContain('app.grantPath')
    expect(TEST_ONLY_RPC).toEqual(['web.debugTool', 'web.debugToolResult', 'web.debugCrash'])
  })
})
