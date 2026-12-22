// Monaco (the editor inside VS Code), loaded only when the Development Centre opens. Language features
// come from real language servers through JARVIS (see src/main/devcentre/lsp.ts); for TypeScript and
// JavaScript files without a project TypeScript install, Monaco's own TypeScript service is used instead.
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'
import CssWorker from 'monaco-editor/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker'
import { call } from '../lib/rpc'

;(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === 'typescript' || label === 'javascript') return new TsWorker()
    if (label === 'json') return new JsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker()
    return new EditorWorker()
  }
}

monaco.editor.defineTheme('jarvis-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '5b7083', fontStyle: 'italic' },
    { token: 'keyword', foreground: '6cd4ff' },
    { token: 'string', foreground: '9be7c4' },
    { token: 'number', foreground: 'f5b971' },
    { token: 'type', foreground: '8fb8ff' },
    { token: 'regexp', foreground: 'f78c6c' }
  ],
  colors: {
    'editor.background': '#060b12',
    'editor.foreground': '#d6e4f0',
    'editorLineNumber.foreground': '#2c4256',
    'editorLineNumber.activeForeground': '#6cd4ff',
    'editor.lineHighlightBackground': '#0c1724',
    'editor.selectionBackground': '#1b3a55',
    'editor.inactiveSelectionBackground': '#13283b',
    'editorCursor.foreground': '#6cd4ff',
    'editorIndentGuide.background1': '#122130',
    'editorIndentGuide.activeBackground1': '#24445e',
    'editorWidget.background': '#08111b',
    'editorWidget.border': '#1d3a52',
    'editorSuggestWidget.background': '#08111b',
    'editorSuggestWidget.selectedBackground': '#123049',
    'editorHoverWidget.background': '#08111b',
    'minimap.background': '#050a10',
    'scrollbarSlider.background': '#1b324780',
    'editorGutter.background': '#060b12',
    'diffEditor.insertedTextBackground': '#1f6f4a40',
    'diffEditor.removedTextBackground': '#8a2c2c40'
  }
})
monaco.editor.defineTheme('jarvis-light', { base: 'vs', inherit: true, rules: [], colors: {} })

export const THEMES = [
  { id: 'jarvis-dark', name: 'JARVIS Dark' },
  { id: 'vs-dark', name: 'Dark+ (VS Code)' },
  { id: 'hc-black', name: 'High contrast' },
  { id: 'jarvis-light', name: 'Light' }
]

// TypeScript/JavaScript built-in service: understands JSX and modern modules.
const tsOpts = { target: monaco.typescript.ScriptTarget.ESNext, module: monaco.typescript.ModuleKind.ESNext, moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs, jsx: monaco.typescript.JsxEmit.ReactJSX, allowJs: true, allowNonTsExtensions: true, esModuleInterop: true, strict: true, skipLibCheck: true }
monaco.typescript.typescriptDefaults.setCompilerOptions(tsOpts)
monaco.typescript.javascriptDefaults.setCompilerOptions(tsOpts)
// Without the project's types, "cannot find module" errors would be noise: keep syntax checks only.
monaco.typescript.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false })
monaco.typescript.javascriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false })

const EXT: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', pyi: 'python', rs: 'rust', go: 'go', java: 'java', kt: 'kotlin', kts: 'kotlin', swift: 'swift', c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', m: 'objective-c', mm: 'objective-c',
  cs: 'csharp', rb: 'ruby', php: 'php', sql: 'sql', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less', json: 'json', jsonc: 'json', md: 'markdown', mdx: 'markdown', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini',
  xml: 'xml', plist: 'xml', svg: 'xml', sh: 'shell', bash: 'shell', zsh: 'shell', dockerfile: 'dockerfile', graphql: 'graphql', gql: 'graphql', lua: 'lua', dart: 'dart', r: 'r', scala: 'scala', vue: 'html', svelte: 'html', txt: 'plaintext', env: 'shell'
}
export function languageOf(path: string): string {
  const name = path.split('/').pop()!.toLowerCase()
  if (name === 'dockerfile') return 'dockerfile'
  if (name === 'makefile') return 'shell'
  if (name.startsWith('.env')) return 'shell'
  return EXT[name.split('.').pop() ?? ''] ?? 'plaintext'
}
/** The LSP languageId (differs from Monaco's for React files). */
export function lspLanguageOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase()
  if (ext === 'tsx') return 'typescriptreact'
  if (ext === 'jsx') return 'javascriptreact'
  return languageOf(path)
}

