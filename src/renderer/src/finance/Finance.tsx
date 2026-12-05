// Financial Intelligence workspace: overview, accounts, transactions (with CSV import review), budgets,
// goals, forecasts, subscriptions, investments and the audit trail. Every figure shows its basis
// (entered by you / reported / estimated) and date. Recommendation-only: nothing here moves money.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, Download, FileUp, Plus, Trash2, X } from 'lucide-react'
import type { AccountKind, FinAccount, FinCategory, FinGoal, FinReport, FinTransaction, Figure, ImportPreview, Portfolio } from '@shared/finance/types'
import { format, formatMicro, parseAmount, parseMicro } from '@shared/finance/money'
import { contributionFor, scenarios, yearly } from '@shared/finance/analysis'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { WsHeader } from '../workspaces/Workspaces'
import { BarList, LineChart, SERIES } from './charts'

type Overview = Awaited<ReturnType<typeof window.jarvis.call<'finance.overview'>>>
type Tab = 'overview' | 'accounts' | 'transactions' | 'budgets' | 'goals' | 'forecasts' | 'subscriptions' | 'investments' | 'reports' | 'activity'
const TABS: [Tab, string][] = [
  ['overview', 'Overview'],
  ['accounts', 'Accounts'],
  ['transactions', 'Transactions'],
  ['budgets', 'Budgets'],
  ['goals', 'Goals'],
  ['forecasts', 'Forecasts'],
  ['subscriptions', 'Subscriptions'],
  ['investments', 'Investments'],
  ['reports', 'Reports'],
  ['activity', 'Activity']
]
const US = ['NYSE', 'NASDAQ']
const KINDS: AccountKind[] = ['chequing', 'savings', 'credit_card', 'line_of_credit', 'loan', 'mortgage', 'investment', 'tfsa', 'rrsp', 'fhsa', 'resp', 'cash', 'other']
const m = (minor: number, ccy = 'CAD') => format({ minor, currency: ccy })
const toMinor = (s: string, ccy = 'CAD') => parseAmount(s, ccy)
const run = async <T,>(f: () => Promise<T>, ok?: string): Promise<T | null> => {
  try {
    const r = await f()
    if (ok) toast(ok)
    return r
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

export function Finance() {
  // The open tab lives in the store, so leaving Finance and coming back resumes where you were.
  const stored = useStore((s) => s.financeTab)
  const tab: Tab = TABS.some(([id]) => id === stored) ? (stored as Tab) : 'overview'
  const setTab = (t: Tab) => useStore.setState({ financeTab: t })
  const [ov, setOv] = useState<Overview | null>(null)
  const [tick, setTick] = useState(0)
  const refresh = () => setTick((t) => t + 1)
  useEffect(() => {
    void call('finance.overview').then(setOv, (e) => toast(errText(e), 'error'))
  }, [tick])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'finance' && refresh()), [])
  return (
    <>
      <WsHeader
        title="Finance"
        sub="Your money as JARVIS knows it, from what you enter and import. Recommendation-only: JARVIS never moves money, trades, pays or cancels anything. Bank connections, tax and documents are later milestones."
      />
      <nav className="flex gap-1 overflow-x-auto border-b border-white/5 px-4 py-1.5 scroll-thin" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`shrink-0 rounded-sm px-2.5 py-1 font-display text-[10px] tracking-[0.14em] uppercase ${tab === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
            {label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        {!ov ? null : tab === 'overview' ? <OverviewTab ov={ov} go={setTab} /> : tab === 'accounts' ? <AccountsTab ov={ov} /> : tab === 'transactions' ? <TransactionsTab tick={tick} /> : tab === 'budgets' ? <BudgetsTab /> : tab === 'goals' ? <GoalsTab goals={ov.goals} /> : tab === 'forecasts' ? <ForecastsTab /> : tab === 'subscriptions' ? <SubscriptionsTab ov={ov} /> : tab === 'investments' ? <InvestmentsTab tick={tick} /> : tab === 'reports' ? <ReportsTab tick={tick} /> : <ActivityTab tick={tick} />}
      </div>
    </>
  )
}

function Basis({ f }: { f: Pick<Figure, 'basis' | 'asOf'> }) {
  const label = { confirmed: 'reported by bank', manual: 'entered by you', estimated: 'estimated', mixed: 'mixed sources' }[f.basis]
  return (
    <span className={`text-[10.5px] ${f.basis === 'estimated' || f.basis === 'mixed' ? 'text-amber/90' : 'text-faint'}`}>
      {label}
      {f.asOf ? ` · ${f.asOf.slice(0, 10)}` : ''}
    </span>
  )
}

function Stat({ label, f, negative }: { label: string; f: Figure; negative?: boolean }) {
  return (
    <div className="rounded-sm border border-white/8 bg-white/[0.02] p-3">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="data mt-0.5 text-[20px] text-ink">{m(negative ? -f.amount : f.amount, f.currency)}</div>
      <Basis f={f} />
    </div>
  )
}

const Card = ({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) => (
  <section className="rounded-sm border border-white/8 bg-white/[0.02] p-3.5">
    <div className="mb-2 flex items-center">
      <h3 className="font-display text-[11px] tracking-[0.18em] text-accent uppercase">{title}</h3>
      <div className="ml-auto">{right}</div>
    </div>
    {children}
  </section>
)

const RANGES: [string, number][] = [
  ['1W', 7],
  ['1M', 31],
  ['3M', 92],
  ['6M', 183],
  ['1Y', 366],
  ['ALL', 100000]
]

function OverviewTab({ ov, go }: { ov: Overview; go: (t: Tab) => void }) {
  const [range, setRange] = useState(92)
  const nw = ov.netWorth
  if (!nw.accounts.length)
    return (
      <div className="max-w-xl text-[14px] leading-relaxed text-muted">
        <p className="text-ink">No financial information yet.</p>
        <p className="mt-2">Add your accounts with their balances, then import transactions from your bank’s CSV export (most Canadian banks offer one under account activity → download). JARVIS can then answer “how much did I spend this month?”, find subscriptions and unusual charges, and check whether you can afford something.</p>
        <button className="hud-btn primary mt-3" onClick={() => go('accounts')}>
          Add an account
        </button>
      </div>
    )
  const since = new Date(Date.now() - range * 86400_000).toISOString().slice(0, 10)
  const hist = ov.history.filter((h) => h.date >= since)
  const month = ov.month
  const due = ov.recurring.filter((r) => r.nextDue <= new Date(Date.now() + 31 * 86400_000).toISOString().slice(0, 10))
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Net worth" f={nw.net} />
        <Stat label="Cash" f={nw.cash} />
        <Stat label="Investments" f={nw.investments} />
        <Stat label="Debts" f={nw.liabilities} negative />
        <div className="rounded-sm border border-white/8 bg-white/[0.02] p-3">
          <div className="text-[12px] text-muted">This month</div>
          <div className="data mt-0.5 text-[14px] text-ink">
            in {m(month.income)} · out {m(month.expenses)}
          </div>
          <div className="text-[10.5px] text-faint">
            {month.previous ? `last month: in ${m(month.previous.income)} · out ${m(month.previous.expenses)}` : 'no data for last month'}
          </div>
        </div>
      </div>
      {nw.excluded.length > 0 && (
        <div className="flex items-start gap-2 rounded-sm border border-amber/30 bg-amber/5 px-3 py-2 text-[12.5px] text-amber">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" /> Not included in the totals: {nw.excluded.map((e) => `${e.name} (${e.reason})`).join('; ')}.
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <Card
          title="Net worth history"
          right={
            <div className="flex gap-0.5">
              {RANGES.map(([l, d]) => (
                <button key={l} onClick={() => setRange(d)} className={`rounded-sm px-1.5 text-[11px] ${range === d ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                  {l}
                </button>
              ))}
            </div>
          }
        >
          {hist.length >= 2 ? (
            <LineChart title={`Net worth (${nw.currency}), daily snapshots`} series={[{ id: 'net', label: 'Net worth', color: SERIES[0], points: hist.map((h) => ({ x: Date.parse(h.date), y: h.net })) }]} formatX={(x) => new Date(x).toISOString().slice(5, 10)} formatY={(y) => (Number.isFinite(y) ? m(Math.round(y)).replace(/\.\d\d$/, '') : '—')} />
          ) : (
            <p className="text-[13px] text-muted">JARVIS records your net worth once a day; the chart appears after two snapshots. {hist.length === 1 ? 'One recorded so far.' : ''}</p>
          )}
        </Card>
        <Card title={`Spending · ${month.month}`}>
          {month.byCategory.length ? <BarList rows={month.byCategory.slice(0, 8).map((c) => ({ label: c.name, value: c.spent }))} format={(v) => m(v)} /> : <p className="text-[13px] text-muted">No spending recorded this month.</p>}
          {month.excludedOtherCurrency > 0 && <p className="mt-2 text-[11.5px] text-amber/90">{month.excludedOtherCurrency} transaction(s) in other currencies left out (no exchange rate).</p>}
        </Card>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Card title="Budget">
          {ov.budget.length ? (
            ov.budget.map((b) => (
              <div key={b.categoryId} className="mb-1.5 text-[12.5px]">
                <div className="flex justify-between">
                  <span>{b.name}</span>
                  <span className="data">
                    {m(b.spent)} / {m(b.limit)}
                  </span>
                </div>
                <div className="h-1.5 rounded-sm bg-white/[0.05]">
                  <div className="h-1.5 rounded-sm" style={{ width: `${Math.min(100, (b.used ?? 0) * 100)}%`, background: b.spent > b.limit ? 'var(--color-crimson)' : SERIES[0] }} />
                </div>
                {(b.spent > b.limit || b.overPace) && <div className="text-[11px] text-amber">{b.spent > b.limit ? `Over by ${m(b.spent - b.limit)}` : `On pace for ${m(b.projected)}`}</div>}
              </div>
            ))
          ) : (
            <button className="text-[13px] text-accent hover:underline" onClick={() => go('budgets')}>
              Set a budget for this month
            </button>
          )}
        </Card>
        <Card title="Coming up (31 days)">
          {due.length ? (
            due.slice(0, 8).map((r) => (
              <div key={r.key + r.accountId} className="flex justify-between text-[12.5px]">
                <span className="truncate">
                  {r.nextDue.slice(5)} · {r.merchant}
                </span>
                <span className="data">{m(r.amount, r.currency)}</span>
              </div>
            ))
          ) : (
            <p className="text-[13px] text-muted">No recurring payments detected yet.</p>
          )}
        </Card>
        <Card title="Worth a look">
          {ov.unusual.length ? (
            ov.unusual.slice(0, 6).map((u) => (
              <div key={u.id} className="mb-1 text-[12.5px]">
                <div className="flex justify-between">
                  <span className="truncate">{u.description}</span>
                  <span className="data">{m(-u.amount, u.currency)}</span>
                </div>
                <div className="text-[11px] text-amber/90">
                  {u.date} · {u.reason}
                </div>
              </div>
            ))
          ) : (
            <p className="text-[13px] text-muted">Nothing unusual in the last 31 days.</p>
          )}
        </Card>
      </div>
    </div>
  )
}

