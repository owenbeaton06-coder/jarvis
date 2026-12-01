// Serves the browser automation test page on 127.0.0.1 (tests only). Prints the URL.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const dir = import.meta.dirname
const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0]
  if (path === '/report.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': `attachment; filename="jarvis-test-report-${Date.now()}.txt"` })
    return res.end('JARVIS browser test download.\n')
  }
  const file = path === '/' ? 'index.html' : path.slice(1)
  try {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(readFileSync(join(dir, file.replace(/[^\w.-]/g, ''))))
  } catch {
    res.writeHead(404).end('not found')
  }
})
server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/index.html`))
