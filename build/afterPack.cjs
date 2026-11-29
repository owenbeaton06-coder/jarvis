// Ad-hoc sign the packaged app so macOS privacy permissions (microphone, calendars)
// attach to a stable identity. Replace with a Developer ID identity for distribution.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
}
