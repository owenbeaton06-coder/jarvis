import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRepos } from '../../src/main/db'
import { SecretVault, type Cipher } from '../../src/main/secrets'
import { ApprovalBroker, ToolRegistry } from '../../src/main/tools/registry'
import { ALL_TOOLS } from '../../src/main/tools'
import { NativeBridge } from '../../src/main/integrations/native'
import type { MainEvent } from '../../src/shared/types'
import { MemoryService } from '../../src/main/memory/service'

export const testCipher: Cipher = {
  isAvailable: () => true,
  encrypt: (s) => Buffer.from(s).reverse(),
  decrypt: (b) => Buffer.from(b).reverse().toString()
}

export function harness() {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-h-'))
  const repos = createRepos(join(dir, 'h.db'))
  const vault = new SecretVault(repos.db, testCipher)
  const events: MainEvent[] = []
  const emit = (e: MainEvent) => events.push(e)
  const approvals = new ApprovalBroker(emit)
  const memory = new MemoryService(repos, join(__dirname, '../../resources/models'), { askBeforeSensitive: () => repos.settings.get().memory.askBeforeSensitive })
  const opened: string[] = []
  const registry = new ToolRegistry(
    {
      repos,
      vault,
      native: new NativeBridge(join(__dirname, '../../resources/bin/jarvis-native')),
      settings: () => repos.settings.get(),
      emit,
      openExternal: async (u) => void opened.push(u),
      pickFile: async () => null,
      trashItem: async () => undefined,
      grantedPaths: new Set(),
      homeDir: dir,
      memory
    },
    approvals
  ).register(...ALL_TOOLS)
  return { dir, repos, vault, events, emit, approvals, registry, opened, memory }
}
