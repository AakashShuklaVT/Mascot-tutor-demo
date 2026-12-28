// THE VOICE AND LIP SYNC: turns text into sound plus a timeline of mouth shapes.
import { makeTrack, mouthSince } from './lipsync.js';

const CDN = 'https://cdn.jsdelivr.net/npm/@met4citizen/headtts@2.0.0';
const SPEED = 0.95, PITCH = 1.03; // speak slowly and clearly; a higher PITCH sounds more like a cartoon
const SCREEN_DELAY = 0.025; // seconds a new picture takes to appear on screen

const split = (text) => (text.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) || [text]).map((s) => s.trim());

export class Voice {
  premade = new Map(); // sentences whose sound was made in advance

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
    // Loaded by address because the npm package's installer fails on Windows.
    const { HeadTTS } = await import(/* @vite-ignore */ `${CDN}/modules/headtts.mjs`);
    const tts = new HeadTTS({
      endpoints: ['webgpu', 'wasm'], dtypeWebgpu: 'q8f16', dtypeWasm: 'q8', // about 90 MB either way
      languages: ['en-us'], voices: ['af_heart'], audioCtx: this.ctx,
      workerModule: `${CDN}/modules/worker-tts.mjs`, dictionaryURL: `${CDN}/dictionaries/`,
    });
    // The library gives up after 10 quiet seconds, which slow PCs exceed while preparing
    // the model. Remind it that we are still working, for up to 3 minutes.
    const began = Date.now();
    const keepAlive = setInterval(() => {
      if (Date.now() - began < 180000) tts.ww?.onmessage?.({ data: { type: 'progress', data: {} } });
    }, 4000);
    try {
      await tts.connect(null, (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); });
    } finally { clearInterval(keepAlive); }
    const warmUp = async () => {
      await tts.setup({ voice: 'af_heart', language: 'en-us', speed: SPEED, audioEncoding: 'wav' });
      for (const s of split(greeting)) this.premade.set(s, await tts.synthesize({ input: s }));
    };
    // Never leave the child waiting forever: if this gets stuck, the backup voice takes over.
    let limit;
    const tooSlow = new Promise((_, reject) => { limit = setTimeout(() => reject(new Error('The voice took too long to start')), 90000); });
    try { await Promise.race([warmUp(), tooSlow]); } finally { clearTimeout(limit); }
    this.tts = tts; this.engine = 'natural';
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
    const audio = this.engine === 'natural' ? this.premade.get(text) ?? this.tts.synthesize({ input: text }).catch(() => null) : null;
    this.chain = this.chain.then(async () => {
      if (turn !== this.turn) return;
      const parts = (await audio)?.filter((m) => m.type === 'audio');
      if (turn !== this.turn) return;
      onStart?.();
      if (!parts?.length) return this.#browserSpeak(text);
      for (const part of parts) if (turn === this.turn) await this.#play(part.data);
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
      const { track } = makeTrack(clip), shape = {};
      let last = 0;
      const source = this.source = this.ctx.createBufferSource();
      source.buffer = clip.audio; source.playbackRate.value = PITCH; source.connect(this.ctx.destination);
      const startAt = this.ctx.currentTime + 0.03;
      // The avatar calls this on every frame to ask what the mouth should look like now.
      const mouth = this.face.mouth = () => {
        // Sound takes time to reach the speakers, up to 0.2 s with Bluetooth, so wait for it.
        const heard = this.ctx.currentTime - (this.ctx.outputLatency || 0) + SCREEN_DELAY;
        const now = (heard - startAt) * 1000 * PITCH, before = last;
        last = now;
        return mouthSince(track, before, now, shape);
      };
      source.onended = () => {
        // Let the delayed sound finish before the mouth stops, unless something else has started.
        setTimeout(() => { if (this.face.mouth === mouth) this.face.mouth = null; }, (this.ctx.outputLatency || 0) * 1000);
        resolve();
      };
      source.start(startAt);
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
