// Web Intelligence and the live browser. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import type { JarvisApp } from '../app'

export function webHandlers(jarvis: JarvisApp) {
  const W = jarvis.web
  const id = (v: unknown) => z.number().int().positive().parse(v)
  const rect = z.object({ x: z.number(), y: z.number(), width: z.number().min(0).max(10000), height: z.number().min(0).max(10000) }).nullable()
  return {
    'web.state': () => W.state(),
    'web.run': async (objective: string, sessionId?: number | null) => {
      const r = await W.run(z.string().min(2).max(1500).parse(objective), { sessionId: sessionId ? id(sessionId) : null })
      return { task: r.task, plan: r.plan }
    },
    'web.task': (tid: number) => W.op.task(id(tid)),
    'web.waitTask': async (tid: number, maxMs?: number) => {
      await Promise.race([W.op.wait(id(tid)), new Promise((r) => setTimeout(r, Math.min(600000, Number(maxMs) || 120000)))])
      return W.op.task(id(tid))
    },
    'web.events': (tid: number, after?: number) => W.op.events(id(tid), Number(after) || 0),
    'web.stop': (tid: number) => W.op.stop(id(tid)),
    'web.stopAll': () => W.op.stopAll(),
    'web.createSession': (name: string) => W.op.createSession(z.string().max(80).parse(name ?? 'Browser')),
    'web.renameSession': (sid: number, name: string) => W.op.rename(id(sid), z.string().min(1).max(80).parse(name)),
    'web.restoreSession': (sid: number) => W.op.restore(id(sid)),
    'web.closeSession': (sid: number) => W.op.close(id(sid)),
    'web.deleteSession': (sid: number) => W.op.remove(id(sid)),
    'web.authorizeSession': (sid: number, on: boolean) => W.op.authorize(id(sid), !!on),
    'web.focus': (sid: number | null) => W.op.focus(sid ? id(sid) : null),
    'web.control': (sid: number, who: 'jarvis' | 'user') => W.op.setController(id(sid), z.enum(['jarvis', 'user']).parse(who)),
    'web.pause': (sid: number, paused: boolean) => W.op.setPaused(id(sid), !!paused),
    'web.restart': (sid: number) => W.op.restart(id(sid)),
    'web.popOut': (sid: number) => W.op.popOut(id(sid)),
    'web.display': (sid: number | null, bounds: { x: number; y: number; width: number; height: number } | null) => W.op.display(sid ? id(sid) : null, rect.parse(bounds ?? null)),
    'web.navigate': (sid: number, url: string) => W.op.userNavigate(id(sid), z.string().min(1).max(2000).parse(url)),
    'web.tab': (sid: number, op: 'new' | 'switch' | 'close' | 'back' | 'forward' | 'reload', tabId?: number) => W.op.userTab(id(sid), z.enum(['new', 'switch', 'close', 'back', 'forward', 'reload']).parse(op), tabId ? id(tabId) : undefined),
    'web.shot': async (name: string) => {
      const p = W.op.shotPath(z.string().max(80).parse(name))
      if (!p) return null
      const { readFileSync } = await import('node:fs')
      return readFileSync(p).toString('base64')
    },
    'web.export': (tid: number, target: 'memory' | 'second_brain' | 'research' | 'documents' | 'learning' | 'chess_academy') => W.export(id(tid), z.enum(['memory', 'second_brain', 'research', 'documents', 'learning', 'chess_academy']).parse(target)),
    'web.audit': () => W.op.auditLog(100),
    'web.monitors': () => W.monitors.list(),
    'web.addMonitor': (o: { url: string; label?: string; intervalMin?: number; notify?: 'all' | 'significant' | 'none'; selector?: string | null; briefing?: boolean }) =>
      W.monitors.add({ url: z.string().min(3).max(2000).parse(o?.url), label: o?.label ? String(o.label).slice(0, 120) : undefined, intervalMin: o?.intervalMin ? Number(o.intervalMin) : undefined, notify: o?.notify ? z.enum(['all', 'significant', 'none']).parse(o.notify) : undefined, selector: o?.selector ? String(o.selector).slice(0, 200) : null, briefing: o?.briefing }),
    'web.updateMonitor': (mid: number, patch: { label?: string; intervalMin?: number; notify?: 'all' | 'significant' | 'none'; briefing?: boolean; active?: boolean }) => W.monitors.update(id(mid), patch ?? {}),
    'web.removeMonitor': (mid: number) => W.monitors.remove(id(mid)),
    'web.checkMonitor': (mid: number) => W.monitors.check(id(mid)),
    'web.changes': (mid?: number | null) => W.monitors.changes(mid ? id(mid) : undefined, 60),
    'web.markChangesRead': (ids?: number[]) => W.monitors.markRead(Array.isArray(ids) ? ids.map((x) => id(x)) : undefined),
    // Reliability checks in isolated test profiles only: crash the session's page on purpose.
    'web.input': (sid: number, e: import('@shared/web/types').UserInput) => W.op.userInput(id(sid), e),
    // Test profiles only: run a web_* tool through the real registry (approvals included) in the background.
    'web.debugTool': (name: string, input: unknown) => {
      if (!process.env.JARVIS_USER_DATA) throw new Error('Only available in test profiles.')
      if (!/^web_/.test(String(name))) throw new Error('Only web tools.')
      const key = jarvis.debugTools.size + 1
      if (!jarvis.debugConversation) jarvis.debugConversation = jarvis.repos.conversations.create('Web Intelligence checks', { origin: 'agent' }).id
      jarvis.debugTools.set(key, jarvis.registry.execute(String(name), input, { conversationId: jarvis.debugConversation }))
      return key
    },
    'web.debugToolResult': async (key: number, waitMs?: number) => {
      if (!process.env.JARVIS_USER_DATA) throw new Error('Only available in test profiles.')
      const p = jarvis.debugTools.get(Number(key))
      if (!p) return null
      const r = await Promise.race([p, new Promise<null>((res) => setTimeout(() => res(null), Math.min(120000, Number(waitMs) || 5000)))])
      return r ? { status: r.status, content: r.content.slice(0, 3000) } : { status: 'pending', content: '' }
    },
    'web.debugCrash': (sid: number) => {
      if (!process.env.JARVIS_USER_DATA) throw new Error('Only available in test profiles.')
      W.op.crashForTest(id(sid))
    }
  }
}
