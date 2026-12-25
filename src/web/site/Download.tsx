// The JARVIS download and installation centre: detects the visitor's device, recommends the right way
// to get JARVIS there, and offers every other platform. Only real, built releases are ever linked (from
// the server's manifest); platforms without a desktop installer get the installable web app instead —
// with an honest note, never a placeholder link.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Apple, Check, Laptop, Download as DownloadIcon, Globe, Minus, MonitorSmartphone, Plus, Share, ShieldAlert, ShieldCheck, Smartphone, SquarePlus, X } from 'lucide-react'
import { usePwa } from '../app/pwa'
import { Link, Section } from './ui'
import { detectPlatform, type Platform } from './platform'

interface Release {
  version: string
  date: string
  platform: string
  arch: string
  file: string
  size: number
  sha256: string
  minOs: string
  signed: boolean
  notarized: boolean
  notes: string[]
}

const TABS: { id: Platform; label: string; icon: ReactNode }[] = [
  { id: 'mac', label: 'macOS', icon: <Apple size={16} /> },
  { id: 'windows', label: 'Windows', icon: <MonitorSmartphone size={16} /> },
  { id: 'ios', label: 'iPhone & iPad', icon: <Smartphone size={16} /> },
  { id: 'android', label: 'Android', icon: <Smartphone size={16} /> },
  { id: 'web', label: 'Web', icon: <Globe size={16} /> }
]

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(0)} MB`)
const day = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' })

// What works where — the desktop-only features are separated honestly.
const MATRIX: { feature: string; mac: boolean; web: boolean | 'partial'; note?: string }[] = [
  { feature: 'Chat, research with sources, briefings', mac: true, web: true },
  { feature: 'Memory, projects, tasks, notes, contacts (synced)', mac: true, web: true },
  { feature: 'Voice conversation', mac: true, web: 'partial', note: 'In the browser you tap to talk; on the Mac it can also listen for “Hey JARVIS”.' },
  { feature: 'Camera (JARVIS Vision)', mac: true, web: false, note: 'Mac only.' },
  { feature: 'Notifications', mac: true, web: 'partial', note: 'iPhone and iPad need iOS 16.4+ and JARVIS added to the Home Screen.' },
  { feature: 'Control apps and files on your computer', mac: true, web: false, note: 'Mac only.' },
  { feature: 'Apple Calendar, Reminders, Messages, calls and Gmail', mac: true, web: false, note: 'Mac only (macOS frameworks and your Mac’s connections).' },
  { feature: 'TickR, Hockey, COSMOS, Sonic and Video workspaces', mac: true, web: false, note: 'Mac only.' },
  { feature: 'On-device speech recognition and wake word', mac: true, web: false },
  { feature: 'Works offline', mac: true, web: 'partial', note: 'The web app opens offline and shows what it last loaded; answers need a connection.' }
]

export function Download() {
  const [data, setData] = useState<{ latest: Release | null; releases: Release[] } | null>(null)
  const [error, setError] = useState(false)
  const detected = useMemo(() => detectPlatform(navigator.userAgent, navigator.platform, navigator.maxTouchPoints ?? 0), [])
  const [intel, setIntel] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Platform>(detected.platform)
  useEffect(() => void fetch('/api/releases').then((r) => r.json()).then(setData, () => setError(true)), [])
  useEffect(() => {
    // Chromium can tell us the CPU architecture; Safari can't, so the page then lists the requirement instead.
    const uad = (navigator as { userAgentData?: { getHighEntropyValues: (h: string[]) => Promise<{ architecture?: string }> } }).userAgentData
    if (detected.platform === 'mac' && uad) void uad.getHighEntropyValues(['architecture']).then((v) => setIntel(v.architecture ? v.architecture === 'x86' : null), () => undefined)
  }, [detected.platform])
  const mac = data?.releases.find((r) => r.platform === 'macos' && r.arch === 'arm64') ?? data?.latest ?? null
  const win = data?.releases.find((r) => r.platform === 'windows') ?? null
  const macHistory = (data?.releases ?? []).filter((r) => r.platform === 'macos')

  return (
    <>
      <section className="site-wrap grid items-center gap-10 pt-10 pb-6 md:grid-cols-[1.3fr_1fr] md:pt-20">
        <div>
          <div className="site-h2 mb-4">Download centre</div>
          <h1 className="mb-5 font-ui text-[34px] leading-tight font-semibold text-ink md:text-[48px]">One JARVIS. Every device.</h1>
          <p className="site-lede mb-6 max-w-xl">One account across your Mac, iPhone, iPad, Android and any browser: your memory, conversations, projects and settings follow you.</p>
          <p className="text-[15px] text-muted" data-testid="detected">
            You’re on <b className="text-ink">{detected.label}</b>. {detected.platform === 'mac' ? 'The Mac app is recommended.' : detected.platform === 'windows' ? 'Install JARVIS from your browser.' : detected.platform === 'web' ? 'Use JARVIS right in your browser.' : 'Add JARVIS to your Home Screen.'}
          </p>
        </div>
        {/* The animated core: on phones it would push the install steps off the first screen. */}
        <div className="hidden justify-center md:flex">
          <div className="core" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      </section>

      <section className="site-wrap pb-5">
        <div role="tablist" aria-label="Platform" className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`site-btn !py-2 ${tab === t.id ? 'primary' : ''}`} data-testid={`tab-${t.id}`}>
              {t.icon} {t.label}
              {t.id === detected.platform && <span className="ml-1 rounded-full bg-[rgba(var(--accent-rgb),0.2)] px-2 text-[11px]">This device</span>}
            </button>
          ))}
        </div>
      </section>

      <section className="site-wrap pb-10" role="tabpanel" data-testid={`panel-${tab}`}>
        {error && <p className="text-muted">The download list is unavailable right now. Please try again shortly.</p>}
        {tab === 'mac' && <MacPanel r={mac} loaded={!!data} intel={intel} />}
        {tab === 'windows' && <WindowsPanel r={win} />}
        {tab === 'ios' && <IosPanel />}
        {tab === 'android' && <AndroidPanel />}
        {tab === 'web' && <WebPanel />}
      </section>

      <Section kicker="What works where" title="The Mac app does the most. Everything else stays in sync.">
        <div className="site-card overflow-x-auto">
          <table className="site-table w-full text-[14.5px]" data-testid="matrix">
            <thead>
              <tr className="text-left text-[12px] text-faint uppercase">
                <th className="p-3 font-normal">Feature</th>
                <th className="p-3 font-normal">Mac app</th>
                <th className="p-3 font-normal">iPhone, iPad, Android, Windows & web</th>
              </tr>
            </thead>
            <tbody>
              {MATRIX.map((m) => (
                <tr key={m.feature} className="border-t border-white/5">
                  <td className="p-3 text-ink/90">
                    {m.feature}
                    {m.note && <div className="text-[12.5px] text-faint">{m.note}</div>}
                  </td>
                  <td className="p-3">{m.mac ? <Check size={16} className="text-accent" aria-label="Yes" /> : <X size={16} className="text-faint" aria-label="No" />}</td>
                  <td className="p-3">{m.web === true ? <Check size={16} className="text-accent" aria-label="Yes" /> : m.web === 'partial' ? <Minus size={16} className="text-amber" aria-label="Partly" /> : <X size={16} className="text-faint" aria-label="No" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {mac && (
        <section className="site-wrap grid gap-6 pb-12 md:grid-cols-2">
          <div className="site-card site-prose p-7">
            <h3 style={{ marginTop: 0 }}>What’s new in {mac.version}</h3>
            <ul>
              {mac.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
          <div className="site-card site-prose p-7">
            <h3 style={{ marginTop: 0 }}>Updates</h3>
            <p>The Mac app checks this page twice a day and tells you when a new version is out (Settings → About shows it too). To update, download it and replace the app in Applications; your data, keys and settings are kept.</p>
            {macHistory.length > 1 && (
              <>
                <h3>Previous versions</h3>
                <table className="site-table w-full text-[14px]">
                  <tbody>
                    {macHistory.slice(1).map((x) => (
                      <tr key={`${x.version}-${x.arch}`}>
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
              </>
            )}
          </div>
        </section>
      )}
    </>
  )
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="space-y-3">
      {items.map((s, i) => (
        <li key={i} className="flex gap-3 text-[15px] text-ink/85">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb),0.5)] text-[12px] text-accent">{i + 1}</span>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  )
}

function MacPanel({ r, loaded, intel }: { r: Release | null; loaded: boolean; intel: boolean | null }) {
  if (!loaded) return <p className="text-muted">Loading the latest release…</p>
  if (!r)
    return (
      <div className="site-card p-7">
        <p className="site-lede mb-4">The first public Mac build is being prepared and will appear here with its checksum and release notes.</p>
        <p className="text-muted">
          Until then, <a href="/app">use JARVIS in your browser</a> — your account and everything in it carries over to the Mac app.
        </p>
      </div>
    )
  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="site-card p-7">
        <div className="mb-4 flex items-center gap-3">
          <Apple className="text-accent" />
          <div>
            <div className="text-[20px] font-semibold text-ink">JARVIS {r.version} for Mac</div>
            <div className="text-[14px] text-muted">
              Released {day(r.date)} · {mb(r.size)} · Apple silicon
            </div>
          </div>
        </div>
        {intel && <p className="mb-4 rounded-sm border border-amber/40 p-3 text-[14px] text-amber">This looks like an Intel Mac. The Mac app needs Apple silicon (M1 or later); on this Mac, use JARVIS in your browser instead.</p>}
        <a className="site-btn primary mb-5" href={`/downloads/${r.file}`} data-testid="download-mac">
          <DownloadIcon size={15} /> Download for macOS
        </a>
        <div className="mb-5 flex items-start gap-2 text-[14px]">
          {r.notarized ? <ShieldCheck size={18} className="shrink-0 text-accent" /> : <ShieldAlert size={18} className="shrink-0 text-amber" />}
          <span className={r.notarized ? 'text-muted' : 'text-amber/90'}>{r.notarized ? 'Signed with a Developer ID and notarized by Apple.' : 'This build is not yet notarized by Apple, so macOS will warn before the first launch. Step 3 below shows how to open it.'}</span>
        </div>
        <Steps
          items={[
            <>
              Open <code>{r.file}</code> and drag <b>JARVIS</b> into <b>Applications</b>.
            </>,
            <>Open JARVIS from Applications.</>,
            ...(r.notarized ? [] : [<>The first time only: if macOS says it can’t check JARVIS, open <b>System Settings → Privacy & Security</b>, scroll down and click <b>Open Anyway</b>, then <b>Open</b>.</>]),
            <>Sign in with your JARVIS account (or create one) to sync with your other devices.</>
          ]}
        />
        <div className="mt-5 text-[12.5px] break-all text-faint">
          SHA-256 <span className="data">{r.sha256}</span> — check with <code>shasum -a 256 {r.file}</code>
        </div>
      </div>
      <div className="site-card p-7">
        <h3 className="site-h2 mb-4 !text-[13px]">Requirements</h3>
        <ul className="space-y-2 text-[15px] text-ink/85">
          <li>macOS {r.minOs.replace(/\.0$/, '')} (Sonoma) or later</li>
          <li>A Mac with Apple silicon (M1 or later)</li>
          <li>About {mb(r.size * 1.3)} of disk space (voice models included)</li>
          <li>An internet connection for AI, research and sync</li>
          <li>Microphone, camera, Calendar and Reminders access are optional and asked for only when you use them</li>
        </ul>
        <p className="mt-4 text-[13px] text-faint">Intel Macs aren’t supported by the app: its on-device voice and memory engine is only built for Apple silicon. JARVIS works in any browser on an Intel Mac.</p>
      </div>
    </div>
  )
}

function InstallButton({ label }: { label: string }) {
  const pwa = usePwa()
  if (pwa.installed) return <p className="mb-4 text-[15px] text-accent">JARVIS is installed on this device.</p>
  if (!pwa.install) return null
  return (
    <button className="site-btn primary mb-5" onClick={() => void pwa.install!.prompt()} data-testid="install-pwa">
      <SquarePlus size={15} /> {label}
    </button>
  )
}

function WindowsPanel({ r }: { r: Release | null }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="site-card p-7">
        <div className="mb-4 flex items-center gap-3">
          <Laptop className="text-accent" />
          <div className="text-[20px] font-semibold text-ink">Install JARVIS on Windows 10 or 11</div>
        </div>
        <InstallButton label="Install JARVIS" />
        <Steps
          items={[
            <>
              Open <a href="/app">JARVIS</a> in <b>Microsoft Edge</b> or <b>Google Chrome</b> and sign in.
            </>,
            <>
              Click the <b>Install</b> icon at the right of the address bar (or menu → <b>Apps → Install JARVIS</b>).
            </>,
            <>JARVIS gets its own window, Start menu entry and taskbar icon, and keeps itself up to date.</>
          ]}
        />
      </div>
      <div className="site-card p-7">
        <h3 className="site-h2 mb-4 !text-[13px]">A native Windows app</h3>
        {r ? (
          <a className="site-btn" href={`/downloads/${r.file}`}>
            <DownloadIcon size={15} /> Download JARVIS {r.version} for Windows
          </a>
        ) : (
          <p className="text-[15px] text-muted" data-testid="windows-status">
            Not available yet. JARVIS’s desktop features (computer control, calendar and reminders, on-device voice) are built on macOS, so a Windows installer would ship without them. The installed web app above has everything else, synced with your account.
          </p>
        )}
      </div>
    </div>
  )
}

function IosPanel() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="site-card p-7">
        <div className="mb-4 flex items-center gap-3">
          <Smartphone className="text-accent" />
          <div className="text-[20px] font-semibold text-ink">Add JARVIS to your iPhone or iPad</div>
        </div>
        <Steps
          items={[
            <>
              Open <b>{location.host}</b> in <b>Safari</b> and sign in.
            </>,
            <>
              Tap <b>Share</b> <Share size={14} className="inline" /> (the square with an arrow).
            </>,
            <>
              Scroll down and tap <b>Add to Home Screen</b> <Plus size={14} className="inline" />, then <b>Add</b>.
            </>,
            <>Open JARVIS from your Home Screen: full screen, with notifications if you allow them (iOS 16.4 or later).</>
          ]}
        />
      </div>
      <div className="site-card p-7">
        <h3 className="site-h2 mb-4 !text-[13px]">On iPhone and iPad</h3>
        <ul className="space-y-2 text-[15px] text-ink/85">
          <li>Chat, voice (tap to talk), memory, projects, tasks, notes and contacts — the same account as your Mac.</li>
          <li>The microphone is asked for only when you talk to JARVIS.</li>
          <li>Mac-only features (computer control, camera, Calendar, Reminders, Messages and the big workspaces) stay on the Mac.</li>
        </ul>
        <p className="mt-4 text-[13px] text-faint">A native App Store app is not available; the Home Screen app is the supported way on iPhone and iPad.</p>
      </div>
    </div>
  )
}

function AndroidPanel() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="site-card p-7">
        <div className="mb-4 flex items-center gap-3">
          <Smartphone className="text-accent" />
          <div className="text-[20px] font-semibold text-ink">Install JARVIS on Android</div>
        </div>
        <InstallButton label="Install JARVIS" />
        <Steps
          items={[
            <>
              Open <b>{location.host}</b> in <b>Chrome</b> and sign in.
            </>,
            <>
              Tap <b>⋮</b> → <b>Install app</b> (or <b>Add to Home screen</b>).
            </>,
            <>Open JARVIS from your home screen or app drawer.</>
          ]}
        />
      </div>
      <div className="site-card p-7">
        <h3 className="site-h2 mb-4 !text-[13px]">On Android</h3>
        <ul className="space-y-2 text-[15px] text-ink/85">
          <li>Full screen, notifications, and the microphone when you allow them.</li>
          <li>Same account and data as every other device.</li>
        </ul>
        <p className="mt-4 text-[13px] text-faint">A Play Store app is not available; the installed web app is the supported way on Android.</p>
      </div>
    </div>
  )
}

function WebPanel() {
  return (
    <div className="site-card p-7">
      <div className="mb-4 flex items-center gap-3">
        <Globe className="text-accent" />
        <div className="text-[20px] font-semibold text-ink">Use JARVIS in any browser — nothing to download</div>
      </div>
      <div className="flex flex-wrap gap-3">
        <a className="site-btn primary" href="/app" data-testid="open-web">
          Open JARVIS
        </a>
        <Link to="/signup" className="site-btn">
          Create a free account
        </Link>
      </div>
      <p className="mt-4 text-[14px] text-muted">Works in current Safari, Chrome, Edge and Firefox on any computer, Chromebook or tablet.</p>
    </div>
  )
}
