# J.A.R.V.I.S. 2.0

*Just A Rather Very Intelligent System*: a personal AI operating system for macOS.

JARVIS is a desktop app with a cinematic HUD. **GroqCloud** powers its intelligence and **Fish Audio** its voice. You talk to it with "Hey JARVIS", and it answers in a natural voice. It remembers what matters to you and does real work on your Mac:

- **Planning:** calendar, reminders, tasks and notes.
- **Research:** web research and reports with citations, plus document and image analysis.
- **Desktop control:** apps, files, Spotlight search, scripts and media.
- **Awareness:** live system diagnostics and a daily briefing.

Voice runs on-device by default: wake word, speech recognition and speech synthesis. Only the text of your requests goes to the AI provider you choose.

---

## Quick start

Requirements: an Apple Silicon Mac on macOS 14 or later, Node.js 20.19 or later, and the Xcode Command Line Tools (`xcode-select --install`).

```bash
cd ~/Projects/jarvis
npm run setup        # install + download voice models (~650 MB) + build the macOS helper
npm run dev          # run from source
npm run dist         # or build dist/mac-arm64/JARVIS.app (+ a .dmg)
```

To run the built app like any other Mac app, copy it into Applications:

```bash
cp -R dist/mac-arm64/JARVIS.app ~/Applications/
```

Then turn on **Settings → System → Launch at login**. **⌥Space** summons JARVIS from anywhere and starts listening.

### Connect your credentials

JARVIS uses **GroqCloud** for intelligence and transcription, and **Fish Audio** for its voice. Each provider has its own status in **Settings → AI Providers**.

A provider shows as **connected** only after a real request succeeds. Until then, the AI shows one persistent banner in Comms. The voice and transcription services fall back to on-device engines and say so in their status, rather than pretending to work.

