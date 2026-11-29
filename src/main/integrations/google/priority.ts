// Priority-email ranking. Runs locally on message headers and previews only: nothing is sent to
// an AI provider to rank mail. Signals are explainable, and every score carries its reasons.
import type { MailHeader, PriorityMail } from '@shared/types'

const URGENT = /\b(urgent|asap|immediately|action required|action needed|deadline|due (today|tomorrow|soon)|overdue|final notice|expir(es|ing)|time[- ]sensitive|respond by|reply by|by (today|tomorrow|eod|end of day)|interview|offer letter|contract|signature|please sign|past due|security alert)\b/i
const BULK = /(no-?reply|do-?not-?reply|newsletter|notifications?@|mailer|marketing|news@|updates@|digest)/i
const PROMO = new Set(['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS'])

export const addrList = (s: string): string[] => (s.match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? []).map((a) => a.toLowerCase())

export interface RankContext {
  /** Addresses the user has written to (from Sent). */
  contacts: Set<string>
  /** Names and addresses from the user's "person" memories. */
  people: string[]
  now?: Date
}

export function rankMail(messages: MailHeader[], ctx: RankContext): PriorityMail[] {
  const now = (ctx.now ?? new Date()).getTime()
  const people = ctx.people.map((p) => p.toLowerCase()).filter((p) => p.length >= 3)
  return messages
    .map((m) => {
      const reasons: string[] = []
      let score = 0
      const from = m.fromEmail.toLowerCase()
      const name = m.from.replace(/<[^>]*>/, '').replace(/"/g, '').trim().toLowerCase()
      const text = `${m.subject} ${m.snippet}`
      if (m.important) (score += 3), reasons.push('Gmail marked important')
      if (m.starred) (score += 2), reasons.push('starred')
      if (ctx.contacts.has(from)) (score += 3), reasons.push('someone you write to')
      if (people.some((p) => from === p || (name.length >= 3 && (p.includes(name) || name.split(/\s+/).some((w) => w.length >= 3 && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(p))))))
        (score += 2), reasons.push('in your memory')
      const urgent = text.match(URGENT)
      if (urgent) (score += 2.5), reasons.push(`mentions “${urgent[0].toLowerCase()}”`)
      if (/\?/.test(m.snippet) && !BULK.test(from)) (score += 0.5), reasons.push('asks a question')
      if (m.unread) (score += 1), reasons.push('unread')
      const ageH = (now - Date.parse(m.date)) / 3600_000
      if (ageH <= 24) score += 1
      else if (ageH > 72) score -= 1
      if (m.labels.some((l) => PROMO.has(l))) (score -= 3), reasons.push('promotions/social')
      else if (m.labels.includes('CATEGORY_UPDATES')) score -= 1
      if (BULK.test(from)) (score -= 2), reasons.push('automated sender')
      const level: PriorityMail['level'] = score >= 5 ? 'high' : score >= 2.5 ? 'medium' : 'low'
      return { ...m, score: Math.round(score * 10) / 10, level, reasons }
    })
    .sort((a, b) => b.score - a.score || Date.parse(b.date) - Date.parse(a.date))
}
