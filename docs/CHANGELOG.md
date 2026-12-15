# JARVIS release notes

## Unreleased — JARVIS Voice Engine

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