function AccountsTab({ ov }: { ov: Overview }) {
  const [accounts, setAccounts] = useState<FinAccount[]>([])
  const [form, setForm] = useState({ name: '', kind: 'chequing' as AccountKind, currency: 'CAD', institution: '', balance: '', mask: '' })
  const load = () => void call('finance.accounts').then(setAccounts)
  useEffect(load, [ov])
  const add = async () => {
    let balance: number | null = null
    try {
      balance = form.balance.trim() ? Math.abs(toMinor(form.balance, form.currency)) : null
    } catch (e) {
      return toast(errText(e), 'error')
    }
    if (await run(() => call('finance.createAccount', { name: form.name, kind: form.kind, currency: form.currency.toUpperCase(), institution: form.institution || null, balance, mask: form.mask || null }), 'Account added')) setForm({ ...form, name: '', balance: '', mask: '' })
  }
  const rows = new Map(ov.netWorth.accounts.map((a) => [a.id, a]))
  return (
    <div className="space-y-3">
      <Card title="Add an account">
        <div className="flex flex-wrap gap-1.5">
          <input className="hud-input !w-44" placeholder="Name (e.g. TD Chequing)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select className="hud-input !w-36" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as AccountKind })}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k.replace(/_/g, ' ').toUpperCase().length <= 4 ? k.toUpperCase() : k.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <input className="hud-input !w-36" placeholder="Institution" value={form.institution} onChange={(e) => setForm({ ...form, institution: e.target.value })} />
          <input className="hud-input !w-32" placeholder={['credit_card', 'line_of_credit', 'loan', 'mortgage'].includes(form.kind) ? 'Amount owed' : 'Balance'} value={form.balance} onChange={(e) => setForm({ ...form, balance: e.target.value })} />
          <input className="hud-input !w-16" value={form.currency} maxLength={3} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} aria-label="Currency" />
          <input className="hud-input !w-24" placeholder="Last 4" value={form.mask} maxLength={8} onChange={(e) => setForm({ ...form, mask: e.target.value })} title="Only the last four digits are kept" />
          <button className="hud-btn primary flex items-center gap-1" disabled={!form.name.trim()} onClick={() => void add()}>
            <Plus size={12} /> Add
          </button>
        </div>
      </Card>
      {accounts.map((a) => (
        <AccountRow key={a.id} a={a} converted={rows.get(a.id)?.converted ?? null} note={rows.get(a.id)?.note ?? null} />
      ))}
    </div>
  )
}

