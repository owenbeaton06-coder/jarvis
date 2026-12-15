# Sonic Intelligence — status

A JARVIS branch that analyses sound mathematically, explains it, and turns a sound, a melody, a MIDI idea or a
description into an original multi-instrument composition you can edit, mix, master and export.

## Implemented and operational (verified by tests)

| Area | What works | Verified by |
|---|---|---|
| Import | WAV and MIDI natively; MP3, AAC/M4A, FLAC, Ogg, WebM decoded in the window; MP3/AAC/FLAC/AIFF/CAF via Core Audio for files on disk and chat; microphone recording; originals kept; SHA-256 de-duplication; 15 min / 500 MB limits | unit + e2e (WAV, AAC through the window and through Core Audio) |
| Analysis | Peak/RMS/LUFS (BS.1770), crest, noise floor, DC, clipping; YIN pitch track, note and cents; partials, harmonicity, waveform shape, centroid, roll-off, flatness, bandwidth; ADSR estimate; onsets; tempo; segments; chroma and key; overtone chord; a **heuristic, labelled** sound type; interpretation | unit (beep → A4 440.0 Hz, notes C4–E6, a 5-note melody → 5 onsets) + e2e |
| Visuals | Interactive waveform (seek, hover, onsets, segments), spectrum (log axis, partials, hover note), spectrogram (one-hue ramp, hover), pitch track, timeline, piano roll, automation lane | e2e |
| Laboratory | FFT and STFT round trips, phase scrambling, additive resynthesis, biquad filters with response curve, convolution reverb, resampling, phase-vocoder time stretch, pitch shift; additive / subtractive / FM / wavetable / granular synthesis — each with an explanation of the maths and measurements | unit + e2e |
| Composition | 11 genres (classical, rock, progressive rock 7/8, jazz, electronic, orchestral, cinematic, ambient, metal, pop, experimental 5/4); key from the seed pitch (or the melody's notes); tempo folded into the genre range; motif from overtones / the seed's rhythm / a hummed melody / a MIDI idea; development; progressions; melody, counter-melody (parallel fifths/octaves repaired), voice-led harmony, pads, arpeggios, bass (walking in jazz), drums per style; your own sound as sampler and granular texture; text briefs; MIDI arranged as written or developed | unit (every genre coherent: no range violations, <20% out-of-key) + e2e |
| Signature workflow | Beep → analysis → interpretation → theme → parts → arrangement → render → mix/master → quality check → presentation with original-vs-final comparison; every step attributed to one of the seven agents | unit + e2e |
| Multitrack Studio | Timeline, piano roll (add/move/resize/delete), mute/solo, volume, pan, 3-band EQ, compression, reverb and delay sends, gain automation, instrument change, add/remove/rename tracks, regenerate a track or a section, transpose, tempo, master loudness/ceiling/glue, section looping, undo/redo, restore, named versions; every edit is an autosaved revision | unit + e2e |
| Mastering | Bus glue, loudness normalisation to target (default −14 LUFS), look-ahead limiter, true-peak trim (default −1 dBTP) | unit (−14 ±1.5 LUFS, no clipping, TP ≤ −0.9) |
| Export | WAV 16/24-bit, AAC (.m4a), General MIDI, stems (one WAV per track + mix) to `~/Music/JARVIS` or a chosen folder | unit + e2e |
| Jobs | Analysis, composition, render, preview, laboratory and generation jobs; progress; cancel (queued, or running — the worker is terminated); local jobs resume after a restart; paid cloud jobs are marked interrupted, never repeated automatically | unit + e2e |
| Retrieval | “The cinematic composition we created last week”: full-text search with date phrases (today, yesterday, this/last week/month, N days ago); compositions and sounds in the knowledge graph | unit + e2e |
| Agents | Sonic Engineer (director) + Audio Analyst, Music Theorist, Composer, Arranger, Sound Designer, Audio Engineer, Quality Evaluator in the Agent Workforce (added once to existing organisations), with `sonic_*` tools | unit |
| Licensing | Rights status per file (own / licensed / public domain / unknown / generated); compositions flag “check before publishing” when a seed's rights are unknown or generated; requests to reproduce existing songs are refused | unit |

## Models

| Model | Where | Key | Status |
|---|---|---|---|
| JARVIS DSP, composer, synthesis/mixing | this Mac | none | ready (self-tests in the Model Centre) |
| macOS Core Audio (`afconvert`) | this Mac | none | ready (decode MP3/AAC/FLAC/AIFF/CAF, encode AAC) |
| Chromium audio decoder | this Mac (window) | none | ready |
| ElevenLabs Sound Effects (`eleven_text_to_sound_v2`, `POST /v1/sound-generation`) | cloud | `elevenlabs` | integrated; uses plan credits; confirmation required |
| ElevenLabs Music (`music_v1`, `POST /v1/music`) | cloud | `elevenlabs` | integrated; paid plans; confirmation required |
| Stem separation | — | — | **unavailable**: needs a trained separation network (e.g. Demucs) and a PyTorch runtime; ElevenLabs offers voice isolation, not stems |
| Trained instrument recognition | — | — | **unavailable**: no classifier bundled; the labelled heuristic is shown instead |

The ElevenLabs calls were tested against a local stand-in with the same paths (key test, failures, success) — not
against the live service, because that spends credits. The first real generation is the live check.

## Limitations

- **MP3 export** is not offered: macOS has no MP3 encoder and none is bundled. WAV and AAC are.
- **Sound type** is a heuristic from measured features, labelled as such everywhere.
- **Composition** is rule-based music theory: original, coherent and editable, but not a neural music model. For
  model-generated music, use ElevenLabs Music from the Model Centre.
- **Instrument timbres** are synthesised (no sample libraries), so they sound synthetic next to recorded instruments.
- **Mix edits are heard after a render** (fast, on-device); there is no real-time playback engine.
- Ogg/Opus/WebM files on disk can't go through Core Audio; drop them into the window instead.
