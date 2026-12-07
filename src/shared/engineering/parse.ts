// Source understanding without AI: imports, exported symbols, database tables, API endpoints,
// external integrations, unfinished markers and duplicated code — the raw material of the repository
// knowledge graph. Regex-based and language-aware enough for JS/TS (deep), Python and Go (basic).

export type Lang = 'ts' | 'tsx' | 'js' | 'jsx' | 'py' | 'go' | 'rs' | 'swift' | 'java' | 'kt' | 'rb' | 'sql' | 'css' | 'html' | 'json' | 'md' | 'yaml' | 'sh' | 'other'

export function langOf(path: string): Lang {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''
  const map: Record<string, Lang> = { ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', py: 'py', go: 'go', rs: 'rs', swift: 'swift', java: 'java', kt: 'kt', rb: 'rb', sql: 'sql', css: 'css', scss: 'css', html: 'html', json: 'json', md: 'md', yml: 'yaml', yaml: 'yaml', sh: 'sh', zsh: 'sh' }
  return map[ext] ?? 'other'
}

export const CODE_LANGS: Lang[] = ['ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'swift', 'java', 'kt', 'rb']

/** Remove comments (keeps line numbers) so commented-out code isn't parsed. */
function stripComments(src: string, lang: Lang): string {
  if (lang === 'py' || lang === 'rb' || lang === 'sh' || lang === 'yaml') return src.replace(/(^|[^\\'"])#.*$/gm, '$1')
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1')
}

/** Module specifiers a file imports (static, dynamic, require, re-exports). */
export function importsOf(src: string, lang: Lang): string[] {
  const s = stripComments(src, lang)
  const out = new Set<string>()
  if (['ts', 'tsx', 'js', 'jsx'].includes(lang)) {
    for (const m of s.matchAll(/\b(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"\n]+)['"]/g)) out.add(m[1])
    for (const m of s.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g)) out.add(m[1])
  } else if (lang === 'py') {
    for (const m of s.matchAll(/^\s*from\s+([.\w]+)\s+import\b/gm)) out.add(m[1])
    for (const m of s.matchAll(/^\s*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/gm)) for (const x of m[1].split(',')) out.add(x.trim())
  } else if (lang === 'go') {
    for (const m of s.matchAll(/^\s*import\s+(?:\w+\s+)?"([^"]+)"/gm)) out.add(m[1])
    for (const block of s.matchAll(/import\s*\(([\s\S]*?)\)/g)) for (const m of block[1].matchAll(/"([^"]+)"/g)) out.add(m[1])
  }
  return [...out]
}

export interface Symbol {
  name: string
  kind: 'function' | 'class' | 'const' | 'interface' | 'type' | 'enum' | 'component' | 'method'
  line: number
  exported: boolean
}

export function symbolsOf(src: string, lang: Lang): Symbol[] {
  const s = stripComments(src, lang)
  const out: Symbol[] = []
  const lines = s.split('\n')
  lines.forEach((l, i) => {
    let m: RegExpMatchArray | null
    if (['ts', 'tsx', 'js', 'jsx'].includes(lang)) {
      const exported = /^\s*export\b/.test(l)
      if ((m = l.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/))) out.push({ name: m[1], kind: /^[A-Z]/.test(m[1]) && lang.endsWith('x') ? 'component' : 'function', line: i + 1, exported })
      else if ((m = l.match(/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/))) out.push({ name: m[1], kind: 'class', line: i + 1, exported })
      else if ((m = l.match(/^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/))) out.push({ name: m[1], kind: 'interface', line: i + 1, exported })
      else if ((m = l.match(/^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/))) out.push({ name: m[1], kind: 'type', line: i + 1, exported })
      else if ((m = l.match(/^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/))) out.push({ name: m[1], kind: 'enum', line: i + 1, exported })
      else if ((m = l.match(/^\s*export\s+(?:const|let)\s+([A-Za-z_$][\w$]*)/))) {
        const fn = /=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>|=\s*(?:async\s+)?function\b|=\s*(?:React\.)?(?:memo|forwardRef)\(/.test(l)
        out.push({ name: m[1], kind: fn ? (/^[A-Z]/.test(m[1]) ? 'component' : 'function') : 'const', line: i + 1, exported: true })
      }
    } else if (lang === 'py') {
      if ((m = l.match(/^(async\s+)?def\s+([A-Za-z_]\w*)/))) out.push({ name: m[2], kind: 'function', line: i + 1, exported: !m[2].startsWith('_') })
      else if ((m = l.match(/^class\s+([A-Za-z_]\w*)/))) out.push({ name: m[1], kind: 'class', line: i + 1, exported: !m[1].startsWith('_') })
    } else if (lang === 'go') {
      if ((m = l.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/))) out.push({ name: m[1], kind: 'function', line: i + 1, exported: /^[A-Z]/.test(m[1]) })
      else if ((m = l.match(/^type\s+([A-Za-z_]\w*)\s+(struct|interface)/))) out.push({ name: m[1], kind: m[2] === 'struct' ? 'class' : 'interface', line: i + 1, exported: /^[A-Z]/.test(m[1]) })
    }
  })
  return out
}

/** CREATE TABLE statements in SQL files or SQL strings embedded in code (migrations). */
export function tablesOf(src: string): string[] {
  return [...new Set([...src.matchAll(/\bCREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z_][\w]*)["`]?/gi)].map((m) => m[1]))]
}

/** API surface: HTTP routes and named RPC methods ('area.method' handler keys). */
export function endpointsOf(src: string, lang: Lang): { kind: 'http' | 'rpc'; name: string; line: number }[] {
  if (!['ts', 'tsx', 'js', 'jsx', 'py', 'go'].includes(lang)) return []
  const out: { kind: 'http' | 'rpc'; name: string; line: number }[] = []
  src.split('\n').forEach((l, i) => {
    let m: RegExpMatchArray | null
    if ((m = l.match(/\b(?:app|router|server|r|api)\.(get|post|put|patch|delete|all)\s*\(\s*['"`](\/[^'"`]*)['"`]/i))) out.push({ kind: 'http', name: `${m[1].toUpperCase()} ${m[2]}`, line: i + 1 })
    else if ((m = l.match(/@(?:app|router|bp)\.(get|post|put|patch|delete|route)\(\s*['"](\/[^'"]*)['"]/))) out.push({ kind: 'http', name: `${m[1].toUpperCase()} ${m[2]}`, line: i + 1 })
    else if ((m = l.match(/^\s*'([a-z][a-zA-Z]*\.[a-zA-Z][\w]*)'\s*:\s*(?:async\s*)?\(/))) out.push({ kind: 'rpc', name: m[1], line: i + 1 })
  })
  return out
}

/** External services a file talks to (hosts of absolute URLs in code). */
export function integrationsOf(src: string, lang: Lang): string[] {
  if (!CODE_LANGS.includes(lang)) return []
  const hosts = new Set<string>()
  for (const m of stripComments(src, lang).matchAll(/['"`]https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::\d+)?[/'"`?]/gi)) {
    const h = m[1].toLowerCase()
    if (!/^(localhost|127\.0\.0\.1|example\.(com|org)|www\.w3\.org|schemas\.)/.test(h)) hosts.add(h.replace(/^www\./, ''))
  }
  return [...hosts]
}

export interface Marker {
  kind: 'TODO' | 'FIXME' | 'HACK' | 'XXX' | 'not-implemented'
  line: number
  text: string
}

/** Signs of unfinished work. */
export function markersOf(src: string): Marker[] {
  const out: Marker[] = []
  src.split('\n').forEach((l, i) => {
    const m = l.match(/(?:\/\/|#|\/\*|\*)\s*(TODO|FIXME|HACK|XXX)\b[:\s-]*(.*)$/)
    if (m) out.push({ kind: m[1] as Marker['kind'], line: i + 1, text: m[2].replace(/\*\/\s*$/, '').trim().slice(0, 160) })
    else if (/throw new Error\(\s*['"`](?:not implemented|todo|unimplemented)/i.test(l) || /raise NotImplementedError/.test(l)) out.push({ kind: 'not-implemented', line: i + 1, text: l.trim().slice(0, 160) })
  })
  return out
}

/** Function bodies of 6+ lines, normalised (names and whitespace), for duplicate detection. */
export function bodyFingerprints(src: string, lang: Lang): { line: number; lines: number; hash: string }[] {
  if (!['ts', 'tsx', 'js', 'jsx'].includes(lang)) return []
  const lines = stripComments(src, lang).split('\n')
  const out: { line: number; lines: number; hash: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!/(function\b[^(]*\(|=>\s*\{\s*$|\)\s*(?::[^{]+)?\{\s*$)/.test(lines[i]) || /^\s*(if|for|while|switch|catch|else)\b/.test(lines[i])) continue
    let depth = 0
    let end = -1
    for (let j = i; j < Math.min(lines.length, i + 400); j++) {
      for (const ch of lines[j]) {
        if (ch === '{') depth++
        else if (ch === '}') depth--
      }
      if (depth <= 0 && j > i) {
        end = j
        break
      }
    }
    if (end < 0 || end - i < 6) continue
    const body = lines
      .slice(i + 1, end)
      .join('\n')
      .replace(/\b[A-Za-z_$][\w$]*\b/g, (w) => (/^(const|let|var|return|if|else|for|while|await|async|new|throw|try|catch|function|this|true|false|null|undefined)$/.test(w) ? w : 'x'))
      .replace(/\s+/g, '')
    if (body.length < 120) continue
    out.push({ line: i + 1, lines: end - i + 1, hash: hashString(body) })
  }
  return out
}

export function hashString(s: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619)
    h2 = (Math.imul(h2, 31) + s.charCodeAt(i)) | 0
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`
}

/** Resolve a relative or aliased import to a repository file (or null for packages). */
export function resolveImport(from: string, spec: string, files: Set<string>, aliases: [string, string][] = []): string | null {
  let base: string | null = null
  if (spec.startsWith('.')) {
    const dir = from.split('/').slice(0, -1)
    for (const part of spec.split('/')) {
      if (part === '.' || part === '') continue
      if (part === '..') dir.pop()
      else dir.push(part)
    }
    base = dir.join('/')
  } else {
    for (const [prefix, target] of aliases)
      if (spec === prefix || spec.startsWith(prefix + '/')) {
        base = (target + spec.slice(prefix.length)).replace(/^\.\//, '').replace(/\/+/g, '/')
        break
      }
  }
  if (base === null) return null
  const exts = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.d.ts', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']
  const stripped = base.replace(/\.(js|mjs|cjs)$/, '')
  for (const b of [base, stripped]) for (const e of exts) if (files.has(b + e)) return b + e
  return null
}

/** Python relative/package imports → file. */
export function resolvePython(from: string, spec: string, files: Set<string>): string | null {
  const dir = from.split('/').slice(0, -1)
  let mod = spec
  if (spec.startsWith('.')) {
    const dots = spec.match(/^\.+/)![0].length
    const d = dir.slice(0, dir.length - (dots - 1))
    mod = [...d, ...spec.slice(dots).split('.').filter(Boolean)].join('/')
  } else mod = spec.replace(/\./g, '/')
  for (const c of [`${mod}.py`, `${mod}/__init__.py`]) if (files.has(c)) return c
  return null
}

export const isTestFile = (p: string) => /(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.go$/.test(p)
