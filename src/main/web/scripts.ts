// Scripts the operator runs inside pages (in an isolated world: the page's own scripts cannot call or
// alter them). They read the page, locate things, and draw JARVIS's visual layer — cursor, click
// ripples, highlights and a status banner — in a closed shadow root that never takes pointer events,
// so it is visible to the user without obstructing the page or intercepting clicks.

/** Installs the overlay once per document; returns the API object (window.__jv in the isolated world). */
const OVERLAY = `(() => {
  if (window.__jv && document.documentElement.contains(window.__jv.host)) return window.__jv
  const host = document.createElement('jarvis-overlay')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;'
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = \`<style>
    :host{all:initial}
    .cur{position:fixed;left:0;top:0;width:22px;height:22px;transform:translate(-100px,-100px);transition:transform .45s cubic-bezier(.2,.7,.2,1);filter:drop-shadow(0 0 6px rgba(0,229,255,.9))}
    .rip{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid #00e5ff;animation:r .6s ease-out forwards}
    @keyframes r{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}
    .hl{position:absolute;border:2px solid #00e5ff;background:rgba(0,229,255,.12);border-radius:3px;box-shadow:0 0 0 3px rgba(0,229,255,.18);transition:opacity .3s}
    .hl.find{border-color:#ffc400;background:rgba(255,196,0,.16);box-shadow:0 0 0 3px rgba(255,196,0,.2)}
    .lab{position:absolute;transform:translateY(-100%);margin-top:-3px;font:600 11px/1.4 -apple-system,system-ui,sans-serif;color:#021014;background:#00e5ff;padding:1px 6px;border-radius:3px;white-space:nowrap}
    .hl.find + .lab{background:#ffc400}
    .ban{position:fixed;right:10px;bottom:10px;max-width:46%;font:500 12px/1.35 -apple-system,system-ui,sans-serif;color:#cff8ff;background:rgba(2,12,18,.86);border:1px solid rgba(0,229,255,.5);padding:5px 9px;border-radius:4px;box-shadow:0 0 12px rgba(0,229,255,.25)}
    .ban.user{border-color:#ffc400;color:#fff3c4}
    .ban b{color:#00e5ff;letter-spacing:.12em;font-size:10px;margin-right:6px}
    .ban.user b{color:#ffc400}
    .typ{position:fixed;font:600 10px -apple-system,system-ui,sans-serif;color:#021014;background:#00e5ff;padding:1px 5px;border-radius:3px;animation:b 1s infinite}
    @keyframes b{50%{opacity:.45}}
    .scr{position:fixed;right:14px;width:6px;border-radius:3px;background:#00e5ff;opacity:.85;transition:opacity .5s}
  </style>
  <div class="layer" style="position:absolute;left:0;top:0;width:0;height:0"></div>
  <svg class="cur" viewBox="0 0 24 24"><path d="M3 2l7 19 2.6-7.6L20 11z" fill="#00e5ff" stroke="#021014" stroke-width="1.4" stroke-linejoin="round"/></svg>
  <div class="ban" style="display:none"></div>\`
  const layer = root.querySelector('.layer'), cur = root.querySelector('.cur'), ban = root.querySelector('.ban')
  document.documentElement.appendChild(host)
  // Highlights are positioned in document coordinates so they scroll with the page.
  const sync = () => { layer.style.transform = 'translate(' + (-scrollX) + 'px,' + (-scrollY) + 'px)' }
  addEventListener('scroll', sync, { passive: true, capture: true })
  const api = {
    host,
    cursor(x, y) { cur.style.transform = 'translate(' + (x - 3) + 'px,' + (y - 2) + 'px)'; return true },
    ripple(x, y) { const d = document.createElement('div'); d.className = 'rip'; d.style.left = x + 'px'; d.style.top = y + 'px'; root.appendChild(d); setTimeout(() => d.remove(), 700); return true },
    typing(x, y, on) { root.querySelectorAll('.typ').forEach((e) => e.remove()); if (on) { const d = document.createElement('div'); d.className = 'typ'; d.textContent = 'typing…'; d.style.left = x + 'px'; d.style.top = (y - 22) + 'px'; root.appendChild(d) } return true },
    scrolled(dir) { const d = document.createElement('div'); d.className = 'scr'; d.style.height = '60px'; d.style.top = dir > 0 ? (innerHeight - 90) + 'px' : '30px'; root.appendChild(d); setTimeout(() => { d.style.opacity = '0' }, 300); setTimeout(() => d.remove(), 900); return true },
    highlight(rects, label, kind, keepMs) {
      sync()
      const made = []
      rects.forEach((r, i) => {
        const d = document.createElement('div'); d.className = 'hl' + (kind === 'find' ? ' find' : '')
        d.style.left = (r.x + scrollX - 3) + 'px'; d.style.top = (r.y + scrollY - 3) + 'px'; d.style.width = (r.width + 6) + 'px'; d.style.height = (r.height + 6) + 'px'
        layer.appendChild(d); made.push(d)
        if (i === 0 && label) { const l = document.createElement('div'); l.className = 'lab'; l.textContent = label; l.style.left = (r.x + scrollX - 3) + 'px'; l.style.top = (r.y + scrollY - 3) + 'px'; layer.appendChild(l); made.push(l) }
      })
      if (keepMs) setTimeout(() => made.forEach((m) => m.remove()), keepMs)
      return made.length
    },
    clear(kind) { layer.querySelectorAll(kind === 'find' ? '.hl.find, .hl.find + .lab' : '.hl:not(.find), .hl:not(.find) + .lab').forEach((e) => e.remove()); return true },
    banner(text, mode) { if (!text) { ban.style.display = 'none'; return true } ban.style.display = ''; ban.className = 'ban' + (mode === 'user' ? ' user' : ''); ban.innerHTML = ''; const b = document.createElement('b'); b.textContent = mode === 'user' ? 'YOU HAVE CONTROL' : 'JARVIS'; ban.appendChild(b); ban.appendChild(document.createTextNode(text)); return true }
  }
  window.__jv = api
  return api
})()`