export const modelUri = (root: string, path: string) => monaco.Uri.from({ scheme: 'file', path: `${root}/${path}` })

// ---------------------------------------------------------------- LSP bridge
/** Models whose language server is running: uri → { root, path, lang }. */
const lspModels = new Map<string, { root: string; path: string; lang: string }>()
let tsLspActive = false

export function setTsLsp(on: boolean): void {
  if (on === tsLspActive) return
  tsLspActive = on
  // When the real TypeScript server is running, Monaco's built-in features would duplicate it.
  const mode = { completionItems: !on, hovers: !on, documentSymbols: !on, definitions: !on, references: !on, documentHighlights: true, rename: !on, diagnostics: !on, documentRangeFormattingEdits: true, signatureHelp: !on, onTypeFormattingEdits: true, codeActions: !on, inlayHints: false }
  monaco.typescript.typescriptDefaults.setModeConfiguration(mode)
  monaco.typescript.javascriptDefaults.setModeConfiguration(mode)
}

export function attachLsp(model: monaco.editor.ITextModel, root: string, path: string, lang: string): void {
  lspModels.set(model.uri.toString(), { root, path, lang })
}
export function detachLsp(model: monaco.editor.ITextModel): void {
  lspModels.delete(model.uri.toString())
}
const lspOf = (model: monaco.editor.ITextModel) => lspModels.get(model.uri.toString())

type LPos = { line: number; character: number }
type LRange = { start: LPos; end: LPos }
const toRange = (r: LRange) => new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1)
const toPos = (p: monaco.IPosition): LPos => ({ line: p.lineNumber - 1, character: p.column - 1 })
const md = (c: unknown): monaco.IMarkdownString[] => {
  if (!c) return []
  if (typeof c === 'string') return [{ value: c }]
  if (Array.isArray(c)) return c.flatMap(md)
  const o = c as { kind?: string; value?: string; language?: string }
  if (o.language) return [{ value: `\`\`\`${o.language}\n${o.value}\n\`\`\`` }]
  return [{ value: o.value ?? '' }]
}
const req = (model: monaco.editor.ITextModel, method: string, params: Record<string, unknown>) => {
  const l = lspOf(model)
  return l ? call('dev.lsp.request', l.root, l.path, l.lang, method, params) : Promise.resolve(null)
}
const KIND: Record<number, monaco.languages.CompletionItemKind> = { 1: 18, 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 7, 9: 8, 10: 9, 11: 12, 12: 13, 13: 15, 14: 17, 15: 27, 16: 19, 17: 20, 18: 21, 19: 23, 20: 16, 21: 14, 22: 6, 23: 10, 24: 11, 25: 24 }

/** Opening a file at a location (go-to-definition into another file). Set by the editor area. */
export let openLocation: (path: string, line: number, col: number) => void = () => undefined
export function setOpenLocation(fn: typeof openLocation): void {
  openLocation = fn
}
/** Make sure a project file has a model (loads it from disk); `tab` also opens it in the background. */
export let ensureModel: (root: string, path: string, tab?: boolean) => Promise<void> = async () => undefined
export function setEnsureModel(fn: typeof ensureModel): void {
  ensureModel = fn
}

