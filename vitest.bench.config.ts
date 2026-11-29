import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { include: ['tests/bench/**/*.test.ts'], environment: 'node', testTimeout: 1_800_000 }
})
