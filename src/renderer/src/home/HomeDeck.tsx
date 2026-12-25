// Intelligence Centre (home): Financial · Tasks · Projects · Automations · Analytics, with more tabs
// (Notes, Memory, Alerts, Activity), an expand control and Quick Access. Financial figures come only
// from the ledger, load only while the Financial tab is shown, and can be masked.
import { useEffect, useRef, useState } from 'react'
import { Bot, ChevronRight, Eye, EyeOff, Maximize2, Minimize2, MoreHorizontal, Plus, Trash2, Wallet } from 'lucide-react'
import type { Job } from '@shared/jobs'
import { format, formatMicro, parseAmount, parseMicro } from '@shared/finance/money'
import type { AccountKind, FinAccount, Portfolio } from '@shared/finance/types'
import type { DeckTab } from '../state/store'
import { toast, useStore } from '../state/store'
import { pickListing } from '../finance/listing'
import { call, errText } from '../lib/rpc'
import { ActivityLog, Intel, Memories, Notes, Tasks } from '../panels/IntelCentre'
import { Projects } from '../panels/Projects'
import { Notifications } from '../panels/Notifications'
import { PerformanceWidget } from '../performance/Widget'
import { openFinance } from '../finance/FinanceCard'

type Overview = Awaited<ReturnType<typeof window.jarvis.call<'finance.overview'>>>

const MAIN: { id: DeckTab; label: string }[] = [
  { id: 'performance', label: 'Goals' },
  { id: 'financial', label: 'Financial' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'projects', label: 'Projects' },
  { id: 'automations', label: 'Automations' },
  { id: 'intel', label: 'Analytics' }
]
const MORE: { id: DeckTab; label: string }[] = [
  { id: 'notes', label: 'Notes' },
  { id: 'memory', label: 'Memory' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'activity', label: 'Activity' }
]

const MASK_KEY = 'jarvis.maskMoney'

