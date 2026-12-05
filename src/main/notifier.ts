// Native macOS notifications for things worth interrupting the user for (each toggleable).
import { Notification } from 'electron'
import type { Settings } from '@shared/types'
import type { Repos } from './db'
import { systemSnapshot } from './integrations/system'
import type { NativeBridge } from './integrations/native'

export class Notifier {
  private notifiedTasks = new Set<number>()
  private lowBatteryWarned = false
  private lastActivityId = 0
  private timer: NodeJS.Timeout | null = null

  constructor(
    private d: { repos: Repos; native: NativeBridge; settings: () => Settings; show: () => void; windowVisible: () => boolean; stored?: () => void; line?: (kind: 'battery-low' | 'task-due' | 'task-overdue', vars: Record<string, string>) => string }
  ) {}

  start(): void {
    this.lastActivityId = this.d.repos.activity.list(1)[0]?.id ?? 0
    this.timer = setInterval(() => void this.tick().catch(() => undefined), 60_000)
    void this.tick().catch(() => undefined)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
  }

  /** Show a macOS notification; with a kind it is also kept in the notification list (synced to the account). */
  notify(title: string, body: string, kind?: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    if (kind) {
      this.d.repos.notifications.add({ kind, title, body, level })
      this.d.stored?.()
    }
    if (!Notification.isSupported()) return
    const n = new Notification({ title, body, silent: false })
    n.on('click', this.d.show)
    n.show()
  }

  /** A reply finished while JARVIS was hidden or unfocused. */
  reply(text: string): void {
    if (this.d.settings().notifications.replyWhenHidden && !this.d.windowVisible()) this.notify('JARVIS', text.replace(/[#*_`>\[\]]/g, '').slice(0, 180))
  }

  private async tick(): Promise<void> {
    const n = this.d.settings().notifications
    if (n.taskDue) {
      const soon = new Date(Date.now() + 15 * 60_000).toISOString()
      for (const t of this.d.repos.tasks.dueBefore(soon)) {
        if (this.notifiedTasks.has(t.id)) continue
        this.notifiedTasks.add(t.id)
        const overdue = Date.parse(t.dueAt!) < Date.now()
        const title = `${t.title}${t.priority === 'critical' || t.priority === 'high' ? ` (${t.priority})` : ''}`
        this.notify(overdue ? 'Task overdue' : 'Task due soon', this.d.line?.(overdue ? 'task-overdue' : 'task-due', { title }) ?? title, 'task-due', overdue ? 'warn' : 'info')
      }
    }
    if (n.lowBattery) {
      const s = await systemSnapshot(this.d.native).catch(() => null)
      const b = s?.battery
      const at = this.d.settings().monitor?.alerts.battery ?? 15
      if (b && !b.charging && b.percent <= at && !this.lowBatteryWarned) {
        this.lowBatteryWarned = true
        this.notify('Battery low', this.d.line?.('battery-low', { pct: String(b.percent) }) ?? `${b.percent}% remaining.`, 'battery', 'warn')
      }
      if (b && (b.charging || b.percent > at + 5)) this.lowBatteryWarned = false
    }
    if (n.failedActions) {
      const fresh = this.d.repos.activity.list(50).filter((a) => a.id > this.lastActivityId)
      for (const a of fresh.filter((x) => x.status === 'error')) this.notify('Action failed', `${a.tool}: ${(a.result ?? '').slice(0, 140)}`, 'action-failed', 'error')
      if (fresh.length) this.lastActivityId = Math.max(...fresh.map((a) => a.id))
    }
  }
}
