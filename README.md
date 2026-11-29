# J.A.R.V.I.S.

*Just A Rather Very Intelligent System*: a personal AI operating system for macOS.

JARVIS is a desktop app with a cinematic HUD. It listens for "Hey JARVIS", talks back in a natural voice, and remembers what matters to you. It also does real work on your Mac: your calendar and reminders, tasks, notes, web research with citations, opening apps and your dev environment, reading documents, and approved terminal commands.

Voice runs entirely on-device by default: wake word, speech recognition and speech synthesis. Only the text of your requests goes to the AI provider you configure.

---

## Quick start

Requirements: an Apple Silicon Mac on macOS 14 or later, Node.js 20.19 or later, and the Xcode Command Line Tools (`xcode-select --install`).

```bash
cd ~/Projects/jarvis
npm run setup        # npm install + download voice models (~150 MB) + build the macOS helper
npm run dev          # launch in development mode
```

Or build the app and run it like any other Mac app:

```bash
npm run dist                          # builds dist/JARVIS-0.1.0-arm64.dmg and dist/mac-arm64/JARVIS.app
cp -R dist/mac-arm64/JARVIS.app ~/Applications/
```

Once it is in Applications, turn on **Settings → General → Launch at login** and it will be waiting when you turn on your Mac. **⌥Space** summons it from anywhere and starts listening. You can change the shortcut in Settings.

### First launch: connect your credentials

JARVIS opens **Settings → AI Provider** automatically until a provider is configured.

