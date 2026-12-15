// VOICE → Communications as a module: comms.* handlers (validated; sending and calling require an explicit
// confirmation flag that only the window's confirm step sets), background refresh of live AI calls, and
// optional notifications for new iMessages.
import { appendFileSync } from 'node:fs'
import { z } from 'zod'
import type { AppModule } from '../modules/types'
import { realExec, type Exec } from './imessage'
import { CommsService, type CommsDeps } from './service'

export interface CommsHost extends Omit<CommsDeps, 'exec'> {
  /** A Messages runner that never blocks the main process (a worker thread in the app). */
  messagesRunner?: CommsDeps['messagesRunner']
  locked: () => boolean
  /** Open a System Settings privacy pane. */
  openPrivacy?: (pane: 'fulldisk' | 'automation') => void
}

export function createCommsModule(h: CommsHost) {
  // Isolated test profiles never drive the real Messages app: sends go to a log file instead.
  const testLog = process.env.JARVIS_USER_DATA ? process.env.JARVIS_TEST_SEND_LOG : undefined
  const exec: Exec = testLog ? async (cmd, args) => (appendFileSync(testLog, `${JSON.stringify({ cmd, args: args.slice(-3) })}\n`), { stdout: '', stderr: '' }) : realExec
  const s = new CommsService({ ...h, exec })
  const guard = <T>(f: () => T): T => {
    if (h.locked()) throw new Error('Sign in to use Communications.')
    return f()
  }
  let timer: ReturnType<typeof setInterval> | null = null
  let tick = 0
  const handlers = () => ({
    'comms.status': () => guard(() => ({ ...s.status(), settings: s.settings() })),
    'comms.setSettings': (o: unknown) => guard(() => s.setSettings(z.object({ ownerName: z.string().max(80).optional(), defaultVoice: z.string().max(80).optional(), maxMinutes: z.number().int().min(1).max(30).optional(), dailyCallLimit: z.number().int().min(1).max(50).optional(), notifyIncoming: z.boolean().optional() }).parse(o))),
    'comms.calls': () => guard(() => s.calls(50)),
    'comms.call': (id: number) => guard(() => s.call(z.number().int().positive().parse(id))),
    'comms.refreshCall': (id: number) => guard(() => s.refresh(z.number().int().positive().parse(id))),
    'comms.placeCall': (o: unknown) =>
      guard(() => {
        const v = z.object({ to: z.string().min(3).max(40), task: z.string().min(10).max(4000), firstSentence: z.string().max(500).nullable().optional(), voice: z.string().max(80).nullable().optional(), record: z.boolean().optional(), maxMinutes: z.number().int().min(1).max(30).nullable().optional(), confirmed: z.literal(true) }).parse(o)
        return s.placeAiCall(v)
      }),
    'comms.stopCall': (id: number) => guard(() => s.stop(z.number().int().positive().parse(id))),
    'comms.iphoneCall': (to: string, confirmed: boolean) =>
      guard(() => {
        z.literal(true).parse(confirmed)
        return s.callFromIphone(z.string().min(3).max(40).parse(to))
      }),
    'comms.voices': () => guard(() => s.bland.voices()),
    'comms.conversations': () => guard(() => s.conversations(40)),
    'comms.enableMessages': (on: boolean) => guard(() => s.enableMessages(z.boolean().parse(on))),
    'comms.checkMessages': () => guard(() => s.checkAccess()),
    'comms.messages': (o: unknown) => guard(() => s.thread(z.object({ chatId: z.number().int().positive().optional(), handle: z.string().max(120).optional(), limit: z.number().int().min(1).max(500).optional() }).parse(o))),
    'comms.sendMessage': (o: unknown) => guard(() => s.sendMessage(z.object({ to: z.string().max(120).nullable().optional(), chatGuid: z.string().max(200).nullable().optional(), text: z.string().min(1).max(4000), confirmed: z.literal(true) }).parse(o))),
    'comms.sent': () => guard(() => s.sent(50)),
    'comms.openPrivacy': (pane: string) => guard(() => h.openPrivacy?.(z.enum(['fulldisk', 'automation']).parse(pane)))
  })
  const module: AppModule & { comms: CommsService } = {
    id: 'comms',
    comms: s,
    handlers,
    runners: {},
    afterStart: () => {
      // Live AI calls refresh every 10 s; new iMessages are checked every 30 s (only with access).
      timer = setInterval(() => {
        tick++
        if (h.locked()) return
        void s.refreshOpen().catch((e) => h.log?.('comms refresh failed', e))
        // Messages is read only when the user turned it on, and only off the main thread.
        if (tick % 3 === 0) void s.checkIncoming().catch((e) => h.log?.('imessage check failed', e))
      }, 10_000)
      timer.unref?.()
    },
    stop: () => {
      if (timer) clearInterval(timer)
    }
  }
  return module
}
export type CommsModule = ReturnType<typeof createCommsModule>
