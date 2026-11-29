# JARVIS 2.0 upgrade plan

## Current state

**Architecture.** JARVIS is an Electron app with:

- **Main process (TypeScript):** the orchestrator, tools, voice pipeline, and SQLite through Drizzle.
- **Renderer:** React, Tailwind and Framer Motion.
- **Typed RPC bridge:** an allow-listed set of methods connecting the two.
- **Native helper:** a Swift binary that reads Calendar, Reminders and PDFs.

**Working and covered by tests:**

- Database, full-text search, and the key vault.
- The tool loop, permissions and approvals.
- The wake word, voice detection, and Whisper transcription with the base model.
- Speech output with the macOS voice.
- The system, weather and news integrations.
- The HUD and the end-to-end test suite.

## Findings from the local database (2026-11-29)

- **No AI key has ever been saved.** Every message failed with "No Anthropic API key is configured". Each failure appended a new error bubble, so the same error repeated down the chat.
- **The provider status chip only checked whether a key exists.** It never verified a connection.
- **Voice capture works, but transcription is poor.** The wake word and microphone capture worked from the real microphone. Transcripts like "Should RVing let me crack her?" show the base Whisper model is too weak for real rooms.
- **Battery readings had no single source.** The top bar didn't show battery, and the diagnostics panel used a different library reading than macOS uses.

## Stages

Each stage ends with tests passing and a commit.

1. **Provider system and status.**
   - Anthropic, OpenAI, and a custom OpenAI-compatible endpoint, with keys kept in the Keychain-backed vault.
   - A single provider-status source in the main process: unconfigured, untested, testing, online or error. It is verified by a real call at startup and whenever a key or model changes, and updated by real traffic.
   - One persistent banner in Comms instead of repeated errors. Sends are blocked while the provider is unconfigured or rejected, and a fix action is offered.
2. **Status consistency.**
   - One status model in the store covers the AI provider, microphone, wake word, network and battery.
   - Battery comes from `pmset` on macOS, the same source as the menu bar, and is used everywhere.
3. **Voice accuracy and control.**
   - Benchmark Whisper large-v3-turbo against base and make the better one the default.
   - Microphone device selection.
   - Microphone permission status with a link to System Settings.
   - Voice-activity-detection tuning and a visible listening indicator.
4. **Core redesign.**
   - A larger canvas core with concentric rings, rotating geometry, particles, input and output waveforms, and a pulsing energy core.
   - Six states: standby, listening, processing, speaking, executing (while approved tools run) and error.
   - An animation-intensity setting, with a performance budget of one canvas and no per-frame React renders.
5. **Comms panel.**
   - Sessions sidebar.
   - Attachments: images go to the model as vision input, and documents are extracted to text.
   - Copy, regenerate and save-to-notes on replies.
   - Stop generation and a live activity line.
   - Voice message input.
6. **Intelligence centre.**
   - Tasks gain search, lists and grouping.
   - Notes gain categories.
   - Memory gains category filters and a personalization profile.
   - Intel gains a research workspace with web, news, company, compare and document modes, saving reports with citations.
   - Activity gains filters and expandable details.
   - Database migration 2 adds the new columns and a reports table.
7. **Computer control.**
   - Local file search with Spotlight, scoped and permission-gated.
   - User-registered scripts.
   - Media control for Music and Spotify.
   - System volume control.
   - Reveal in Finder.
   - Running applications through NSWorkspace in the helper.
   - Permission manager grouped by capability.
8. **Diagnostics.** Storage, available memory, power source, history charts for CPU, memory and network, the running-apps list, and uptime. Metrics that aren't available are marked as such.
9. **Modes.** Standby, Voice, Intelligence and Command, each with its own visuals, tool set, effort level and prompt.
10. **Briefing.** A structured briefing data source with a dedicated panel. "Brief me" speaks a summary and opens the panel. Each section says when its source is unavailable.
11. **Settings.** Providers, voice and microphone, system (permissions, integrations and notifications), memory (retention and personalization), and appearance (theme, animation intensity and accent).
12. **Final report** in the README listing what is implemented, tested, partial, and awaiting credentials.
