// Language Server Protocol client: real language intelligence from real language servers (the same ones VS
// Code uses) — completions, hover, definitions, references, rename, code actions and live diagnostics.
//   TypeScript/JavaScript — typescript-language-server (bundled) on the project's own TypeScript
//   Python                — Pyright (bundled)
//   Swift, C, C++, Obj-C  — sourcekit-lsp from Xcode / Command Line Tools, when installed
//   Rust / Go / Java      — rust-analyzer / gopls / jdtls, when on your PATH
// Servers start when you open a file of their language and shut down after 5 minutes with nothing open.
import { spawn, type ChildProcess, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import type { DevEvent, DevProblem, LspServerInfo } from '@shared/devcentre'
import { devEnv, which } from './env'
import { within } from './files'

const req = createRequire(import.meta.url)
const unpacked = (p: string) => p.replace(`app.asar${'/'}`, `app.asar.unpacked/`)

interface ServerDef {
  id: string
  name: string
  languages: string[]
  how: string
  command(root: string): { cmd: string; args: string[]; env?: Record<string, string>; init?: Record<string, unknown> } | null
}

function bundledScript(pkg: string, file: string): string | null {
  try {
    const p = unpacked(join(dirname(req.resolve(`${pkg}/package.json`)), file))
    return existsSync(p) ? p : null
  } catch {
    return null
  }
}
/** Run a bundled Node script with JARVIS's own runtime (no separate Node install needed). */
const nodeRun = (script: string, args: string[]) => ({ cmd: process.execPath, args: [script, ...args], env: { ELECTRON_RUN_AS_NODE: '1' } })

let xcrunSourcekit: string | null | undefined
export const SERVERS: ServerDef[] = [
  {
    id: 'typescript',
    name: 'TypeScript & JavaScript',
    languages: ['typescript', 'javascript', 'typescriptreact', 'javascriptreact'],
    how: 'Bundled with JARVIS; uses the TypeScript version in the project’s node_modules.',
    command(root) {
      const script = bundledScript('typescript-language-server', 'lib/cli.mjs')
      const tsdk = [join(root, 'node_modules/typescript/lib'), (() => { try { return unpacked(join(dirname(req.resolve('typescript/package.json')), 'lib')) } catch { return '' } })()].find((p) => p && existsSync(join(p, 'tsserver.js')))
      if (!script || !tsdk) return null
      return { ...nodeRun(script, ['--stdio']), init: { tsserver: { path: join(tsdk, 'tsserver.js') }, preferences: { includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true } } }
    }
  },
  {
    id: 'python',
    name: 'Python (Pyright)',
    languages: ['python'],
    how: 'Bundled with JARVIS.',
    command() {
      const script = bundledScript('pyright', 'langserver.index.js')
      return script ? nodeRun(script, ['--stdio']) : null
    }
  },
  {
    id: 'sourcekit',
    name: 'Swift, C, C++, Objective-C (SourceKit-LSP)',
    languages: ['swift', 'c', 'cpp', 'objective-c'],
    how: 'From Xcode or the Command Line Tools (xcode-select --install).',
    command() {
      if (xcrunSourcekit === undefined) {
        try {
          xcrunSourcekit = execFileSync('/usr/bin/xcrun', ['--find', 'sourcekit-lsp'], { encoding: 'utf8', timeout: 5000 }).trim() || null
        } catch {
          xcrunSourcekit = null
        }
      }
      return xcrunSourcekit ? { cmd: xcrunSourcekit, args: [] } : null
    }
  },
  { id: 'rust', name: 'Rust (rust-analyzer)', languages: ['rust'], how: 'Install with: rustup component add rust-analyzer', command: () => (which('rust-analyzer') ? { cmd: which('rust-analyzer')!, args: [] } : null) },
  { id: 'go', name: 'Go (gopls)', languages: ['go'], how: 'Install with: go install golang.org/x/tools/gopls@latest', command: () => (which('gopls') ? { cmd: which('gopls')!, args: [] } : null) },
  { id: 'java', name: 'Java (Eclipse JDT LS)', languages: ['java'], how: 'Install jdtls (e.g. brew install jdtls).', command: () => (which('jdtls') ? { cmd: which('jdtls')!, args: [] } : null) }
]

const serverFor = (languageId: string) => SERVERS.find((s) => s.languages.includes(languageId))

class Server {
  proc: ChildProcess
  private nextId = 1
  private pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void; timer: NodeJS.Timeout }>()
  private buf = Buffer.alloc(0)
  ready: Promise<void>
  docs = new Map<string, { version: number; languageId: string }>()
  capabilities: Record<string, unknown> = {}
  idleTimer: NodeJS.Timeout | null = null
  dead = false

  constructor(public def: ServerDef, public root: string, spec: NonNullable<ReturnType<ServerDef['command']>>, private onNotify: (method: string, params: any) => void, onExit: () => void) { // eslint-disable-line @typescript-eslint/no-explicit-any
    this.proc = spawn(spec.cmd, spec.args, { cwd: root, env: devEnv(spec.env ?? {}), stdio: ['pipe', 'pipe', 'pipe'] })
    this.proc.stdout!.on('data', (b: Buffer) => this.feed(b))
    this.proc.stderr!.on('data', () => undefined)
    this.proc.on('exit', () => {
      this.dead = true
      for (const p of this.pending.values()) (clearTimeout(p.timer), p.fail(new Error(`${def.name} stopped.`)))
      this.pending.clear()
      onExit()
    })
    this.proc.on('error', () => undefined)
    this.ready = this.request('initialize', {
      processId: process.pid,
      rootUri: pathToFileURL(root).href,
      workspaceFolders: [{ uri: pathToFileURL(root).href, name: root.split('/').pop() }],
      initializationOptions: spec.init ?? {},
      capabilities: {
        workspace: { configuration: true, workspaceFolders: true, applyEdit: false },
        textDocument: {
          synchronization: { didSave: true, dynamicRegistration: false },
          completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'], resolveSupport: { properties: ['documentation', 'detail'] } }, contextSupport: true },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'] } },
          definition: { linkSupport: false },
          references: {},
          rename: { prepareSupport: true },
          codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['', 'quickfix', 'refactor', 'source', 'source.organizeImports'] } } },
          publishDiagnostics: { relatedInformation: false },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true }
        }
      }
    }, 60000).then((r) => {
      this.capabilities = ((r as { capabilities?: Record<string, unknown> })?.capabilities ?? {}) as Record<string, unknown>
      this.notify('initialized', {})
    })
  }

  private feed(b: Buffer): void {
    this.buf = Buffer.concat([this.buf, b])
    for (;;) {
      const sep = this.buf.indexOf('\r\n\r\n')
      if (sep < 0) return
      const len = Number(this.buf.subarray(0, sep).toString().match(/Content-Length:\s*(\d+)/i)?.[1] ?? -1)
      if (len < 0) {
        this.buf = this.buf.subarray(sep + 4)
        continue
      }
      if (this.buf.length < sep + 4 + len) return
      const body = this.buf.subarray(sep + 4, sep + 4 + len).toString('utf8')
      this.buf = this.buf.subarray(sep + 4 + len)
      try {
        this.dispatch(JSON.parse(body))
      } catch {
        /* malformed message */
      }
    }
  }

  private dispatch(m: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { message: string } }): void {
    if (m.method && m.id !== undefined) {
      // Server → client requests: answer the ones language servers need to work.
      let result: unknown = null
      if (m.method === 'workspace/configuration') result = ((m.params as { items?: unknown[] })?.items ?? []).map(() => null)
      else if (m.method === 'workspace/workspaceFolders') result = [{ uri: pathToFileURL(this.root).href, name: this.root.split('/').pop() }]
      this.send({ jsonrpc: '2.0', id: m.id, result })
      return
    }
    if (m.method) return this.onNotify(m.method, m.params)
    const p = this.pending.get(Number(m.id))
    if (!p) return
    this.pending.delete(Number(m.id))
    clearTimeout(p.timer)
    if (m.error) p.fail(new Error(m.error.message))
    else p.ok(m.result)
  }

  private send(msg: unknown): void {
    if (this.dead) return
    const body = Buffer.from(JSON.stringify(msg), 'utf8')
    this.proc.stdin!.write(`Content-Length: ${body.length}\r\n\r\n`)
    this.proc.stdin!.write(body)
  }
  request(method: string, params: unknown, timeoutMs = 15000): Promise<unknown> {
    const id = this.nextId++
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => (this.pending.delete(id), fail(new Error(`${method} timed out`))), timeoutMs)
      this.pending.set(id, { ok, fail, timer })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }
  notify(method: string, params: unknown): void {
    this.send({ jsonrpc: '2.0', method, params })
  }
  async shutdown(): Promise<void> {
    if (this.dead) return
    await this.request('shutdown', null, 3000).catch(() => undefined)
    this.notify('exit', null)
    setTimeout(() => this.proc.kill('SIGKILL'), 1500).unref()
  }
}

