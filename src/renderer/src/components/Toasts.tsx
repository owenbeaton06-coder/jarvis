import { AnimatePresence, motion } from 'framer-motion'
import { useStore } from '../state/store'

export function Toasts() {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="pointer-events-none fixed top-16 left-1/2 z-50 flex w-[min(520px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={`hud-panel surface-notifications px-3.5 py-2.5 text-[13.5px] ${t.level === 'error' ? '!border-crimson/60 text-crimson' : t.level === 'warn' ? '!border-amber/60 text-amber' : 'text-ink'}`}>
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
