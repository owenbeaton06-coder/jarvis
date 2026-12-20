import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript
import { parseEnv, problems } from '../../scripts/deploy.mjs'

const good = { FLY_APP: 'jarvis-owen', SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's', DATABASE_URL: 'postgresql://u:p=1@h:5432/postgres', OWEN_OWNER_EMAILS: 'a@b.c' }
describe('deploy settings', () => {
  it('reads the file, keeping = inside values and dropping comments and quotes', () => {
    expect(parseEnv('# c\nA=1\nB="two"\nDATABASE_URL=postgresql://u:p=1@h/db\n\nC=')).toEqual({ A: '1', B: 'two', DATABASE_URL: 'postgresql://u:p=1@h/db', C: '' })
  })
  it('says what is missing or wrong without printing any value', () => {
    expect(problems(good)).toEqual([])
    expect(problems({})).toHaveLength(6)
    const bad = problems({ ...good, FLY_APP: 'My App', DATABASE_URL: 'postgresql://postgres:[YOUR-PASSWORD]@h', JARVIS_MASTER_KEY: 'short-secret' })
    expect(bad).toHaveLength(3)
    expect(bad.join()).not.toContain('short-secret')
  })
})