function AccountRow({ a, converted, note }: { a: FinAccount; converted: number | null; note: string | null }) {
  const [bal, setBal] = useState('')
  const setBalance = async () => {
    try {
      await run(() => call('finance.setBalance', a.id, Math.abs(toMinor(bal, a.currency))), 'Balance updated')
      setBal('')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-sm border border-white/5 px-3 py-2 ${a.archived ? 'opacity-50' : ''}`}>
      <div className="min-w-0 flex-1">
        <div className="text-[14px]">
          {a.name} <span className="text-[12px] text-faint">· {a.kind.replace(/_/g, ' ')}{a.institution ? ` · ${a.institution}` : ''}{a.mask ? ` · ••${a.mask}` : ''}</span>
          {!a.verified && <span className="ml-2 rounded-sm border border-amber/40 px-1 text-[10px] text-amber">draft by JARVIS</span>}
        </div>
        <div className="text-[12px] text-muted">
          {a.balance === null ? 'Balance not entered' : `${a.liability ? 'Owed ' : ''}${m(a.balance, a.currency)}${converted !== null && a.currency !== 'CAD' ? ` (≈ ${m(Math.abs(converted))})` : ''}`} <Basis f={{ basis: a.balanceSource === 'reported' ? 'confirmed' : 'manual', asOf: a.balanceAsOf }} />
          {note && <span className="ml-1 text-faint">· {note}</span>}
        </div>
      </div>
      <input className="hud-input !w-28 !py-1" placeholder="New balance" value={bal} onChange={(e) => setBal(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void setBalance()} />
      {!a.verified && (
        <button className="hud-btn !px-2 !py-0.5 text-[11px]" onClick={() => void run(() => call('finance.updateAccount', a.id, { verified: true }), 'Confirmed')}>
          Confirm
        </button>
      )}
      <button className="text-[12px] text-muted hover:text-accent" onClick={() => void run(() => call('finance.updateAccount', a.id, { archived: !a.archived }))}>
        {a.archived ? 'Restore' : 'Archive'}
      </button>
      <button className="text-muted hover:text-crimson" title="Delete account and its transactions" onClick={() => confirm(`Delete “${a.name}” and all its transactions from JARVIS? (Nothing at your bank changes.)`) && void run(() => call('finance.deleteAccount', a.id), 'Deleted')}>
        <Trash2 size={13} />
      </button>
    </div>
  )
}

function TransactionsTab({ tick }: { tick: number }) {
  const [txs, setTxs] = useState<FinTransaction[]>([])
  const [accounts, setAccounts] = useState<FinAccount[]>([])
  const [cats, setCats] = useState<FinCategory[]>([])
  const [q, setQ] = useState('')
  const [acct, setAcct] = useState<number | ''>('')
  const [range, setRange] = useState({ from: '', to: '' })
  const [flow, setFlow] = useState<'all' | 'in' | 'out'>('all')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [draft, setDraft] = useState({ date: new Date().toISOString().slice(0, 10), description: '', amount: '', categoryId: '' as number | '' })
  useEffect(() => {
    void call('finance.transactions', { q: q || undefined, accountId: acct || undefined, from: range.from || undefined, to: range.to || undefined, limit: 2000 }).then(setTxs)
    void call('finance.accounts').then(setAccounts)
    void call('finance.categories').then(setCats)
  }, [tick, q, acct, range])
  const shown = txs.filter((t) => (flow === 'in' ? t.amount > 0 : flow === 'out' ? t.amount < 0 : true))
  const names = useMemo(() => new Map(cats.map((c) => [c.id, c.name])), [cats])
  const acctNames = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const importFile = async (file: File) => {
    if (!acct) return toast('Choose the account this statement belongs to first.', 'warn')
    const text = await file.text()
    const p = await run(() => call('finance.stageImport', Number(acct), file.name, text))
    if (p) setPreview(p)
  }
  const add = async () => {
    if (!acct) return toast('Choose an account first.', 'warn')
    try {
      const amount = toMinor(draft.amount, acctNames.get(Number(acct))?.currency)
      await run(() => call('finance.addTransaction', { accountId: Number(acct), date: draft.date, amount, description: draft.description, categoryId: draft.categoryId || null }), 'Added')
      setDraft({ ...draft, description: '', amount: '' })
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  if (preview) return <ImportReview p={preview} onChange={setPreview} onDone={() => setPreview(null)} />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <select className="hud-input !w-48" value={acct} onChange={(e) => setAcct(e.target.value ? Number(e.target.value) : '')} aria-label="Account">
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <input className="hud-input !w-52" placeholder="Search descriptions…" value={q} onChange={(e) => setQ(e.target.value)} />
        <input type="date" className="hud-input !w-36" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label="From date" title="From" />
        <input type="date" className="hud-input !w-36" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label="To date" title="To" />
        <select className="hud-input !w-28" value={flow} onChange={(e) => setFlow(e.target.value as typeof flow)} aria-label="Income or expenses">
          <option value="all">In and out</option>
          <option value="in">Income</option>
          <option value="out">Expenses</option>
        </select>
        <label className={`hud-btn flex cursor-pointer items-center gap-1.5 ${acct ? '' : 'opacity-50'}`} title={acct ? 'Import a CSV statement into this account' : 'Choose an account first'}>
          <FileUp size={12} /> Import CSV
          <input type="file" accept=".csv,text/csv" className="hidden" disabled={!acct} onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} />
        </label>
      </div>
      {acct !== '' && (
        <div className="flex flex-wrap gap-1.5">
          <input type="date" className="hud-input !w-36" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
          <input className="hud-input !w-60" placeholder="Description" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
          <input className="hud-input !w-28" placeholder="-12.50 out / 100 in" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
          <select className="hud-input !w-40" value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value ? Number(e.target.value) : '' })}>
            <option value="">Category (auto)</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className="hud-btn primary" disabled={!draft.description.trim() || !draft.amount.trim()} onClick={() => void add()}>
            Add
          </button>
        </div>
      )}
      {!shown.length && <p className="text-[13.5px] text-muted">No transactions{q || range.from || range.to || flow !== 'all' ? ' match' : ' yet'}.</p>}
      {shown.length > 0 && (
        <p className="text-[12px] text-muted">
          {shown.length} transaction(s) · in {m(shown.filter((t) => t.amount > 0).reduce((a, t) => a + (t.currency === 'CAD' ? t.amount : 0), 0))} · out {m(-shown.filter((t) => t.amount < 0).reduce((a, t) => a + (t.currency === 'CAD' ? t.amount : 0), 0))}
          {shown.some((t) => t.currency !== 'CAD') ? ' (CAD only; other currencies not added)' : ''}
        </p>
      )}
      <table className="w-full text-[13px]">
        <tbody>
          {shown.map((t) => (
            <tr key={t.id} className="border-b border-white/5">
              <td className="data w-24 py-1 text-faint">{t.date}</td>
              <td className="py-1">
                {t.description}
                {!t.verified && <span className="ml-1.5 rounded-sm border border-amber/40 px-1 text-[10px] text-amber">draft</span>}
                <span className="ml-1.5 text-[11px] text-faint">{acctNames.get(t.accountId)?.name}{t.source === 'csv' ? ' · imported' : ''}</span>
              </td>
              <td className="w-40 py-1">
                <select className="hud-input !py-0.5 text-[12px]" value={t.categoryId ?? ''} onChange={(e) => void run(() => call('finance.updateTransaction', t.id, { categoryId: e.target.value ? Number(e.target.value) : null }))} aria-label="Category">
                  <option value="">Uncategorised</option>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </td>
              <td className={`data w-28 py-1 text-right ${t.amount > 0 ? 'text-ok' : 'text-ink'}`}>{m(t.amount, t.currency)}</td>
              <td className="w-14 py-1 text-right">
                {!t.verified && (
                  <button className="mr-1 text-muted hover:text-ok" title="Confirm" onClick={() => void run(() => call('finance.updateTransaction', t.id, { verified: true }))}>
                    <Check size={13} />
                  </button>
                )}
                <button className="text-muted hover:text-crimson" title="Delete" onClick={() => confirm('Delete this transaction from JARVIS?') && void run(() => call('finance.deleteTransaction', t.id))}>
                  <Trash2 size={12} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {names.size === 0 && null}
    </div>
  )
}

/** Review before anything is imported: new rows are ticked; duplicates and unreadable rows are not. */
function ImportReview({ p, onChange, onDone }: { p: ImportPreview; onChange: (p: ImportPreview) => void; onDone: () => void }) {
  const toggle = async (id: number, include: boolean) => {
    if (await run(() => call('finance.setImportRow', id, include).then(() => true))) onChange(await call('finance.importPreview', p.importId))
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[14px]">
          Review import: <b>{p.fileName}</b> — {p.totals.new} new, {p.totals.duplicate} already recorded, {p.totals.error} unreadable
        </div>
        <span className="text-[12px] text-faint">
          columns: date {p.mapping.date + 1}, description {p.mapping.description + 1}, {p.mapping.amount !== null ? `amount ${p.mapping.amount + 1}` : `debit ${p.mapping.debit! + 1} / credit ${(p.mapping.credit ?? -1) + 1}`}, dates {p.mapping.dateFormat.toUpperCase()}
        </span>
        <div className="ml-auto flex gap-1.5">
          <button className="hud-btn primary flex items-center gap-1" onClick={async () => (await run(() => call('finance.commitImport', p.importId), 'Imported')) && onDone()}>
            <Check size={12} /> Import {p.rows.filter((r) => r.include).length} rows
          </button>
          <button className="hud-btn flex items-center gap-1" onClick={async () => (await call('finance.discardImport', p.importId), onDone())}>
            <X size={12} /> Discard
          </button>
        </div>
      </div>
      <p className="text-[12px] text-muted">Statement text is treated as data only. Check the amounts’ signs: money out should be negative.</p>
      <table className="w-full text-[13px]">
        <tbody>
          {p.rows.map((r) => (
            <tr key={r.id} className={`border-b border-white/5 ${r.include ? '' : 'opacity-55'}`}>
              <td className="w-8 py-1">
                <input type="checkbox" checked={r.include} disabled={!!r.issue} onChange={(e) => void toggle(r.id, e.target.checked)} aria-label={`Include line ${r.line}`} />
              </td>
              <td className="data w-24 text-faint">{r.date ?? '—'}</td>
              <td>{r.description}</td>
              <td className="data w-28 text-right">{r.amount !== null ? m(r.amount) : '—'}</td>
              <td className="w-64 text-[12px] text-amber">{r.issue ?? (r.duplicateOf ? 'already recorded (skipped)' : '')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function BudgetsTab() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const [lines, setLines] = useState<Overview['budget']>([])
  const [cats, setCats] = useState<FinCategory[]>([])
  const [add, setAdd] = useState({ categoryId: '' as number | '', limit: '' })
  const load = () => void call('finance.budget', month).then(setLines)
  useEffect(() => {
    load()
    void call('finance.categories').then((c) => setCats(c.filter((x) => x.kind === 'expense')))
  }, [month])
  const prev = (() => {
    const [y, mo] = month.split('-').map(Number)
    return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`
  })()
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" className="hud-input !w-40" value={month} onChange={(e) => setMonth(e.target.value)} />
        <button className="hud-btn" onClick={async () => (await run(() => call('finance.copyBudget', prev, month), 'Copied last month’s budget'), load())}>
          Copy from {prev}
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <select className="hud-input !w-48" value={add.categoryId} onChange={(e) => setAdd({ ...add, categoryId: e.target.value ? Number(e.target.value) : '' })}>
          <option value="">Category…</option>
          {cats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <input className="hud-input !w-32" placeholder="Monthly limit" value={add.limit} onChange={(e) => setAdd({ ...add, limit: e.target.value })} />
        <button
          className="hud-btn primary"
          disabled={!add.categoryId || !add.limit}
          onClick={async () => {
            try {
              await run(() => call('finance.setBudgetLine', month, Number(add.categoryId), Math.abs(toMinor(add.limit))))
              setAdd({ categoryId: '', limit: '' })
              load()
            } catch (e) {
              toast(errText(e), 'error')
            }
          }}
        >
          Set
        </button>
      </div>
      {!lines.length && <p className="text-[13.5px] text-muted">No budget for {month}.</p>}
      {lines.map((b) => (
        <div key={b.categoryId} className="text-[13px]">
          <div className="flex items-center justify-between">
            <span>{b.name}</span>
            <span className="data">
              {m(b.spent)} of {m(b.limit)} · {b.remaining >= 0 ? `${m(b.remaining)} left` : <span className="text-crimson">over by {m(-b.remaining)}</span>}
              <button className="ml-2 text-muted hover:text-crimson" title="Remove" onClick={async () => (await run(() => call('finance.setBudgetLine', month, b.categoryId, null)), load())}>
                <X size={12} />
              </button>
            </span>
          </div>
          <div className="mt-0.5 h-1.5 rounded-sm bg-white/[0.05]">
            <div className="h-1.5 rounded-sm" style={{ width: `${Math.min(100, (b.used ?? 0) * 100)}%`, background: b.spent > b.limit ? 'var(--color-crimson)' : SERIES[0] }} />
          </div>
          {b.overPace && b.spent <= b.limit && <div className="text-[11.5px] text-amber">On pace to spend {m(b.projected)} this month (straight-line projection)</div>}
        </div>
      ))}
    </div>
  )
}

