# JARVIS Voice Engine

JARVIS speaks with one consistent voice everywhere: the **JARVIS Original Voice** (British Cinematic AI). The
JARVIS Voice Engine generates it on the Mac. It needs no key and no network, and the voice is the same in
every session.

## Choosing the model (tested on this Mac: M4, 16 GB)

| Candidate | Result |
| --- | --- |
| **Kokoro-82M v1.0** (Apache-2.0) | **Selected.** It runs on onnxruntime-node, which JARVIS already ships, so it adds no new native runtime. It has British voices whose style vectors can be blended into an original voice. Measured results are below. |
| VoxCPM2 | Not run. It needs PyTorch on Python 3.10 or newer; this Mac has Python 3.9.6 and no PyTorch. A separate Python and PyTorch install (several GB) would be needed just to run it alongside JARVIS. |
| NeuTTS Air | Not run, for the same reason: it needs PyTorch for its codec. It is also built around cloning a reference voice, and that recording would itself need to be original and licensed. |
| macOS `say` (Daniel) | Kept as the **fallback**: always available, on-device, British. |

These are the Kokoro measurements, one process per model, on 13 s of speech:

| Kokoro model | Size | Real-time factor | Memory after load | Peak memory (13 s of speech in one pass) | Difference from full precision |
| --- | --- | --- | --- | --- | --- |
| **q8f16 (standard)** | 86 MB | 0.142 | +191 MB | +739 MB | 0.57–0.63 dB |
| int8 quantized | 92 MB | 0.142 | +176 MB | +732 MB | 0.44–0.76 dB |
| full precision (high) | 326 MB | 0.338 | +445 MB | +1,018 MB | — |

The difference column is the mean absolute difference of time-averaged log spectra against the full-precision
output, for the same text and voice. The engine synthesises sentence by sentence, so peaks in normal use are
much lower (see below).

## The voice

**Identity.** `src/main/voice/engine/identity.ts` holds JARVIS's identity:
- it is versioned and independent of any provider;
- it describes what JARVIS sounds like;
- for each provider, it records how that provider realises the voice.

**The Kokoro realisation** blends three of Kokoro's British male style vectors: **Lewis 60%, George 25% and
Daniel 15%**. The weights were chosen by measuring candidate blends on this Mac:

| Candidate | Median pitch | Intonation spread | Spectral centroid |
| --- | --- | --- | --- |
| Lewis alone | 99 Hz | 1,184 cents (wide pitch swings) | 469 Hz |
| **The chosen blend** | 124 Hz (medium-low) | 559 cents (the most controlled of the candidates) | 316 Hz (smooth) |

**The character stage** then adds:
- a +2 dB presence shelf at 4.5 kHz;
- +1 dB of warmth at 180 Hz;
- a faint 1.1 ms feed-forward resonance, which gives the subtle synthetic precision (adjustable as
  "Character").

It ends with loudness normalisation to −18 LUFS and a peak ceiling.

The result is an original voice: no stock voice sounds like it, and it imitates no actor or existing character.

**Delivery profiles.** Each profile adjusts pace, pauses and level. Kokoro has no emotion controls, so none are
faked.

| Profile | Speed | Gap between sentences | Level |
| --- | --- | --- | --- |
| Conversation | 1.00 | 180 ms | 0 dB |
| Briefing | 0.95 | 320 ms | +0.5 dB |
| Critical | 1.06 | 140 ms | +2 dB |
| Casual | 1.03 | 160 ms | 0 dB |
| Research | 0.93 | 300 ms | 0 dB |

Briefings automatically use the briefing profile.

## Architecture

```
text → speakable (markdown, URLs) → pronunciation (rules + custom entries) → British phonemes (eSpeak NG, WASM)
     → Kokoro-82M (ONNX, 2 threads) with the JARVIS style blend → profile pauses → character → WAV
     → cache (short phrases, 48 MB LRU) → SpeechService (sentence pipeline) → window playback (barge-in)
```

