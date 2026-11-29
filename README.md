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

## Operating modes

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
| "Remember that I take my coffee black." | It saves a long-term memory, which you can edit in Memory. |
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
| `npm run test:e2e` | 10 end-to-end tests that drive the real Electron app. |
| `npm run test:live` | Real Claude tests. Requires `ANTHROPIC_API_KEY`. |
| `npm run test:bench` | Wake-word and speech-recognition benchmarks. |
| `npm run selftest` | Checks the voice stack inside the packaged `.app`. |

### Troubleshooting

- **`bad option: --remote-debugging-port`.** Your editor's terminal sets `ELECTRON_RUN_AS_NODE`. Use the npm scripts, which clear it.
- **Calendar shows "denied".** Use the button in Settings → System to open Privacy & Security → Calendars and Reminders. Running from source, the app is listed as "Electron".
- **Your data** lives in `~/Library/Application Support/JARVIS/jarvis.db`. Deleting the file resets JARVIS.