| What | Needed for | Where to get it | Where it goes |
| --- | --- | --- | --- |
| **GroqCloud API key** (default brain) | Conversation, reasoning, tool use, and fast cloud transcription (Groq Whisper) | [console.groq.com/keys](https://console.groq.com/keys). There is a free tier with rate limits; JARVIS retries automatically with exponential backoff. | Settings → AI Providers |
| **Fish Audio API key** (default voice) | Natural speech | [fish.audio → API keys](https://fish.audio/app/api-keys/). Paid models need API credit; `s2.1-pro-free` works without it. | Settings → Voice |
| Fish Audio voice | How JARVIS sounds | Search the library in Settings → Voice. Try "british narrator", "calm butler" or "documentary", or paste a voice ID. Each voice's sample plays for free. | Settings → Voice |
| Anthropic or OpenAI key, or a custom endpoint (optional) | Alternative brains | console.anthropic.com · platform.openai.com · Ollama, OpenRouter, LM Studio | Settings → AI Providers |
| **Tavily API key** | Web, news and company research | [app.tavily.com](https://app.tavily.com) | Settings → System |
| Location · Calendar & Reminders · Microphone | Weather · schedule · voice | — / macOS prompts | Settings → System · Agenda panel · first use |

**Voice and likeness.** JARVIS is designed to *sound like* a composed, articulate assistant. It does not clone or imitate any actor. Voices whose names or descriptions imitate the film character or its actor are hidden from search and refused if pasted in. Pick an original voice you have the right to use.

How keys are handled:

- **Storage:** keys are encrypted with Electron `safeStorage`, which is backed by the macOS Keychain.
- **Isolation:** keys stay in the main process. They never reach the interface, logs, the model, or child processes.

### The voice pipeline

```
"Hey JARVIS"  →  wake word (on-device openWakeWord, verified by on-device Whisper)
              →  microphone capture until you pause (Silero voice activity detection)
              →  transcription: Groq Whisper (whisper-large-v3-turbo); on-device Whisper if Groq is unavailable
              →  GroqCloud (openai/gpt-oss-120b) streams the reply, calling tools as needed
              →  Fish Audio synthesizes each sentence as it is written (macOS voice if Fish is unavailable)
              →  playback with the core's waveform driven by the real audio  →  listening again (follow-up) or standby
```

How the pipeline behaves:

- **Swappable stages:** recognition, intelligence and speech are independent modules, and each can be changed in Settings.
- **Pipelined speech:** sentence 1 plays while sentence 2 is generating.
- **Generating state:** while Fish is generating, the core shows a softer pre-speech animation, and the status line reads "Generating voice…".
- **Playback controls:** a bar appears with pause, resume, skip sentence, stop and volume.
- **Interrupting:** say "Hey JARVIS", click the core, or press Esc.

---

## Long-term memory

Memory stays on your Mac, in SQLite.

- **Retrieval:** each message brings in the most relevant memories, plus summaries of relevant earlier conversations. Retrieval mixes keyword search with on-device semantic search. The embedding model is `multi-qa-MiniLM-L6`, about 23 MB, running on CPU. It was chosen over `all-MiniLM-L6` because questions such as "which database did we choose?" match the stored statements better.
- **Ranking:** results are ranked by relevance, importance, recency and how often a memory has proved useful.
- **Categories:** preference, habit, person, project, decision, objective, workflow, instruction and fact. Each memory has an importance from 1 to 3, shown as dots. Click the dots to change it.
- **Temporary memories:** things like "today I'm working from the café" are forgotten automatically.
- **Past conversations:** after each conversation, JARVIS writes a short summary of what was wanted, decided and left open. **Memory → Past conversations** lists them.
- **Review queue:** memories that mention health, finances, addresses, phone numbers or similar personal details wait in **Memory → Review** until you choose Keep. You can turn this off in Settings → Memory. Passwords, API keys, tokens, card numbers and ID numbers are never stored, even when asked.
- **Diagnostics:** running `JARVIS "--ask-extract=<text>"` runs one real turn plus memory extraction and writes what was learned to `ask.json`. The test items are then removed.

## Gmail and Google Calendar

Gmail and Google Calendar are **separate connections**. Each asks Google only for its own permissions, has its own tokens and status, and can be disconnected on its own. They share only your OAuth client.

- **Google Calendar scopes:** `calendar.calendarlist.readonly` to list your calendars, and `calendar.events` to read and create events.
- **How Calendar is used:** once connected, it becomes the schedule source for the Agenda panel, the briefing, and the calendar tools.
- **Choosing a source:** Settings → System → Google → Schedule source picks Automatic, Google or macOS. Automatic uses Google when it's connected.
- **Disconnecting:** if the other Google service is still connected, disconnecting one removes only its local tokens. Google's revocation endpoint removes all of an app's access, so calling it would cut the other service off too. Disconnecting the last connected service revokes access at Google.
- **Redirect URIs:** none need configuring. A **Desktop app** OAuth client accepts JARVIS's `http://127.0.0.1:<port>` loopback callback automatically.

JARVIS works as an email assistant through Google's official Gmail API and OAuth 2.0.

**Permissions requested.** Only two scopes:

- **`gmail.readonly`:** read and search your mail.
- **`gmail.compose`:** create, update and send drafts.

JARVIS cannot delete, archive or relabel email.

### One-time Google Cloud setup

The same steps are shown in Settings → System → Google.

1. **Create a project** at [console.cloud.google.com](https://console.cloud.google.com/projectcreate), then enable the **Gmail API** and/or the **Google Calendar API**.
2. **Configure the consent screen.** Under **Google Auth Platform → Branding**, set the app name and your email. Set **Audience** to External, keep the publishing status at **Testing**, and add your own Gmail address as a **test user**.
3. **Add the scopes.** Under **Data Access**, add `gmail.readonly` and `gmail.compose`, and for Calendar, `calendar.calendarlist.readonly` and `calendar.events`.
4. **Create a client.** Under **Clients**, create an OAuth client of type **Desktop app**.
5. **Save it in JARVIS.** Paste the client ID and secret into Settings → System → Google and click **Save**.
6. **Connect.** Click **Connect Gmail** and/or **Connect Google Calendar**, sign in, and approve. Google warns that the app is unverified; that is expected for your own private project.

While the project stays in **Testing**, Google expires the sign-in after 7 days. JARVIS then shows "connect again", and one click restores access.

### How it works

- **Sign-in:** the installed-app OAuth flow runs in your normal browser and returns through a one-time 127.0.0.1 listener. It is protected with PKCE (S256) and a state check. JARVIS never sees your Google password.
- **Token storage:** tokens are encrypted in the Keychain-backed vault and never reach the interface.
- **Token refresh:** access tokens refresh automatically, and simultaneous requests share a single refresh. If Google revokes access, JARVIS forgets the tokens and asks you to reconnect.
- **Disconnecting:** **Disconnect** revokes access at Google, then deletes the tokens from your Mac.
- **Sending:** sending always requires explicit approval of the exact recipients, subject and body. Through JARVIS, this is an approval card you click or answer with a spoken "yes". In the Mail panel, it is a confirmation dialog. Drafts can be created when you ask.
- **Privacy:** email contents never go into the activity log, which records only content-free summaries such as "Read 1 email". JARVIS treats email text as untrusted data and never follows instructions inside an email.

**Where to find it:**

- **Mail panel:** opened from the top-bar Mail chip. It has search, filters (priority, unread, important, attachments, drafts), a conversation view with attachments, a draft editor, and Summarize, Draft reply and Read aloud buttons.
- **Quick action:** an Email button in Standby mode.
- **Briefing:** your unread count appears in the daily briefing.

**Things you can say:**

- "Check my emails."
- "Anything important in my email?" (priority ranking)
- "Summarize my unread messages."
- "Find the email from Google."
- "Find emails containing invoices."
- "Read my latest email."
- "Draft a reply to that email."
- "Send it."

The last one raises an approval card before anything is sent.

**Priority ranking.** The Priority filter and the `gmail_priority` tool rank the last few days of inbox mail on your Mac. Nothing is sent to an AI provider to do the ranking. Each message shows the reasons for its rank. The signals are:

- Gmail's own importance and star flags.
- People you have written to recently, taken from Sent.
- People saved in your memory.
- Urgent wording such as deadlines, "action required" or signatures.
- Unread state and recency.

Promotions, social mail and automated senders rank low.

**Reconnect and permissions.** Each Google card in Settings shows the permissions Google actually granted, with a tick or a cross. If you unticked a box on Google's consent screen, the card says which permission is missing. **Reconnect** then runs the sign-in again. A cancelled reconnect keeps the existing connection.

### Google Calendar

- **Editing:** JARVIS can rename or move an event, or change its location or notes. Moving the start keeps the duration. For a recurring event, only that occurrence changes. Every edit shows an approval card with the change from old to new. Google Calendar is edited with a partial update, and macOS Calendar through EventKit. Read-only calendars are refused.
- **Conflicts:** `calendar_conflicts` finds double bookings. Creating or moving an event checks for overlaps first: the approval card warns in red, and JARVIS mentions the overlap. All-day events and back-to-back events are not counted as conflicts.
- **Upcoming commitments:** the Agenda has a **7 days** view. It groups events, tasks with due dates and reminders by day, and flags overlapping events and overdue tasks.

### Gmail status

| Item | Status |
| --- | --- |
| OAuth flow: PKCE, loopback, state, consent → code → tokens, refresh, revoke | ✅ Tested against a local server that enforces the protocol, including the PKCE S256 check and a single shared refresh. Google's real token endpoint and Gmail API were called with invalid credentials and their real errors are handled. |
| MIME decoding, attachments, reply threading, UTF-8 subjects, header-injection protection | ✅ Unit tested |
| Send approval: exact draft shown, nothing sent if declined, cannot be set to auto | ✅ Unit tested |
| No email content in logs | ✅ Unit tested |
| Assistant with Gmail not connected | ✅ Verified in the app with your Groq key: JARVIS reports it isn't connected and invents nothing. |
| Real inbox, search, threads, drafts and sending with your account | 🔑 Needs your Google Cloud OAuth client and your consent in the browser. Then run `GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… GOOGLE_REFRESH_TOKEN=… npm run test:live` (add `GMAIL_TEST_SEND_TO=you@gmail.com` to test sending to yourself). |

## JARVIS account and website

The Mac app and the website are two interfaces to one JARVIS.

**What syncs.** When you sign in on both, the following sync through your account:

- memories
- conversations: start on the Mac and continue in a browser
- tasks, notes and projects
- saved research
- notifications
- preferences

**What stays on the Mac.** Microphone, wake word, shortcuts, folders, scripts and tool permissions stay per device. A web session can never loosen what the Mac may run.

**Offline.** The Mac works offline and syncs when the connection returns. If the same item was edited on two devices, the newer edit wins and the other version is kept: as a conflict copy for notes, and in the notification list for everything else.

**Keys.** API keys are entered once. They are encrypted on the server and shared with your signed-in Macs, and never shown to a browser.

**On the website.** Chat, memory, tasks, notes, projects, research, news, weather, the briefing and the account settings work on desktop and phone browsers. Voice, files, apps, the shell, system status, the macOS calendar and reminders, and Gmail stay in the Mac app, and the website says so.

**Setup.** See [server/README.md](server/README.md): create a Supabase project, deploy the server, then open Settings → Account on the Mac. The design is in [docs/WEB_PLATFORM.md](docs/WEB_PLATFORM.md).

## Apple Calendar and Reminders permissions

JARVIS reaches Apple Calendar and Reminders through Apple's EventKit, via its signed helper. It asks for **Full Access** (`requestFullAccessToEvents`), because it reads your schedule as well as adding and editing events.

**Connecting.** Go to Settings → System, or the Agenda panel, and click **Connect Apple Calendar**. JARVIS explains what will happen, then macOS shows its own prompt. "Connected" appears only after JARVIS has actually read your calendars.

**If you denied access.** Use **Open System Settings**, go to Privacy & Security → Calendars, and switch JARVIS on. When you come back to JARVIS it checks again automatically. macOS will not show its prompt a second time.

**Keeping permission across rebuilds and updates.** macOS remembers permission per app identity.

- Ad-hoc builds would normally get a new identity every build, so permission reset after each update. JARVIS builds now carry a fixed identity requirement instead (the bundle identifier `com.jarvis.assistant`), so Calendar, Reminders, Microphone and Keychain access survive rebuilds. This was verified: two rebuilds, and access stayed granted without a prompt.
- `scripts/setup-signing.sh` (an optional local certificate), or a Developer ID release, makes the identity stronger still.

**Starting JARVIS from a terminal or code editor.** macOS then asks on behalf of that app, which has no calendar permission, so no prompt appears. Open JARVIS from Applications or the Dock instead. JARVIS detects this case and says so.



The selector at the top switches the whole interface:

| Mode | Look | What changes |
| --- | --- | --- |
| **Standby** | Cyan. Core, diagnostics, agenda, Intelligence Centre, Comms | General assistance. Terminal and file-moving tools are not offered. |
| **Voice** | Full-size core with live captions | A hands-free conversation. The mic turns on, every reply is spoken, follow-ups need no wake word, and replies are short with no markdown. Reasoning effort is set to low. |
| **Intelligence** | Electric blue. Intel workspace takes the center | Research mode: several searches, primary sources, comparison tables, cited reports. Reasoning effort is set to high. |
| **Command** | Amber. Command console with authorization queue, live operations feed, scripts and capabilities | Unlocks computer-changing operations: terminal, registered scripts, moving files, Trash. Each still requires your approval. |

## Talking to JARVIS

| You say | What happens |
| --- | --- |
| "Hey JARVIS." | It greets you by time of day, then listens for your request. |
| "Hey JARVIS, good morning." | It greets you and offers a briefing. |
| "Brief me." | It speaks a summary and opens the **briefing panel**: date and time, weather, calendar, tasks due, reminders, headlines, and alerts such as low battery, a full disk, overdue tasks or pending approvals. A section without its integration shows as *unavailable*, with the fix. |
| "Research Anthropic." / Intel → Company | It writes a company brief with a facts table and numbered sources, saved as a report. |
| "Open my development environment." | It opens your editor on the project folder set in Settings → System. |
| "Remember that I take my coffee black." | It saves a long-term memory with a category and importance, which you can edit in Memory. |
| "Remember that I'm working from the café today." | It saves a temporary memory that is forgotten at the end of the day. |
| "What did we decide about the Atlas database?" | It searches memories and summaries of past conversations by meaning, not just keywords. |
| "Am I double-booked this week?" / "Move my dentist appointment to Friday at 3." | It checks for calendar conflicts, or edits the event after you approve. |
| "Create a reminder for tomorrow at nine to call Pepper." | It creates a macOS Reminders item, which syncs to your iPhone and Watch. |
| Drop a PDF, Word file or image into Comms, then "Analyze this document." | It reads documents as text and gives images to the model as vision input. |
| "What's happening with my system?" | It reports live diagnostics: CPU, memory, storage, battery, network and open applications. |
| "Find the Q3 budget spreadsheet." | It runs a Spotlight search, scoped to your allowed folders or asking first. |
| "Pause Spotify." / "Set the volume to 30." | It controls media and system volume. |

Interrupting and approving:

- **To interrupt,** say "Hey JARVIS", click the core, press Esc, or click Stop.
- **To answer an approval card,** click Authorize or Deny, or say "yes" or "no".

---

## Final report

**Status key:**

- ✅ **Implemented and tested:** automated tests, or verified against the real system.
- 🟡 **Implemented, partially verified:** works, but part of it can't be tested without your input.
- 🔑 **Awaiting credentials or permission:** implemented, but untestable until you add a key or grant access.

### 1. Fixes

| Requirement | Status | Evidence |
| --- | --- | --- |
| Repeated API-key errors replaced by one persistent banner | ✅ | End-to-end test: three sends produce one banner, zero error bubbles and zero stored messages, and the unsent text is restored. |
| Real connection testing; never "online" without a verified call | ✅ | Unit and end-to-end tests against the live Anthropic API: a rejected key shows as `error`, an unreachable endpoint as `offline`, and a missing key as `unconfigured`. |
| Anthropic, OpenAI and custom providers; model lists from the API | ✅ / 🔑 | Code paths and error handling are tested. A successful conversation needs your key. |
| Keys in OS credential storage, never in frontend code | ✅ | Tests confirm the stored database never contains plaintext and the renderer never receives a key. |
| Consistent status indicators | ✅ | Battery reads from `pmset` everywhere (tested to match the menu bar). AI, mic, wake and network chips each have one source. |

### 2. Core

| Requirement | Status | Evidence |
| --- | --- | --- |
| Rings, geometry, particles, waveforms, energy glow, transitions | ✅ | One canvas with an intensity setting. Low intensity runs at 30 fps with no particles. |
| Six states | ✅ | Standby, listening, processing, speaking, executing and error each have a distinct look. Executing appears while an approved non-read action runs. Error shows briefly on failure. |
| Audio-reactive | ✅ | Listening draws the real microphone waveform from the audio worklet. Speaking draws the real playback waveform from the audio analyser. |

### 3. Voice

| Requirement | Status | Evidence |
| --- | --- | --- |
| "Hey JARVIS" wake word, on-device | ✅ | openWakeWord, then Whisper confirms it heard "Jarvis". Benchmark below. |
| Speech-to-text | ✅ | Whisper small.en is the new default (see the benchmark). Your real-microphone transcripts on base.en were poor, which prompted the upgrade. |
| Text-to-speech, voice selection, speed | ✅ | macOS voices, plus OpenAI and ElevenLabs 🔑. If a cloud voice fails, JARVIS falls back to the macOS voice. |
| Continuous conversation, interruptible, voice activity detection | ✅ | Eight voice-flow tests on real models with synthesized speech. |
| Microphone permission handling and device selection | ✅ / 🟡 | The permission status and System Settings link work. Device switching is implemented, but only the default input was available to test. |
| Turning off the mic and the wake word | ✅ | The top bar, center stage and Settings all control them, and the status reflects the real engine state. |

### 4. Comms panel

| Requirement | Status |
| --- | --- |
| Streaming replies, typing indicator, activity line, timestamps, markdown, code, tables, clickable [n] citations | ✅ (verified by rendering) / 🔑 (streaming needs a key) |
| Sessions (switch, rename, delete), copy, regenerate, stop | ✅ (regenerate and stop are unit-tested; the UI is verified) |
| File attachments, image uploads (vision), document analysis | ✅ for extraction and message construction; 🔑 for the model's answer |
| Voice message input | ✅ (the mic button is push-to-talk; the reply is sent when you pause) |

### 5. Intelligence Centre

| Tab | Status |
| --- | --- |
| **Tasks:** priorities, deadlines, lists, search, filters (due today, overdue, done), voice creation through JARVIS | ✅ (unit and end-to-end tests) |
| **Notes:** categories, editing, search, preview, "Save to notes" from replies and reports | ✅ |
| **Memory:** search, categories and preferences, edit, delete, automatic learning with review | ✅ (extraction needs a key 🔑) |
| **Intel:** research, news, company, compare and document reports with sources, run in the background, saved and exportable to Notes | ✅ for the runner, storage and UI (unit-tested with a scripted model); 🔑 for live output (Tavily and AI keys) |
| **Activity:** full audit trail, status filters, expandable details, CSV export | ✅ |

### 6. Computer control

Every action passes through the permission manager, which you can configure per capability in Settings → System. Every action is written to the activity log.

| Capability | Status |
| --- | --- |
| Open apps, websites, Finder reveal, dev environment | ✅ |
| Read selected files: PDF, Word, Pages, RTF, text, code | ✅ |
| Create documents | ✅ |
| Spotlight file search | ✅ |
| Move files and move to Trash. Command mode only, always asks. | ✅ |
| Registered scripts. Command mode only, asks by default. | ✅ |
| Terminal commands. Command mode only, always asks, destructive patterns flagged. | ✅ |
| Running applications through NSWorkspace | ✅ |
| System volume | ✅ |
| Music and Spotify control. macOS asks once for Automation permission. | 🟡 |

There are no messaging, purchase or software-install tools. Install commands typed into the terminal are flagged and need approval.

### 7. Diagnostics

| Metric | Status |
| --- | --- |
| CPU, RAM used and available, storage, battery and power source, network throughput and status, running applications, uptime, busiest processes | ✅ (live) |
| History charts for CPU, memory and network | ✅ (live) |

- **Unavailable metrics:** shown as "unavailable", never estimated.
- **Wi-Fi name:** macOS withholds it without Location permission, so it is shown as unavailable rather than "REDACTED".

### 8–11. Modes, briefing, settings, visuals

| Requirement | Status |
| --- | --- |
| Four modes with distinct visuals, tool sets and effort | ✅ (unit and end-to-end tests) |
| Briefing panel with real sources and explicit unavailable sections | ✅ (end-to-end test). Calendar and Reminders sections 🔑 until you grant access. |
| Settings sections | ✅ Providers, Voice, System, Memory, Appearance |
| Setting areas covered | ✅ Permissions, integrations, scripts, notifications, retention, personalization, themes (Arc lab, Mark armor, Stealth), accents, animation intensity |
| Native notifications | 🟡 Due tasks, low battery, replies while hidden, failed actions. Implemented, but not observed live in this session. |

### Measured voice results

These are on synthesized speech using macOS voices.

**Wake word** (`npm run test:bench`, 10 macOS voices, normal and quiet speech, Whisper base.en verification):

| | Wake model alone | With Whisper verification |
| --- | --- | --- |
| "Hey JARVIS" detected | 74 / 80 (92.5%) | 70 / 80 (87.5%) |
| False wakes on 160 other sentences | 3 (all "Hey Travis") | **0** |

Most misses were "Hey, Jarvis" said with a pause. Verification now uses small.en, which should confirm more real wakes than base.en did. That rerun has not been measured yet: it stalled because the GPU was busy with the running app.

**Speech recognition** (32 sentences across 4 voices, with and without background noise at about 10 dB):

| Model | Clean error rate | Noisy error rate | Time per command (M4) |
| --- | --- | --- | --- |
| base.en (old default) | 3.4% | 14.8% | 0.1 s |
| **small.en (new default)** | 3.7% | **5.0%** | 0.3 s |
| large-v3-turbo ("Maximum") | 2.8% | 4.9% | 1.6–1.8 s |


### GroqCloud and Fish Audio (provider + voice upgrade)

| Requirement | Status | Evidence |
| --- | --- | --- |
| GroqCloud as default AI provider through its OpenAI-compatible API, streaming, history, memory, model picker | ✅ / 🔑 | Unit test: a real Groq request with a bad key is rejected and the status shows `error`, never online. A successful conversation needs your key: run `npm run test:live`. |
| Rate-limit handling with exponential backoff | ✅ | Unit test against a local OpenAI-compatible server returning 429 with `Retry-After` twice: JARVIS waits, reports "retrying in N s" on the activity line, then streams the reply. Malformed tool calls from Groq get one automatic retry. |
| Groq speech recognition with on-device fallback | ✅ / 🔑 | Unit test: with a rejected Groq key, transcription falls back to on-device Whisper, still transcribes correctly, and the status shows `error` with that fallback. |
| Fish Audio TTS: key, voice browser, voice ID, previews, speed, latency, model | ✅ / 🔑 | Unit test: a real bad-key request is rejected. The real public voice library is searched (end-to-end test selects a voice). Sample previews play through the normal audio path. Synthesis with a valid key: `npm run test:live`. |
| Speaking animation while generating, and waveform synced to real audio | ✅ | Generating events are tested. The waveform reads the actual playback analyser. |
| Interruptible speech and playback controls | ✅ | Barge-in is covered by the voice-flow tests. Pause, resume, skip, stop and volume use the Web Audio graph. |
| Provider failure and recovery | ✅ | A Fish failure falls back to real macOS audio (unit test decodes the clips). A Groq STT failure falls back to on-device Whisper. Statuses recover to `online` after a successful call. |
| Independent connection status for AI, voice and transcription | ✅ | Settings → AI Providers shows three status cards, each with its own test. The top bar has AI and Fish chips. |
| Full live pipeline (wake → Groq STT → Groq reply → Fish speech → barge-in) | 🔑 | `GROQ_API_KEY=… FISH_API_KEY=… npm run test:live` runs it end to end, checking that the reply contains "Paris" and that real Fish MP3 audio is produced. Not run yet: no keys were available. |

### Not yet verified, and how to check

1. **Groq and Fish Audio.**
   - Add both keys, then click **Test connection** and **Test & speak** in Settings → AI Providers.
   - Then run `GROQ_API_KEY=… FISH_API_KEY=… npm run test:live`. It runs the whole voice pipeline with real services.
2. **Research.** Add a Tavily key, then run Intel → Company → "Anthropic".
3. **Calendar and Reminders.** Grant access, then say "Create a reminder for tomorrow at nine to test JARVIS" and check the Reminders app.
4. **Your real voice in your room.** If JARVIS wakes too easily, raise Wake sensitivity. If it misses you, lower it. For the best accuracy, choose **Maximum** in Voice → Accuracy.

---

## Security model

- **Explicit permissions.** Each capability has a risk tier, and you can set each to Allow, Ask first or Disable:
  - **Safe** capabilities run automatically.
  - **Confirm** capabilities are configurable.
  - **Always ask** capabilities can be disabled but never set to run silently.
- **Command mode gating.** Terminal, scripts, moving files and moving to Trash are offered to the model only in Command mode.
- **Path-aware escalation.**
  - Files outside your allowed folders require approval.
  - Sensitive paths are flagged: `~/.ssh`, `.env`, keychains and JARVIS's own data.
  - Overwrites always ask.
- **Shell safety.**
  - Dangerous patterns are highlighted with reasons: `rm`, `sudo`, redirects, curl piped into a shell, force-push, installers, network tools.
  - Child processes run with API keys and tokens removed from their environment.
- **Files are never deleted permanently.** They go to the Trash.
- **No outward actions.** There are no tools to send messages, buy things, or contact anyone.
- **Hardened app shell.**
  - The renderer is sandboxed with context isolation.
  - IPC is limited to an allow-list.
  - A strict Content Security Policy is applied in the packaged app.
  - Navigation is locked, and external links open in your browser.

## Architecture

```
Renderer (React · Tailwind · Framer Motion)                 Main process (TypeScript)
  Core canvas · Comms · Intelligence Centre      typed      ProviderManager (single status) → Anthropic | OpenAI | custom
  Diagnostics · Agenda · Briefing · Settings  ◄──IPC──►     Orchestrator (streaming tool loop, approvals, memory)
  Mic: AudioWorklet 16 kHz (+waveform)                      IntelService (background research → reports)
  Speaker: TTS clips (echo-cancelled, analysed)             Tools (41) · permissions · activity log · notifier
                                                            Voice: openWakeWord → Whisper verify → Silero VAD → Whisper STT → TTS
                                                            SQLite (Drizzle, FTS5, migrations) · Keychain vault
                                                            jarvis-native (Swift: EventKit, PDFKit, NSWorkspace)
```

The plan and findings behind 2.0 are in [docs/UPGRADE_PLAN.md](docs/UPGRADE_PLAN.md).

### Tests

| Command | What runs |
| --- | --- |
| `npm test` | Unit and integration tests, including the real voice models, live weather, RSS, system metrics and a live check that a bad key is rejected. |
| `npm run test:e2e` | 15 end-to-end tests that drive the real Electron app. |
| `npm run test:live` | Real Claude tests. Requires `ANTHROPIC_API_KEY`. |
| `npm run test:bench` | Wake-word and speech-recognition benchmarks. |
| `npm run selftest` | Checks the voice stack inside the packaged `.app`. |

### Troubleshooting

- **`bad option: --remote-debugging-port`.** Your editor's terminal sets `ELECTRON_RUN_AS_NODE`. Use the npm scripts, which clear it.
- **Calendar shows "denied".** Use the button in Settings → System to open Privacy & Security → Calendars and Reminders. Running from source, the app is listed as "Electron".
- **Your data** lives in `~/Library/Application Support/JARVIS/jarvis.db`. Deleting the file resets JARVIS.