const ALLOWED = new Set(['textDocument/completion', 'completionItem/resolve', 'textDocument/hover', 'textDocument/definition', 'textDocument/references', 'textDocument/rename', 'textDocument/prepareRename', 'textDocument/codeAction', 'textDocument/signatureHelp', 'textDocument/documentSymbol', 'textDocument/formatting'])
const SEVERITY: Record<number, DevProblem['severity']> = { 1: 'error', 2: 'warning', 3: 'info', 4: 'info' }

export class LanguageServers {
  private servers = new Map<string, Server>()
  constructor(private emit: (e: DevEvent) => void) {}

  info(root?: string): LspServerInfo[] {
    return SERVERS.map((d) => ({ id: d.id, name: d.name, languages: d.languages, available: !!d.command(root ?? process.cwd()), running: [...this.servers.values()].some((s) => s.def.id === d.id && !s.dead && (!root || s.root === root)), how: d.how }))
  }
  count(): number {
    return [...this.servers.values()].filter((s) => !s.dead).length
  }
  pids(): { pid: number; name: string }[] {
    return [...this.servers.values()].filter((s) => !s.dead && s.proc.pid).map((s) => ({ pid: s.proc.pid!, name: s.def.name }))
  }

  private async server(root: string, languageId: string): Promise<Server | null> {
    const def = serverFor(languageId)
    if (!def) return null
    const key = `${def.id}\0${root}`
    let s = this.servers.get(key)
    if (s && !s.dead) return s.ready.then(() => s!)
    const spec = def.command(root)
    if (!spec) return null
    s = new Server(def, root, spec, (method, params) => this.onNotify(root, method, params), () => this.servers.delete(key))
    this.servers.set(key, s)
    await s.ready
    return s
  }

