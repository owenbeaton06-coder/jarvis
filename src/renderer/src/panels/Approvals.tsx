import { ShieldAlert, ShieldQuestion } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useStore } from '../state/store'
import { call } from '../lib/rpc'

export function Approvals() {
  const approvals = useStore((s) => s.approvals)
  return (
    <AnimatePresence>
      {approvals.map((a) => (
        <motion.div
          key={a.id}
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8 }}
          className={`mx-3 mb-2 rounded-sm border p-3 ${a.danger ? 'border-crimson/60 bg-crimson/10' : 'border-amber/50 bg-amber/[0.07]'}`}
        >
          <div className={`flex items-center gap-2 font-display text-[10.5px] tracking-[0.18em] uppercase ${a.danger ? 'text-crimson' : 'text-amber'}`}>
            {a.danger ? <ShieldAlert size={14} /> : <ShieldQuestion size={14} />}
            Authorization required · {a.title}
          </div>
          {a.detail && <pre className="selectable data mt-2 max-h-40 overflow-auto rounded-sm bg-black/40 p-2 text-[12px] whitespace-pre-wrap text-ink scroll-thin">{a.detail}</pre>}
          <div className="mt-2.5 flex items-center gap-2">
            <button className={`hud-btn ${a.danger ? 'danger' : 'primary'}`} onClick={() => call('approval.respond', a.id, true)}>
              Authorize
            </button>
            <button className="hud-btn" onClick={() => call('approval.respond', a.id, false)}>
              Deny
            </button>
            <span className="ml-auto text-[11px] text-muted">or say “yes” / “no”</span>
          </div>
        </motion.div>
      ))}
    </AnimatePresence>
  )
}
