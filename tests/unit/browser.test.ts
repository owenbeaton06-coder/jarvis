import { describe, expect, it } from 'vitest'
import { sensitiveReason, type ElementFacts } from '../../src/main/browser/safety'
import { routeGroups } from '../../src/main/llm/toolRouter'

const el = (p: Partial<ElementFacts>): ElementFacts => ({ tag: 'button', type: 'button', label: '', href: null, autocomplete: '', name: '', isSubmit: false, formAction: null, formFields: [], ...p })

describe('browser safety rules', () => {
  it('always flags purchases, payments, sending, publishing, deleting and security changes', () => {
    expect(sensitiveReason('click', el({ label: 'Buy now' }), 'https://shop.test/item')).toMatch(/purchase/)
    expect(sensitiveReason('click', el({ label: 'Place your order' }), 'https://shop.test/')).toMatch(/purchase/)
    expect(sensitiveReason('click', el({ label: 'Send' }), 'https://mail.test/')).toMatch(/sending/)
    expect(sensitiveReason('click', el({ label: 'Publish post' }), 'https://blog.test/')).toMatch(/sending or publishing/)
    expect(sensitiveReason('click', el({ label: 'Delete repository' }), 'https://git.test/')).toMatch(/deleting/)
    expect(sensitiveReason('click', el({ label: 'Change password' }), 'https://acct.test/')).toMatch(/security/)
  })
  it('flags submitting forms with passwords or payment details, and checkout pages', () => {
    expect(sensitiveReason('click', el({ label: 'Continue', isSubmit: true, formFields: [{ type: 'text', name: 'cardnumber', autocomplete: 'cc-number', label: '' }] }), 'https://x.test/')).toMatch(/payment details/)
    expect(sensitiveReason('submit', el({ label: 'Next', isSubmit: true, formAction: '/checkout/step2' }), 'https://x.test/')).toMatch(/checkout/)
    expect(sensitiveReason('type', el({ tag: 'input', type: 'text', autocomplete: 'cc-number' }), 'https://x.test/', '4111 1111 1111 1111')).toMatch(/payment/)
  })
  it('leaves ordinary navigation, reading and typing alone', () => {
    expect(sensitiveReason('click', el({ tag: 'a', label: 'Pricing', href: 'https://x.test/pricing' }), 'https://x.test/')).toBeNull()
    expect(sensitiveReason('click', el({ label: 'Show more' }), 'https://x.test/')).toBeNull()
    expect(sensitiveReason('type', el({ tag: 'input', type: 'search', name: 'q' }), 'https://x.test/', 'AI coding tools')).toBeNull()
    expect(sensitiveReason('submit', el({ tag: 'input', type: 'search', name: 'q', isSubmit: false }), 'https://x.test/')).toBeNull()
  })
})

describe('browser routing', () => {
  it('sends browser tools for browser requests and in command mode', () => {
    expect(routeGroups('JARVIS, open Safari', 'standby').has('browser')).toBe(true)
    expect(routeGroups('summarize my open tabs', 'standby').has('browser')).toBe(true)
    expect(routeGroups('fill in this form and show me before submitting', 'standby').has('browser')).toBe(true)
    expect(routeGroups('hello', 'command').has('browser')).toBe(true)
    expect(routeGroups("what's the weather?", 'standby').has('browser')).toBe(false)
  })
})
