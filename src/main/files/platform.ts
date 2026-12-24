// What differs between macOS and Windows when files are read: folders that are never opened, how paths are
// compared, and how to tell that a file is only in the cloud. JARVIS never works around a refusal from the
// system: a folder it may not read is reported and skipped.
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

export interface FsAdapter {
  id: 'mac' | 'windows' | 'other'
  /** Paths differ only by case on this system. */
  ci: boolean
  /** Why a folder may not be indexed at all, or null. */
  refuse: (path: string) => string | null
  /** Folder names never entered. */
  skipDir: (name: string) => boolean
  /** A placeholder whose contents would have to be downloaded first. Reading it would start a download, so it is not read. */
  cloudOnly: (st: { size: number; blocks?: number }) => boolean
  inside: (root: string, p: string) => boolean
}

const TOOLING = new Set(['node_modules', '.git', '.svn', 'dist', 'build', 'out', '.next', '.cache', '__pycache__', '.venv', 'venv', 'Pods', 'DerivedData'])
const PACKAGE = /\.(?:app|photoslibrary|musiclibrary|tvlibrary|fcpbundle|lrdata|lrlibrary|bundle|framework|xcodeproj|xcworkspace|imovielibrary|logicx|sparsebundle|rtfd)$/i
const HOME = 'Choose a specific folder, such as Documents or Downloads, not your whole home folder.'
const SYSTEM = 'That is a system folder. JARVIS does not read it.'
const PRIVATE = 'That folder holds keys or app data. JARVIS does not read it.'

export function macAdapter(home = homedir()): FsAdapter {
  const inside = (root: string, p: string) => p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`)
  return {
    id: 'mac',
    ci: false,
    inside,
    refuse: (raw) => {
      const p = posix.normalize(raw).replace(/(.)\/+$/, '$1')
      if (p === home || p === '/' || p === '/Users' || p === '/Volumes') return HOME
      if (/^\/(?:System|Library|Applications|usr|bin|sbin|etc|opt|cores|dev|private\/(?:etc|var\/(?:db|root|log)))(?:\/|$)/.test(p)) return SYSTEM
      if (inside(`${home}/Library`, p) && !inside(`${home}/Library/Mobile Documents`, p) && !inside(`${home}/Library/CloudStorage`, p)) return PRIVATE
      if (/\/\.(?:ssh|gnupg|aws|kube|docker)(?:\/|$)/.test(p)) return PRIVATE
      return null
    },
    skipDir: (n) => n.startsWith('.') || TOOLING.has(n) || n === 'Library' || PACKAGE.test(n),
    cloudOnly: (st) => st.size > 0 && st.blocks === 0
  }
}

export function windowsAdapter(home = homedir()): FsAdapter {
  const norm = (p: string) => win32.normalize(p).replace(/[\\/]+$/, '').toLowerCase()
  const h = norm(home)
  const inside = (root: string, p: string) => norm(p) === norm(root) || norm(p).startsWith(`${norm(root)}\\`)
  return {
    id: 'windows',
    ci: true,
    inside,
    refuse: (raw) => {
      const p = norm(raw)
      if (p === h || /^[a-z]:$/.test(p) || /^[a-z]:\\users$/.test(p)) return HOME
      if (/^[a-z]:\\(?:windows|program files(?: \(x86\))?|programdata|recovery|system volume information|\$recycle\.bin)(?:\\|$)/.test(p)) return SYSTEM
      if (p.startsWith(`${h}\\appdata`) || /\\\.(?:ssh|gnupg|aws|kube|docker)(?:\\|$)/.test(p)) return PRIVATE
      return null
    },
    skipDir: (n) => n.startsWith('.') || n.startsWith('$') || TOOLING.has(n) || /^(?:appdata|system volume information)$/i.test(n),
    // Node does not report OneDrive's "online only" flag; a refused read is reported like any other.
    cloudOnly: () => false
  }
}

export function fsAdapter(platform: NodeJS.Platform = process.platform, home = homedir()): FsAdapter {
  return platform === 'win32' ? windowsAdapter(home) : platform === 'darwin' ? macAdapter(home) : { ...macAdapter(home), id: 'other' }
}