/** Run overlay calls (statements, e.g. "jv.clear(); jv.highlight(…)") in the page. */
export const overlayCall = (calls: string) => `(() => { const jv = ${OVERLAY}; ${calls}; return true })()`

const VIS = `const vis = (el) => { if (!el || !el.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05 }`
const LABEL = `const lab = (el) => (el.getAttribute('aria-label') || (el.labels && el.labels[0] ? el.labels[0].innerText : '') || el.innerText || (el.tagName === 'INPUT' && ['submit','button'].includes(el.type) ? el.value : '') || el.placeholder || el.title || el.alt || el.getAttribute('data-cy') || el.name || '').trim().replace(/\\s+/g, ' ').slice(0, 120)`

/** Locate an element by ref (from a snapshot) or by visible text/label, scroll it into view, and return its centre. */
export const locateJs = (o: { ref?: string; text?: string; role?: string }) => `(() => {
  ${VIS}
  ${LABEL}
  let el = null
  ${o.ref ? `el = document.querySelector('[data-jarvis-ref="' + ${JSON.stringify(o.ref)} + '"]')` : ''}
  ${
    o.text
      ? `if (!el) {
    const want = ${JSON.stringify((o.text ?? '').toLowerCase().trim())}
    const sel = ${JSON.stringify(o.role === 'field' ? 'input:not([type=hidden]),textarea,select,[contenteditable="true"],[role=textbox],[role=searchbox],[role=combobox]' : 'a[href],button,input[type=submit],input[type=button],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],summary,label,[onclick],[tabindex]:not([tabindex="-1"]),input,textarea,select,[class*="button"],[class*="btn"]')}
    let best = null, bestScore = 0
    for (const c of document.querySelectorAll(sel)) {
      if (!vis(c)) continue
      const l = lab(c).toLowerCase()
      if (!l) continue
      const score = l === want ? 100 : l.startsWith(want) ? 60 - Math.min(30, l.length - want.length) : l.includes(want) ? 40 - Math.min(30, l.length - want.length) : 0
      if (score > bestScore) { best = c; bestScore = score }
    }
    el = best
  }`
      : ''
  }
  if (!el) return { ok: false, detail: ${JSON.stringify(o.ref ? `Element ${o.ref} is no longer on the page (it may have changed). Look at the page again.` : `No visible element matching “${o.text}” was found on this page.`)} }
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { ok: false, detail: 'That control is disabled.' }
  if (!el.getAttribute('data-jarvis-ref')) el.setAttribute('data-jarvis-ref', 'x' + Math.floor(Math.random() * 1e6))
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  const r = el.getBoundingClientRect()
  const x = Math.round(r.left + Math.min(r.width / 2, Math.max(4, r.width - 4))), y = Math.round(r.top + r.height / 2)
  const top = document.elementFromPoint(x, y)
  const covered = top && top !== el && !el.contains(top) && !top.contains(el) ? (top.innerText || top.getAttribute('aria-label') || top.tagName).trim().slice(0, 60) : null
  return { ok: true, ref: el.getAttribute('data-jarvis-ref'), x, y, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, label: lab(el), tag: el.tagName.toLowerCase(), covered,
    field: ['INPUT','TEXTAREA','SELECT'].includes(el.tagName) || el.isContentEditable || ['textbox','searchbox','combobox'].includes(el.getAttribute('role')),
    password: el.type === 'password' || /password/.test(el.autocomplete || '') }
})()`