function GoalsTab({ goals }: { goals: FinGoal[] }) {
  const [form, setForm] = useState({ name: '', target: '', date: '', saved: '' })
  const save = async () => {
    try {
      await run(() => call('finance.saveGoal', { name: form.name, target: Math.abs(toMinor(form.target)), targetDate: form.date || null, saved: form.saved ? Math.abs(toMinor(form.saved)) : 0 }), 'Goal saved')
      setForm({ name: '', target: '', date: '', saved: '' })
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <input className="hud-input !w-48" placeholder="Goal (e.g. Laptop)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className="hud-input !w-28" placeholder="Target" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} />
        <input className="hud-input !w-28" placeholder="Saved so far" value={form.saved} onChange={(e) => setForm({ ...form, saved: e.target.value })} />
        <input type="date" className="hud-input !w-40" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        <button className="hud-btn primary" disabled={!form.name || !form.target} onClick={() => void save()}>
          Add goal
        </button>
      </div>
      {!goals.length && <p className="text-[13.5px] text-muted">No goals yet.</p>}
      {goals.map((g) => {
        const weeks = g.targetDate ? Math.max(1, Math.ceil((Date.parse(g.targetDate) - Date.now()) / (7 * 86400_000))) : null
        const perWeek = weeks ? contributionFor({ target: g.target, start: g.saved, periods: weeks, periodsPerYear: 52, annualRate: 0 }) : null
        return (
          <div key={g.id} className="rounded-sm border border-white/5 px-3 py-2 text-[13px]">
            <div className="flex justify-between">
              <span>{g.name}</span>
              <span className="data">
                {m(g.saved, g.currency)} of {m(g.target, g.currency)}
                {g.targetDate ? ` by ${g.targetDate}` : ''}
                <button className="ml-2 text-muted hover:text-crimson" title="Delete" onClick={() => confirm(`Delete goal “${g.name}”?`) && void run(() => call('finance.deleteGoal', g.id))}>
                  <Trash2 size={12} />
                </button>
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-sm bg-white/[0.05]">
              <div className="h-1.5 rounded-sm" style={{ width: `${Math.min(100, (g.saved / g.target) * 100)}%`, background: SERIES[0] }} />
            </div>
            {perWeek !== null && <div className="mt-0.5 text-[11.5px] text-muted">Save {m(perWeek, g.currency)} a week to get there ({weeks} weeks, no interest assumed).</div>}
          </div>
        )
      })}
    </div>
  )
}

function ForecastsTab() {
  const [p, setP] = useState({ start: '1000', contribution: '50', per: 'week' as 'week' | 'month', years: 5, conservative: 2, baseline: 5, optimistic: 7 })
  const ppy = p.per === 'week' ? 52 : 12
  let start = 0
  let contribution = 0
  try {
    start = Math.abs(parseAmount(p.start || '0'))
    contribution = Math.abs(parseAmount(p.contribution || '0'))
  } catch {
    /* shown as zero until valid */
  }
  const sc = scenarios({ start, contribution, periodsPerYear: ppy, periods: Math.round(p.years * ppy) }, { conservative: p.conservative / 100, baseline: p.baseline / 100, optimistic: p.optimistic / 100 })
  const yearlyPoints = (s: (typeof sc)[number]) => s.points.filter((pt) => pt.period % ppy === 0).map((pt) => ({ x: pt.period / ppy, y: pt.balance }))
  const Num = ({ k, label, step = 1 }: { k: 'years' | 'conservative' | 'baseline' | 'optimistic'; label: string; step?: number }) => (
    <label className="flex items-center gap-1.5 text-[12.5px]">
      {label}
      <input type="number" step={step} className="hud-input !w-20 !py-1" value={p[k]} onChange={(e) => setP({ ...p, [k]: Number(e.target.value) })} />
    </label>
  )
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-[12.5px]">
          Start <input className="hud-input !w-24 !py-1" value={p.start} onChange={(e) => setP({ ...p, start: e.target.value })} />
        </label>
        <label className="flex items-center gap-1.5 text-[12.5px]">
          Save <input className="hud-input !w-20 !py-1" value={p.contribution} onChange={(e) => setP({ ...p, contribution: e.target.value })} />
          <select className="hud-input !w-24 !py-1" value={p.per} onChange={(e) => setP({ ...p, per: e.target.value as 'week' | 'month' })}>
            <option value="week">per week</option>
            <option value="month">per month</option>
          </select>
        </label>
        <Num k="years" label="Years" />
        <Num k="conservative" label="Conservative %" step={0.5} />
        <Num k="baseline" label="Baseline %" step={0.5} />
        <Num k="optimistic" label="Optimistic %" step={0.5} />
      </div>
      <LineChart title="Hypothetical balance by year — returns are assumptions, not guarantees" series={sc.map((s, i) => ({ id: s.label, label: `${s.label[0].toUpperCase()}${s.label.slice(1)} ${(s.rate * 100).toFixed(1)}%`, color: SERIES[i], points: yearlyPoints(s) }))} formatX={(x) => `Year ${x}`} formatY={(y) => (Number.isFinite(y) ? m(Math.round(y)).replace(/\.\d\d$/, '') : '—')} />
      <div className="grid gap-2 sm:grid-cols-3">
        {sc.map((s) => (
          <div key={s.label} className="rounded-sm border border-white/8 p-2.5 text-[12.5px]">
            <div className="text-muted">
              {s.label} ({(s.rate * 100).toFixed(1)}%/yr)
            </div>
            <div className="data text-[16px]">{m(s.final)}</div>
            <div className="text-faint">
              {m(s.contributed)} saved + {m(s.growth)} growth
            </div>
          </div>
        ))}
      </div>
      <p className="text-[12px] text-faint">Assumes a constant return compounded each {p.per}, contributions at the end of each period, no taxes, fees or inflation. Real returns vary and can be negative.</p>
    </div>
  )
}

