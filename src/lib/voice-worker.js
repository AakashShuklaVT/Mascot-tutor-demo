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

// His name is said the cute way: "squiiiishyyy". HOLD is how many times longer to hold each of its two vowels.
const NAME = /squishy+/gi, NAME_SOUNDS = 'skwˈɪʃi', HOLD = { 'ɪ': 2, i: 2.6 };

// Hold part of a sound for longer without changing its pitch: play it in short, overlapping pieces, moving
// through it slowly, and pick each piece so its waves line up with the one before. Returns the new sound.
function hold(x, from, to, times) {
  const size = 480, reach = 130, pieces = [x.slice(0, from)]; // 20 ms pieces; reach covers one wave of the voice
  const match = (a, near) => {
    let best = near, top = -Infinity;
    for (let b = Math.max(0, near - reach); b <= Math.min(x.length - size, near + reach); b++) {
      let same = 0, power = 1e-6;
      for (let i = 0; i < size; i += 2) { same += x[a + i] * x[b + i]; power += x[b + i] ** 2; }
      const score = same / Math.sqrt(power);
      if (score > top) { top = score; best = b; }
    }
    return best;
  };
  let at = from; // where the sound would carry on by itself
  const blend = (next) => { pieces.push(Float32Array.from({ length: size }, (_, i) => x[at + i] + (x[next + i] - x[at + i]) * i / size)); at = next + size; };
  const count = Math.round((to - from) * times / size) - 1;
  for (let k = 0; k < count; k++) blend(match(at, Math.round(from + k * size / times)));
  blend(match(at, to - size));
  pieces.push(x.slice(at));
  const out = new Float32Array(pieces.reduce((n, p) => n + p.length, 0));
  let n = 0; for (const p of pieces) { out.set(p, n); n += p.length; }
  return out;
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
  async speak({ text, speed, holds = HOLD }) {
    const { phonemes, metadata } = words.generate(text.replace(NAME, 'Squishy'));
    const vowels = []; // the two vowels of his name
    phonemes.forEach((_, i) => { if (phonemes.slice(i, i + 7).join('') === NAME_SOUNDS) vowels.push(i + 4, i + 6); });
    const ids = [0], place = []; // place: which code belongs to each speech sound
    phonemes.forEach((p, i) => {
      place.push(ids.length);
      for (const c of vowels.includes(i) && p === 'ɪ' ? 'ɪː' : p) if (codes[c]) ids.push(codes[c]);
    });
    place.push(ids.length); ids.push(END, 0);
    const row = Math.min(ids.length - 1, style.length / 256 - 1) * 256; // the voice differs with sentence length
    const out = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      style: new ort.Tensor('float32', style.slice(row, row + 256), [1, 256]),
      speed: new ort.Tensor('float32', [speed], [1]),
    });
    let audio = Float32Array.from(out.waveform.data); const lengths = Array.from(out.durations.data, Number);
    const ms = audio.length / RATE * 1000 / lengths.reduce((a, b) => a + b, 0), starts = [0];
    for (const n of lengths) starts.push(starts.at(-1) + n * ms);
    for (const v of vowels) {
      const a = starts[place[v]], b = starts[place[v + 1]], edge = (b - a) * 0.15, before = audio.length;
      const from = Math.round((a + edge) * RATE / 1000), to = Math.round((b - edge) * RATE / 1000);
      if (to - from < 700 || to > audio.length - 700) continue; // too short to hold
      audio = hold(audio, from, to, 1 + (holds[phonemes[v]] - 1) / 0.7);
      const longer = (audio.length - before) * 1000 / RATE;
      for (let i = place[v + 1]; i < starts.length; i++) starts[i] += longer; // later sounds, and their mouth shapes, move back
    }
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
