import { defineConfig } from '@playwright/test'
// Tests never put JARVIS windows on the screen. To watch one: JARVIS_HIDDEN_WINDOW=0 npx playwright test …
process.env.JARVIS_HIDDEN_WINDOW ??= '1'
export default defineConfig({ testDir: 'tests/e2e', timeout: 90000, workers: 1, reporter: 'list' })
