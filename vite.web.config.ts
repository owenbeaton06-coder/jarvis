// The website build: the same React interface as the Mac app, with src/web/main.tsx as entry
// (Supabase sign-in, then a web bridge in place of Electron's preload). Output: out/web.
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  root: resolve('src/web'),
  base: '/',
  resolve: { alias: { '@shared': resolve('src/shared'), '@renderer': resolve('src/renderer/src') } },
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve('out/web'), emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 2500, sourcemap: false },
  server: { port: 5174, proxy: { '/api': { target: 'http://localhost:8787', ws: true } } }
})
