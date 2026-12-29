// THE VOICE AND LIP SYNC: turns text into sound plus a timeline of mouth shapes.
import { makeTrack, mouthSince } from './lipsync.js';

const VOICE = 'serena'; // or 'grace', which is lower and calmer (files in public/voice)
const SPEED = 0.83, PITCH = 1.15; // a small cartoon voice. Above 1.2 the words get hard to understand. SPEED x PITCH = talking speed
const SCREEN_DELAY = 0.025; // seconds a new picture takes to appear on screen

const split = (text) => (text.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) || [text]).map((s) => s.trim());

// Where the talking starts and ends in a clip. Skipping the silence around it avoids long pauses.
function trim(audio) {
  const x = audio.getChannelData(0), rate = audio.sampleRate;
  let from = 0, to = x.length - 1;
  while (from < to && Math.abs(x[from]) < 0.005) from++;
  while (to > from && Math.abs(x[to]) < 0.005) to--;
  if (from >= to) return { from: 0, length: audio.duration };
  from = Math.max(0, from / rate - 0.06);
  return { from, length: Math.min(audio.duration, to / rate + 0.22) - from };
}

export class Voice {
  premade = new Map(); // sentences whose sound was made in advance, or is being made
  making = Promise.resolve();

  constructor(face) {
    this.face = face; this.turn = 0;
    this.chain = Promise.resolve();
  }

  // Call from a click: browsers only allow sound after the user does something.
  unlock() { this.ctx ??= new AudioContext(); return this.ctx.resume(); }

