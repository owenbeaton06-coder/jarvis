// Documentation and support. Plain, accurate instructions for what exists today.
import type { ReactNode } from 'react'
import { Link } from './ui'

const PAGES: { slug: string; title: string; body: ReactNode }[] = [
  {
    slug: '',
    title: 'Getting started',
    body: (
      <>
        <p>JARVIS is one assistant you use from the Mac app and from a web browser. Both connect to your JARVIS account, so memories, conversations, tasks, notes, projects, research, notifications and preferences are the same everywhere.</p>
        <h3>1. Create an account</h3>
        <p>Choose <b>Get started</b>, enter your name, email and a password of at least 10 characters, then confirm your email with the link we send.</p>
        <h3>2. Talk to JARVIS</h3>
        <p>Open JARVIS in your browser and type in Comms. On the Free plan JARVIS uses its own AI with a daily allowance; add your own AI key in Settings → AI Providers for unmetered use.</p>
        <h3>3. Add the Mac app (optional)</h3>
        <p>Download JARVIS for Mac, then sign in from Settings → Account. On Plus and above the Mac and the web sync. The Mac adds voice with “Hey JARVIS”, your calendars and reminders, Gmail, files and control of your Mac.</p>
      </>
    )
  },
  {
    slug: 'install',
    title: 'Install on every device',
    body: (
      <>
        <p>The <Link to="/download">download centre</Link> detects your device and shows the right steps. One JARVIS account works on all of them.</p>
        <h3>Mac (Apple silicon, macOS 14 or later)</h3>
        <ul>
          <li>Download the DMG, open it and drag JARVIS into Applications.</li>
          <li>Until builds are notarized by Apple, macOS warns the first time: open System Settings → Privacy & Security and choose <b>Open Anyway</b>.</li>
          <li>Each release lists its SHA-256 checksum; check it with <code>shasum -a 256</code> followed by the file name.</li>
          <li>Intel Macs can’t run the app (its on-device voice and memory engine is built for Apple silicon); use JARVIS in the browser there.</li>
        </ul>
        <h3>iPhone and iPad</h3>
        <ul>
          <li>Open this site in Safari, sign in, tap Share → <b>Add to Home Screen</b>.</li>
          <li>Notifications need iOS 16.4 or later and JARVIS opened from the Home Screen.</li>
        </ul>
        <h3>Android</h3>
        <ul>
          <li>Open this site in Chrome, sign in, then ⋮ → <b>Install app</b>.</li>
        </ul>
        <h3>Windows and Chromebook</h3>
        <ul>
          <li>Open JARVIS in Edge or Chrome and choose <b>Install</b> in the address bar. A native Windows app is not available.</li>
        </ul>
        <h3>Updates</h3>
        <p>The web and installed apps update themselves. The Mac app checks for new versions twice a day and shows them in Settings → About; download the new version and replace the app — your data, keys and settings are kept.</p>
        <h3>What stays on the Mac</h3>
        <p>Computer control, the camera, Apple Calendar and Reminders, Messages and calls, Gmail and the large workspaces (TickR, Hockey, COSMOS, Sonic, Video) run only in the Mac app. Memory, conversations, projects, tasks, notes, contacts and settings sync everywhere.</p>
      </>
    )
  },
  {
    slug: 'mac',
    title: 'The Mac app',
    body: (
      <>
        <p>Install from the <Link to="/download">download centre</Link>. JARVIS needs macOS 14 or later on Apple silicon.</p>
        <h3>Permissions</h3>
        <ul>
          <li><b>Microphone</b> — only when you turn voice on. The wake word is detected on the Mac; the indicator in the top bar shows when the microphone is live.</li>
          <li><b>Calendars and Reminders</b> — asked the first time you use them (Agenda panel → Grant access).</li>
          <li><b>Automation</b> — asked the first time JARVIS opens or controls another app.</li>
        </ul>
        <h3>Approvals</h3>
        <p>Anything that changes your Mac, sends a message or touches files shows an approval card with exactly what will happen. Settings → System → Permissions sets which tools may run automatically. These settings are per Mac and never sync from the web.</p>
        <h3>Shortcut and menu bar</h3>
        <p>Press <code>⌥ Space</code> (configurable) or use the menu-bar icon to summon JARVIS.</p>
      </>
    )
  },
  {
    slug: 'sync',
    title: 'Account and sync',
    body: (
      <>
        <p>Sign in on the Mac from Settings → Account. The first sign-in uploads what is already on the Mac and shares its API keys with your account (encrypted on the server; a browser never receives them).</p>
        <h3>Offline</h3>
        <p>The Mac keeps working offline and syncs a few seconds after the connection returns.</p>
        <h3>Conflicts</h3>
        <p>If the same item changed on two devices, different fields are merged; when the same field changed, the most recent edit wins. For notes the other version is saved as a “conflict copy”, and every conflict appears in the Alerts tab, so nothing is lost silently.</p>
        <h3>What stays on each Mac</h3>
        <p>Microphone and wake-word settings, the shortcut, folders, scripts and tool permissions.</p>
        <h3>Devices and sessions</h3>
        <p>Settings → Account lists every Mac and browser session. Removing one signs it out immediately.</p>
      </>
    )
  },
  {
    slug: 'keys',
    title: 'AI keys and plans',
    body: (
      <>
        <p>JARVIS works with Groq (default), Anthropic Claude and OpenAI. With no key of your own, JARVIS uses its hosted AI within your plan’s daily allowance. With your own key, messages are not counted.</p>
        <ul>
          <li>Groq: create a key at console.groq.com/keys.</li>
          <li>Research uses Tavily (app.tavily.com); the Mac generates JARVIS’s own voice on-device.</li>
        </ul>
        <p>Plans and billing are in Settings → Account → Subscription. See <Link to="/pricing">pricing</Link>.</p>
      </>
    )
  },
  {
    slug: 'google',
    title: 'Gmail and Google Calendar',
    body: (
      <>
        <p>Gmail and Google Calendar connect from the Mac app (Settings → System → Google). Connecting opens Google’s own sign-in in your browser; JARVIS never sees your Google password, and tokens are stored in the Mac’s Keychain.</p>
        <p>JARVIS drafts emails but sends only after you confirm. If Google did not grant a permission, Settings shows which one is missing and a Reconnect button.</p>
        <p>Using Gmail from the website is in development.</p>
      </>
    )
  },
  {
    slug: 'privacy',
    title: 'Privacy and security',
    body: (
      <>
        <ul>
          <li>Each account’s data is isolated on the server; authorization is checked on every request and sessions you sign out of stop working immediately.</li>
          <li>API keys are encrypted (AES-256-GCM) per account and never sent to a browser.</li>
          <li>Passwords are handled by Supabase Auth; JARVIS never stores them. Card payments are handled by Stripe; JARVIS never sees card details.</li>
          <li>No hidden microphone, camera or screen capture. No email sent, file deleted or command run without your confirmation.</li>
          <li>Memory is yours to inspect, edit and delete. Sensitive details (health, finances, addresses) wait for your approval before they are remembered; passwords and card numbers are never stored.</li>
          <li>Delete your account from Settings → Account: everything stored on the server — memories, conversations, keys, devices, subscription records — is removed.</li>
        </ul>
      </>
    )
  },
  {
    slug: 'support',
    title: 'Troubleshooting and support',
    body: (
      <>
        <h3>“AI not connected”</h3>
        <p>Open Settings → AI Providers and press Test connection. The message explains what failed (a missing or rejected key, a model your key cannot use, or a rate limit).</p>
        <h3>Sync says “Upgrade”</h3>
        <p>Syncing the Mac app with your account is part of Plus and above. The website works on every plan.</p>
        <h3>macOS says the app can’t be opened</h3>
        <p>Until builds are notarized, Control-click JARVIS in Applications and choose Open once.</p>
        <h3>Diagnostics</h3>
        <p>On the Mac, Settings → Diagnostics runs a full check of the AI and voice services with real requests and shows exactly which step failed.</p>
      </>
    )
  }
]

export function Docs() {
  const slug = location.pathname.replace(/^\/docs\/?/, '').replace(/\/$/, '')
  const page = PAGES.find((p) => p.slug === slug) ?? PAGES[0]
  return (
    <div className="site-wrap grid gap-10 py-14 md:grid-cols-[220px_1fr]">
      <nav className="site-nav flex flex-row flex-wrap gap-x-5 gap-y-2 md:flex-col" aria-label="Documentation">
        <div className="site-h2 mb-2 hidden !text-[12px] md:block">Documentation</div>
        {PAGES.map((p) => (
          <Link key={p.slug} to={`/docs${p.slug ? '/' + p.slug : ''}`} active={p === page}>
            {p.title}
          </Link>
        ))}
      </nav>
      <article className="site-prose max-w-3xl">
        <h1 className="mb-6 font-ui text-[32px] font-semibold text-ink">{page.title}</h1>
        {page.body}
      </article>
    </div>
  )
}
