// Export a research report as a PDF: a clean, printable document (light theme, sources listed).
// Mac: printed to PDF by the main process and saved where you choose. Web: the browser's print
// dialog, where "Save as PDF" is a destination.
import type { Report } from '@shared/types'
import { call } from './rpc'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function reportHtml(r: Report, bodyHtml: string): string {
  const sources = r.citations.map((c, i) => `<li><b>[${i + 1}]</b> ${esc(c.title)}<br><span class="url">${esc(c.url)}</span></li>`).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
  @page { margin: 18mm 16mm; }
  body { font: 11pt/1.5 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #111; }
  header { border-bottom: 2px solid #0b7d95; margin-bottom: 14px; padding-bottom: 8px; }
  .brand { font: 600 8pt/1 Menlo, monospace; letter-spacing: .3em; color: #0b7d95; }
  h1 { font-size: 18pt; margin: 6px 0 2px; } .meta { color: #555; font-size: 9pt; }
  h2 { font-size: 13pt; margin: 18px 0 6px; color: #0b5566; } h3 { font-size: 11.5pt; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 9.5pt; }
  th, td { border: 1px solid #ccc; padding: 4px 6px; text-align: left; vertical-align: top; } th { background: #eef6f8; }
  a { color: #0b5566; text-decoration: none; } code { font-size: 9.5pt; }
  .sources li { margin-bottom: 4px; font-size: 9pt; } .url { color: #555; word-break: break-all; }
  </style></head><body>
  <header><div class="brand">J.A.R.V.I.S. · RESEARCH</div><h1>${esc(r.title)}</h1>
  <div class="meta">${esc(r.kind)} report · ${new Date(r.updatedAt).toLocaleString()} · ${r.citations.length} source${r.citations.length === 1 ? '' : 's'}</div></header>
  <main>${bodyHtml}</main>
  ${sources ? `<h2>Sources</h2><ol class="sources" style="list-style:none;padding:0">${sources}</ol>` : ''}
  </body></html>`
}

export async function exportReportPdf(r: Report, bodyEl: HTMLElement | null): Promise<string | null> {
  const html = reportHtml(r, bodyEl?.innerHTML ?? `<pre>${esc(r.body)}</pre>`)
  const name = `${r.title.replace(/[^\w\s.-]+/g, '').trim().slice(0, 80) || 'JARVIS report'}.pdf`
  if (window.jarvis.platform === 'web') {
    const w = window.open('', '_blank', 'noopener=no,width=900,height=1000')
    if (!w) throw new Error('Allow pop-ups for this site to export the PDF.')
    w.document.write(html)
    w.document.close()
    w.focus()
    setTimeout(() => w.print(), 250)
    return null
  }
  return call('app.exportPdf', html, name)
}
