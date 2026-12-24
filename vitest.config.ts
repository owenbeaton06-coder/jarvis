import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { archPlugin } from './scripts/arch.mjs'

// Tests that drive real macOS services (the jarvis-native helper, on-device Whisper, real speech)
// compete for the same system resources and time out or stall when run in parallel with everything
// else. They run as a second group, one file at a time, after the ordinary tests finish.
const SYSTEM = ['systemControl', 'groq', 'stt', 'tts', 'voice', 'wakeword', 'kokoro-eval', 'kokoro-mem', 'voiceengine', 'archive', 'studio', 'integrations'].map((n) => `tests/unit/${n}.test.ts`)

// Setup hooks start real services (e.g. PGlite, a WebAssembly Postgres) that can exceed 10 s on a heavily loaded Mac.
const shared = { environment: 'node' as const, testTimeout: 60000, hookTimeout: 60000 }

export default defineConfig({
  plugins: [archPlugin(resolve('.'))],
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    projects: [
      {
        extends: true,
        test: { ...shared, name: 'unit', include: ['tests/unit/**/*.test.ts', 'tests/live/**/*.test.ts', 'server/tests/**/*.test.ts'], exclude: SYSTEM, sequence: { groupOrder: 0 } }
      },
      {
        extends: true,
        test: { ...shared, name: 'system', include: SYSTEM, fileParallelism: false, sequence: { groupOrder: 1 } }
      }
    ]
  }
})
