import { useEffect, useState } from 'react'
import { Apple, Download as DownloadIcon, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Section } from './ui'

interface Release {
  version: string
  date: string
  arch: string
  file: string
  size: number
  sha256: string
  minOs: string
  signed: boolean
  notarized: boolean
  notes: string[]
}

const mb = (n: number) => `${(n / 1e6).toFixed(0)} MB`

export function Download() {
  const [data, setData] = useState<{ latest: Release | null; releases: Release[] } | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => void fetch('/api/releases').then((r) => r.json()).then(setData, () => setError(true)), [])
  const r = data?.latest
  return (
    <>
      <Section kicker="Download centre" title="JARVIS for Mac.">
        {error && <p className="text-muted">The download list is unavailable right now. Please try again shortly.</p>}
        {data && !r && <p className="site-lede">The first public build is being prepared. Create an account and you can use JARVIS in your browser today.</p>}
        {r && (
          <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
            <div className="site-card p-7">
              <div className="mb-4 flex items-center gap-3">
                <Apple className="text-accent" />
                <div>
                  <div className="text-[20px] font-semibold text-ink">JARVIS {r.version}</div>
                  <div className="text-[14px] text-muted">
                    Released {new Date(r.date + 'T12:00:00').toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' })} · {mb(r.size)} · Apple silicon
                  </div>
                </div>
              </div>
              <a className="site-btn primary mb-5" href={`/downloads/${r.file}`}>
                <DownloadIcon size={15} /> Download for macOS
              </a>
              <div className="mb-4 flex items-start gap-2 text-[14px]">
                {r.notarized ? <ShieldCheck size={18} className="shrink-0 text-accent" /> : <ShieldAlert size={18} className="shrink-0 text-amber" />}
                <span className={r.notarized ? 'text-muted' : 'text-amber/90'}>
                  {r.notarized ? 'Signed with a Developer ID and notarized by Apple.' : 'This build is not yet notarized by Apple, so macOS will warn before the first launch. The steps below show how to open it; a notarized build is coming.'}
                </span>
              </div>
              <div className="text-[12.5px] break-all text-faint">
                SHA-256 <span className="data">{r.sha256}</span>
              </div>
            </div>
            <div className="site-card p-7">
              <h3 className="site-h2 mb-4 !text-[13px]">System requirements</h3>
              <ul className="space-y-2 text-[15px] text-ink/85">
                <li>macOS {r.minOs.replace(/\.0$/, '')} (Sonoma) or later</li>
                <li>A Mac with Apple silicon (M1 or later)</li>
                <li>About 1 GB of disk space, including voice models</li>
                <li>An internet connection for AI, research and sync</li>
                <li>Microphone, Calendar and Reminders access are optional and asked for only when you use them</li>
              </ul>
            </div>
          </div>
        )}
      </Section>
      {r && (
        <section className="site-wrap grid gap-6 pb-6 md:grid-cols-2">
          <div className="site-card site-prose p-7">
            <h3 style={{ marginTop: 0 }}>Install</h3>
            <ul>
              <li>Open the downloaded <code>{r.file}</code> and drag JARVIS into Applications.</li>
              {!r.notarized && <li>The first time, open Applications, Control-click JARVIS and choose <b>Open</b>, then <b>Open</b> again. (Or System Settings → Privacy & Security → “Open Anyway”.) This is needed only once, until builds are notarized.</li>}
              <li>Sign in with your JARVIS account in Settings → Account to sync with the web, or use it on its own with your own AI keys.</li>
              <li>Optional: run <code>shasum -a 256 {r.file}</code> in Terminal and compare it with the checksum above.</li>
            </ul>
            <h3>Updates</h3>
            <p>New versions are published here with release notes. To update, download the new version and replace the app in Applications; your data, keys and settings are kept. Automatic updates will arrive with notarized builds.</p>
          </div>
          <div className="site-card site-prose p-7">
            <h3 style={{ marginTop: 0 }}>What’s new in {r.version}</h3>
            <ul>
              {r.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {data && data.releases.length > 1 && (
        <section className="site-wrap pb-6">
          <h2 className="site-h2 mb-4">Previous versions</h2>
          <div className="site-card overflow-x-auto">
            <table className="site-table w-full text-[14px]">
              <tbody>
                {data.releases.slice(1).map((x) => (
                  <tr key={x.version}>
                    <td className="text-ink">{x.version}</td>
                    <td className="text-muted">{x.date}</td>
                    <td className="text-muted">{mb(x.size)}</td>
                    <td>
                      <a className="text-accent" href={`/downloads/${x.file}`}>
                        Download
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}
