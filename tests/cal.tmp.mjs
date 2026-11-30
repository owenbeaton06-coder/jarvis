import { _electron as electron } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const env = { ...process.env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'cal-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ executablePath: 'dist/mac-arm64/JARVIS.app/Contents/MacOS/JARVIS', env, timeout: 60000 })
const p = await app.firstWindow()
await p.waitForSelector('text=J.A.R.V.I.S.')
const call = (m, ...a) => p.evaluate(([m, a]) => window.jarvis.call(m, ...a), [m, a])
console.log('before', JSON.stringify(await call('integrations.status')))
const t0 = Date.now()
const r = await call('integrations.requestCalendarAccess', 'calendar')
console.log('after calendar request', Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify(r))
const r2 = await call('integrations.requestCalendarAccess', 'reminders')
console.log('after reminders request', JSON.stringify({ reminders: r2.reminders, requestError: r2.requestError }))
await app.close()
