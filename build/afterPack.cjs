// Sign the packaged app so macOS privacy permissions (Calendar, Reminders, Microphone) stay attached
// to JARVIS across rebuilds. macOS remembers permissions by code identity: with an ad-hoc signature
// that identity is a hash of the build, so every rebuild looks like a new app and loses access.
// With a stable certificate (Developer ID, or the local one from scripts/setup-signing.sh) the
// identity is "com.jarvis.assistant signed by that certificate", which survives rebuilds.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

const LOCAL = 'JARVIS Local Signing'

/** The certificate's fingerprint: signing by fingerprint works without marking the certificate as trusted. */
function identity(name) {
  try {
    const out = execFileSync('security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' })
    return out.split('\n').find((l) => l.includes(`"${name}"`))?.match(/\b[0-9A-F]{40}\b/)?.[0] ?? null
  } catch {
    return null
  }
}

exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return
  // A Developer ID build (release with CSC_NAME) is signed by electron-builder itself.
  if (process.env.CSC_NAME || process.env.CSC_LINK) return
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const helper = join(app, 'Contents', 'Resources', 'bin', 'jarvis-native')
  // Public releases never carry this Mac's private local certificate (JARVIS_RELEASE=1): they use the
  // neutral ad-hoc signature below until a Developer ID is available.
  const id = process.env.JARVIS_RELEASE ? null : identity(LOCAL)
  if (id) {
    console.log(`  • JARVIS: signing with "${LOCAL}" (stable identity: permissions survive rebuilds)`)
    execFileSync('codesign', ['--force', '--sign', id, '--identifier', 'com.jarvis.native', helper], { stdio: 'inherit' })
    execFileSync('codesign', ['--force', '--deep', '--sign', id, app], { stdio: 'inherit' })
    return
  }
  // No certificate: sign ad-hoc, but give the app and its helper an explicit designated requirement
  // based on their bundle identifiers instead of the default (a hash of this exact build). macOS
  // privacy permissions are tied to that requirement, so they survive rebuilds and updates.
  // The Keychain is stricter: it lists allowed apps by exact build, so it asks once per build. (Weaker than a certificate, which also proves who built it; fine for a
  // personal build, and a Developer ID release replaces it.)
  console.log('  • JARVIS: ad-hoc signing with a stable identity requirement (permissions survive rebuilds)')
  const req = (id) => `designated => identifier "${id}"`
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'com.jarvis.native', '-r=' + req('com.jarvis.native'), helper], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'com.jarvis.assistant', '-r=' + req('com.jarvis.assistant'), app], { stdio: 'inherit' })
}