function SubscriptionsTab({ ov }: { ov: Overview }) {
  const subs = ov.recurring
  const total = subs.filter((s) => s.subscription).reduce((t, s) => t + yearly(s), 0)
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-muted">
        Detected from at least three charges at a regular interval. Subscriptions cost about <b className="text-ink">{m(total)}</b> a year. JARVIS never cancels anything; dismiss what isn’t recurring.
      </p>
      {!subs.length && <p className="text-[13.5px] text-muted">Nothing detected yet. Import a few months of transactions.</p>}
      {subs.map((r) => (
        <div key={r.key + r.accountId} className="flex flex-wrap items-center gap-2 border-b border-white/5 py-1.5 text-[13px]">
          <span className="min-w-0 flex-1">
            {r.merchant} {r.subscription && <span className="ml-1 rounded-sm border border-white/15 px-1 text-[10px] text-muted">subscription</span>}
            {r.priceIncrease && <span className="ml-1 rounded-sm border border-amber/40 px-1 text-[10px] text-amber">price up: {m(r.lastAmount, r.currency)}</span>}
            <span className="ml-1.5 text-[11.5px] text-faint">
              {r.cadence}, {r.occurrences} charges, next {r.nextDue}
            </span>
          </span>
          <span className="data">
            {m(r.amount, r.currency)} · {m(yearly(r), r.currency)}/yr
          </span>
          {r.status === 'detected' && (
            <button className="hud-btn !px-2 !py-0.5 text-[11px]" onClick={() => void run(() => call('finance.setRecurring', r.key, r.accountId, 'confirmed'))}>
              Confirm
            </button>
          )}
          <button className="text-[11.5px] text-muted hover:text-crimson" onClick={() => void run(() => call('finance.setRecurring', r.key, r.accountId, 'dismissed'))}>
            Not recurring
          </button>
        </div>
      ))}
    </div>
  )
}