/** Select the contents of the focused/located field so typed text replaces it. */
export const selectFieldJs = (ref: string) => `(() => {
  const el = document.querySelector('[data-jarvis-ref="' + ${JSON.stringify(ref)} + '"]')
  if (!el) return false
  el.focus()
  if (typeof el.select === 'function') el.select()
  else if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r) }
  return document.activeElement === el
})()`

export const fieldValueJs = (ref: string) => `(() => { const el = document.querySelector('[data-jarvis-ref="' + ${JSON.stringify(ref)} + '"]'); return el ? String(el.value ?? el.innerText ?? '') : null })()`

export const STATE_JS = `({ url: location.href, title: document.title, ready: document.readyState, scrollY: Math.round(scrollY), scrollMax: Math.max(0, document.documentElement.scrollHeight - innerHeight), w: innerWidth, h: innerHeight })`

/** What kind of page this is: headings (with anchors), landmarks, forms, tables, media and links. */
export const UNDERSTAND_JS = `(() => {
  ${VIS}
  const headings = [...document.querySelectorAll('h1,h2,h3,h4')].filter(vis).slice(0, 60).map((h) => ({ level: +h.tagName[1], text: h.innerText.trim().replace(/\\s+/g, ' ').slice(0, 140), id: h.id || (h.querySelector('[id]') || {}).id || (h.closest('[id]') || {}).id || null }))
  const regions = []
  for (const [sel, role] of [['header,[role=banner]','banner'],['nav,[role=navigation]','navigation'],['main,[role=main]','main'],['aside,[role=complementary]','sidebar'],['footer,[role=contentinfo]','footer'],['[role=search],form[role=search],input[type=search]','search'],['[role=dialog],dialog[open]','dialog'],['[role=menu],[role=menubar]','menu']]) {
    for (const el of document.querySelectorAll(sel)) { if (!vis(el)) continue; regions.push({ role, label: (el.getAttribute('aria-label') || '').slice(0, 60) }); if (regions.filter((r) => r.role === role).length >= 3) break }
  }
  const refs = [...document.querySelectorAll('ol.references li, .reflist li, [role=doc-endnote], .footnotes li, cite')].length
  return { url: location.href, title: document.title, headings, regions, forms: document.forms.length, tables: [...document.querySelectorAll('table')].filter(vis).length, images: [...document.images].filter(vis).length, figures: document.querySelectorAll('figure').length, charts: document.querySelectorAll('canvas, svg[role=img], [class*=chart]').length, links: document.links.length, references: refs, iframes: document.querySelectorAll('iframe').length }
})()`

/** Human-verification walls (JARVIS never bypasses them: it stops and asks the user). */
export const CHALLENGE_JS = `(() => {
  const t = (document.title + ' ' + (document.body ? document.body.innerText.slice(0, 3000) : '')).toLowerCase()
  const frames = [...document.querySelectorAll('iframe')].map((f) => f.src || '').join(' ')
  const text = /verify (?:that )?you are (?:a )?human|are you a robot|i'?m not a robot|unusual traffic from your computer|complete the security check|checking your browser|just a moment\\.\\.\\.|press (?:&|and) hold|attention required|access denied|captcha|bots use duckduckgo|confirm this search was made by a human|select all (?:squares|images)/.test(t)
  const frame = /recaptcha|hcaptcha|challenges\\.cloudflare|turnstile|arkoselabs|funcaptcha/.test(frames)
  return text || frame ? (frame ? 'captcha' : /access denied|attention required/.test(t) ? 'blocked' : 'challenge') : null
})()`

/**
 * Find the part of the page that discusses a query: scores each section (heading + its text) and the
 * paragraphs inside it, scrolls to the best one, and returns its heading, passage and rectangles.
 */