  // Can run before the first click: it prepares sound without playing any. It makes the greeting
  // in advance, so Squishyy can say hello at once. onProgress gets 1 only when all of that is done.
  async loadNatural(greeting, onProgress) {
    this.ctx ??= new AudioContext();
    const worker = new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' });
    const waiting = new Map(); let next = 0;
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') return onProgress(data.value * 0.9); // the last tenth is starting the model and making the greeting
      const job = waiting.get(data.id); waiting.delete(data.id);
      if (data.type === 'done') job.resolve(data.result); else job.reject(new Error(data.error));
    };
    const fail = (message) => { for (const j of waiting.values()) j.reject(new Error(message)); waiting.clear(); };
    worker.onerror = (e) => fail(e.message || 'The voice could not start');
    this.run = (job, data) => new Promise((resolve, reject) => {
      const id = ++next; waiting.set(id, { resolve, reject }); worker.postMessage({ job, id, ...data });
    });
    // Never leave the child waiting forever: if nothing happens for 90 seconds, offer to try again.
    let limit; const alive = () => { clearTimeout(limit); limit = setTimeout(() => fail('The voice took too long to start'), 90000); };
    const progress = onProgress; onProgress = (v) => { alive(); progress(v); };
    alive();
    try {
      await this.run('load', { voice: `/voice/${VOICE}.bin` }); onProgress(0.94);
      const parts = split(greeting);
      for (const [i, s] of parts.entries()) { this.premade.set(s, await this.make(s)); onProgress(0.94 + 0.06 * (i + 1) / parts.length); }
    } catch (e) { worker.terminate(); throw e; } finally { clearTimeout(limit); }
  }

  // Text -> { audio, phonemes, vtimes, vdurations }: the sound, and when each speech sound happens.
  async make(text) {
    const clip = await this.run('speak', { text, speed: SPEED });
    // The lip sync was tuned on 48,000 samples a second, so convert the sound to that.
    const room = new OfflineAudioContext(1, Math.ceil(clip.audio.length / clip.rate * 48000), 48000);
    const raw = room.createBuffer(1, clip.audio.length, clip.rate), player = room.createBufferSource();
    raw.copyToChannel(clip.audio, 0); player.buffer = raw; player.connect(room.destination); player.start();
    return { ...clip, audio: await room.startRendering() };
  }

  // Make some sentences in advance, while nothing else is going on. A new question stops it.
  async prepare(texts) {
    const { turn } = this;
    for (const text of texts.flatMap(split)) {
      await this.making;
      if (turn !== this.turn) return;
      if (this.premade.has(text)) continue;
      const sound = this.make(text); this.premade.set(text, sound);
      await sound.catch(() => this.premade.delete(text));
    }
  }

  // Queue some text. Resolves when it has finished playing. Each sentence is made separately,
  // so the first can start playing while the next is still being prepared.
  say(text, onStart) {
    split(text).forEach((s, i) => this.#queue(s, i ? null : onStart));
    return this.chain;
  }

  #queue(text, onStart) {
    const turn = this.turn;
    // Start making the sound now, even if an earlier sentence is still playing.
    // Sentences left over from an old answer are skipped, so a new question never waits for them.
    const make = () => (turn === this.turn ? this.premade.get(text) ?? this.make(text) : null);
    const audio = this.making = this.making.then(make).catch(make).catch((e) => { console.warn(e); return null; }); // two tries
    this.chain = this.chain.then(async () => {
      if (turn !== this.turn) return;
      const clip = await audio;
      if (turn !== this.turn) return;
      onStart?.();
      return clip ? this.#play(clip) : this.#mime(text);
    }).catch((e) => console.warn('Voice problem:', e));
  }

  stop() {
    this.turn++;
    try { this.source?.stop(); } catch { /* already stopped */ }
    this.endMime?.();
    this.face.mouth = null; this.face.setViseme('sil');
  }

  // The mouth follows the sound itself (see lipsync.js).
  #play(clip) {
    return new Promise((resolve) => {
      const { track } = makeTrack(clip), shape = {}, { from, length } = trim(clip.audio);
      let last = from * 1000;
      const source = this.source = this.ctx.createBufferSource();
      source.buffer = clip.audio; source.playbackRate.value = PITCH; source.connect(this.ctx.destination);
      const startAt = this.ctx.currentTime + 0.03;
      // The avatar calls this on every frame to ask what the mouth should look like now.
      const mouth = this.face.mouth = () => {
        // Sound takes time to reach the speakers, up to 0.2 s with Bluetooth, so wait for it.
        const heard = this.ctx.currentTime - (this.ctx.outputLatency || 0) + SCREEN_DELAY;
        const now = ((heard - startAt) * PITCH + from) * 1000, before = last;
        last = now;
        return mouthSince(track, before, now, shape);
      };
      source.onended = () => {
        // Let the delayed sound finish before the mouth stops, unless something else has started.
        setTimeout(() => { if (this.face.mouth === mouth) this.face.mouth = null; }, (this.ctx.outputLatency || 0) * 1000);
        resolve();
      };
      source.start(startAt, from, length);
    });
  }

  // If one sentence could not be made, mouth it silently with the caption. Squishyy never borrows another voice.
  #mime(text) {
    return new Promise((resolve) => {
      const shapes = (text.match(/[a-z0-9']+/gi) ?? []).flatMap((word) => [...guessVisemes(word), 'sil']); let timer;
      const finish = this.endMime = () => { clearTimeout(timer); this.face.setViseme('sil'); resolve(); };
      const step = (i) => { if (i >= shapes.length) return finish(); this.face.setViseme(shapes[i]); timer = setTimeout(step, 82, i + 1); };
      step(0);
    });
  }
}

// Rough spelling-to-mouth rules for sentences without sound.
const RULES = [
  [/^(oo|ew|ue|ui)/, 'U'], [/^(ow|oa|ough|aw|au|ou)/, 'O'], [/^(ee|ea|ie|ey)/, 'I'], [/^(ai|ay|ei)/, 'E'],
  [/^th/, 'TH'], [/^(ch|sh|j|tch)/, 'CH'], [/^(ph|f|v)/, 'FF'], [/^[pbm]+/, 'PP'], [/^(ck|k|c|g|q|x)/, 'kk'],
  [/^[sz]+/, 'SS'], [/^[td]+/, 'DD'], [/^[nl]+/, 'nn'], [/^r+/, 'RR'], [/^w/, 'U'],
  [/^a/, 'aa'], [/^e(?=.)/, 'E'], [/^[iy]/, 'I'], [/^o/, 'O'], [/^u/, 'U'], [/^[0-9]/, 'aa'],
];
export function guessVisemes(word) {
  let rest = word.toLowerCase(); const out = [];
  while (rest) {
    const rule = RULES.find(([re]) => re.test(rest));
    if (rule) { out.push(rule[1]); rest = rest.slice(rest.match(rule[0])[0].length); } else rest = rest.slice(1);
  }
  return out;
}
