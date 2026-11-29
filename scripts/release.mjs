// Build a distributable DMG and publish it to the download centre:
//   node scripts/release.mjs            -> builds, then adds it to server/releases/manifest.json
// Signing and notarization run automatically when the Apple credentials are present
// (CSC_NAME or CSC_LINK + CSC_KEY_PASSWORD, and APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID);
// otherwise the build is unsigned and the manifest says so, so the download page can be honest.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const signed = !!(process.env.CSC_NAME || process.env.CSC_LINK)
const notarize = signed && !!(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

if (!process.argv.includes('--skip-build')) {
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', env })
  // A separate output folder: never overwrite the app in dist/ that may be running.
  // The public build ships the base Whisper model only (cloud transcription is the default and
  // the larger on-device models are optional), keeping the download a reasonable size.
  const config = yaml.load(readFileSync(join(root, 'electron-builder.yml'), 'utf8'))
  config.directories.output = 'dist-release'
  config.extraResources = config.extraResources.map((r) => (r.to === 'models' ? { ...r, filter: ['*.onnx', '*.txt', 'ggml-base.en.bin', 'ggml-silero-*.bin'] } : r))
  mkdirSync(join(root, 'dist-release'), { recursive: true })
  writeFileSync(join(root, 'dist-release', 'builder.json'), JSON.stringify(config))
  const args = ['electron-builder', '--mac', 'dmg', '--arm64', '--publish', 'never', '--config', 'dist-release/builder.json']
  if (signed) args.push('-c.mac.identity=' + (process.env.CSC_NAME ?? ''), '-c.mac.hardenedRuntime=true', '-c.mac.entitlements=build/entitlements.mac.plist', '-c.mac.entitlementsInherit=build/entitlements.mac.plist')
  if (notarize) args.push('-c.mac.notarize=true')
  execFileSync('npx', args, { cwd: root, stdio: 'inherit', env })
}

const dmg = readdirSync(join(root, 'dist-release')).find((f) => f.endsWith('.dmg') && f.includes(version))
if (!dmg) throw new Error(`No DMG for ${version} in dist-release/`)
const file = `JARVIS-${version}-arm64.dmg`
const outDir = join(root, 'server', 'releases')
mkdirSync(outDir, { recursive: true })
copyFileSync(join(root, 'dist-release', dmg), join(outDir, file))
const buf = readFileSync(join(outDir, file))
const notes = (readFileSync(join(root, 'docs', 'CHANGELOG.md'), 'utf8').split(`## ${version}`)[1] ?? '').split('\n## ')[0].split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim())
const entry = { version, date: new Date().toISOString().slice(0, 10), platform: 'macos', arch: 'arm64', file, size: statSync(join(outDir, file)).size, sha256: createHash('sha256').update(buf).digest('hex'), minOs: '14.0', signed, notarized: notarize, notes }
const manifestPath = join(outDir, 'manifest.json')
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { releases: [] }
manifest.releases = [entry, ...manifest.releases.filter((r) => r.version !== version)]
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
console.log(`Published ${file} (${(entry.size / 1e6).toFixed(1)} MB, sha256 ${entry.sha256.slice(0, 12)}…, signed: ${signed}, notarized: ${notarize})`)
