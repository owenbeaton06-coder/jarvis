// The developer environment the Development Centre runs tools in: your login shell's PATH (so nvm/Homebrew
// node, python, cargo … resolve exactly as in Terminal), without JARVIS's own internal variables.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

let cachedPath: string | null = null

/** PATH from an interactive login shell (read once; falls back to the usual install locations). */
export function loginPath(): string {
  if (cachedPath) return cachedPath
  const fallback = [process.env.PATH ?? '', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', join(homedir(), '.local/bin'), join(homedir(), '.cargo/bin')].filter(Boolean).join(':')
  try {
    const shell = process.env.SHELL || '/bin/zsh'
    const out = execFileSync(shell, ['-ilc', 'printf "__JP__%s__JP__" "$PATH"'], { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { HOME: homedir(), USER: process.env.USER ?? '', SHELL: shell, TERM: 'dumb' } })
    const m = out.match(/__JP__(.*?)__JP__/s)
    cachedPath = m?.[1] ? `${m[1]}:${fallback}` : fallback
  } catch {
    cachedPath = fallback
  }
  cachedPath = [...new Set(cachedPath.split(':').filter(Boolean))].join(':')
  return cachedPath
}

const DROP = /^(ELECTRON_|JARVIS_|NODE_OPTIONS$|NODE_ENV$|VITE_|ANTHROPIC_API_KEY$|OPENAI_API_KEY$|CHROME_|GOOGLE_API_KEY$)/

/** Environment for commands you run (terminal, tests, debugger, language servers). */
export function devEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !DROP.test(k)) env[k] = v
  env.PATH = loginPath()
  env.LANG ??= 'en_US.UTF-8'
  return { ...env, ...extra }
}

/** First executable named `bin` on the login PATH. */
export function which(bin: string): string | null {
  for (const d of loginPath().split(':')) {
    const p = join(d, bin)
    if (existsSync(p)) return p
  }
  return null
}
