import { useEffect, useState } from 'react'
import { Check, Minus } from 'lucide-react'
import type { PlanInfo } from '@shared/types'
import { Section } from './ui'

let cache: Promise<{ plans: PlanInfo[]; billing: boolean }> | null = null
const loadPlans = () => (cache ??= fetch('/api/plans').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))))

const money = (amount: number, currency: string) => (amount === 0 ? '$0' : new Intl.NumberFormat('en-CA', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount))

export function PlanGrid({ signedIn, compact }: { signedIn: boolean; compact?: boolean }) {
  const [data, setData] = useState<{ plans: PlanInfo[]; billing: boolean } | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => void loadPlans().then(setData, () => setError(true)), [])
  if (error) return <p className="text-muted">Pricing is unavailable right now.</p>
  if (!data) return <div className="h-64" />
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {data.plans.map((p) => {
        const featured = p.id === 'pro'
        const cta = p.id === 'free' ? (signedIn ? 'Open JARVIS' : 'Create free account') : signedIn ? `Choose ${p.name.replace('JARVIS ', '')}` : 'Get started'
        const href = p.id === 'free' ? (signedIn ? '/app' : '/signup') : signedIn ? '/account' : `/signup?plan=${p.id}`
        return (
          <div key={p.id} className={`site-card flex flex-col p-6 ${featured ? '!border-[rgba(var(--accent-rgb),0.6)] shadow-[0_0_40px_rgba(var(--accent-rgb),0.08)]' : ''}`}>
            {featured && <div className="site-h2 mb-2 !text-[11px]">Most capable for the price</div>}
            <h3 className="text-[20px] font-semibold text-ink">{p.name}</h3>
            <p className="mb-4 text-[14px] text-muted">{p.tagline}</p>
            <div className="mb-5">
              <span className="font-display text-[30px] text-accent">{money(p.price.amount, p.price.currency)}</span>
              <span className="text-[14px] text-muted"> {p.price.currency} / month</span>
            </div>
            <ul className={`mb-6 flex-1 space-y-2 text-[14.5px] text-ink/85 ${compact ? '' : ''}`}>
              {p.highlights.slice(0, compact ? 4 : 10).map((h) => (
                <li key={h} className="flex gap-2">
                  <Check size={15} className="mt-0.5 shrink-0 text-accent" />
                  {h}
                </li>
              ))}
            </ul>
            <a href={href} className={`site-btn justify-center ${featured ? 'primary' : ''}`}>
              {cta}
            </a>
            {p.id !== 'free' && !p.purchasable && <p className="mt-2 text-center text-[12px] text-faint">Paid plans open soon.</p>}
          </div>
        )
      })}
    </div>
  )
}

const ROWS: [string, string, (v: number | boolean) => string | boolean][] = [
  ['dailyMessages', 'AI messages per day (JARVIS-hosted)', (v) => (v === -1 ? 'Unlimited' : String(v))],
  ['dailyResearch', 'Research reports per day', (v) => (v === -1 ? 'Unlimited' : String(v))],
  ['memoryLimit', 'Long-term memories', (v) => (v === -1 ? 'Unlimited' : (v as number).toLocaleString())],
  ['sync', 'Sync between Mac and web', (v) => v as boolean],
  ['gmail', 'Gmail and Google Calendar', (v) => v as boolean],
  ['agents', 'Agent mode (in development)', (v) => v as boolean],
  ['vision', 'JARVIS Vision (in development)', (v) => v as boolean],
  ['workflows', 'Workflow builder (in development)', (v) => v as boolean],
  ['finance', 'Financial intelligence (in development)', (v) => v as boolean],
  ['multiAgent', 'Multi-agent coordination (in development)', (v) => v as boolean],
  ['priority', 'Priority processing where available', (v) => v as boolean]
]

export function Pricing({ signedIn }: { signedIn: boolean }) {
  const [plans, setPlans] = useState<PlanInfo[]>([])
  useEffect(() => void loadPlans().then((d) => setPlans(d.plans), () => undefined), [])
  return (
    <>
      <Section kicker="Pricing" title="Simple plans in Canadian dollars. Cancel any time.">
        <PlanGrid signedIn={signedIn} />
      </Section>
      {plans.length > 0 && (
        <section className="site-wrap pb-10">
          <h2 className="site-h2 mb-5">Compare plans</h2>
          <div className="site-card overflow-x-auto">
            <table className="site-table w-full min-w-[640px] text-[14.5px]">
              <thead>
                <tr className="text-muted">
                  <th />
                  {plans.map((p) => (
                    <th key={p.id} className="text-ink">
                      {p.name.replace('JARVIS ', '')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map(([key, label, fmt]) => (
                  <tr key={key}>
                    <td className="text-muted">{label}</td>
                    {plans.map((p) => {
                      const v = fmt(p.entitlements[key])
                      return <td key={p.id}>{typeof v === 'boolean' ? v ? <Check size={16} className="text-accent" /> : <Minus size={16} className="text-faint" /> : <span className="data text-ink">{v}</span>}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <Section kicker="Questions" title="Billing, plainly.">
        <div className="site-prose grid max-w-4xl gap-x-10 md:grid-cols-2">
          <div>
            <h3>What counts as a message?</h3>
            <p>Each message you send while JARVIS is using its own AI key. If you add your own AI key in Settings, your messages are not counted at all.</p>
            <h3>How do upgrades and downgrades work?</h3>
            <p>Plan changes happen on Stripe’s secure page, which shows the exact amount — including any prorated difference — before you confirm. Limits change on every device immediately.</p>
          </div>
          <div>
            <h3>Can I cancel?</h3>
            <p>Yes, any time, from Settings → Account → Subscription. You keep your plan until the end of the period you paid for and are not charged again. Your data stays with your account on the Free plan.</p>
            <h3>Who handles payment?</h3>
            <p>Stripe. JARVIS never sees or stores your card details. Prices are in CAD; applicable taxes are shown at checkout.</p>
          </div>
        </div>
      </Section>
    </>
  )
}
