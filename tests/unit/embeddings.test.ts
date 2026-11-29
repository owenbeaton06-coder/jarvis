import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Embedder, cosine } from '../../src/main/ai/embeddings'

let e: Embedder
describe('on-device embeddings (MiniLM)', () => {
  beforeAll(async () => {
    e = await Embedder.create(join(__dirname, '../../resources/models'))
  })
  it('places related meanings close together, unrelated ones apart', async () => {
    const [q, coffee, tickr, weather] = await e.embed(['What drink do I like in the morning?', 'User prefers flat whites over drip coffee', 'Tickr is a stock-alert app the user is building in React Native', 'It is raining in Toronto'])
    expect(cosine(q, coffee)).toBeGreaterThan(cosine(q, tickr))
    expect(cosine(q, coffee)).toBeGreaterThan(cosine(q, weather))
    const [proj] = await e.embed(['how is my stock notification side project going'])
    expect(cosine(proj, tickr)).toBeGreaterThan(cosine(proj, coffee))
    expect(Math.abs(cosine(q, q) - 1)).toBeLessThan(1e-4)
  })
  it('embeds 50 memories quickly on CPU', async () => {
    const t0 = Date.now()
    await e.embed(Array.from({ length: 50 }, (_, i) => `Memory number ${i} about projects, people and preferences`))
    expect(Date.now() - t0).toBeLessThan(5000)
    console.log('50 embeddings in', Date.now() - t0, 'ms')
  })
})
