// Home screen: Financial Intelligence at a glance, from the real ledger only. Each figure says where
// it came from; with no data it says so instead of showing numbers.
import { useEffect, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { format } from '@shared/finance/money'
import { Panel } from '../components/Panel'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { LineChart, SERIES } from './charts'

type Overview = Awaited<ReturnType<typeof window.jarvis.call<'finance.overview'>>>
const m = (minor: number, ccy = 'CAD') => format({ minor, currency: ccy })
const whole = (minor: number, ccy = 'CAD') => m(Math.round(minor / 100) * 100, ccy).replace(/\.00$/, '')

/** Full Financial Intelligence workspace in the central area (the chat and session stay as they are). */
export const openFinance = (tab?: string) => useStore.setState((s) => ({ centerView: 'finance', workspace: null, financeOverlay: false, financeTab: tab ?? s.financeTab }))

const QUICK: [string, string][] = [
  ['accounts', 'Accounts'],
  ['investments', 'Investments'],
  ['transactions', 'Transactions'],
  ['budgets', 'Budget'],
  ['goals', 'Goals'],
  ['reports', 'Reports']
]

export function FinanceCard({ className = '', onClose }: { className?: string; onClose?: () => void }) {
  const [ov, setOv] = useState<Overview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const load = () => void call('finance.overview').then((o) => (setOv(o), setErr(null)), (e) => setErr(String(e)))
    load()
    return window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'finance' && load())
  }, [])
  const nw = ov?.netWorth
  const quality = nw ? { confirmed: 'reported by bank', manual: 'entered by you', estimated: 'includes estimates', mixed: 'mixed sources' }[nw.net.basis] : null
  const updated = nw?.accounts.map((a) => a.asOf).filter((x): x is string => !!x).sort().at(-1) ?? null
  const hist = (ov?.history ?? []).filter((h) => h.date >= new Date(Date.now() - 92 * 86400_000).toISOString().slice(0, 10))
  return (
    <Panel
      title="Financial Intelligence"
      className={className}
      bodyClass="p-3 overflow-y-auto scroll-thin"
      right={
        <div className="flex items-center gap-2">
          <button className="text-[10.5px] tracking-wider text-muted uppercase hover:text-accent" onClick={() => openFinance()}>
            Full workspace
          </button>
          {onClose && (
            <button className="text-muted hover:text-accent" onClick={onClose} aria-label="Close financial overview">
              <X size={14} />
            </button>
          )}
        </div>
      }
    >
      {err ? (
        <p className="text-[12.5px] text-crimson">Finance data unavailable: {err}</p>
      ) : !ov || !nw ? (
        <p className="text-[12.5px] text-muted">Loading…</p>
      ) : !nw.accounts.length ? (
        <div className="text-[12.5px] text-muted">
          <p>No financial data yet. Nothing here is estimated or invented: add your accounts and import a statement to see your net worth, spending and trends.</p>
          <button className="hud-btn primary mt-2" onClick={() => openFinance('accounts')}>
            Add an account
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <button className="block w-full text-left" onClick={() => openFinance('overview')}>
            <div className="text-[11px] tracking-wider text-muted uppercase">Net worth</div>
            <div className="data text-[22px] leading-tight text-ink">{m(nw.net.amount, nw.currency)}</div>
            <div className={`text-[10.5px] ${nw.net.basis === 'estimated' || nw.net.basis === 'mixed' ? 'text-amber/90' : 'text-faint'}`}>
              {quality}
              {updated ? ` · balances updated ${updated.slice(0, 10)}` : ''} · no bank sync connected
            </div>
          </button>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
            <Fig label="Assets" v={whole(nw.assets.amount, nw.currency)} />
            <Fig label="Available cash" v={whole(nw.cash.amount, nw.currency)} />
            <Fig label="Investments" v={whole(nw.investments.amount, nw.currency)} />
            <Fig label="Debts" v={whole(nw.liabilities.amount, nw.currency)} />
            <Fig label={`Spent · ${ov.month.month}`} v={ov.month.transactions ? whole(ov.month.expenses, ov.month.currency) : 'no transactions'} />
            <Fig label="Income" v={ov.month.transactions ? whole(ov.month.income, ov.month.currency) : '—'} />
          </div>
          {nw.excluded.length > 0 && (
            <div className="flex items-start gap-1 text-[11px] text-amber">
              <AlertTriangle size={11} className="mt-0.5 shrink-0" /> {nw.excluded.length} account(s) not in totals
            </div>
          )}
          {hist.length >= 2 ? (
            <LineChart title={`Net worth, last 3 months (${nw.currency})`} height={90} series={[{ id: 'net', label: 'Net worth', color: SERIES[0], points: hist.map((h) => ({ x: Date.parse(h.date), y: h.net })) }]} formatX={(x) => new Date(x).toISOString().slice(5, 10)} formatY={(y) => (Number.isFinite(y) ? whole(y, nw.currency) : '—')} />
          ) : (
            <p className="text-[11px] text-faint">Trend appears after two daily snapshots ({hist.length} so far).</p>
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1 border-t border-white/5 pt-2">
        {QUICK.map(([tab, label]) => (
          <button key={tab} className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-accent" onClick={() => openFinance(tab)}>
            {label}
          </button>
        ))}
      </div>
    </Panel>
  )
}

const Fig = ({ label, v }: { label: string; v: string }) => (
  <div className="flex min-w-0 justify-between gap-2">
    <span className="truncate text-muted">{label}</span>
    <span className="data shrink-0 text-ink">{v}</span>
  </div>
)

/** Quick overlay: a floating financial overview over whatever is on screen. Data loads only while it is open. */
export function FinanceOverlay() {
  const open = useStore((s) => s.financeOverlay)
  const close = () => useStore.setState({ financeOverlay: false })
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div key="fin-scrim" className="fixed inset-0 z-40 bg-black/30" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <motion.div
            key="fin-overlay"
            role="dialog"
            aria-label="Financial overview"
            className="fixed top-16 right-[min(470px,32vw)] z-50 w-[380px] max-w-[92vw]"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18 }}
          >
            <FinanceCard className="max-h-[70vh] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.9)]" onClose={close} />
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