let registered = false
export function registerLspProviders(): void {
  if (registered) return
  registered = true
  const langs = ['typescript', 'javascript', 'python', 'swift', 'c', 'cpp', 'objective-c', 'rust', 'go', 'java']
  for (const lang of langs) {
    monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters: ['.', '"', "'", '/', '@', '<', ':', '#'],
      async provideCompletionItems(model, position) {
        if (!lspOf(model)) return { suggestions: [] }
        const res = (await req(model, 'textDocument/completion', { position: toPos(position) })) as { items?: unknown[] } | unknown[] | null
        const items = (Array.isArray(res) ? res : (res?.items ?? [])) as { label: string | { label: string }; kind?: number; detail?: string; documentation?: unknown; insertText?: string; insertTextFormat?: number; textEdit?: { range?: LRange; insert?: LRange; newText: string }; sortText?: string; filterText?: string; data?: unknown }[]
        const word = model.getWordUntilPosition(position)
        const def = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
        return {
          suggestions: items.slice(0, 400).map((it) => {
            const label = typeof it.label === 'string' ? it.label : it.label.label
            const r = it.textEdit?.range ?? it.textEdit?.insert
            return { label, kind: KIND[it.kind ?? 1] ?? 18, detail: it.detail, documentation: it.documentation ? md(it.documentation)[0] : undefined, insertText: it.textEdit?.newText ?? it.insertText ?? label, insertTextRules: it.insertTextFormat === 2 ? 4 : undefined, range: r ? toRange(r) : def, sortText: it.sortText, filterText: it.filterText }
          })
        }
      }
    })
    monaco.languages.registerHoverProvider(lang, {
      async provideHover(model, position) {
        const r = (await req(model, 'textDocument/hover', { position: toPos(position) })) as { contents: unknown; range?: LRange } | null
        if (!r?.contents) return null
        return { contents: md(r.contents), range: r.range ? toRange(r.range) : undefined }
      }
    })
    monaco.languages.registerSignatureHelpProvider(lang, {
      signatureHelpTriggerCharacters: ['(', ','],
      async provideSignatureHelp(model, position) {
        const r = (await req(model, 'textDocument/signatureHelp', { position: toPos(position) })) as { signatures: { label: string; documentation?: unknown; parameters?: { label: string | [number, number]; documentation?: unknown }[] }[]; activeSignature?: number; activeParameter?: number } | null
        if (!r?.signatures?.length) return null
        return { value: { signatures: r.signatures.map((s) => ({ label: s.label, documentation: s.documentation ? md(s.documentation)[0] : undefined, parameters: (s.parameters ?? []).map((p) => ({ label: p.label, documentation: p.documentation ? md(p.documentation)[0] : undefined })) })), activeSignature: r.activeSignature ?? 0, activeParameter: r.activeParameter ?? 0 }, dispose: () => undefined }
      }
    })
    monaco.languages.registerDefinitionProvider(lang, {
      async provideDefinition(model, position) {
        const l = lspOf(model)
        if (!l) return null
        const res = (await req(model, 'textDocument/definition', { position: toPos(position) })) as unknown
        const arr = (Array.isArray(res) ? res : res ? [res] : []) as { path?: string; targetPath?: string; range?: LRange; targetSelectionRange?: LRange; external?: boolean }[]
        await Promise.all(arr.filter((x) => !x.external && (x.path ?? x.targetPath)).map((x) => ensureModel(l.root, (x.path ?? x.targetPath)!)))
        return arr.filter((x) => !x.external && (x.path ?? x.targetPath)).map((x) => ({ uri: modelUri(l.root, (x.path ?? x.targetPath)!), range: toRange((x.range ?? x.targetSelectionRange)!) }))
      }
    })
    monaco.languages.registerReferenceProvider(lang, {
      async provideReferences(model, position) {
        const l = lspOf(model)
        if (!l) return null
        const res = (await req(model, 'textDocument/references', { position: toPos(position), context: { includeDeclaration: true } })) as { path?: string; range: LRange; external?: boolean }[] | null
        const refs = (res ?? []).filter((x) => x.path && !x.external)
        await Promise.all([...new Set(refs.map((x) => x.path!))].map((p) => ensureModel(l.root, p)))
        return refs.map((x) => ({ uri: modelUri(l.root, x.path!), range: toRange(x.range) }))
      }
    })
    monaco.languages.registerRenameProvider(lang, {
      async provideRenameEdits(model, position, newName) {
        const l = lspOf(model)
        if (!l) return null
        const r = (await req(model, 'textDocument/rename', { position: toPos(position), newName })) as { changes?: Record<string, { range: LRange; newText: string }[]>; documentChanges?: { textDocument: { path: string }; edits: { range: LRange; newText: string }[] }[] } | null
        if (!r) return { edits: [], rejectReason: 'Nothing to rename here.' }
        const edits: monaco.languages.IWorkspaceTextEdit[] = []
        for (const [p, es] of Object.entries(r.changes ?? {})) for (const e of es) edits.push({ resource: modelUri(l.root, p), textEdit: { range: toRange(e.range), text: e.newText }, versionId: undefined })
        for (const dc of r.documentChanges ?? []) if (dc.textDocument?.path) for (const e of dc.edits) edits.push({ resource: modelUri(l.root, dc.textDocument.path), textEdit: { range: toRange(e.range), text: e.newText }, versionId: undefined })
        // Files that aren't open get a model (and a tab, marked unsaved) so you can review and save them.
        await Promise.all([...new Set(edits.map((e) => (e as { resource: monaco.Uri }).resource.path.slice(l.root.length + 1)))].map((p) => ensureModel(l.root, p, true)))
        return { edits }
      }
    })
    monaco.languages.registerCodeActionProvider(lang, {
      async provideCodeActions(model, range, context) {
        const l = lspOf(model)
        if (!l) return { actions: [], dispose: () => undefined }
        const diagnostics = context.markers.map((m) => ({ range: { start: { line: m.startLineNumber - 1, character: m.startColumn - 1 }, end: { line: m.endLineNumber - 1, character: m.endColumn - 1 } }, message: m.message, severity: m.severity === 8 ? 1 : m.severity === 4 ? 2 : 3, code: typeof m.code === 'string' ? (isNaN(Number(m.code)) ? m.code : Number(m.code)) : m.code?.value, source: m.source }))
        const res = (await req(model, 'textDocument/codeAction', { range: { start: toPos(range.getStartPosition()), end: toPos(range.getEndPosition()) }, context: { diagnostics, only: undefined } })) as { title: string; kind?: string; edit?: { changes?: Record<string, { range: LRange; newText: string }[]>; documentChanges?: { textDocument: { path: string }; edits: { range: LRange; newText: string }[] }[] }; isPreferred?: boolean }[] | null
        const actions: monaco.languages.CodeAction[] = (res ?? [])
          .filter((a) => a.edit)
          .map((a) => {
            const edits: monaco.languages.IWorkspaceTextEdit[] = []
            for (const [p, es] of Object.entries(a.edit!.changes ?? {})) for (const e of es) edits.push({ resource: modelUri(l.root, p), textEdit: { range: toRange(e.range), text: e.newText }, versionId: undefined })
            for (const dc of a.edit!.documentChanges ?? []) if (dc.textDocument?.path) for (const e of dc.edits) edits.push({ resource: modelUri(l.root, dc.textDocument.path), textEdit: { range: toRange(e.range), text: e.newText }, versionId: undefined })
            return { title: a.title, kind: a.kind, isPreferred: a.isPreferred, edit: { edits } }
          })
        return { actions, dispose: () => undefined }
      }
    })
  }
  // Ctrl/⌘-click into another file opens it in a tab.
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selectionOrPosition) {
      const l = [...lspModels.values()].find((m) => resource.path.startsWith(m.root + '/'))
      if (!l) return false
      const pos = selectionOrPosition ? ('startLineNumber' in selectionOrPosition ? { lineNumber: selectionOrPosition.startLineNumber, column: selectionOrPosition.startColumn } : selectionOrPosition) : { lineNumber: 1, column: 1 }
      openLocation(resource.path.slice(l.root.length + 1), pos.lineNumber, pos.column)
      return true
    }
  })
}

export { monaco }