export function HomeDeck({ className = '' }: { className?: string }) {
  const tab = useStore((s) => s.deckTab)
  const expanded = useStore((s) => s.deckExpanded)
  const memPending = useStore((s) => s.memPending)
  const unread = useStore((s) => s.notifications.filter((n) => !n.readAt).length)
  const [more, setMore] = useState(false)
  const inMore = MORE.find((m) => m.id === tab)
  return (
    <section className={`hud-panel flex min-h-0 flex-col ${className}`}>
      <header className="flex items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.12)] px-3 py-2">
        <h2 className="shrink-0 font-display text-[12px] tracking-[0.14em] whitespace-nowrap text-accent uppercase glow-text">Intelligence centre</h2>
        <nav className="ml-1 flex min-w-0 items-center overflow-x-auto rounded-sm border border-white/10" style={{ scrollbarWidth: 'none' }} role="tablist">
          {MAIN.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => useStore.setState({ deckTab: t.id })} className={`deck-tab shrink-0 border-r border-white/[0.06] px-[7px] py-1.5 font-display text-[9.5px] tracking-[0.06em] uppercase last:border-r-0 ${tab === t.id ? 'is-active' : 'text-muted hover:text-ink'}`}>
              {t.label}
            </button>
          ))}
          {inMore && (
            <button role="tab" aria-selected className="deck-tab is-active shrink-0 px-3.5 py-1.5 font-display text-[10.5px] tracking-[0.14em] uppercase">
              {inMore.label}
            </button>
          )}
        </nav>
        <div className="relative ml-auto flex items-center gap-1">
          <button className="rounded-sm p-1.5 text-muted hover:text-accent" onClick={() => setMore((m) => !m)} aria-label="More sections" aria-expanded={more} title="Notes, Memory, Alerts, Activity">
            <MoreHorizontal size={15} />
            {(memPending > 0 || unread > 0) && <span className="absolute top-1 right-8 h-1.5 w-1.5 rounded-full bg-amber" />}
          </button>
          {more && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMore(false)} />
              <div role="menu" className="hud-panel absolute top-8 right-8 z-50 w-40 p-1">
                {MORE.map((m) => (
                  <button key={m.id} role="menuitem" onClick={() => (useStore.setState({ deckTab: m.id }), setMore(false))} className={`flex w-full justify-between rounded-sm px-2 py-1 text-left text-[12.5px] ${tab === m.id ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}>
                    {m.label}
                    {m.id === 'memory' && memPending > 0 && <span className="text-amber">{memPending}?</span>}
                    {m.id === 'alerts' && unread > 0 && <span className="text-amber">{unread}</span>}
                  </button>
                ))}
              </div>
            </>
          )}
          <button className="rounded-sm p-1.5 text-muted hover:text-accent" onClick={() => useStore.setState({ deckExpanded: !expanded })} aria-label={expanded ? 'Restore' : 'Expand'} title={expanded ? 'Restore' : 'Expand'}>
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <div className="flex min-h-0 flex-col overflow-hidden rounded-sm border border-white/[0.07] bg-black/10">
          {tab === 'performance' && <PerformanceWidget />}
          {tab === 'financial' && <FinancialSummary />}
          {tab === 'tasks' && <Tasks />}
          {tab === 'projects' && <Projects />}
          {tab === 'automations' && <Automations />}
          {tab === 'intel' && <Intel />}
          {tab === 'notes' && <Notes />}
          {tab === 'memory' && <Memories />}
          {tab === 'alerts' && <Notifications />}
          {tab === 'activity' && <ActivityLog />}
        </div>
      </div>
    </section>
  )
}

/** Changes in net worth from the daily snapshots (null when there is no snapshot that far back). */
function changes(hist: Overview['history']) {
  if (!hist.length) return { today: null, week: null, month: null }
  const last = hist.at(-1)!
  const at = (days: number) => {
    const d = new Date(Date.parse(last.date) - days * 86400_000).toISOString().slice(0, 10)
    const prior = [...hist].reverse().find((h) => h.date <= d)
    return prior ? last.net - prior.net : null
  }
  return { today: at(1), week: at(7), month: at(30) }
}

const INVEST_KINDS: AccountKind[] = ['tfsa', 'rrsp', 'fhsa', 'resp', 'investment']
const MONEY_KINDS: { id: AccountKind; label: string }[] = [
  { id: 'chequing', label: 'Chequing' },
  { id: 'savings', label: 'Savings' },
  { id: 'cash', label: 'Cash' },
  { id: 'tfsa', label: 'TFSA' },
  { id: 'rrsp', label: 'RRSP' },
  { id: 'fhsa', label: 'FHSA' },
  { id: 'investment', label: 'Investment account' },
  { id: 'credit_card', label: 'Credit card (owed)' },
  { id: 'line_of_credit', label: 'Line of credit (owed)' },
  { id: 'loan', label: 'Loan (owed)' },
  { id: 'mortgage', label: 'Mortgage (owed)' },
  { id: 'other', label: 'Other' }
]
const KIND_LABEL = Object.fromEntries(MONEY_KINDS.map((k) => [k.id, k.label])) as Record<AccountKind, string>
const today = () => new Date().toISOString().slice(0, 10)

/** Financial tab: your own numbers, typed in — balances and investments. No bank or brokerage connection. */
function FinancialSummary() {
  const [ov, setOv] = useState<Overview | null>(null)
  const [pf, setPf] = useState<Portfolio | null>(null)
  const [accounts, setAccounts] = useState<FinAccount[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [mask, setMask] = useState(() => localStorage.getItem(MASK_KEY) === '1')
  const load = () => {
    void call('finance.overview').then((o) => (setOv(o), setErr(null)), (e) => setErr(errText(e)))
    void call('finance.portfolio').then(setPf, () => undefined)
    void call('finance.accounts').then((a) => setAccounts(a.filter((x) => !x.archived)), () => undefined)
  }
  useEffect(() => {
    load()
    return window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'finance' && load())
  }, [])
  const toggleMask = () => {
    localStorage.setItem(MASK_KEY, mask ? '0' : '1')
    setMask(!mask)
  }
  const nw = ov?.netWorth
  const ccy = nw?.currency ?? 'CAD'
  const money = (minor: number | null, signed = false, c = ccy) => (minor === null ? '—' : mask ? '•••••' : `${signed && minor > 0 ? '+' : ''}${format({ minor, currency: c })}`)
  const hist = (ov?.history ?? []).slice(-90)
  const ch = changes(ov?.history ?? [])
  const first = hist[0]?.net
  const pct = nw && first !== undefined && first !== 0 && hist.length >= 2 ? ((nw.net.amount - first) / Math.abs(first)) * 100 : null
  const hasData = !!nw?.accounts.length
  const investAccounts = accounts.filter((a) => INVEST_KINDS.includes(a.kind))
  const cashAccounts = accounts.filter((a) => !(INVEST_KINDS.includes(a.kind) && a.balance === null))

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3 scroll-thin">
      <div className="flex items-center gap-2">
        <Wallet size={16} className="text-accent" />
        <span className="font-display text-[11.5px] tracking-[0.14em] whitespace-nowrap text-ink uppercase">Financial intelligence</span>
        <span className="text-[11px] text-faint">your numbers · no bank connection needed</span>
        <button className="ml-auto rounded-sm p-1 text-muted hover:text-accent" onClick={toggleMask} title={mask ? 'Show amounts' : 'Hide amounts'} aria-label={mask ? 'Show amounts' : 'Hide amounts'}>
          {mask ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
        <button className="flex shrink-0 items-center gap-1 rounded-sm border border-white/15 px-2 py-1 text-[11.5px] whitespace-nowrap text-ink/90 hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-accent" onClick={() => openFinance()}>
          Full workspace <ChevronRight size={13} />
        </button>
      </div>
      {err && <p className="text-[12.5px] text-crimson">{err}</p>}

      {hasData && nw && (
        <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-2.5">
          <div className="relative overflow-hidden rounded-sm border border-white/[0.07] p-3">
            <div className="flex items-baseline gap-2">
              <span className="data text-[26px] text-ink">{money(nw.net.amount)}</span>
              {pct !== null && !mask && <span className={`text-[13px] ${pct >= 0 ? 'text-[#3ddc84]' : 'text-crimson'}`}>{`${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%`}</span>}
            </div>
            <div className="text-[10.5px] text-faint">
              net worth · cash {money(nw.cash.amount)} · investments {money(nw.investments.amount)} · owed {money(nw.liabilities.amount)}
            </div>
            {nw.excluded.length > 0 && <div className="text-[10.5px] text-amber">Not counted: {nw.excluded.map((e) => `${e.name} (${e.reason})`).join('; ')}</div>}
            {hist.length >= 2 ? <Area values={hist.map((h) => h.net)} /> : <p className="mt-2 text-[11px] text-faint">The trend line appears after two daily snapshots (taken each night).</p>}
          </div>
          <div className="flex flex-col justify-center divide-y divide-white/[0.06] rounded-sm border border-white/[0.07] px-3">
            {(
              [
                ['Today', ch.today],
                ['This week', ch.week],
                ['This month', ch.month]
              ] as const
            ).map(([l, v]) => (
              <div key={l} className="flex justify-between py-2 text-[13px]">
                <span className="text-muted">{l}</span>
                <span className={`data ${v === null ? 'text-faint' : v >= 0 ? 'text-[#3ddc84]' : 'text-crimson'}`}>{money(v, true)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-2.5 lg:grid-cols-2">
        <section className="rounded-sm border border-white/[0.07] p-3">
          <h4 className="mb-1.5 font-display text-[10.5px] tracking-[0.16em] text-accent uppercase">Your money</h4>
          {cashAccounts.length === 0 && <p className="mb-1.5 text-[12px] text-muted">Add what you have (and owe): name, type and amount.</p>}
          {cashAccounts.map((a) => (
            <BalanceRow key={a.id} a={a} mask={mask} />
          ))}
          <AddMoney onDone={load} />
        </section>
        <section className="rounded-sm border border-white/[0.07] p-3">
          <h4 className="mb-1.5 font-display text-[10.5px] tracking-[0.16em] text-accent uppercase">Investments</h4>
          {!pf?.holdings.length && <p className="mb-1.5 text-[12px] text-muted">Add a stock or fund: its ticker and how many shares. TickR finds where it trades and fetches the price.</p>}
          {pf?.holdings.map((h) => (
            <div key={h.id} className="flex items-center gap-2 border-b border-white/[0.05] py-1 text-[12.5px]">
              <span className="w-16 font-medium text-ink">{h.symbol}</span>
              <span className="data text-muted">{(h.quantityMicro / 1e6).toLocaleString('en-CA', { maximumFractionDigits: 6 })} × {h.quote ? (mask ? '•••' : formatMicro(h.quote.priceMicro ?? h.quote.price * 10_000, h.quote.currency)) : '—'}</span>
              <span className="data ml-auto text-ink">{h.value !== null ? money(h.value, false, h.valueCurrency) : '—'}</span>
              {h.gain !== null && !mask && <span className={`data w-16 text-right text-[11.5px] ${h.gain >= 0 ? 'text-[#3ddc84]' : 'text-crimson'}`}>{h.gainPct !== null ? `${h.gain >= 0 ? '+' : ''}${(h.gainPct * 100).toFixed(1)}%` : ''}</span>}
              <UpdatePrice symbol={h.symbol} exchange={h.exchange} currency={h.quote?.currency ?? h.currency} />
              <button className="text-muted hover:text-crimson" title="Remove" aria-label={`Remove ${h.symbol}`} onClick={() => confirm(`Remove ${h.symbol}?`) && void call('finance.deleteHolding', h.id).catch((e) => toast(errText(e), 'error'))}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {pf && pf.holdings.length > 0 && <p className="mt-1 text-[10.5px] text-faint">Prices update from the market during trading hours; a price you typed is used only until a market price arrives.</p>}
          <AddInvestment accounts={investAccounts} onDone={load} />
        </section>
      </div>
    </div>
  )
}

/** A balance you can retype in place (Enter saves; the date is recorded). */
function BalanceRow({ a, mask }: { a: FinAccount; mask: boolean }) {
  const [edit, setEdit] = useState<string | null>(null)
  const save = async () => {
    try {
      await call('finance.setBalance', a.id, Math.abs(parseAmount(edit ?? '', a.currency)))
      setEdit(null)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="flex items-center gap-2 border-b border-white/[0.05] py-1 text-[12.5px]">
      <span className="min-w-0 flex-1 truncate text-ink">
        {a.name} <span className="text-[11px] text-faint">{KIND_LABEL[a.kind] ?? a.kind}</span>
      </span>
      {edit !== null ? (
        <input autoFocus className="hud-input !w-28 !py-0.5 text-right" value={edit} onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? void save() : e.key === 'Escape' && setEdit(null))} onBlur={() => setEdit(null)} aria-label={`New balance for ${a.name}`} />
      ) : (
        <button className={`data hover:text-accent ${a.liability ? 'text-crimson/90' : 'text-ink'}`} title="Click to update" onClick={() => setEdit(a.balance !== null ? String(a.balance / 100) : '')}>
          {a.balance === null ? 'enter amount' : mask ? '•••••' : `${a.liability ? '−' : ''}${format({ minor: a.balance, currency: a.currency })}`}
        </button>
      )}
      <button className="text-muted hover:text-crimson" title="Remove" aria-label={`Remove ${a.name}`} onClick={() => confirm(`Remove “${a.name}” from JARVIS? (Nothing at your bank changes.)`) && void call('finance.deleteAccount', a.id).catch((e) => toast(errText(e), 'error'))}>
        <Trash2 size={12} />
      </button>
    </div>
  )
}

function AddMoney({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: '', kind: 'chequing' as AccountKind, amount: '' })
  const add = async () => {
    try {
      const balance = f.amount.trim() ? Math.abs(parseAmount(f.amount, 'CAD')) : null
      await call('finance.createAccount', { name: f.name.trim(), kind: f.kind, currency: 'CAD', balance })
      setF({ name: '', kind: f.kind, amount: '' })
      onDone()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <form
      className="mt-2 flex flex-wrap gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        void add()
      }}
    >
      <input className="hud-input !w-32 !py-1" placeholder="Name (e.g. TD)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Account name" />
      <select className="hud-input !w-36 !py-1" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AccountKind })} aria-label="Type">
        {MONEY_KINDS.map((k) => (
          <option key={k.id} value={k.id}>
            {k.label}
          </option>
        ))}
      </select>
      <input className="hud-input !w-24 !py-1" placeholder="Amount" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} aria-label="Amount" />
      <button className="hud-btn primary !py-1" disabled={!f.name.trim() || !f.amount.trim()}>
        <Plus size={12} />
      </button>
    </form>
  )
}

function AddInvestment({ accounts, onDone }: { accounts: FinAccount[]; onDone: () => void }) {
  const [f, setF] = useState({ symbol: '', shares: '', price: '', cost: '', currency: 'CAD' as 'CAD' | 'USD', account: '' as string, rate: '' })
  const add = async () => {
    try {
      const qtyMicro = parseMicro(f.shares)
      if (!(qtyMicro > 0)) throw new Error('Enter how many shares (a number, up to 6 decimals).')
      const priceMicro = f.price.trim() ? Math.abs(parseMicro(f.price)) : 0
      // Where the stock really trades (not guessed from the currency you paid in — that filed US stocks under TSX).
      const listing = await pickListing(f.symbol, null)
      const symbol = listing.symbol
      if (listing.exchange === null && !priceMicro) throw new Error(`Couldn't confirm where ${symbol} trades${listing.note ? ` (${listing.note})` : ''}. Enter the price per share so it can be valued, or check the ticker.`)
      const exchange = listing.exchange ?? (f.currency === 'USD' ? '' : 'TSX')
      let accountId = Number(f.account)
      if (!accountId) {
        const kind = (f.account.startsWith('new:') ? f.account.slice(4) : 'investment') as AccountKind
        const created = await call('finance.createAccount', { name: kind === 'investment' ? 'Investments' : kind.toUpperCase(), kind, currency: f.currency })
        accountId = created.id
      }
      await call('finance.saveHolding', { accountId, symbol, exchange, quantityMicro: qtyMicro, cost: f.cost.trim() ? Math.abs(parseAmount(f.cost, f.currency)) : null, currency: f.currency, assetClass: 'stock' })
      // A price typed here is only used until a market price arrives (it is labelled as yours).
      if (priceMicro) await call('finance.addQuote', { symbol, exchange, priceMicro, currency: listing.currency ?? f.currency, asOf: today() })
      toast(`Saved ${symbol}${listing.name ? ` (${listing.name}, ${exchange || 'US'})` : ` on ${exchange || 'a US exchange'}`}. Its market price is being fetched.`, 'info')
      if (f.currency === 'USD' && f.rate.trim()) await call('finance.setRate', 'USD', 'CAD', Math.round(Number(f.rate) * 1e6), today())
      setF({ ...f, symbol: '', shares: '', price: '', cost: '' })
      onDone()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <form
      className="mt-2 flex flex-wrap gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        void add()
      }}
    >
      <input className="hud-input !w-20 !py-1" placeholder="Symbol" value={f.symbol} onChange={(e) => setF({ ...f, symbol: e.target.value.toUpperCase() })} aria-label="Symbol" />
      <input className="hud-input !w-20 !py-1" placeholder="Shares" inputMode="decimal" value={f.shares} onChange={(e) => setF({ ...f, shares: e.target.value })} aria-label="Shares" />
      <input className="hud-input !w-24 !py-1" placeholder="Price (optional)" title="Only needed if TickR can't find the stock: the market price is fetched automatically" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} aria-label="Current price per share" />
      <input className="hud-input !w-24 !py-1" placeholder="Paid (total)" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} aria-label="Total amount paid (optional)" title="Optional: what you paid in total, to show gain or loss" />
      <select className="hud-input !w-20 !py-1" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value as 'CAD' | 'USD' })} aria-label="Currency">
        <option>CAD</option>
        <option>USD</option>
      </select>
      <select className="hud-input !w-36 !py-1" value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })} aria-label="Account">
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        {!accounts.length && <option value="">New: Investments</option>}
        <option value="new:tfsa">New: TFSA</option>
        <option value="new:rrsp">New: RRSP</option>
        <option value="new:fhsa">New: FHSA</option>
        {accounts.length > 0 && <option value="new:investment">New: Non-registered</option>}
      </select>
      {f.currency === 'USD' && <input className="hud-input !w-28 !py-1" placeholder="USD→CAD rate" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} aria-label="USD to CAD exchange rate" title="Needed to count US holdings in your CAD net worth, e.g. 1.39" />}
      <button className="hud-btn primary !py-1" disabled={!f.symbol.trim() || !f.shares.trim()}>
        <Plus size={12} />
      </button>
    </form>
  )
}