export const findJs = (query: string) => `(() => {
  ${VIS}
  const STOP = new Set(['the','a','an','and','of','in','on','to','for','is','was','where','what','how','about','discusses','discussed','section','part','page','article','that','this','with','find'])
  const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '')
  const stem = (w) => w.replace(/(ings?|ed|es|s)$/, '')
  const q = norm(${JSON.stringify(query)}).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem)
  if (!q.length) return { ok: false, detail: 'Nothing to look for.' }
  // Words of the page's own title appear everywhere on it: they barely count, unless they are all the query has.
  const h1 = document.querySelector('h1')
  const titleWords = new Set(norm((h1 ? h1.innerText : '') + ' ' + document.title.split(/ [-–|] /)[0]).split(/[^a-z0-9]+/).map(stem))
  const distinctive = q.filter((w) => !titleWords.has(w))
  const wt = (w) => (distinctive.length && titleWords.has(w) ? 0.12 : 1)
  const score = (text, weight) => { const ws = norm(text).split(/[^a-z0-9]+/).map(stem); let s = 0; const seen = new Set(); for (const w of ws) if (q.includes(w)) { s += (seen.has(w) ? 0.15 : 1) * wt(w); seen.add(w) } return s * weight }
  const root = document.querySelector('main, [role=main], #content, #mw-content-text, article') || document.body
  const heads = [...root.querySelectorAll('h2,h3,h4')].filter(vis)
  const blocks = [...root.querySelectorAll('p, li, dd, blockquote, td, figcaption')].filter((b) => vis(b) && b.innerText.trim().length > 40)
  const headingOf = (el) => { let best = null; for (const h of heads) { if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = h; else break } return best }
  let best = null
  for (const b of blocks) {
    const h = headingOf(b)
    const s = score(b.innerText, 1) + (h ? score(h.innerText, 2.5) : 0)
    if (!best || s > best.s) best = { b, h, s }
  }
  for (const h of heads) {
    const s = score(h.innerText, 3)
    if (s > 0 && (!best || s >= best.s)) {
      let next = h.parentElement && h.parentElement.classList.contains('mw-heading') ? h.parentElement.nextElementSibling : h.nextElementSibling
      while (next && !(next.innerText || '').trim()) next = next.nextElementSibling
      const para = next && /^(P|UL|OL|DIV|SECTION|BLOCKQUOTE)$/.test(next.tagName) ? next : null
      best = { b: para, h, s: s + (para ? score(para.innerText, 1) : 0) }
    }
  }
  if (!best || best.s < (distinctive.length ? 0.9 : 1)) return { ok: false, detail: 'This page does not appear to discuss that.' }
  const anchor = best.h || best.b
  anchor.scrollIntoView({ block: 'start', behavior: 'instant' })
  scrollBy(0, -16)
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } }
  const path = []
  if (best.h) { const lv = +best.h.tagName[1]; for (const h of heads) { if (h === best.h) break; const l = +h.tagName[1]; if (l < lv) { path.length = Math.max(0, l - 1); path[l - 1] = h.innerText.trim() } } }
  return { ok: true, score: Math.round(best.s * 10) / 10, heading: best.h ? best.h.innerText.trim().replace(/\\s+/g, ' ') : null, headingId: best.h ? (best.h.id || (best.h.querySelector('[id]') || {}).id || null) : null, parents: path.filter(Boolean), passage: best.b ? best.b.innerText.trim().replace(/\\s+/g, ' ').slice(0, 1200) : '', headingRect: rect(best.h), passageRect: rect(best.b), url: location.href }
})()`

/** Readable content: the main article text (without navigation, references or edit links). */
export const ARTICLE_JS = `(() => {
  // Read the live page block by block (paragraphs, list items, headings, cells…), skipping navigation,
  // sidebars, ads and other chrome, so sentences from different blocks never run together.
  const NOISE = 'script,style,noscript,nav,aside,footer,header,form,button,svg,.mw-editsection,.reference,.navbox,.reflist,.references,.infobox,.sidebar,.toc,#toc,[role=navigation],[role=complementary],[aria-hidden=true],[class*=newsletter],[class*=related],[class*=share],[class*=comment],[class*=advert],[class*=promo],[class*=cookie],[class*=byline],[class*=breadcrumb]'
  const BLOCKS = 'p,li,h1,h2,h3,h4,h5,blockquote,pre,dd,dt,td,th,figcaption'
  const read = (root) => {
    const out = []
    for (const b of root.querySelectorAll(BLOCKS)) {
      if (b.closest(NOISE)) continue
      if (b.querySelector(BLOCKS)) continue // only the innermost blocks
      const t = (b.innerText || b.textContent || '').replace(/\\s+/g, ' ').trim()
      if (t.length > 1) out.push(t)
    }
    return out.join('\\n')
  }
  // The largest content container wins (some sites wrap only the headline in <article>).
  const candidates = [...document.querySelectorAll('article, main, [role=main], #mw-content-text, #content, .post, .entry-content, .article-body, [class*=article-body], [class*=post-content], [itemprop=articleBody]')]
  let best = '', bestLen = 0
  for (const c of candidates) { const t = read(c); if (t.length > bestLen) { best = t; bestLen = t.length } }
  if (bestLen < 600 && document.body) { const t = read(document.body); if (t.length > bestLen) best = t }
  const meta = (n) => (document.querySelector('meta[name="' + n + '"], meta[property="' + n + '"]') || {}).content || null
  return { url: location.href, title: document.title, text: best.slice(0, 60000), published: meta('article:published_time') || meta('date') || meta('dc.date') || (document.querySelector('time[datetime]') || {}).dateTime || null, author: meta('author') }
})()`

