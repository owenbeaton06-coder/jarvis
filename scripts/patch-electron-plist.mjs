// Development only: the stock Electron.app lacks Calendar/Reminders usage strings, so macOS
// would silently deny EventKit access to the helper it launches. Packaged builds get these
// keys from electron-builder.yml (extendInfo).
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') process.exit(0)
const plist = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules/electron/dist/Electron.app/Contents/Info.plist')
if (!existsSync(plist)) process.exit(0)
const keys = {
  NSCalendarsFullAccessUsageDescription: 'JARVIS reads and creates calendar events when you ask about or update your schedule.',
  NSCalendarsUsageDescription: 'JARVIS reads and creates calendar events when you ask about or update your schedule.',
  NSRemindersFullAccessUsageDescription: 'JARVIS reads and creates reminders when you ask.',
  NSRemindersUsageDescription: 'JARVIS reads and creates reminders when you ask.',
  NSMicrophoneUsageDescription: 'JARVIS listens for "Hey JARVIS" and your spoken requests. Audio is processed on this Mac.',
  NSAppleEventsUsageDescription: 'JARVIS opens applications you ask for.'
}
for (const [k, v] of Object.entries(keys)) {
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${k} ${v}`, plist], { stdio: 'ignore' })
  } catch {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${k} string ${v}`, plist])
  }
}
console.log('Patched Electron.app Info.plist with JARVIS usage descriptions')
// Editing Info.plist invalidates the bundle's ad-hoc signature; re-sign so TCC can track it.
execFileSync('codesign', ['--force', '--deep', '--sign', '-', join(dirname(plist), '..')], { stdio: 'ignore' })
console.log('Re-signed Electron.app (ad-hoc)')