| What | Needed for | Where to get it | Where it goes |
| --- | --- | --- | --- |
| **Anthropic API key** (required) | All conversation and reasoning | [console.anthropic.com](https://console.anthropic.com/settings/keys) → API Keys (pay-as-you-go) | Settings → AI Provider |
| **Tavily API key** | Web research, "research this company", world news queries | [app.tavily.com](https://app.tavily.com) (free: 1,000 searches/month) | Settings → Integrations |
| Your **location** | Weather | No key; Open-Meteo is free | Settings → General |
| **Calendar & Reminders access** | Schedule, events, "remind me…" | macOS permission prompt | Click **Grant calendar access** in the Agenda panel |
| **Microphone access** | Voice | macOS permission prompt | Appears the first time the mic turns on |
| OpenAI key (optional) | OpenAI/GPT as the brain, OpenAI voices, cloud transcription | [platform.openai.com](https://platform.openai.com/api-keys) | Settings → AI Provider / Voice |
| ElevenLabs key (optional) | Premium cloud voice | [elevenlabs.io](https://elevenlabs.io/app/settings/api-keys) | Settings → Voice |

Keys are encrypted with Electron `safeStorage`, which is backed by the macOS Keychain. They never reach the UI process, logs, or the AI model. Settings only ever shows "stored (ends 1a2b)".

Use **Test connection** in Settings → AI Provider to confirm the key works.

**Calendar accounts:** JARVIS reads macOS Calendar, so any Google, iCloud or Exchange calendar you add in *System Settings → Internet Accounts* is included automatically. You already have a *Google Calendar* app installed; adding the same Google account to macOS Calendar makes it visible to JARVIS.

**Better voice:** The default voice is "Daniel" (British English). For a noticeably more natural voice, open *System Settings → Accessibility → Spoken Content → System Voice → Manage Voices*. Download an **Enhanced** or **Premium** English voice there, then pick it in Settings → Voice.

---

## Using JARVIS

Say **"Hey JARVIS"**, click the reactor or the mic, press ⌥Space, or type in the Comms panel.

| You say | What happens |
| --- | --- |
| "Hey JARVIS." | It greets you by time of day and listens for your request. |
| "Hey JARVIS, good morning." | It greets you and offers a briefing. |
| "How does my day look?" / "Brief me." | `daily_briefing` reports the date, weather, today's events, reminders due, top tasks and headlines. |
| "What's on my schedule today?" | It reads macOS Calendar. |
| "Research Anthropic." | It runs several Tavily searches, reads pages and gives an answer with [1][2] citations. |
| "What's happening in the world today?" | It reads headlines from your RSS feeds plus a news search. |
| "Open my development environment." | It opens your editor (Cursor by default) on the project set in Settings → Desktop. |
| "Remember that I take my coffee black." | It saves a long-term memory that you can view, edit and delete in Operations → Memory. |
| "Create a reminder for tomorrow at nine to call Pepper." | It creates a macOS Reminders item with an alert, which syncs to your iPhone and Watch. |
| "Summarize this document." | It opens a file picker. You can also drag a PDF, Word, Pages, text or code file onto the window. |
| "Add a high-priority task to…", "Mark it done." | It updates the task manager. |
| "How are we looking?" | It reads live system diagnostics. |

**Conversation flow:**

- **Follow-ups:** after JARVIS answers, it listens about five more seconds for a follow-up, with no wake word needed. You can turn this off in Settings → Voice.
- **Interrupting:** say "Hey JARVIS", press Esc, or click Stop to cut JARVIS off mid-sentence.
- **Approvals:** when something needs your permission, a card shows the exact command or effect. Click **Authorize** or **Deny**, or just say "yes" or "no".

---

## What's real, what's tested, and what isn't

Everything shown on screen comes from a real integration. There are no mock widgets or canned AI replies. When a source isn't configured, its panel says so and links to the setting.

### Automated tests

| Suite | Command | What it checks |
| --- | --- | --- |
| Unit and integration | `npm test` | 51 tests. Database and full-text search, the key vault, the orchestrator tool loop with a scripted model, permission tiers, approve and deny, destructive-command detection, history repair, live Open-Meteo, RSS, system metrics, PDF extraction, macOS speech synthesis, and the **voice pipeline on real models with synthesized speech**. |
| End-to-end, real Electron app | `npm run test:e2e` | 7 tests. Boot, key storage that never exposes plaintext to the UI, a rejected-key error from the live Anthropic API, tasks UI, memory create/search/edit/delete, the permissions screen. |
| Live Claude | `ANTHROPIC_API_KEY=… npm run test:live` | Real tool use (add and complete a task), memory recalled across sessions, the utility model. **Skipped until you supply a key; not yet run.** |
| Packaged-app self-test | `npm run selftest` | Inside the built `.app`, speech goes through the wake word and Whisper. The last run scored 0.999 and transcribed exactly in 435 ms. |
| Wake-word benchmark | `npm run test:bench` | Detection and false-accept rates across 10 voices (see below). |

### Voice results

The wake word was measured, not assumed. These results come from synthesized speech using macOS voices, not live microphones.

<!-- WAKE_BENCH -->

The voice pipeline tests feed audio through the real wake-word, voice-activity and Whisper models. They confirm these flows:

- **"Hey JARVIS, &lt;command&gt;" in one breath** submits the command without the wake phrase.
- **A bare "Hey JARVIS"** gets a greeting, then JARVIS captures the follow-up.
- **"Hey Travis"** is rejected.
- **Ordinary speech** does not wake it.
- **Barge-in** stops playback.
- **Continuous follow-ups** work without the wake word.
- **Spoken "yes"** approves a pending action.

### Not yet verified: please check on first run

- **A live Claude conversation.** No Anthropic key was available while building. Error handling against the real API is verified, and a rejected key shows a clean message. Add your key, use **Test connection**, then run `npm run test:live`.
- **Tavily research.** It is implemented against the documented API but has not been called with a key yet.
- **Calendar and Reminders reads and writes.** The Swift EventKit helper compiles and reports permission status. The read and create paths run only after you grant access, which requires your click on the macOS prompt.
- **A real microphone, room acoustics and your own voice.** Every voice test uses synthesized speech. Real-world accuracy, especially with background noise or music, may differ. If JARVIS wakes too easily, raise **Wake sensitivity**. If it misses you, lower it.
- **OpenAI and ElevenLabs voices and OpenAI transcription.** These are implemented but untested without keys. If a cloud voice fails, JARVIS falls back to the macOS voice automatically.

### Known limitations

- **Desktop control is limited to its tools.** JARVIS opens apps, files, URLs and your editor, and runs approved shell commands. It does not click around inside other apps' interfaces.
- **The wake-word model license** is CC BY-NC-SA 4.0 for the openWakeWord "hey jarvis" model. That is fine for personal use, but not for selling.
- **Voice latency.** After you stop talking, about 0.8 s of silence ends your turn, then local transcription takes roughly 0.4–0.8 s, then Claude responds. Speech starts as soon as the first sentence arrives. Set Effort to *low* for snappier voice replies.
- **The Electron name in permissions.** When running from source (`npm run dev`), macOS permission prompts and System Settings list the app as **Electron**. The packaged app is listed as **JARVIS**.

---

## Security model

- **Explicit permissions.** Every capability is a tool with a risk tier, and you can change each one in Settings → Permissions:
  - **Safe** (reading tasks, memory, weather, search) runs automatically.
  - **Confirm** (creating events, opening apps, writing files) runs automatically by default and can be set to *Ask* or *Disable*.
  - **Always ask** (terminal commands, moving files, moving to Trash) always shows an approval card. These can be disabled, but never set to run silently.
- **Input-dependent escalation.**
  - Reading a file outside the folders you allowed requires approval.
  - Sensitive paths such as `~/.ssh`, `.env` files and keychains are flagged red.
  - Overwriting a file always requires approval.
- **Shell safety.**
  - Commands that delete, use `sudo`, redirect over files, pipe downloads into a shell, force-push, change system settings or contact other machines are highlighted red, with the reason shown.
  - Child processes run with API keys and tokens scrubbed from their environment.
- **Files are never permanently deleted.** `file_trash` uses the macOS Trash.
- **No messaging, purchases or contacting third parties.** JARVIS has no tools for these, and its instructions forbid them.
- **Activity log.** Operations → Activity records every tool call: arguments, result, status, and whether it was auto-approved or approved by you. Secrets are redacted.
- **Window hardening.**
  - The UI runs sandboxed with context isolation.
  - The preload bridge exposes only a fixed allow-list of methods.
  - A strict Content Security Policy is applied.
  - Navigation is locked, and external links open in your browser.

---

## Architecture

```
Renderer (React · TypeScript · Tailwind · Framer Motion)          Main process (Node/TypeScript)
┌───────────────────────────────────────────────┐   typed IPC   ┌───────────────────────────────────────────────┐
│ HUD: Arc reactor canvas (state + audio level) │ ◄───────────► │ Orchestrator: streaming tool loop, approvals,   │
│ Comms · Agenda · Diagnostics · Operations     │   (RPC table   │   summaries, memory extraction                 │
│ Settings · Approvals                          │   + events)    │ LLM providers: Anthropic | OpenAI-compatible   │
│ Mic: AudioWorklet 16 kHz → main              │               │ Tools (35): memory, tasks, notes, web, news,   │
│ Speaker: plays TTS clips (echo-cancelled)     │               │   weather, system, calendar, reminders, files, │
└───────────────────────────────────────────────┘               │   apps, dev env, shell, briefing               │
                                                                │ Voice: openWakeWord → Whisper verify → Silero │
                                                                │   VAD → whisper.cpp STT → TTS (say/OpenAI/11L)│
                                                                │ SQLite (Drizzle, FTS5) · Keychain vault        │
                                                                │ jarvis-native (Swift: EventKit, PDFKit)        │
                                                                └───────────────────────────────────────────────┘
```

| Concern | Choice | Why |
| --- | --- | --- |
| Shell | Electron | Full Node access to the OS. There is no Rust toolchain on this machine, so Tauri was out. |
| Real-time transport | Typed Electron IPC with an RPC table and pushed events | The same real-time streaming as WebSockets, without opening a network port. |
| Database | SQLite through better-sqlite3 and Drizzle ORM, with FTS5 | The schema uses portable types such as ISO timestamps and JSON as text. Moving to PostgreSQL means swapping the Drizzle dialect and replacing the two FTS5 tables with `tsvector` indexes inside `src/main/db/repos/`. |
| AI | `LLMProvider` interface. Claude is the default, using `claude-opus-5-5` with adaptive thinking and server-side refusal fallbacks. An OpenAI-compatible adapter covers OpenAI, Ollama, OpenRouter and Gemini. | Switch providers in Settings with no rebuild. |
| Memory | Short-term: recent turns. Rolling summaries via `claude-haiku-5-5` past about 48 rows. Long-term: FTS-ranked memories injected each turn, with automatic extraction after conversations. | Searchable and manageable in the UI. |
| Voice | Each stage sits behind an interface (`SpeechToText`, `TextToSpeech`) | Engines swap from Settings. |

Prompt and caching notes:

- The system prompt and tool list stay fixed for a conversation, so prompt caching works.
- The current time, location and relevant memories are attached to each user turn instead.
- Thinking blocks are replayed only within a turn's tool loop, which keeps history valid under Claude's preserved-thinking rules.

### Project layout

```
src/main/        index.ts (lifecycle, window, tray, hotkey) · app.ts (composition root + RPC handlers)
  db/            schema, migrations, repositories
  llm/           provider interface, anthropic.ts, openaiCompat.ts, orchestrator.ts, prompts/jarvis.ts
  memory/        summarizer, extractor
  tools/         registry (risk tiers, approvals, activity log) · core · info · desktop
  voice/         wakeWord.ts, stt.ts, tts.ts, speech.ts, controller.ts (conversation state machine)
  integrations/  native (Swift bridge), tavily, weather, news, system
src/preload/     the only bridge between UI and main
src/renderer/    HUD, panels, settings, audio capture/playback, store
native/          jarvis-native Swift helper (EventKit calendar/reminders, PDF text)
scripts/         fetch-models, build-native, patch-electron-plist (dev permissions), make-icons
tests/           unit · e2e (Playwright + Electron) · live (real Claude) · bench (wake word)
```

### Extending

- **Add a tool.** Define it with `defineTool({ name, description, schema (zod), risk, describe, run })` in `src/main/tools/`, then register it in `app.ts`. It shows up in the model's tool list, the Permissions screen and the activity log automatically.
- **Add a provider.** Implement `LLMProvider` (`run` with streaming and tool calls, plus `complete`).
- **Add a voice engine.** Implement `TextToSpeech` or `SpeechToText`.

### Troubleshooting

- **`npm run dev` fails with `bad option: --remote-debugging-port`.** Your editor terminal sets `ELECTRON_RUN_AS_NODE`. The npm scripts already unset it, so run the npm scripts rather than invoking `electron` directly.
- **Calendar shows "denied".** Open System Settings → Privacy & Security → Calendars and Reminders, enable JARVIS (or Electron when running from source), then restart.
- **The microphone does nothing.** Open System Settings → Privacy & Security → Microphone. The top bar's **Mic** chip shows the voice engine's status and errors.
- **Your data** lives in `~/Library/Application Support/JARVIS/jarvis.db`. Deleting that file resets JARVIS.
