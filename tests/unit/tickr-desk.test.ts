import { describe, expect, it, vi } from 'vitest'
import { TwelveData } from '../../src/main/finance/market/twelvedata'

describe('Twelve Data requests', () => {
  const ok = () => new Response(JSON.stringify({ data: [] }), { status: 200 })
  const make = (fetch: (url: string) => Promise<Response>) => new TwelveData({ key: () => 'k', fetch } as never)

  it('shares identical requests that are already in flight', async () => {
    const fetch = vi.fn(async () => ok())
    const td = make(fetch)
    await Promise.all([td.search('AAPL'), td.search('AAPL')])
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('retries a dropped connection once, then says it failed', async () => {
    const flaky = vi.fn().mockRejectedValueOnce(new Error('reset')).mockResolvedValueOnce(ok())
    await make(flaky).search('AAPL')
    expect(flaky).toHaveBeenCalledTimes(2)
    const dead = vi.fn(async () => Promise.reject(new Error('down')))
    await expect(make(dead).search('MSFT')).rejects.toThrow('could not be reached')
    expect(dead).toHaveBeenCalledTimes(2)
  })
})
