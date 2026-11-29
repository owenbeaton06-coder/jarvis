// Server-side fetches of user-supplied URLs (news feeds) must never reach the server's own network:
// only http(s) to public addresses, every redirect re-checked, and the address checked at connect
// time (so DNS rebinding cannot swap in a private address after the check).
import { lookup as dnsLookup } from 'node:dns'
import { isIP } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7))
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff')
}

const agent = new Agent({
  connect: {
    lookup(hostname, options, cb) {
      dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return cb(err, '', 4)
        const list = (Array.isArray(addresses) ? addresses : [{ address: addresses as unknown as string, family: 4 }]) as { address: string; family: number }[]
        const bad = list.find((a) => isPrivateAddress(a.address))
        if (bad || !list.length) return cb(new Error('That address is not on the public internet.'), '', 4)
        if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: typeof list) => void)(null, list)
        cb(null, list[0].address, list[0].family)
      })
    }
  }
})

export async function safeFetchText(url: string, maxBytes = 2_000_000): Promise<string> {
  let current = url
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(current)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http and https feeds are supported.')
    if (u.username || u.password) throw new Error('Feed URLs cannot contain credentials.')
    if (isIP(u.hostname.replace(/^\[|\]$/g, '')) && isPrivateAddress(u.hostname.replace(/^\[|\]$/g, ''))) throw new Error('That address is not on the public internet.')
    const res = await undiciFetch(u, { dispatcher: agent, redirect: 'manual', headers: { 'User-Agent': 'JARVIS/0.1 (+personal assistant)' }, signal: AbortSignal.timeout(15000) })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, u).toString()
      continue
    }
    if (!res.ok) throw new Error(`The feed answered ${res.status}.`)
    const reader = res.body?.getReader()
    if (!reader) return ''
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        throw new Error('The feed is too large.')
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  throw new Error('Too many redirects.')
}
