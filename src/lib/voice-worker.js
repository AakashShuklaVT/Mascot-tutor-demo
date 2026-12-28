// THE VOICE MODEL: Kitten TTS 2 Nano turns text into sound, in the background. It is a 17 MB
// download and runs on the ordinary processor, so it leaves the graphics chip to the 3D scene.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
import { Language } from 'https://cdn.jsdelivr.net/npm/@met4citizen/headtts@2.0.0/modules/language-en-us.mjs';

const MODEL = 'https://huggingface.co/KittenML/kitten-tts-2-nano/resolve/main/';
const DICTIONARY = 'https://cdn.jsdelivr.net/npm/@met4citizen/headtts@2.0.0/dictionaries/en-us.txt';
const RATE = 24000, END = 10; // samples a second; the code that ends a sentence
let session, codes, style, words;

// Download once, then keep it in the browser for next time.
async function stored(url, onProgress) {
  const cache = await self.caches?.open('maya-voice').catch(() => null), saved = await cache?.match(url);
  if (saved) return saved.arrayBuffer();
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`Could not download the voice (${reply.status})`);
  const total = +reply.headers.get('content-length') || 0, parts = []; let loaded = 0;
  for (const reader = reply.body.getReader(); ;) {
    const { done, value } = await reader.read(); if (done) break;
    parts.push(value); loaded += value.length; if (total) onProgress?.(Math.min(1, loaded / total));
  }
  const file = await new Blob(parts).arrayBuffer();
  await cache?.put(url, new Response(file)).catch(() => {}); // a full disk must not stop the voice
  return file;
}

const jobs = {
  async load({ voice, model = `${MODEL}kitten_tts_2_nano_en.onnx` }) {
    words = new Language();
    const [file, vocab, pack] = await Promise.all([
      stored(model, (value) => postMessage({ type: 'progress', value })),
      stored(`${MODEL}vocab.json`), stored(new URL(voice, location.origin).href), words.loadDictionary(DICTIONARY),
    ]);
    codes = JSON.parse(new TextDecoder().decode(vocab)); style = new Float32Array(pack);
    if (self.crossOriginIsolated) ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 1);
    session = await ort.InferenceSession.create(file, { executionProviders: ['wasm'] });
  },

  // Returns the sound, plus when each speech sound happens (in milliseconds) for the lip sync.
  async speak({ text, speed }) {
    const { phonemes, metadata } = words.generate(text);
    const ids = [0], place = []; // place: which code belongs to each speech sound
    for (const p of phonemes) { place.push(ids.length); if (codes[p]) ids.push(codes[p]); }
    place.push(ids.length); ids.push(END, 0);
    const row = Math.min(ids.length - 1, style.length / 256 - 1) * 256; // the voice differs with sentence length
    const out = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      style: new ort.Tensor('float32', style.slice(row, row + 256), [1, 256]),
      speed: new ort.Tensor('float32', [speed], [1]),
    });
    const audio = Float32Array.from(out.waveform.data), lengths = Array.from(out.durations.data, Number);
    const ms = audio.length / RATE * 1000 / lengths.reduce((a, b) => a + b, 0), starts = [0];
    for (const n of lengths) starts.push(starts.at(-1) + n * ms);
    const at = (i) => starts[place[i]];
    const vtimes = metadata.vtimes.map(at), ends = metadata.vdurations.map(at);
    return { audio, rate: RATE, phonemes: metadata.phonemes, vtimes, vdurations: ends.map((e, i) => e - vtimes[i]) };
  },
};

let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const result = await jobs[data.job](data);
      postMessage({ type: 'done', id: data.id, result }, result?.audio ? [result.audio.buffer] : []);
    } catch (e) { postMessage({ type: 'failed', id: data.id, error: e?.message || String(e) }); }
  });
};
