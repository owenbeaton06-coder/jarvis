// Downloads the on-device voice models into resources/models.
// Usage: npm run models [-- --small]   (--small also fetches whisper small.en, ~466 MB)
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'models')
mkdirSync(root, { recursive: true })

const OWW = 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1'
const WHISPER = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main'
const models = [
  { file: 'melspectrogram.onnx', url: `${OWW}/melspectrogram.onnx` },
  { file: 'embedding_model.onnx', url: `${OWW}/embedding_model.onnx` },
  { file: 'hey_jarvis_v0.1.onnx', url: `${OWW}/hey_jarvis_v0.1.onnx` },
  { file: 'ggml-base.en.bin', url: `${WHISPER}/ggml-base.en.bin` },
  { file: 'ggml-silero-v6.2.0.bin', url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin' }
]
// small.en (~490 MB) is the default: ~5% word error in noise at ~0.3 s on Apple Silicon
// (base.en: ~15%). large-v3-turbo is optional for maximum accuracy (~1.5 s per command).
models.push({ file: 'ggml-small.en.bin', url: `${WHISPER}/ggml-small.en.bin` })
// Sentence embeddings for semantic memory and file search (~23 MB, CPU).
// multi-qa variant: trained on question→answer pairs, so questions match stored statements.
const MINILM = 'https://huggingface.co/Xenova/multi-qa-MiniLM-L6-cos-v1/resolve/main'
models.push({ file: 'multi-qa-minilm-l6.onnx', url: `${MINILM}/onnx/model_quantized.onnx` }, { file: 'minilm-vocab.txt', url: `${MINILM}/vocab.txt` })
if (process.argv.includes('--max')) models.push({ file: 'ggml-large-v3-turbo-q5_0.bin', url: `${WHISPER}/ggml-large-v3-turbo-q5_0.bin` })

// The web server only needs the memory-search model.
const wanted = process.argv.includes('--server') ? models.filter((m) => /minilm/.test(m.file)) : models
for (const m of wanted) {
  const dest = join(root, m.file)
  if (existsSync(dest) && statSync(dest).size > 0) {
    console.log(`✓ ${m.file} (already present)`)
    continue
  }
  process.stdout.write(`↓ ${m.file} ... `)
  const res = await fetch(m.url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`Failed to download ${m.url}: HTTP ${res.status}`)
  const tmp = dest + '.part'
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
  renameSync(tmp, dest)
  console.log(`${(statSync(dest).size / 1e6).toFixed(1)} MB`)
}
console.log('Models ready in', root)