function InvestmentsTab({ tick }: { tick: number }) {
  const [pf, setPf] = useState<Portfolio | null>(null)
  const [accounts, setAccounts] = useState<FinAccount[]>([])
  const [h, setH] = useState({ accountId: '' as number | '', symbol: '', exchange: 'TSX', quantity: '', cost: '', assetClass: 'stock' as 'stock' | 'etf' | 'fund' | 'bond' | 'other' })
  const [q, setQ] = useState({ symbol: '', exchange: 'TSX', price: '', currency: 'CAD', asOf: new Date().toISOString().slice(0, 10) })
  useEffect(() => {
    void call('finance.portfolio').then(setPf)
    void call('finance.accounts').then((a) => setAccounts(a.filter((x) => ['investment', 'tfsa', 'rrsp', 'fhsa', 'resp'].includes(x.kind))))
  }, [tick])
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-muted">Holdings you enter. Live market data is not connected yet (it needs a licensed provider), so prices are the ones you record, labelled with their date; values computed from them are estimates. JARVIS does not trade.</p>
      <Card title="Holdings">
        {!accounts.length && <p className="text-[13px] text-muted">Add an investment account (TFSA, RRSP, FHSA, RESP or investment) first.</p>}
        {accounts.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            <select className="hud-input !w-40" value={h.accountId} onChange={(e) => setH({ ...h, accountId: e.target.value ? Number(e.target.value) : '' })}>
              <option value="">Account…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <input className="hud-input !w-24" placeholder="Symbol" value={h.symbol} onChange={(e) => setH({ ...h, symbol: e.target.value.toUpperCase() })} />
            <select className="hud-input !w-24" value={h.exchange} onChange={(e) => setH({ ...h, exchange: e.target.value })}>
              {['TSX', 'TSXV', 'NEO', 'NYSE', 'NASDAQ'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select className="hud-input !w-24" value={h.assetClass} onChange={(e) => setH({ ...h, assetClass: e.target.value as typeof h.assetClass })} aria-label="Asset class">
              {(['stock', 'etf', 'fund', 'bond', 'other'] as const).map((x) => (
                <option key={x} value={x}>
                  {x.toUpperCase().length <= 3 ? x.toUpperCase() : x}
                </option>
              ))}
            </select>
            <input className="hud-input !w-24" placeholder="Quantity" value={h.quantity} onChange={(e) => setH({ ...h, quantity: e.target.value })} />
            <input className="hud-input !w-32" placeholder={`Total cost (${US.includes(h.exchange) ? 'USD' : 'CAD'})`} value={h.cost} onChange={(e) => setH({ ...h, cost: e.target.value })} />
            <button
              className="hud-btn primary"
              disabled={!h.accountId || !h.symbol || !h.quantity}
              onClick={async () => {
                try {
                  const qtyMicro = parseMicro(h.quantity)
                  if (qtyMicro < 0) throw new Error('Quantity must be positive.')
                  await run(() => call('finance.saveHolding', { accountId: Number(h.accountId), symbol: h.symbol, exchange: h.exchange, quantityMicro: qtyMicro, cost: h.cost ? Math.abs(toMinor(h.cost, US.includes(h.exchange) ? 'USD' : 'CAD')) : null, assetClass: h.assetClass, currency: US.includes(h.exchange) ? 'USD' : 'CAD' }), 'Holding saved')
                  setH({ ...h, symbol: '', quantity: '', cost: '' })
                } catch (e) {
                  toast(errText(e), 'error')
                }
              }}
            >
              Add
            </button>
          </div>
        )}
        {pf && pf.holdings.length > 0 && (
          <table className="w-full text-[12.5px]">
            <thead className="text-left text-[11px] text-faint">
              <tr>
                <th className="py-1 font-normal">Holding</th>
                <th className="font-normal">Units</th>
                <th className="font-normal">Avg cost</th>
                <th className="font-normal">Price (date · source)</th>
                <th className="text-right font-normal">Market value</th>
                <th className="text-right font-normal">Unrealised</th>
                <th className="text-right font-normal">Weight</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pf.holdings.map((x) => (
                <tr key={x.id} className="border-t border-white/5">
                  <td className="py-1">
                    <span className="font-medium">{x.symbol}</span> <span className="text-faint">{x.exchange} · {x.account}</span>
                  </td>
                  <td className="data">{(x.quantityMicro / 1e6).toLocaleString('en-CA', { maximumFractionDigits: 6 })}</td>
                  <td className="data">{x.cost !== null && x.quantityMicro > 0 ? formatMicro(Math.round((x.cost * 1e10) / x.quantityMicro), x.currency) : '—'}</td>
                  <td className="text-muted">{x.quote ? `${formatMicro(x.quote.priceMicro ?? x.quote.price * 10_000, x.quote.currency)} · ${x.quote.asOf} · ${x.quote.source === 'entered by you' || x.quote.source === 'manual' ? 'entered by you' : `${x.quote.source}, ${x.quote.delayed ? 'delayed' : 'real-time'}`}` : 'no price recorded'}</td>
                  <td className="data text-right">{x.value !== null ? m(x.value, x.valueCurrency) : '—'}</td>
                  <td className={`data text-right ${x.gain === null ? '' : x.gain >= 0 ? 'text-ok' : 'text-crimson'}`}>{x.gain !== null ? `${x.gain >= 0 ? '+' : ''}${m(x.gain, x.currency)}${x.gainPct !== null ? ` (${(x.gainPct * 100).toFixed(1)}%)` : ''}` : '—'}</td>
                  <td className="data text-right">{x.allocation !== null ? `${(x.allocation * 100).toFixed(1)}%` : '—'}</td>
                  <td className="w-6 text-right">
                    <button className="text-muted hover:text-crimson" title="Remove holding" onClick={() => void run(() => call('finance.deleteHolding', x.id))}>
                      <Trash2 size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pf && pf.holdings.length > 0 && (
          <p className="mt-2 text-[11.5px] text-faint">
            Estimated total {m(pf.total, pf.currency)}
            {pf.unvalued ? ` · ${pf.unvalued} holding(s) not valued (no price or exchange rate)` : ''}. Values use the prices you recorded; they are not live and not advice.
          </p>
        )}
      </Card>
      {pf && pf.allocation.length > 0 && (
        <Card title="Allocation (by estimated value)">
          <BarList rows={pf.allocation.map((a) => ({ label: `${a.assetClass} · ${(a.share * 100).toFixed(1)}%`, value: a.value }))} format={(v) => m(v, pf.currency)} />
        </Card>
      )}
      <Card title="Record a price">
        <div className="flex flex-wrap gap-1.5">
          <input className="hud-input !w-24" placeholder="Symbol" value={q.symbol} onChange={(e) => setQ({ ...q, symbol: e.target.value.toUpperCase() })} />
          <select className="hud-input !w-24" value={q.exchange} onChange={(e) => setQ({ ...q, exchange: e.target.value })}>
            {['TSX', 'TSXV', 'NEO', 'NYSE', 'NASDAQ'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input className="hud-input !w-24" placeholder="Price" value={q.price} onChange={(e) => setQ({ ...q, price: e.target.value })} />
          <input className="hud-input !w-16" value={q.currency} maxLength={3} onChange={(e) => setQ({ ...q, currency: e.target.value.toUpperCase() })} />
          <input type="date" className="hud-input !w-36" value={q.asOf} onChange={(e) => setQ({ ...q, asOf: e.target.value })} />
          <button
            className="hud-btn"
            disabled={!q.symbol || !q.price}
            onClick={async () => {
              try {
                await run(() => call('finance.addQuote', { symbol: q.symbol, exchange: q.exchange, priceMicro: Math.abs(parseMicro(q.price)), currency: q.currency, asOf: q.asOf }), 'Price recorded')
              } catch (e) {
                toast(errText(e), 'error')
              }
            }}
          >
            Save price
          </button>
        </div>
      </Card>
      <Card title="Exchange rate">
        <FxForm />
      </Card>
    </div>
  )
}

function FxForm() {
  const [f, setF] = useState({ base: 'USD', quote: 'CAD', rate: '', asOf: new Date().toISOString().slice(0, 10) })
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
      1 <input className="hud-input !w-16" value={f.base} maxLength={3} onChange={(e) => setF({ ...f, base: e.target.value.toUpperCase() })} /> =
      <input className="hud-input !w-24" placeholder="1.3650" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />
      <input className="hud-input !w-16" value={f.quote} maxLength={3} onChange={(e) => setF({ ...f, quote: e.target.value.toUpperCase() })} />
      on <input type="date" className="hud-input !w-36" value={f.asOf} onChange={(e) => setF({ ...f, asOf: e.target.value })} />
      <button className="hud-btn" disabled={!(Number(f.rate) > 0)} onClick={() => void run(() => call('finance.setRate', f.base, f.quote, Math.round(Number(f.rate) * 1e6), f.asOf), 'Rate saved')}>
        Save
      </button>
      <span className="text-faint">Foreign-currency balances are only added to totals with a rate you record (e.g. the Bank of Canada daily rate).</span>
    </div>
  )
}

function ActivityTab({ tick }: { tick: number }) {
  const [log, setLog] = useState<Awaited<ReturnType<typeof window.jarvis.call<'finance.audit'>>>>([])
  useEffect(() => void call('finance.audit').then(setLog), [tick])
  const exportAll = async () => {
    const data = await call('finance.export')
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `jarvis-finance-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center">
        <p className="text-[13px] text-muted">Every change to your financial records, and who made it (you, an import, or JARVIS).</p>
        <button className="hud-btn ml-auto flex items-center gap-1" onClick={() => void exportAll()}>
          <Download size={12} /> Export all data
        </button>
      </div>
      {log.map((l) => (
        <div key={l.id} className="flex gap-3 text-[12.5px]">
          <span className="data w-36 shrink-0 text-faint">{new Date(l.at).toLocaleString()}</span>
          <span className={`w-14 shrink-0 ${l.actor === 'jarvis' ? 'text-amber' : 'text-muted'}`}>{l.actor}</span>
          <span>
            {l.action} {l.entity}
            {l.entityId ? ` #${l.entityId}` : ''} <span className="text-faint">{l.detail}</span>
          </span>
        </div>
      ))}
    </div>
  )
}

/** Reports from the stored ledger: cash flow, spending by category, budget performance, net worth and investments. */
function ReportsTab({ tick }: { tick: number }) {
  const [months, setMonths] = useState(12)
  const [r, setR] = useState<FinReport | null>(null)
  useEffect(() => void call('finance.report', months).then(setR, (e) => toast(errText(e), 'error')), [months, tick])
  if (!r) return <p className="text-[13px] text-muted">Building report…</p>
  const ccy = r.currency
  const any = r.months.some((x) => x.transactions > 0)
  const cats = new Map<string, number>()
  for (const mo of r.months) for (const c of mo.byCategory) cats.set(c.name, (cats.get(c.name) ?? 0) + c.spent)
  const totals = r.months.reduce((t, x) => ({ income: t.income + x.income, expenses: t.expenses + x.expenses }), { income: 0, expenses: 0 })
  const exportCsv = () => {
    const rows = [['month', 'income', 'expenses', 'net', 'transactions', 'budget_limit', 'budget_spent'], ...r.months.map((x) => [x.month, (x.income / 100).toFixed(2), (x.expenses / 100).toFixed(2), (x.net / 100).toFixed(2), String(x.transactions), x.budget ? (x.budget.limit / 100).toFixed(2) : '', x.budget ? (x.budget.spent / 100).toFixed(2) : ''])]
    const url = URL.createObjectURL(new Blob([rows.map((row) => row.join(',')).join('\n')], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `jarvis-cashflow-${r.months[0].month}-to-${r.months.at(-1)!.month}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }
  const monthX = (mo: string) => Date.parse(`${mo}-01T00:00:00Z`)
  const fmtMonth = (x: number) => new Date(x).toISOString().slice(0, 7)
  const fmtY = (y: number) => (Number.isFinite(y) ? m(Math.round(y)).replace(/\.\d\d$/, '') : '—')
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {[6, 12, 24].map((n) => (
          <button key={n} className={`rounded-sm px-2 py-0.5 text-[12px] ${months === n ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setMonths(n)}>
            {n} months
          </button>
        ))}
        <button className="hud-btn ml-auto flex items-center gap-1" onClick={exportCsv} disabled={!any}>
          <Download size={12} /> Export CSV
        </button>
      </div>
      {!any ? (
        <p className="text-[13.5px] text-muted">No transactions in this period yet, so there is nothing to report. Import a statement or add transactions first.</p>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-3">
            <Stat label={`Income · ${months} months`} f={{ amount: totals.income, currency: ccy, basis: 'mixed', asOf: null }} />
            <Stat label={`Spending · ${months} months`} f={{ amount: totals.expenses, currency: ccy, basis: 'mixed', asOf: null }} />
            <Stat label="Net cash flow" f={{ amount: totals.income - totals.expenses, currency: ccy, basis: 'mixed', asOf: null }} />
          </div>
          <Card title="Cash flow by month">
            <LineChart
              title={`Income and spending per month (${ccy})`}
              series={[
                { id: 'income', label: 'Income', color: SERIES[0], points: r.months.map((x) => ({ x: monthX(x.month), y: x.income })) },
                { id: 'spending', label: 'Spending', color: SERIES[1], points: r.months.map((x) => ({ x: monthX(x.month), y: x.expenses })) }
              ]}
              formatX={fmtMonth}
              formatY={fmtY}
            />
          </Card>
          <div className="grid gap-3 lg:grid-cols-2">
            <Card title="Spending by category">
              <BarList rows={[...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([label, value]) => ({ label, value }))} format={(v) => m(v)} />
            </Card>
            <Card title="Budget performance">
              {r.months.some((x) => x.budget) ? (
                <table className="w-full text-[12.5px]">
                  <tbody>
                    {r.months
                      .filter((x) => x.budget)
                      .map((x) => (
                        <tr key={x.month} className="border-b border-white/5">
                          <td className="py-1 text-muted">{x.month}</td>
                          <td className="data text-right">
                            {m(x.budget!.spent)} of {m(x.budget!.limit)}
                          </td>
                          <td className={`w-28 text-right text-[11.5px] ${x.budget!.spent > x.budget!.limit ? 'text-crimson' : 'text-ok'}`}>{x.budget!.spent > x.budget!.limit ? `over by ${m(x.budget!.spent - x.budget!.limit)}` : 'within budget'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-[13px] text-muted">No budgets set in this period.</p>
              )}
            </Card>
          </div>
        </>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Net worth history">
          {r.netWorth.length >= 2 ? (
            <LineChart title={`Net worth (${ccy}), daily snapshots`} series={[{ id: 'nw', label: 'Net worth', color: SERIES[0], points: r.netWorth.map((h) => ({ x: Date.parse(h.date), y: h.net })) }]} formatX={(x) => new Date(x).toISOString().slice(0, 10)} formatY={fmtY} />
          ) : (
            <p className="text-[13px] text-muted">Needs at least two daily snapshots ({r.netWorth.length} so far).</p>
          )}
        </Card>
        <Card title="Investments">
          {r.portfolio.holdings.length ? (
            <p className="text-[13px]">
              {r.portfolio.holdings.length} holding(s), estimated {m(r.portfolio.total, r.portfolio.currency)} at the prices you recorded
              {r.portfolio.unvalued ? `; ${r.portfolio.unvalued} not valued (no price or rate)` : ''}. Gains are unrealised and before tax.
            </p>
          ) : (
            <p className="text-[13px] text-muted">No holdings recorded.</p>
          )}
        </Card>
      </div>
      <p className="text-[11.5px] text-faint">Figures come only from transactions and balances stored in JARVIS (entered, imported or confirmed by you). Other-currency transactions without a recorded rate are left out of the monthly totals.</p>
    </div>
  )
}
