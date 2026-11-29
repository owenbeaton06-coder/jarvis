import { Brain, CalendarClock, Cloud, Lock, Mic, Search, Terminal, Download as DownloadIcon, Sparkles } from 'lucide-react'
import { Link, Section } from './ui'
import { PlanGrid } from './Pricing'

const FEATURES = [
  { icon: <Brain />, title: 'Remembers what matters', body: 'Preferences, decisions, projects and people — recalled by meaning, not keywords. You see, edit and delete every memory, and sensitive details wait for your approval.' },
  { icon: <Mic />, title: '“Hey JARVIS”', body: 'Wake word, natural voice and interruptions on your Mac. The wake word is detected on-device; nothing listens in the background unless you switch it on.' },
  { icon: <Search />, title: 'Research with sources', body: 'Briefings, company profiles and comparisons built from live sources, every claim cited, saved to your account.' },
  { icon: <Terminal />, title: 'Runs your Mac — with permission', body: 'Opens apps and sites, finds and organises files, runs your scripts. Anything sensitive shows you exactly what will happen and waits for approval.' },
  { icon: <CalendarClock />, title: 'Mail and schedule', body: 'Gmail priority triage and drafts (never sent without you), Google and macOS calendars with conflict warnings, reminders and tasks.' },
  { icon: <Cloud />, title: 'One JARVIS, every device', body: 'Start on your Mac, continue in a browser on any device. Memories, conversations, projects and preferences sync — and the Mac keeps working offline.' }
]

export function Home({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <section className="site-wrap grid items-center gap-12 pt-16 pb-10 md:grid-cols-[1.2fr_1fr] md:pt-24">
        <div>
          <div className="site-h2 mb-5 flex items-center gap-2">
            <Sparkles size={14} /> Personal AI operating system
          </div>
          <h1 className="site-h1 mb-6 text-[26px] leading-none sm:text-[44px] md:text-[60px] lg:text-[68px]">J.A.R.V.I.S.</h1>
          <p className="site-lede mb-9 max-w-xl">An assistant that knows your context, remembers what you tell it, researches with sources and acts on your Mac — then follows you to the browser on any device.</p>
          <div className="flex flex-wrap gap-3">
            <Link to="/download" className="site-btn primary">
              <DownloadIcon size={14} /> Download for Mac
            </Link>
            <Link to="/demo" className="site-btn">
              Try the live demo
            </Link>
            {signedIn ? (
              <a href="/app" className="site-btn">
                Open JARVIS
              </a>
            ) : (
              <a href="/signup" className="site-btn">
                Create a free account
              </a>
            )}
          </div>
        </div>
        <div className="flex justify-center">
          <div className="core" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      </section>

      <Section kicker="What it does" title="Less chatbot. More chief of staff.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="site-card p-6">
              <div className="mb-4 text-accent">{f.icon}</div>
              <h3 className="mb-2 text-[18px] font-semibold text-ink">{f.title}</h3>
              <p className="text-[15px] leading-relaxed text-muted">{f.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-6">
          <Link to="/features" className="site-btn">
            All features
          </Link>
        </div>
      </Section>

      <Section kicker="The product" title="The same JARVIS on your desk and in your pocket.">
        <div className="grid gap-6 md:grid-cols-[1.6fr_1fr]">
          <figure className="site-card overflow-hidden">
            <img src="/screens/mac.png" alt="The JARVIS Mac app: conversation, intelligence centre, chronometer and system diagnostics" className="block w-full" loading="lazy" />
            <figcaption className="p-4 text-[14px] text-muted">The Mac app: voice, memory, research, your schedule and your Mac in one heads-up display.</figcaption>
          </figure>
          <figure className="site-card overflow-hidden">
            <img src="/screens/web-mobile.png" alt="JARVIS on a phone browser" className="mx-auto block max-h-[560px]" loading="lazy" />
            <figcaption className="p-4 text-[14px] text-muted">In any browser: the same conversations, tasks, notes and projects.</figcaption>
          </figure>
        </div>
      </Section>

      <Section kicker="Privacy by design" title="Your data, your keys, your call.">
        <div className="grid gap-4 md:grid-cols-3">
          {[
            ['Isolated accounts', 'Every account’s data is separated on the server and verified by tests. Sessions you sign out of stop working immediately.'],
            ['Keys stay secret', 'API keys are encrypted per account and never sent to a browser. Your Mac’s Keychain holds its own copy.'],
            ['Nothing hidden', 'No background screen or camera capture, no silent microphone, no email sent or file deleted without your confirmation.']
          ].map(([t, b]) => (
            <div key={t} className="site-card p-6">
              <Lock size={18} className="mb-3 text-accent" />
              <h3 className="mb-2 text-[17px] font-semibold text-ink">{t}</h3>
              <p className="text-[15px] text-muted">{b}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section kicker="Plans" title="Start free. Upgrade when JARVIS earns it.">
        <PlanGrid signedIn={signedIn} compact />
      </Section>
    </>
  )
}
