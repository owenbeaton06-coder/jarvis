// Bundle the server (and the shared JARVIS core it reuses from ../src) into dist/index.js.
// Native modules stay external and are installed from this package's own dependencies.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const here = fileURLToPath(new URL('.', import.meta.url))
await build({
  entryPoints: [resolve(here, 'src/index.ts')],
  outfile: resolve(here, 'dist/index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  alias: { '@shared': resolve(here, '../src/shared') },
  // Resolve the shared core's imports from this package when the repo root has no node_modules (Docker).
  nodePaths: [resolve(here, 'node_modules')],
  external: ['better-sqlite3', 'onnxruntime-node', '@electric-sql/pglite', 'pg-native'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning'
})
console.log('built dist/index.js')
