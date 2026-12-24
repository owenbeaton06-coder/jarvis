// `--trade=<JSON>`: a trade shared through Claude Code reaches the running JARVIS and is saved as in TickR.
import { _electron as electron, expect, test } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* eslint-disable @typescript-eslint/no-explicit-any */
test('records a buy and a sell with the right cost and loss, refuses nonsense, and can be undone', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-trade-e2e-'))
  const main = join(import.meta.dirname, '../../out/main/index.js')
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  Object.assign(env, { JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' })
  const app = await electron.launch({ args: [main], env })
  try {
    let page: any
    for (let i = 0; i < 120 && !page; i++) {
      page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank')
      if (!page) await new Promise((r) => setTimeout(r, 250))
    }
    await page.waitForSelector('text=J.A.R.V.I.S.')
    const call = (m: string, ...a: unknown[]) => page.evaluate(([m, a]: any) => (window as any).jarvis.call(m, ...a), [m, a])
    await call('finance.createAccount', { name: 'Investments', kind: 'investment', currency: 'CAD' })
    const id = (await call('finance.accounts')).find((a: any) => a.kind === 'investment').id
    const out = join(dataDir, 'trade.json')
    const trade = async (t: unknown) => {
      rmSync(out, { force: true })
      spawnSync(createRequire(import.meta.url)('electron') as unknown as string, [main, `--trade=${JSON.stringify(t)}`], { env, timeout: 20_000 })
      await expect.poll(() => existsSync(out), { timeout: 15_000 }).toBe(true)
      return JSON.parse(readFileSync(out, 'utf8'))
    }
    const base = { accountId: id, date: '2026-01-15' }
    const buy = await trade({ ...base, symbol: 'AAPL', exchange: 'NASDAQ', side: 'buy', shares: 3, price: 10.5, currency: 'USD' })
    expect(buy).toMatchObject({ ok: true, trade: { symbol: 'AAPL', currency: 'USD' }, holdings: [{ symbol: 'AAPL', quantityMicro: 3_000_000, cost: 3150 }] })
    await trade({ ...base, symbol: 'SHOP', exchange: 'TSX', side: 'buy', shares: 4, price: 30, currency: 'CAD' })
    const sell = await trade({ ...base, symbol: 'SHOP', exchange: 'TSX', side: 'sell', shares: 4, price: 27.5, currency: 'CAD' })
    expect(sell.trade.realized).toBe(-1000)
    expect(sell.holdings.filter((h: any) => h.quantityMicro > 0).map((h: any) => h.symbol)).toEqual(['AAPL'])
    expect((await trade({ ...base, symbol: 'AAPL', side: 'sell', shares: 0, price: 1 })).ok).toBe(false)
    await call('tickr.undoTrade', sell.trade.id)
    expect((await call('tickr.trades')).length).toBe(2)
  } finally {
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})
