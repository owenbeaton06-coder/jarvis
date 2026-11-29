// The notification list: everything JARVIS flagged (due tasks, failed actions, sync conflicts…),
// shared across your devices. Read state syncs too.
import { AlertTriangle, BellRing, CheckCheck, Info, Trash2, XCircle } from 'lucide-react'
import { Empty } from '../components/Panel'
import { load, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'

const ICON = { info: <Info size={14} className="text-accent" />, warn: <AlertTriangle size={14} className="text-amber" />, error: <XCircle size={14} className="text-crimson" /> }

export function Notifications() {
  const items = useStore((s) => s.notifications)
  const unread = items.filter((n) => !n.readAt).length
  const run = (fn: () => Promise<unknown>) => fn().then(load.notifications).catch((e) => toast(errText(e), 'error'))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.08)] p-2.5 text-[12.5px] text-muted">
        <BellRing size={13} />
        {unread ? `${unread} unread` : 'All caught up'}
        {unread > 0 && (
          <button className="ml-auto flex items-center gap-1 hover:text-accent" onClick={() => run(() => call('notifications.markRead', null))}>
            <CheckCheck size={13} /> Mark all read
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 scroll-thin">
        {!items.length && <Empty>No notifications. Due tasks, failed actions and sync conflicts appear here on every device.</Empty>}
        {items.map((n) => (
          <div key={n.id} className={`group mb-1.5 flex gap-2.5 rounded-sm border px-2.5 py-2 ${n.readAt ? 'border-white/5 opacity-70' : 'border-[rgba(var(--accent-rgb),0.2)] bg-black/25'}`} onClick={() => !n.readAt && run(() => call('notifications.markRead', n.id))}>
            <span className="pt-0.5">{ICON[n.level]}</span>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] text-ink">{n.title}</div>
              {n.body && <div className="text-[12.5px] leading-snug text-muted">{n.body}</div>}
              <div className="data mt-0.5 text-[10.5px] text-faint">{new Date(n.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
            </div>
            <button className="self-start text-faint opacity-0 group-hover:opacity-100 hover:text-crimson" title="Delete" onClick={(e) => (e.stopPropagation(), run(() => call('notifications.delete', n.id)))}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
