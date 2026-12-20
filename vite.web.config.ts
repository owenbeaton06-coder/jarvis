// The website build: the same React interface as the Mac app, with src/web/main.tsx as entry
// (Supabase sign-in, then a web bridge in place of Electron's preload). Output: out/web.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** Writes sw.js with this build's version and the files the app needs (not the public site or unused font subsets). */
const serviceWorker = (): Plugin => ({
  name: 'jarvis-service-worker',
  apply: 'build',
  generateBundle(_o, bundle) {
    const files = Object.keys(bundle).filter((f) => /\.(js|css)$/.test(f) || /-latin-\d+-normal-[\w-]+\.woff2$/.test(f)).filter((f) => !/\/Site-/.test(f)).sort()
    const template = readFileSync(resolve('src/web/sw.js'), 'utf8')
    const html = readFileSync(resolve('src/web/index.html'), 'utf8')
    const version = createHash('sha256').update(template + html + files.join()).digest('hex').slice(0, 12)
    const shell = ['/app', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/badge-96.png', ...files.map((f) => `/${f}`)]
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: template.replaceAll('__VERSION__', version).replace('= __SHELL__', `= ${JSON.stringify(shell)}`) })
  }
})

export default defineConfig({
  root: resolve('src/web'),
  base: '/',
  resolve: { alias: { '@shared': resolve('src/shared'), '@renderer': resolve('src/renderer/src') } },
  plugins: [react(), tailwindcss(), serviceWorker()],
  build: { outDir: resolve('out/web'), emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 2500, sourcemap: false },
  server: { port: 5174, proxy: { '/api': { target: 'http://localhost:8787', ws: true } } }
})
