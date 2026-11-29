import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { include: ['tests/unit/**/*.test.ts', 'tests/live/**/*.test.ts', 'server/tests/**/*.test.ts'], environment: 'node', testTimeout: 60000 }
})