/** Bing results → [{title, url}] (its links go through a redirect that carries the destination, base64-encoded). */
export const BING_RESULTS_JS = `(() => [...document.querySelectorAll('li.b_algo h2 a')].slice(0, 20).map((a) => {
  let url = a.href
  try { const u = new URL(url); const enc = u.searchParams.get('u'); if (/bing\\.com$/.test(u.hostname) && enc && enc.startsWith('a1')) { let b = enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '='; url = atob(b) } } catch {}
  return { title: a.innerText.trim().replace(/\\s+/g, ' '), url }
}).filter((r) => /^https?:/.test(r.url) && !/(^|\\.)bing\\.com\\//.test(r.url.replace(/^https?:\\/\\//, ''))))()`

export const TABLES_JS = `(() => [...document.querySelectorAll('table')].filter((t) => t.rows.length > 1).slice(0, 8).map((t) => ({ caption: (t.caption ? t.caption.innerText : '').trim().slice(0, 120), rows: [...t.rows].slice(0, 40).map((r) => [...r.cells].slice(0, 12).map((c) => c.innerText.trim().replace(/\\s+/g, ' ').slice(0, 80))) })))()`

export const LINKS_JS = `(() => [...document.links].filter((a) => /^https?:/.test(a.href) && a.innerText.trim()).slice(0, 150).map((a) => ({ text: a.innerText.trim().replace(/\\s+/g, ' ').slice(0, 100), url: a.href })))()`

/** Search-engine results (DuckDuckGo's HTML page) → [{title, url}], unwrapping redirect links. */
export const DDG_RESULTS_JS = `(() => [...document.querySelectorAll('.result__a, a.result-link, [data-testid=result-title-a]')].slice(0, 25).map((a) => {
  let url = a.href
  try { const u = new URL(url); const real = u.searchParams.get('uddg'); if (real) url = decodeURIComponent(real) } catch {}
  return { title: a.innerText.trim().replace(/\\s+/g, ' '), url }
}).filter((r) => /^https?:/.test(r.url) && !/duckduckgo\\.com\\/y\\.js|ad_domain|ad_provider/.test(r.url)))()`

/** Chess.com board: piece classes, board rectangle and orientation, and whether a game-over notice shows. */
export const CHESSCOM_BOARD_JS = `(() => {
  const board = document.querySelector('wc-chess-board, chess-board, #board-single, .board')
  if (!board) return { ok: false }
  const r = board.getBoundingClientRect()
  const pieces = [...board.querySelectorAll('.piece')].map((p) => p.className && p.className.baseVal !== undefined ? p.className.baseVal : String(p.className))
  const over = document.querySelector('.game-over-modal-content, .game-over-header-component, [class*="game-over-modal"], .board-modal-container .header-title-component')
  const moves = [...document.querySelectorAll('.main-line-row .node, wc-simple-move-list .node, .move-list .node')].map((n) => n.innerText.trim()).filter(Boolean)
  return { ok: true, flipped: board.classList.contains('flipped'), rect: { x: r.left, y: r.top, width: r.width, height: r.height }, pieces, over: over ? over.innerText.trim().replace(/\\s+/g, ' ').slice(0, 200) : null, moves, promotion: !!document.querySelector('.promotion-window, .promotion-piece') }
})()`

export const chessComPromotionJs = (color: 'w' | 'b', piece: string) => `(() => { const el = document.querySelector('.promotion-piece.${color}${piece}, .promotion-window .${color}${piece}'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`
