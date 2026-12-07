// Cloud-processing consent: before any photo leaves this Mac the user sees what is sent, where and
// why, and chooses Allow once, Always allow for this purpose (revocable in Privacy), or Don't send.
import { useRef, useState, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { PURPOSE_TEXT, type CloudPurpose } from '@shared/looks/types'
import { call } from '../lib/rpc'
import { toast } from '../state/store'

type NeedsConsent = { needsConsent: { purpose: string; provider: string; text: string } }
const isNeeds = (r: unknown): r is NeedsConsent => !!r && typeof r === 'object' && 'needsConsent' in r

export function useCloud(): { run: <T>(purpose: CloudPurpose, f: (once: boolean) => Promise<T | NeedsConsent>) => Promise<T | null>; dialog: ReactNode } {
  const [ask, setAsk] = useState<{ purpose: CloudPurpose; provider: string } | null>(null)
  const resolver = useRef<((c: 'once' | 'always' | 'no') => void) | null>(null)
  const run = async <T,>(purpose: CloudPurpose, f: (once: boolean) => Promise<T | NeedsConsent>): Promise<T | null> => {
    const first = await f(false)
    if (!isNeeds(first)) return first
    const choice = await new Promise<'once' | 'always' | 'no'>((res) => {
      resolver.current = res
      setAsk({ purpose, provider: first.needsConsent.provider })
    })
    setAsk(null)
    if (choice === 'no') {
      toast('Nothing was sent.', 'info')
      return null
    }
    if (choice === 'always') await call('looks.grantConsent', purpose, 'always', first.needsConsent.provider)
    const second = await f(choice === 'once')
    return isNeeds(second) ? null : second
  }
  const choose = (c: 'once' | 'always' | 'no') => resolver.current?.(c)
  const dialog = ask ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" role="dialog" aria-modal="true" aria-label="Cloud processing consent">
      <div className="hud-panel max-w-md p-5 text-[13px]">
        <div className="flex items-center gap-2 font-display text-[12px] tracking-[0.16em] text-accent uppercase">
          <ShieldCheck size={15} /> Cloud processing needed
        </div>
        <p className="mt-3 text-ink">{PURPOSE_TEXT[ask.purpose]}.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>
            Sent to: <span className="text-ink">{ask.provider}</span>
          </li>
          <li>{ask.purpose === 'hairstyle-preview' ? 'Your photo (downscaled) and a mask that protects your face' : 'A cropped, downscaled copy of the photo with all metadata removed'} — nothing else.</li>
          <li>JARVIS keeps only the result; the provider’s own retention policy applies to what it receives.</li>
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="hud-btn primary" onClick={() => choose('once')}>
            Allow once
          </button>
          <button className="hud-btn" onClick={() => choose('always')}>
            Always allow for this
          </button>
          <button className="hud-btn" onClick={() => choose('no')}>
            Don’t send
          </button>
        </div>
        <p className="mt-2 text-[11px] text-faint">You can revoke “always” at any time in Looksmaxxing Intelligence → Privacy.</p>
      </div>
    </div>
  ) : null
  return { run, dialog }
}
