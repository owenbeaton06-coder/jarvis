// What JARVIS must always ask about before doing in a browser, whatever the automation level:
// purchases and payments, sending or publishing, deleting, account-security changes, and any form
// that carries passwords or payment details. Matching is deliberately broad: a false alarm costs a
// click; a miss could cost money.
export interface ElementFacts {
  tag: string
  type: string
  label: string
  href: string | null
  autocomplete: string
  name: string
  isSubmit: boolean
  formAction: string | null
  formFields: { type: string; name: string; autocomplete: string; label: string }[]
  download?: boolean
}

const RULES: [RegExp, string][] = [
  [/\b(buy|purchase|place (?:your |my )?order|order now|checkout|check out|pay(?:ment)?|pay now|subscribe|upgrade|donate|add (?:a )?card|confirm (?:order|purchase|payment|booking)|book now|reserve|rent|bid|top ?up|transfer|send money)\b/i, 'a purchase or payment'],
  [/\b(send|post|publish|tweet|reply|comment|share|submit (?:review|post)|go live|upload|invite|message)\b/i, 'sending or publishing something'],
  [/\b(delete|remove|erase|discard|destroy|deactivate|close (?:my )?account|cancel (?:my )?(?:subscription|account|order|membership)|unsubscribe|revoke)\b/i, 'deleting or cancelling something'],
  [/\b(password|passcode|two[- ]factor|2fa|security key|recovery (?:code|email|phone)|change (?:email|phone)|sign out (?:of )?all|log ?out (?:of )?all|api key|permissions?)\b/i, 'an account-security change']
]
const PAGE_RULES: [RegExp, string][] = [
  [/\/(checkout|cart|basket|payment|billing|pay|purchase|order)(\/|\?|$)/i, 'a checkout or payment page'],
  [/\/(security|password|account\/settings|privacy-settings)(\/|\?|$)/i, 'an account-security page']
]

const SENSITIVE_FIELD = (f: { type: string; name: string; autocomplete: string; label: string }) =>
  f.type === 'password' || /cc-|card|cvc|cvv|iban|routing|account.?number|ssn|sin\b|social.?insurance|tax.?id/i.test(`${f.autocomplete} ${f.name} ${f.label}`)

/** Why an action needs explicit approval, or null if it is routine. */
export function sensitiveReason(action: 'click' | 'type' | 'submit' | 'select', el: ElementFacts | null, pageUrl: string, typed = ''): string | null {
  if (!el) return null
  const text = `${el.label} ${el.href ?? ''} ${el.name}`
  const submitting = action === 'submit' || (action === 'click' && (el.isSubmit || /submit/i.test(el.type)))
  for (const [re, why] of RULES) if ((action === 'click' || submitting) && re.test(text)) return why
  if (submitting) {
    if (el.formFields.some(SENSITIVE_FIELD)) return 'submitting a form with passwords or payment details'
    for (const [re, why] of PAGE_RULES) if (re.test(pageUrl) || (el.formAction && re.test(el.formAction))) return `submitting a form on ${why}`
  }
  if (action === 'type' && (SENSITIVE_FIELD({ type: el.type, name: el.name, autocomplete: el.autocomplete, label: el.label }) || /\b\d{13,19}\b/.test(typed.replace(/[\s-]/g, ''))))
    return 'entering payment or identity details'
  if (action === 'click') for (const [re, why] of PAGE_RULES) if (re.test(pageUrl) && el.isSubmit) return why
  return null
}
