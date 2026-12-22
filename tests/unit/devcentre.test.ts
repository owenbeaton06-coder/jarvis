// Development Centre safety rules: the agent permission gate, project path confinement, credential
// detection, the pre-commit review, and parsing of tool output.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gate } from '../../src/main/devcentre/claude'
import { isSensitive, within, search } from '../../src/main/devcentre/files'
import { review } from '../../src/main/devcentre/git'
import { diagTools, testArgv } from '../../src/main/devcentre/tooling'

const root = '/Users/someone/proj'

describe('agent permission gate', () => {
  it('read-only: reads allowed, edits and changing commands refused', () => {
    expect(gate('read-only', root, 'Read', { file_path: `${root}/src/a.ts` }).decision).toBe('allow')
    expect(gate('read-only', root, 'Grep', { pattern: 'login' }).decision).toBe('allow')
    expect(gate('read-only', root, 'Edit', { file_path: `${root}/src/a.ts` }).decision).toBe('deny')
    expect(gate('read-only', root, 'Bash', { command: 'git status' }).decision).toBe('allow')
    expect(gate('read-only', root, 'Bash', { command: 'git log --oneline -5' }).decision).toBe('allow')
    expect(gate('read-only', root, 'Bash', { command: 'npm install left-pad' }).decision).toBe('deny')
    expect(gate('read-only', root, 'Bash', { command: 'ls; rm -rf src' }).decision).toBe('deny')
    expect(gate('read-only', root, 'Bash', { command: 'find . -delete' }).decision).toBe('deny')
    expect(gate('read-only', root, 'mcp__x__send', {}).decision).toBe('deny')
  })
  it('approval: every edit and command asks', () => {
    expect(gate('approval', root, 'Write', { file_path: `${root}/a.txt` }).decision).toBe('ask')
    expect(gate('approval', root, 'Bash', { command: 'npm test' }).decision).toBe('ask')
    expect(gate('approval', root, 'Read', { file_path: `${root}/a.txt` }).decision).toBe('allow')
  })
  it('autonomous: project edits and ordinary commands run; risky ones still ask', () => {
    expect(gate('autonomous', root, 'Edit', { file_path: `${root}/src/a.ts` }).decision).toBe('allow')
    expect(gate('autonomous', root, 'Edit', { file_path: 'src/a.ts' }).decision).toBe('allow')
    expect(gate('autonomous', root, 'Edit', { file_path: '/Users/someone/other/a.ts' }).decision).toBe('ask')
    expect(gate('autonomous', root, 'Bash', { command: 'npm test' }).decision).toBe('allow')
    expect(gate('autonomous', root, 'Bash', { command: 'rm -rf build' }).decision).toBe('ask')
    expect(gate('autonomous', root, 'Bash', { command: 'npm install zod' }).decision).toBe('ask')
    expect(gate('autonomous', root, 'Bash', { command: 'git push origin main' }).decision).toBe('ask')
    expect(gate('autonomous', root, 'Bash', { command: 'npm publish' }).decision).toBe('ask')
    expect(gate('autonomous', root, 'Bash', { command: 'gh pr create --fill' }).decision).toBe('ask')
    expect(gate('autonomous', root, 'mcp__slack__post', {}).decision).toBe('ask')
  })
  it('credentials never reach the AI, in any mode', () => {
    for (const mode of ['read-only', 'approval', 'autonomous'] as const) {
      expect(gate(mode, root, 'Read', { file_path: `${root}/.env` }).decision).toBe('deny')
      expect(gate(mode, root, 'Read', { file_path: `${root}/.env.production` }).decision).toBe('deny')
      expect(gate(mode, root, 'Read', { file_path: `${root}/certs/server.pem` }).decision).toBe('deny')
      expect(gate(mode, root, 'Bash', { command: 'cat .env' }).decision).toBe('deny')
      expect(gate(mode, root, 'Bash', { command: 'cat ~/.ssh/id_rsa' }).decision).toBe('deny')
      expect(gate(mode, root, 'Bash', { command: 'printenv' }).decision).toBe('deny')
      expect(gate(mode, root, 'Grep', { pattern: 'KEY', glob: '.env*' }).decision).toBe('deny')
    }
    expect(gate('autonomous', root, 'Read', { file_path: `${root}/.env.example` }).decision).toBe('allow')
  })
})