  private onNotify(root: string, method: string, params: any): void { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (method !== 'textDocument/publishDiagnostics') return
    let path: string
    try {
      path = fileURLToPath(params.uri).slice(root.length + 1)
    } catch {
      return
    }
    const problems: DevProblem[] = (params.diagnostics ?? []).map((d: any) => ({ path, line: d.range.start.line + 1, col: d.range.start.character + 1, endLine: d.range.end.line + 1, endCol: d.range.end.character + 1, severity: SEVERITY[d.severity ?? 1] ?? 'error', message: String(d.message), source: String(d.source ?? 'lsp'), code: d.code !== undefined ? String(d.code) : undefined })) // eslint-disable-line @typescript-eslint/no-explicit-any
    this.emit({ kind: 'lsp-diagnostics', root, path, problems })
  }

  /** Open a document. Returns the server's name, or null when no server handles the language. */
  async open(root: string, path: string, languageId: string, text: string): Promise<{ server: string; triggers: string[] } | null> {
    const s = await this.server(root, languageId).catch(() => null)
    if (!s) return null
    const uri = pathToFileURL(within(root, path)).href
    if (s.idleTimer) (clearTimeout(s.idleTimer), (s.idleTimer = null))
    if (!s.docs.has(uri)) {
      s.docs.set(uri, { version: 1, languageId })
      s.notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text } })
    }
    const triggers = ((s.capabilities.completionProvider as { triggerCharacters?: string[] })?.triggerCharacters ?? []).slice(0, 20)
    return { server: s.def.name, triggers }
  }
  change(root: string, path: string, languageId: string, text: string): void {
    const s = this.servers.get(`${serverFor(languageId)?.id}\0${root}`)
    if (!s || s.dead) return
    const uri = pathToFileURL(within(root, path)).href
    const d = s.docs.get(uri)
    if (!d) return
    d.version++
    s.notify('textDocument/didChange', { textDocument: { uri, version: d.version }, contentChanges: [{ text }] })
  }
  saved(root: string, path: string, languageId: string): void {
    const s = this.servers.get(`${serverFor(languageId)?.id}\0${root}`)
    if (s && !s.dead) s.notify('textDocument/didSave', { textDocument: { uri: pathToFileURL(within(root, path)).href } })
  }
  close(root: string, path: string, languageId: string): void {
    const s = this.servers.get(`${serverFor(languageId)?.id}\0${root}`)
    if (!s || s.dead) return
    const uri = pathToFileURL(within(root, path)).href
    if (!s.docs.delete(uri)) return
    s.notify('textDocument/didClose', { textDocument: { uri } })
    if (!s.docs.size) s.idleTimer = setTimeout(() => void s.shutdown(), 5 * 60_000)
  }

  async request(root: string, path: string, languageId: string, method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!ALLOWED.has(method)) throw new Error(`${method} is not supported.`)
    const s = this.servers.get(`${serverFor(languageId)?.id}\0${root}`)
    if (!s || s.dead) return null
    const uri = pathToFileURL(within(root, path)).href
    const res = await s.request(method, method === 'completionItem/resolve' ? params : { ...params, textDocument: { uri } }).catch(() => null)
    return rewriteUris(res, root)
  }

  async stopRoot(root?: string): Promise<void> {
    await Promise.all([...this.servers.values()].filter((s) => !root || s.root === root).map((s) => s.shutdown()))
  }
}

/** file:// URIs inside the project → { path } relative to it (the renderer works in project paths). */
function rewriteUris(v: unknown, root: string): unknown {
  if (Array.isArray(v)) return v.map((x) => rewriteUris(x, root))
  if (!v || typeof v !== 'object') return v
  const o: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    if ((k === 'uri' || k === 'targetUri') && typeof x === 'string' && x.startsWith('file://')) {
      const p = fileURLToPath(x)
      o[k === 'uri' ? 'path' : 'targetPath'] = p.startsWith(root + '/') ? p.slice(root.length + 1) : p
      o.external = !p.startsWith(root + '/')
    } else if (k === 'changes' && x && typeof x === 'object') {
      const ch: Record<string, unknown> = {}
      for (const [u, edits] of Object.entries(x)) {
        const p = u.startsWith('file://') ? fileURLToPath(u) : u
        ch[p.startsWith(root + '/') ? p.slice(root.length + 1) : p] = edits
      }
      o[k] = ch
    } else o[k] = rewriteUris(x, root)
  }
  return o
}
