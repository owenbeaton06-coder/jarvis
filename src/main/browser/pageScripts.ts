// Scripts that run inside the active web page. They only read the page, act on the element the
// user/JARVIS chose by ref, and report what actually happened (so success is verified, not assumed).

const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[contenteditable="true"],summary,[onclick]'

export const SNAPSHOT_JS = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0' }
  document.querySelectorAll('[data-jarvis-ref]').forEach((e) => e.removeAttribute('data-jarvis-ref'))
  const els = []
  let n = 0
  for (const el of document.querySelectorAll(${JSON.stringify(INTERACTIVE)})) {
    if (els.length >= 160) break
    if (!vis(el)) continue
    const ref = 'e' + (++n)
    el.setAttribute('data-jarvis-ref', ref)
    const r = el.getBoundingClientRect()
    const isPw = el.type === 'password'
    const lab = el.labels && el.labels[0] ? el.labels[0].innerText : ''
    const label = (el.getAttribute('aria-label') || lab || el.innerText || (!isPw && el.type !== 'hidden' && el.tagName === 'INPUT' && ['submit', 'button'].includes(el.type) ? el.value : '') || el.placeholder || el.title || el.alt || el.name || '').trim().replace(/\\s+/g, ' ').slice(0, 90)
    const item = { ref, tag: el.tagName.toLowerCase(), type: (el.type || el.getAttribute('role') || '').toString(), label, inView: r.top < innerHeight && r.bottom > 0, disabled: !!el.disabled }
    if (el.href) item.href = String(el.href).slice(0, 220)
    if (el.name) item.name = String(el.name).slice(0, 60)
    if (el.autocomplete) item.autocomplete = String(el.autocomplete)
    if (el.form) item.form = (el.form.getAttribute('aria-label') || el.form.id || el.form.getAttribute('action') || 'form').slice(0, 80)
    if (el.tagName === 'SELECT') item.options = [...el.options].slice(0, 25).map((o) => o.text.trim())
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !['submit', 'button', 'checkbox', 'radio'].includes(el.type)) item.value = isPw ? (el.value ? '(filled)' : '') : String(el.value || '').slice(0, 90)
    if (['checkbox', 'radio'].includes(el.type)) item.value = el.checked ? 'checked' : 'unchecked'
    els.push(item)
  }
  const headings = [...document.querySelectorAll('h1,h2,h3')].filter(vis).slice(0, 25).map((h) => h.innerText.trim().slice(0, 120))
  const text = document.body ? document.body.innerText.replace(/\\n{3,}/g, '\\n\\n').slice(0, 14000) : ''
  return JSON.stringify({ url: location.href, title: document.title, ready: document.readyState, scroll: { y: Math.round(scrollY), max: Math.max(0, document.documentElement.scrollHeight - innerHeight) }, text, elements: els, headings })
})()`

const find = (ref: string) => `document.querySelector('[data-jarvis-ref="' + ${JSON.stringify(ref)} + '"]')`

/** Details of one element and its form, for the safety checks before acting. */
export const inspectJs = (ref: string) => `(() => {
  const el = ${find(ref)}
  if (!el) return JSON.stringify({ missing: true })
  const form = el.form || el.closest('form')
  const fields = form ? [...form.elements].map((f) => ({ type: f.type || '', name: f.name || '', autocomplete: f.autocomplete || '', label: (f.labels && f.labels[0] ? f.labels[0].innerText : f.placeholder || '').slice(0, 60) })) : []
  return JSON.stringify({ tag: el.tagName.toLowerCase(), type: el.type || el.getAttribute('role') || '', label: (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').trim().slice(0, 120), href: el.href || null, autocomplete: el.autocomplete || '', name: el.name || '', isSubmit: el.type === 'submit' || (el.tagName === 'BUTTON' && (!el.type || el.type === 'submit') && !!form), formAction: form ? (form.getAttribute('action') || '') : null, formFields: fields.slice(0, 40), download: el.hasAttribute && el.hasAttribute('download') })
})()`

export const clickJs = (ref: string) => `(() => {
  const el = ${find(ref)}
  if (!el) return JSON.stringify({ ok: false, detail: 'That element is no longer on the page (it may have changed). Read the page again.' })
  if (el.disabled) return JSON.stringify({ ok: false, detail: 'That control is disabled.' })
  el.scrollIntoView({ block: 'center' })
  el.focus && el.focus()
  el.click()
  return JSON.stringify({ ok: true, detail: 'clicked', checked: el.checked })
})()`

export const typeJs = (ref: string, text: string, submit: boolean) => `(() => {
  const el = ${find(ref)}
  if (!el) return JSON.stringify({ ok: false, detail: 'That field is no longer on the page. Read the page again.' })
  if (el.type === 'password' || /password/.test(el.autocomplete || '')) return JSON.stringify({ ok: false, detail: 'JARVIS never types into password fields. Please enter passwords yourself.' })
  el.scrollIntoView({ block: 'center' })
  el.focus()
  const text = ${JSON.stringify(text)}
  if (el.isContentEditable) { el.textContent = text; el.dispatchEvent(new InputEvent('input', { bubbles: true })) }
  else {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
    setter.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const now = el.isContentEditable ? el.textContent : el.value
  if (${submit}) {
    if (el.form && el.form.requestSubmit) el.form.requestSubmit()
    else el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }))
  }
  return JSON.stringify({ ok: now === text, detail: now === text ? 'field now contains the text' + (${submit} ? '; submitted' : '') : 'the page changed the value to: ' + String(now).slice(0, 80) })
})()`

export const selectJs = (ref: string, option: string) => `(() => {
  const el = ${find(ref)}
  if (!el || el.tagName !== 'SELECT') return JSON.stringify({ ok: false, detail: 'That is not a dropdown on the current page.' })
  const want = ${JSON.stringify(option)}.toLowerCase()
  const opt = [...el.options].find((o) => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want) || [...el.options].find((o) => o.text.toLowerCase().includes(want))
  if (!opt) return JSON.stringify({ ok: false, detail: 'No option matches. Options: ' + [...el.options].map((o) => o.text.trim()).slice(0, 20).join(', ') })
  el.value = opt.value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  return JSON.stringify({ ok: el.value === opt.value, detail: 'selected “' + opt.text.trim() + '”' })
})()`

export const scrollJs = (direction: 'up' | 'down' | 'top' | 'bottom', ref?: string) => `(() => {
  ${ref ? `const el = ${find(ref)}; if (el) { el.scrollIntoView({ block: 'center' }); return JSON.stringify({ ok: true, detail: 'scrolled to the element', y: Math.round(scrollY) }) }` : ''}
  const before = scrollY
  const d = ${JSON.stringify(direction)}
  if (d === 'top') scrollTo(0, 0); else if (d === 'bottom') scrollTo(0, document.documentElement.scrollHeight); else scrollBy(0, (d === 'down' ? 1 : -1) * innerHeight * 0.85)
  const moved = Math.round(scrollY - before)
  return JSON.stringify({ ok: moved !== 0 || d === 'top' || d === 'bottom', detail: moved ? 'scrolled ' + Math.abs(moved) + 'px ' + (moved > 0 ? 'down' : 'up') : 'already at the ' + (d === 'up' || d === 'top' ? 'top' : 'bottom'), y: Math.round(scrollY), max: Math.max(0, document.documentElement.scrollHeight - innerHeight) })
})()`

export const NAV_JS = { back: 'history.back(); "ok"', forward: 'history.forward(); "ok"', reload: 'location.reload(); "ok"' } as const
export const STATE_JS = 'JSON.stringify({ url: location.href, title: document.title, ready: document.readyState })'
