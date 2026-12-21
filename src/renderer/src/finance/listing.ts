// Before a holding is saved, find the listing the ticker really is (symbol search via the central
// resolver), so a stock is never filed under an exchange where it doesn't trade.
import type { ResolvedListing } from '@shared/finance/tickr4'
import { call } from '../lib/rpc'

/**
 * The listing to save. With an exchange: kept when the ticker trades there; otherwise the user is asked
 * whether to use where it does trade. Without one: the home listing from the search. `null` exchange in
 * the result means the search couldn't confirm anything (the caller decides the fallback).
 */
export async function pickListing(symbol: string, exchange: string | null): Promise<{ symbol: string; exchange: string | null; name: string | null; currency: string | null; note: string | null }> {
  const r: ResolvedListing | null = await call('tickr4.resolve', symbol, exchange).catch(() => null)
  if (!r) return { symbol: symbol.trim().toUpperCase(), exchange, name: null, currency: null, note: null }
  if (r.verified) return { symbol: r.symbol, exchange: r.exchange, name: r.name, currency: r.currency, note: null }
  const alt = r.alternatives[0]
  if (alt && confirm(`${r.message}\n\nSave it on ${alt.exchange || 'a US exchange'} (${alt.name}${alt.currency ? `, ${alt.currency}` : ''}) instead?`)) return { symbol: alt.symbol, exchange: alt.exchange, name: alt.name, currency: alt.currency, note: null }
  return { symbol: r.symbol, exchange: exchange ?? null, name: null, currency: null, note: r.message }
}