describe('project files', () => {
  it('recognises credential files', () => {
    for (const p of ['.env', 'app/.env.local', 'id_rsa', 'keys/server.key', 'a/credentials.json', 'secrets.yaml', 'service-account-prod.json', '.npmrc', 'terraform.tfstate']) expect(isSensitive(p), p).toBe(true)
    for (const p of ['.env.example', 'src/env.ts', 'README.md', 'keyboard.ts', 'src/secret-santa.tsx']) expect(isSensitive(p), p).toBe(false)
  })
  it('confines paths to the project, including through symbolic links', () => {
    const r = realpathSync(mkdtempSync(join(tmpdir(), 'dev-within-')))
    mkdirSync(join(r, 'src'))
    symlinkSync('/etc', join(r, 'escape'))
    expect(within(r, 'src/a.ts')).toBe(join(r, 'src/a.ts'))
    expect(() => within(r, '../outside.txt')).toThrow(/outside the project/)
    expect(() => within(r, '/etc/hosts')).not.toThrow() // absolute paths are taken as project-relative
    expect(within(r, '/etc/hosts')).toBe(join(r, 'etc/hosts'))
    expect(() => within(r, 'escape/hosts')).toThrow(/outside the project/)
  })
  it('search never returns credential files', async () => {
    const r = realpathSync(mkdtempSync(join(tmpdir(), 'dev-search-')))
    writeFileSync(join(r, '.env'), 'TOKEN=findme-123\n')
    writeFileSync(join(r, 'a.ts'), 'const x = "findme-123"\n')
    execFileSync('git', ['init', '-q', r])
    const hits = await search(r, 'findme-123')
    expect(hits.map((h) => h.path)).toEqual(['a.ts'])
  })
})

describe('pre-commit review', () => {
  it('flags staged secrets, leftover debugging, conflict markers and focused tests', async () => {
    const r = realpathSync(mkdtempSync(join(tmpdir(), 'dev-review-')))
    const g = (...a: string[]) => execFileSync('git', ['-C', r, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...a])
    g('init', '-q')
    writeFileSync(join(r, 'a.js'), 'export const a = 1\n')
    g('add', '-A')
    g('commit', '-qm', 'init')
    writeFileSync(join(r, 'a.js'), "export const a = 1\nconsole.log('debug')\n<<<<<<< HEAD\n")
    writeFileSync(join(r, 'a.test.js'), "it.only('x', () => {})\n")
    writeFileSync(join(r, '.env'), 'X=1\n')
    g('add', '-A', '-f')
    const rv = await review(r)
    expect(rv.files.map((f) => f.path).sort()).toEqual(['.env', 'a.js', 'a.test.js'])
    const msgs = rv.findings.map((f) => `${f.severity}:${f.message}`)
    expect(msgs[0]).toMatch(/^critical:/)
    expect(rv.findings.filter((f) => f.severity === 'critical').every((f) => f.file === '.env')).toBe(true)
    expect(msgs.some((m) => /conflict marker/.test(m))).toBe(true)
    expect(msgs.some((m) => /Leftover debugging.*console\.log/.test(m))).toBe(true)
    expect(msgs.some((m) => /\.only/.test(m))).toBe(true)
    expect(rv.summary).toMatch(/^3 files/)
    expect(rv.suggestedMessage).toBeTruthy()
  })
})

describe('tool output', () => {
  it('builds test commands per framework', () => {
    expect(testArgv({ runner: 'vitest', files: [], command: ['vitest', 'run'] }, 'a.test.ts', 'adds')).toEqual(['vitest', 'run', 'a.test.ts', '-t', 'adds'])
    expect(testArgv({ runner: 'pytest', files: [], command: ['python3', '-m', 'pytest', '-q'] }, 'tests/test_a.py', 'test_x')).toEqual(['python3', '-m', 'pytest', '-q', 'tests/test_a.py::test_x'])
    expect(testArgv({ runner: 'go', files: [], command: ['go', 'test'] })).toEqual(['go', 'test', './...'])
  })
  it('parses TypeScript compiler output into problems', () => {
    const r = realpathSync(mkdtempSync(join(tmpdir(), 'dev-diag-')))
    writeFileSync(join(r, 'tsconfig.json'), '{}')
    mkdirSync(join(r, 'node_modules/.bin'), { recursive: true })
    writeFileSync(join(r, 'node_modules/.bin/tsc'), '')
    const tool = diagTools(r).find((t) => t.id === 'tsc')!
    const ps = tool.parse(`src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.\n  Extra detail line.\nsrc/b.ts(10,1): warning TS6133: 'x' is declared but never used.\n`, r)
    expect(ps).toEqual([
      { path: 'src/a.ts', line: 3, col: 7, severity: 'error', code: 'TS2322', message: "Type 'string' is not assignable to type 'number'.\nExtra detail line.", source: 'tsc' },
      { path: 'src/b.ts', line: 10, col: 1, severity: 'warning', code: 'TS6133', message: "'x' is declared but never used.", source: 'tsc' }
    ])
  })
})
