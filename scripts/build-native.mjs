// Compiles the Swift helper into resources/bin/jarvis-native with an embedded Info.plist
// (so macOS can show the Calendar/Reminders usage descriptions).
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'resources', 'bin')
mkdirSync(out, { recursive: true })
const src = join(root, 'native', 'jarvis-native')
execFileSync(
  'swiftc',
  ['-O', '-swift-version', '5', '-target', 'arm64-apple-macos14.0', ...['main.swift', 'System.swift', 'Accessibility.swift', 'Desktop.swift', 'Media.swift', 'Render.swift', 'Looks.swift', 'Hockey.swift'].map((f) => join(src, f)), '-o', join(out, 'jarvis-native'),
   '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', join(src, 'Info.plist')],
  { stdio: 'inherit' }
)
execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'com.jarvis.native', join(out, 'jarvis-native')], { stdio: 'inherit' })
console.log('Built', join(out, 'jarvis-native'))