/** Type today's price for a holding (recorded with today's date). */
function UpdatePrice({ symbol, exchange, currency }: { symbol: string; exchange: string; currency: string }) {
  const [v, setV] = useState<string | null>(null)
  if (v === null)
    return (
      <button className="text-[11px] text-muted hover:text-accent" onClick={() => setV('')} title="Enter today's price">
        price
      </button>
    )
  const save = async () => {
    try {
      await call('finance.addQuote', { symbol, exchange, priceMicro: Math.abs(parseMicro(v)), currency, asOf: today() })
      setV(null)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return <input autoFocus className="hud-input !w-20 !py-0.5 text-right" placeholder="price" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? void save() : e.key === 'Escape' && setV(null))} onBlur={() => setV(null)} aria-label={`Today's price for ${symbol}`} />
}

/** Small area chart of net worth (single series: no legend needed; values are the real snapshots). */
function Area({ values }: { values: number[] }) {
  const ref = useRef<SVGSVGElement>(null)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 46 - ((v - min) / span) * 40] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ')
  return (
    <svg ref={ref} viewBox="0 0 100 50" preserveAspectRatio="none" className="mt-1 block h-16 w-full" aria-label="Net worth trend">
      <defs>
        <linearGradient id="nwfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,50 L0,50 Z`} fill="url(#nwfill)" />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Automations() {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  useEffect(() => {
    const load = () => void call('jobs.list').then(setJobs, (e) => toast(errText(e), 'error'))
    load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [])
  const open = jobs?.filter((j) => !['completed', 'failed', 'cancelled'].includes(j.status)) ?? []
  const recent = jobs?.filter((j) => ['completed', 'failed'].includes(j.status)).slice(0, 5) ?? []
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 text-[13px] scroll-thin">
      <div className="mb-2 flex items-center">
        <Bot size={15} className="mr-2 text-accent" />
        <span className="font-display text-[12px] tracking-[0.16em] uppercase">Scheduled and background work</span>
        <button className="ml-auto text-[12px] text-muted hover:text-accent" onClick={() => useStore.setState({ workspace: 'intelligence' })}>
          Task Center →
        </button>
      </div>
      {!jobs ? (
        <p className="text-muted">Loading…</p>
      ) : !open.length && !recent.length ? (
        <p className="text-muted">No automations yet. Ask JARVIS to do something on a schedule, e.g. “every weekday at 8, summarise my unread email”.</p>
      ) : (
        <>
          {open.map((j) => (
            <div key={j.id} className="flex items-center gap-2 border-b border-white/5 py-1.5">
              <span className="min-w-0 flex-1 truncate">{j.title}</span>
              <span className={`text-[11px] uppercase ${j.status === 'awaiting_approval' ? 'text-amber' : j.status === 'running' ? 'text-accent' : 'text-muted'}`}>{j.status.replace(/_/g, ' ')}</span>
              <span className="data w-32 text-right text-[11.5px] text-faint">{j.runAt ? new Date(j.runAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span>
            </div>
          ))}
          {recent.length > 0 && <div className="mt-2 mb-1 text-[11px] tracking-wider text-muted uppercase">Recent</div>}
          {recent.map((j) => (
            <div key={j.id} className="flex items-center gap-2 py-1 text-[12.5px]">
              <span className="min-w-0 flex-1 truncate text-ink/80">{j.title}</span>
              <span className={j.status === 'failed' ? 'text-crimson' : 'text-[#3ddc84]'}>{j.status}</span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
