import { describe, expect, it } from 'vitest'
import { tlsFor } from '../src/sql'

describe('database connection security', () => {
  it('always encrypts to a remote database, and checks its identity when given the certificate', () => {
    expect(tlsFor('postgresql://u:p@aws-0.pooler.supabase.com:5432/postgres')).toEqual({ rejectUnauthorized: false })
    expect(tlsFor('postgresql://u:p@h.example:5432/db', 'A\\nB')).toEqual({ ca: 'A\nB', rejectUnauthorized: true })
    expect(tlsFor('postgresql://u:localhost@evil.example/db')).toBeDefined() // "localhost" elsewhere in the address does not switch it off
    expect(tlsFor('postgresql://u:p@127.0.0.1:5432/db')).toBeUndefined()
  })
})
