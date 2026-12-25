// Where a path really points, and what makes a shell command dangerous. Used by every part that touches files or
// runs commands, so it depends on nothing else in JARVIS.
import { isAbsolute, join, resolve } from 'node:path'

export function expandPath(p: string, home: string): string {
  const t = p.trim()
  if (t === '~') return home
  if (t.startsWith('~/')) return join(home, t.slice(2))
  return isAbsolute(t) ? resolve(t) : resolve(home, t)
}

// ---------- shell safety ----------

const DANGER: [RegExp, string][] = [
  [/(^|[;&|\s])sudo\b/, 'runs with administrator privileges'],
  [/(^|[;&|\s])rm\s/, 'deletes files'],
  [/(^|[;&|\s])(rmdir|unlink|shred|srm)\b/, 'deletes files'],
  [/(^|[;&|\s])(dd|mkfs|diskutil|fdisk|newfs\w*)\b/, 'modifies disks'],
  [/(^|[;&|\s])(chmod|chown|chflags)\s+(-R|.*\s\/)/, 'changes permissions recursively or on system paths'],
  [/(^|[^>])>(?!&|>)\s*[^\s|&;]/, 'overwrites a file via redirection'],
  [/(curl|wget)[^|]*\|\s*(ba|z|da)?sh\b/, 'pipes a download straight into a shell'],
  [/(^|[;&|\s])(kill|killall|pkill)\b/, 'terminates processes'],
  [/(^|[;&|\s])(shutdown|reboot|halt)\b/, 'shuts down or restarts the machine'],
  [/git\s+(push\s+.*--force|push\s+-f|reset\s+--hard|clean\s+-[a-z]*f)/, 'rewrites or discards git history/changes'],
  [/(^|[;&|\s])(launchctl|defaults\s+write|osascript|csrutil|spctl|security)\b/, 'changes system configuration'],
  [/(^|[;&|\s])mv\s/, 'moves/renames files (may overwrite)'],
  [/(^|[;&|\s])(npm|pnpm|yarn|pip3?|brew|gem|cargo)\s+(install|uninstall|remove|add|publish)\b/, 'installs/removes software or publishes packages'],
  [/(^|[;&|\s])(ssh|scp|rsync|sftp|ftp|nc|telnet)\b/, 'connects to another machine'],
  [/(^|[;&|\s])(curl|wget)\b.*(-X\s*(POST|PUT|DELETE|PATCH)|--data|-d\s)/i, 'sends data to an external service'],
  [/:\(\)\s*\{\s*:\|:&\s*\};:/, 'fork bomb']
]

export function analyzeCommand(cmd: string): { danger: boolean; reasons: string[] } {
  const reasons = [...new Set(DANGER.filter(([r]) => r.test(cmd)).map(([, why]) => why))]
  return { danger: reasons.length > 0, reasons }
}
