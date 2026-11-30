// Sign the packaged app so macOS privacy permissions (Calendar, Reminders, Microphone) stay attached
// to JARVIS across rebuilds. macOS remembers permissions by code identity: with an ad-hoc signature
// that identity is a hash of the build, so every rebuild looks like a new app and loses access.
// With a stable certificate (Developer ID, or the local one from scripts/setup-signing.sh) the
// identity is "com.jarvis.assistant signed by that certificate", which survives rebuilds.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

const LOCAL = 'JARVIS Local Signing'

function hasIdentity(name) {
  try {
    return execFileSync('security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' }).includes(`"${name}"`)
  } catch {
    return false
  }
}

exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return
  // A Developer ID build (release with CSC_NAME) is signed by electron-builder itself.
  if (process.env.CSC_NAME || process.env.CSC_LINK) return
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const identity = hasIdentity(LOCAL) ? LOCAL : '-'
  if (identity === '-') console.warn(`  • JARVIS: signing ad-hoc. macOS will treat each rebuild as a new app (Calendar/Microphone permission resets). Run scripts/setup-signing.sh once to fix this.`)
  else console.log(`  • JARVIS: signing with "${LOCAL}" (stable identity: permissions survive rebuilds)`)
  // The helper first (it lives in Resources, which --deep does not cover), then the app.
  const helper = join(app, 'Contents', 'Resources', 'bin', 'jarvis-native')
  execFileSync('codesign', ['--force', '--sign', identity, '--identifier', 'com.jarvis.native', helper], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--deep', '--sign', identity, app], { stdio: 'inherit' })
}