| Module | File |
| --- | --- |
| Voice identity, delivery profiles, character | `engine/identity.ts` |
| Text to speech (Kokoro on ONNX Runtime) | `engine/kokoro.ts` |
| Pronunciation manager | `engine/pronunciation.ts`, plus the `voice_pronunciations` table (migration 0041) |
| Model files (download, SHA-256 check) | `engine/models.ts` |
| Engine: queue, cache, stats, idle unload (10 min) | `engine/engine.ts` |
| Integration: status, fallback | `voice/services.ts` (`jarvis` engine; macOS fallback) |
| Streaming | `voice/speech.ts` (sentence pipeline; profiles via `say(text, profile)` / `sink(profile)`) |
| Diagnostics | `diagnostics.ts` → `diagnoseVoice` |

The documented interface for every module is `JarvisVoiceEngine.synthesize(text, signal?, { profile? })`, which
returns a WAV clip. In practice, modules call `speech.say(text, profile)`.

## Pronunciation

The pronunciation manager handles:
- dates in British order;
- times, money (dollars, pounds and euros, with scales) and per cent;
- ordinals and years the British way;
- units, with British spelling;
- stock tickers, spoken letter by letter;
- acronyms, in their conventional spoken form (Nasa, Jarvis, sequel and C P U);
- hockey terms (xG, GSAx, N H L) and symbols.

Custom entries, such as names, companies and players, are stored either as a respelling or as exact IPA. They
override every other rule.

## Measured performance (the production engine on this Mac, standard quality)

| Measure | Result |
| --- | --- |
| Model load | 0.67–0.68 s (lazy, on first speech) |
| First sentence when cold (load + synthesis) | 1.2 s |
| Next sentence (about 3.5 s of speech) | 0.48–0.55 s |
| Real-time factor | 0.13–0.15 (7–8× faster than speech) |
| Memory | +280 MB with the model loaded. An 87–98 s answer generated sentence by sentence did not grow it further. |
| Long text | 98 s of speech in 16.8 s |
| Cached repeat phrase | 0–1 ms |
| Cancelling | Takes effect after the sentence in progress (about 2.3 s on long sentences). Playback stops immediately. |
| Consistency | A fresh session produces byte-identical audio for the same text. Pitch is 114–130 Hz across all profiles. |
| Offline | Generation made no network calls (tested with fetch blocked). |

## Tests

| Test file | What it covers |
| --- | --- |
| `tests/unit/voice-pronunciation.test.ts` | Pronunciation rules, identity and profiles (no model) |
| `tests/unit/voiceengine.test.ts` | The system group, on the real model with `JARVIS_KOKORO_DIR`: British phonemes, identity, determinism, profiles, long text, interruption, cache, offline |
| `tests/unit/kokoro-eval.test.ts`, `kokoro-mem.test.ts` | The model and voice selection measurements above |
| `tests/e2e/voice-engine.spec.ts` | The real app with the model: TEST VOICE, spoken replies arriving as JARVIS-voice WAV through the pipeline, custom pronunciation |
| `tests/e2e/app.spec.ts` | Settings panel without the model (honest status, fallback) and the Fish Audio → JARVIS voice upgrade |
| `tests/unit/groq.test.ts` | Without the voice model, speech still works through the macOS voice |

## Licences

- **Kokoro-82M weights:** Apache-2.0.
- **phonemizer.js:** Apache-2.0. It embeds eSpeak NG, which is GPL-3.0. That is fine for personal use; review
  it before any commercial redistribution of JARVIS.

## Removed: Fish Audio

All of the following were removed:
- `voice/fish.ts`;
- the Fish Audio settings, secret name and `FISH_API_KEY` environment variable;
- the voice library search and sample-preview RPCs;
- the Fish Audio HTTP diagnostics;
- the Fish Audio tests.

On first launch, saved settings move to the JARVIS voice. The old `voice.fish` block is removed from the stored
settings, and the stored Fish Audio key is deleted from JARVIS's key store without being read.
