// SONIC INTELLIGENCE — the model registry. Local engines run on this Mac with no key. Cloud models are
// listed only where JARVIS has a real, tested integration written to the provider's published API
// (ElevenLabs, verified December 2026). Everything else that the field offers is listed as unavailable
// with the reason — no endpoint is invented and nothing is simulated.
export interface ModelEntry {
  id: string
  name: string
  provider: 'local' | 'elevenlabs' | 'none'
  kind: 'analysis' | 'composition' | 'synthesis' | 'codec' | 'generation' | 'separation' | 'recognition'
  local: boolean
  status: 'ready' | 'unavailable'
  /** Secret name in the Keychain vault (cloud models). */
  secret?: string
  apiModel?: string
  capabilities: string[]
  detail: string
  cost?: string
  licence?: string
  docs?: string
  unavailable?: string
}

export const SONIC_MODELS: ModelEntry[] = [
  {
    id: 'jarvis-dsp',
    name: 'JARVIS DSP analysis engine',
    provider: 'local',
    kind: 'analysis',
    local: true,
    status: 'ready',
    capabilities: ['FFT / STFT / spectrogram', 'YIN pitch tracking', 'spectral features', 'onsets and tempo', 'key (Krumhansl–Schmuckler)', 'BS.1770 loudness', 'heuristic sound type'],
    detail: 'Written in TypeScript and run in a worker thread. Measurements only: the sound-type label is a heuristic from measured features, not a trained classifier.'
  },
  {
    id: 'jarvis-composer',
    name: 'JARVIS composition engine',
    provider: 'local',
    kind: 'composition',
    local: true,
    status: 'ready',
    capabilities: ['motif from the seed sound', 'motif development', 'genre progressions (11 genres)', 'voice leading', 'counter-melody with parallel-fifth/octave checks', 'bass and drum writing', 'song form'],
    detail: 'Rule-based music theory (deterministic for a seed; any track or section can be regenerated). Not a neural model: it writes original music from rules and never reproduces existing works.'
  },
  {
    id: 'jarvis-synth',
    name: 'JARVIS synthesis, mixing and mastering',
    provider: 'local',
    kind: 'synthesis',
    local: true,
    status: 'ready',
    capabilities: ['additive', 'subtractive', 'FM', 'wavetable (from your sound)', 'granular (from your sound)', 'Karplus–Strong physical model', 'synthesized drums', 'EQ, compression, reverb, delay, automation', 'loudness-normalised mastering with a true-peak limiter'],
    detail: '20 instruments built from mathematics (no sample libraries), plus your own sound as a sampler and a granular texture.'
  },
  {
    id: 'coreaudio',
    name: 'macOS Core Audio (afconvert)',
    provider: 'local',
    kind: 'codec',
    local: true,
    status: 'ready',
    capabilities: ['decode MP3, AAC/M4A, FLAC, ALAC, AIFF, CAF', 'encode AAC (.m4a)'],
    detail: 'Built into macOS. MP3 encoding is not part of macOS, so MP3 export is not offered.'
  },
  {
    id: 'webaudio',
    name: 'Chromium audio decoder (window)',
    provider: 'local',
    kind: 'codec',
    local: true,
    status: 'ready',
    capabilities: ['decode MP3, AAC, FLAC, Ogg Vorbis/Opus, WebM, WAV', 'microphone recording'],
    detail: 'Used when you drop a file into Sonic Intelligence or record from the microphone.'
  },
  {
    id: 'elevenlabs-sfx',
    name: 'ElevenLabs Sound Effects',
    provider: 'elevenlabs',
    kind: 'generation',
    local: false,
    status: 'ready',
    secret: 'elevenlabs',
    apiModel: 'eleven_text_to_sound_v2',
    capabilities: ['text → sound effect (0.5–30 s)', 'looping'],
    detail: 'POST /v1/sound-generation. The result is decoded, analysed and can seed a composition.',
    cost: 'Uses credits from your ElevenLabs plan (charged per generation).',
    licence: 'Use is governed by your ElevenLabs plan; check that it covers your intended use (commercial use depends on the plan).',
    docs: 'https://elevenlabs.io/docs/api-reference'
  },
  {
    id: 'elevenlabs-music',
    name: 'ElevenLabs Music',
    provider: 'elevenlabs',
    kind: 'generation',
    local: false,
    status: 'ready',
    secret: 'elevenlabs',
    apiModel: 'music_v1',
    capabilities: ['text → instrumental music (3 s – 10 min)'],
    detail: 'POST /v1/music (instrumental). Useful as a reference or a layer; JARVIS’s own composer is separate and local.',
    cost: 'Uses credits from your ElevenLabs plan; music generation is available on paid plans.',
    licence: 'Governed by your ElevenLabs plan and its music terms; check them before publishing.',
    docs: 'https://elevenlabs.io/docs/api-reference'
  },
  {
    id: 'stem-separation',
    name: 'Stem separation (vocals / drums / bass / other)',
    provider: 'none',
    kind: 'separation',
    local: true,
    status: 'unavailable',
    capabilities: ['split a mixed recording into stems'],
    detail: 'Needs a trained source-separation network (e.g. Demucs). None is bundled, this Mac has no PyTorch runtime, and ElevenLabs offers voice isolation only, not stems.',
    unavailable: 'No source-separation model is installed. JARVIS’s own compositions export true stems (each track rendered separately).'
  },
  {
    id: 'instrument-recognition',
    name: 'Trained instrument recognition',
    provider: 'none',
    kind: 'recognition',
    local: true,
    status: 'unavailable',
    capabilities: ['name the instrument in a recording'],
    detail: 'Needs a trained audio classifier (e.g. an AudioSet model) that is not bundled. JARVIS reports a labelled heuristic sound type from measured features instead.',
    unavailable: 'No trained classifier installed; the heuristic sound type is shown instead and labelled as such.'
  }
]
