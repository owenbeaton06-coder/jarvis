// Draws the web app's icons and iPhone launch screens from the JARVIS mark (same as build/icon.png).
// Run after changing the mark: node scripts/build-web-icons.mjs
import { chromium } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
const out = 'src/web/public/icons'
const arcs = Array.from({ length: 8 }, (_, i) => {
  const a = (d) => [(50 + 32 * Math.cos(((i * 45 + d) * Math.PI) / 180)).toFixed(3), (50 + 32 * Math.sin(((i * 45 + d) * Math.PI) / 180)).toFixed(3)]
  return `M${a(6.9)} A32 32 0 0 1 ${a(38.1)}`
}).join(' ')
const mark = (c, glow = true) => `${glow ? `<defs><radialGradient id="g"><stop offset="0" stop-color="${c}" stop-opacity=".95"/><stop offset=".45" stop-color="${c}" stop-opacity=".28"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs><circle cx="50" cy="50" r="30" fill="url(#g)"/>` : ''}<path d="${arcs}" stroke="${c}" stroke-width="3.5" stroke-linecap="round" fill="none"/><circle cx="50" cy="50" r="19.8" fill="none" stroke="${c}" stroke-width="2"/><path d="M50 34 L63.9 58 L36.1 58 Z" fill="none" stroke="${c}" stroke-width="2"/>`
const svg = (w, h, size, body, bg = '#04070c') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${bg ? `<rect width="100%" height="100%" fill="${bg}"/>` : ''}<svg x="${(w - size) / 2}" y="${(h - size) / 2}" width="${size}" height="${size}" viewBox="0 0 100 100">${body}</svg></svg>`
const C = '#76e3ff'
// CSS points × scale of each iPhone screen.
const PHONES = [[440, 956, 3], [430, 932, 3], [428, 926, 3], [420, 912, 3], [414, 896, 3], [414, 896, 2], [402, 874, 3], [393, 852, 3], [390, 844, 3], [375, 812, 3], [375, 667, 2]]
const b = await chromium.launch()
const shot = async (name, w, h, s, transparent) => {
  const p = await b.newPage({ viewport: { width: w, height: h } })
  await p.setContent(`<style>*{margin:0}svg{display:block}</style>${s}`)
  await p.screenshot({ path: `${out}/${name}.png`, omitBackground: !!transparent })
  await p.close()
}
await shot('apple-touch-icon', 180, 180, svg(180, 180, 205, mark(C)))
await shot('jarvis-touch-180', 180, 180, svg(180, 180, 205, mark(C))) // the name the page links: new, so iPhones that cached a plain letter fetch it again
await shot('icon-192', 192, 192, svg(192, 192, 218, mark(C)))
await shot('icon-512', 512, 512, svg(512, 512, 580, mark(C)))
await shot('maskable-512', 512, 512, svg(512, 512, 470, mark(C)))
await shot('badge-96', 96, 96, svg(96, 96, 120, mark('#ffffff', false), null), true)
await Promise.all(PHONES.map(([w, h, s]) => shot(`launch-${w}x${h}@${s}`, w * s, h * s, svg(w * s, h * s, 190 * s, mark(C), '#03070b'))))
writeFileSync('src/web/public/favicon.svg', svg(64, 64, 74, mark(C)))
await b.close()
const links = PHONES.map(([w, h, s]) => `    <link rel="apple-touch-startup-image" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${s}) and (orientation: portrait)" href="/icons/launch-${w}x${h}@${s}.png" />`).join('\n')
const html = readFileSync('src/web/index.html', 'utf8')
writeFileSync('src/web/index.html', html.replace(/<!-- launch -->[\s\S]*<!-- \/launch -->/, `<!-- launch -->\n${links}\n    <!-- /launch -->`))
