import { describe, expect, it, vi } from 'vitest'
import { keeper } from '../../src/main/brain/keep'

describe('keeping an expensive look', () => {
  it('looks once in the period, then again, and says how long it took', () => {
    let t = 0
    const took = vi.fn(), f = vi.fn(() => ({ n: f.mock.calls.length }))
    const get = keeper({ now: () => t, took }).keep('a', 1000, f)
    expect(get().n).toBe(1); t = 999; expect(get().n).toBe(1); t = 1001; expect(get().n).toBe(2)
    expect(took).toHaveBeenCalledTimes(2)
    expect(took.mock.calls[0][0]).toBe('a')
  })
  it('shares a look in progress and forgets one that failed', async () => {
    let bad = true
    const f = vi.fn(async () => { if (bad) throw new Error('no'); return 5 })
    const get = keeper().keep('b', 60_000, f)
    const [x, y] = [get(), get()]
    await expect(x).rejects.toThrow('no'); await expect(y).rejects.toThrow('no')
    expect(f).toHaveBeenCalledTimes(1)
    bad = false
    await expect(get()).resolves.toBe(5)
    const g = keeper().keep('c', 1000, () => { throw new Error('sync') })
    expect(g).toThrow('sync'); expect(g).toThrow('sync')
    let started = false
    const h = keeper().keep('d', 60_000, () => (started ? 'up' : undefined))
    expect(h()).toBeUndefined(); started = true; expect(h()).toBe('up')
  })
})
