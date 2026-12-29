// THE VOICE MODEL: Kitten TTS 2 Nano turns text into sound, in the background. It is a 17 MB
// download and runs on the ordinary processor, so it leaves the graphics chip to the 3D scene.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
import { Language } from 'https://cdn.jsdelivr.net/npm/@met4citizen/headtts@2.0.0/modules/language-en-us.mjs';

const MODEL = 'https://huggingface.co/KittenML/kitten-tts-2-nano/resolve/main/';
const DICTIONARY = 'https://cdn.jsdelivr.net/npm/@met4citizen/headtts@2.0.0/dictionaries/en-us.txt';
const ENGINE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm'; // runs the model
const RATE = 24000, END = 10; // samples a second; the code that ends a sentence
let session, codes, style, words;

// Every file the voice needs counts towards the loading percentage: [full size, size sent over the internet].
const SIZES = { model: [17364795, 17.4], engine: [14848852, 3.2], dictionary: [2792055, 1], pack: [522240, 0.5] };
const got = {};
function report(name, part) {
  got[name] = Math.min(1, part);
  let done = 0, all = 0;
  for (const [key, [, weight]] of Object.entries(SIZES)) { done += (got[key] ?? 0) * weight; all += weight; }
  postMessage({ type: 'progress', value: done / all });
}

// Download, and give up on this attempt if nothing arrives for 20 seconds.
async function download(url, name) {
  const stop = new AbortController(); let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(new Error('The download stopped')), 20000); };
  try {
    alive();
    const reply = await fetch(url, { signal: stop.signal });
    if (!reply.ok) throw new Error(`Could not download the voice (${reply.status})`);
    const parts = []; let loaded = 0;
    for (const reader = reply.body.getReader(); ;) {
      const { done, value } = await reader.read(); if (done) break;
      alive(); parts.push(value); loaded += value.length;
      if (name) report(name, loaded / SIZES[name][0]);
    }
    return await new Blob(parts).arrayBuffer();
  } finally { clearTimeout(timer); }
}

// Download once, then keep the file in the browser for next time. A weak connection gets three tries.
async function stored(url, name) {
  const cache = await self.caches?.open('maya-voice').catch(() => null), saved = await cache?.match(url);
  let file = await saved?.arrayBuffer();
  for (let tries = 1; !file; tries++) {
    try { file = await download(url, name); } catch (e) {
      if (tries === 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * tries));
    }
  }
  if (!saved) await cache?.put(url, new Response(file)).catch(() => {}); // a full disk must not stop the voice
  if (name) report(name, 1);
  return file;
}

const jobs = {
  async load({ voice, model = `${MODEL}kitten_tts_2_nano_en.onnx` }) {
    words = new Language();
    const [file, engine, dictionary, pack, vocab] = await Promise.all([
      stored(model, 'model'), stored(ENGINE, 'engine'), stored(DICTIONARY, 'dictionary'),
      stored(new URL(voice, location.origin).href, 'pack'), stored(`${MODEL}vocab.json`),
    ]);
    const link = URL.createObjectURL(new Blob([dictionary]));
    await words.loadDictionary(link); URL.revokeObjectURL(link);
    codes = JSON.parse(new TextDecoder().decode(vocab)); style = new Float32Array(pack);
    ort.env.wasm.wasmBinary = engine;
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
