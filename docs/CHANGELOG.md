# JARVIS release notes

## 0.3.0 (2026-12-21)

- **TickR 4.0.** Holdings are filed under the exchange where they really trade, are priced the moment you add them, and keep a permanent change history. A rule-based trend engine covers short, medium and long term, stock analysis loads piece by piece, and a Data Health Centre labels every security.
- **Contacts Intelligence.** A personal CRM with birthdays, interactions and follow-ups, synced to your account.
- **Personal Command Centre.** Priorities with reasons, projects, messages and what changed (⌘J).
- **Cleaner header.** Standby, Voice and Nexus sit in the centre; status, shortcuts and Transparent Mode moved to the clock's status panel.
- **Update check.** JARVIS tells you when a new version is on the website (Settings → About).
- **JARVIS Voice Engine.** JARVIS has its own British voice, generated on the Mac (Kokoro-82M), with a macOS fallback. Fish Audio has been removed.

## Earlier work — JARVIS Voice Engine (included in 0.3.0)

- **JARVIS has its own voice.** The JARVIS Original Voice (British Cinematic AI) is generated on the Mac by the new JARVIS Voice Engine: Kokoro-82M on the existing ONNX runtime, an original blend of British voices, delivery profiles, pronunciation intelligence, caching and a macOS fallback.
- **Fish Audio removed.** Saved settings move to the JARVIS voice automatically, and the stored Fish Audio key is deleted from JARVIS.

## 0.2.0 (2026-11-29)

- **Account and sync.** Your JARVIS account connects the Mac app and the website. Memories, conversations, tasks, notes, projects, research, notifications and preferences sync, and the Mac keeps working offline.
- **Website.** JARVIS now runs in any modern browser on desktop and phone.
- **Shared keys.** API keys are entered once and shared, encrypted, with your account.
- **Projects and notifications.** There's a Projects tab and a notification list.
- **Subscriptions.** Settings → Account → Subscription shows your plan, your usage and Stripe billing.
- **Semantic memory.** JARVIS recalls by meaning, remembers past conversations, keeps temporary memories, and asks you to review sensitive details before saving them.
- **Gmail.** Priority email ranking.
- **Calendar.** Event editing, conflict warnings and a 7-day view.
- **Fixed:** memory extraction and summaries no longer fail silently. Groq had retired the old background model.

## 0.1.0

- First release: voice with the "Hey JARVIS" wake word, Groq and Fish Audio, long-term memory, tasks and notes, research with citations, Gmail, macOS and Google Calendar, Reminders, Mac control with approvals, the system monitor, the menu bar and a global shortcut.
