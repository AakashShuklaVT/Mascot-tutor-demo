// THE VOICE AND LIP SYNC: turns text into sound plus a timeline of mouth shapes.
import { makeTrack, mouthSince } from './lipsync.js';

const VOICE = 'serena'; // or 'grace', which is lower and calmer (files in public/voice)
const SPEED = 0.95, PITCH = 1; // speak slowly and clearly; a higher PITCH sounds more like a cartoon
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
  premade = new Map(); // sentences whose sound was made in advance
  making = Promise.resolve();

  constructor(face) {
    this.face = face; this.engine = 'browser'; this.turn = 0;
    this.chain = Promise.resolve();
  }

  // Call from a click: browsers only allow sound after the user does something.
  unlock() { this.ctx ??= new AudioContext(); return this.ctx.resume(); }

  // Can run before the first click: it prepares sound without playing any. It makes the greeting
  // in advance, so Maya can say hello at once.
  async loadNatural(greeting, onProgress) {
    this.ctx ??= new AudioContext();
    const worker = new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' });
    const waiting = new Map(); let next = 0;
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') return onProgress(data.value);
      const job = waiting.get(data.id); waiting.delete(data.id);
      if (data.type === 'done') job.resolve(data.result); else job.reject(new Error(data.error));
    };
    const fail = (message) => { for (const j of waiting.values()) j.reject(new Error(message)); waiting.clear(); };
    worker.onerror = (e) => fail(e.message || 'The voice could not start');
    this.run = (job, data) => new Promise((resolve, reject) => {
      const id = ++next; waiting.set(id, { resolve, reject }); worker.postMessage({ job, id, ...data });
    });
    // Never leave the child waiting forever: if nothing happens for 45 seconds, the backup voice takes over.
    let limit; const alive = () => { clearTimeout(limit); limit = setTimeout(() => fail('The voice took too long to start'), 45000); };
    const progress = onProgress; onProgress = (v) => { alive(); progress(v); };
    alive();
    try {
      await this.run('load', { voice: `/voice/${VOICE}.bin` }); alive();
      for (const s of split(greeting)) { this.premade.set(s, await this.make(s)); alive(); }
    } catch (e) { worker.terminate(); throw e; } finally { clearTimeout(limit); }
    this.engine = 'natural';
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
    const audio = this.engine !== 'natural' ? null : this.making = this.making.then(() => (
      turn === this.turn ? this.premade.get(text) ?? this.make(text) : null)).catch((e) => { console.warn(e); return null; });
    this.chain = this.chain.then(async () => {
      if (turn !== this.turn) return;
      const clip = await audio;
      if (turn !== this.turn) return;
      onStart?.();
      return clip ? this.#play(clip) : this.#browserSpeak(text);
    }).catch((e) => console.warn('Voice problem:', e));
  }

  stop() {
    this.turn++;
    try { this.source?.stop(); } catch { /* already stopped */ }
    window.speechSynthesis?.cancel();
    this.endBrowser?.();
    this.face.mouth = null; this.face.setViseme('sil');
  }

  // Natural voice: the mouth follows the sound itself (see lipsync.js).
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

  // Backup voice: built into the computer. It gives no mouth data, so we estimate it from spelling.
  #browserSpeak(text) {
    return new Promise((resolve) => {
      const words = [...text.matchAll(/[a-z0-9']+/gi)].map((m) => ({ at: m.index, shapes: guessVisemes(m[0]) }));
      const perShape = 82; let timer, limit, done = false;
      const finish = () => {
        if (done) return; done = true;
        clearTimeout(timer); clearTimeout(limit); this.face.setViseme('sil'); resolve();
      };
      this.endBrowser = finish;
      const mouthWord = (n, then) => {
        clearTimeout(timer); let i = 0;
        const step = () => {
          if (done) return;
          const shapes = words[n]?.shapes || [];
          if (i < shapes.length) { this.face.setViseme(shapes[i++]); timer = setTimeout(step, perShape); }
          else { this.face.setViseme('sil'); then?.(); }
        };
        step();
      };
      const mouthAll = (n = 0) => { if (n < words.length) mouthWord(n, () => { timer = setTimeout(() => mouthAll(n + 1), 45); }); };

      const synth = window.speechSynthesis;
      // Only offline voices, so nothing is sent to an online speech service.
      const voice = synth?.getVoices().filter((v) => v.localService && v.lang.startsWith('en'))
        .sort((a, b) => /zira|female|samantha|susan/i.test(b.name) - /zira|female|samantha|susan/i.test(a.name))[0];
      const estimate = words.reduce((s, w) => s + w.shapes.length * perShape + 45, 400);
      // Some browsers block or lack a built-in voice. Then mouth the words along with the caption.
      let silent = false, started = false;
      const mime = () => {
        if (silent || started || done) return;
        silent = true; clearTimeout(limit); mouthAll(); limit = setTimeout(finish, estimate);
      };
      if (!voice) return mime();
      const speech = new SpeechSynthesisUtterance(text);
      Object.assign(speech, { voice, pitch: 1.15, rate: 0.95 });
      let boundaries = false;
      speech.onstart = () => { if (!silent) { started = true; mouthAll(); } };
      speech.onboundary = (e) => {
        if (silent || (e.name && e.name !== 'word')) return;
        boundaries = true;
        const n = words.findIndex((w) => w.at >= e.charIndex);
        if (n >= 0) mouthWord(n);
      };
      speech.onend = speech.onerror = () => (started ? finish() : mime());
      setTimeout(() => { if (!started && !done) { synth.cancel(); mime(); } }, 2500);
      limit = setTimeout(() => { if (!boundaries) finish(); }, estimate * 2 + 3000);
      synth.speak(speech);
    });
  }
}

// Rough spelling-to-mouth rules for the backup voice.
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
