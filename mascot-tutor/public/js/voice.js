// THE VOICE AND LIP SYNC: turns text into sound plus a timeline of mouth shapes.
import { HeadTTS } from '@met4citizen/headtts';

const CDN = 'https://cdn.jsdelivr.net/npm/@met4citizen/headtts@2.0.0';
const SPEED = 0.9, PITCH = 1.12; // speak slowly, then play slightly fast = higher, cartoon-like

export class Voice {
  constructor(mascot) {
    this.mascot = mascot; this.engine = 'browser'; this.turn = 0;
    this.chain = Promise.resolve();
  }

  // Call from a click: browsers only allow sound after the user does something.
  unlock() { this.ctx ??= new AudioContext(); return this.ctx.resume(); }

  async loadNatural(onProgress) {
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
    await tts.setup({ voice: 'af_heart', language: 'en-us', speed: SPEED, audioEncoding: 'wav' });
    await tts.synthesize({ input: 'Hello there.' }); // warm up, so the first real sentence is quicker
    this.tts = tts; this.engine = 'natural';
  }

  // Queue some text. Resolves when it has finished playing. Each sentence is made separately,
  // so the first can start playing while the next is still being prepared.
  say(text, onStart) {
    const sentences = text.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) || [text];
    sentences.forEach((s, i) => this.#queue(s.trim(), i ? null : onStart));
    return this.chain;
  }

  #queue(text, onStart) {
    const turn = this.turn;
    // Start making the sound now, even if an earlier sentence is still playing.
    const audio = this.engine === 'natural' ? this.tts.synthesize({ input: text }).catch(() => null) : null;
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
    this.mascot.setViseme('sil');
  }

  // Natural voice: exact timings arrive with the sound, so lips match precisely.
  #play({ audio, visemes, vtimes, vdurations }) {
    return new Promise((resolve) => {
      const source = this.source = this.ctx.createBufferSource();
      source.buffer = audio; source.playbackRate.value = PITCH; source.connect(this.ctx.destination);
      const startAt = this.ctx.currentTime + 0.03;
      let playing = true, i = 0;
      const tick = () => {
        if (!playing) return;
        const ms = (this.ctx.currentTime - startAt) * 1000 * PITCH;
        while (i + 1 < visemes.length && vtimes[i + 1] <= ms) i++;
        this.mascot.setViseme(ms >= vtimes[i] && ms <= vtimes[i] + vdurations[i] ? visemes[i] : 'sil');
        requestAnimationFrame(tick);
      };
      source.onended = () => { playing = false; this.mascot.setViseme('sil'); resolve(); };
      source.start(startAt); tick();
    });
  }

  // Backup voice: built into the computer. It gives no mouth data, so we estimate it from spelling.
  #browserSpeak(text) {
    return new Promise((resolve) => {
      const words = [...text.matchAll(/[a-z0-9']+/gi)].map((m) => ({ at: m.index, shapes: guessVisemes(m[0]) }));
      const perShape = 82; let timer, limit, done = false;
      const finish = () => {
        if (done) return; done = true;
        clearTimeout(timer); clearTimeout(limit); this.mascot.setViseme('sil'); resolve();
      };
      this.endBrowser = finish;
      const mouthWord = (n, then) => {
        clearTimeout(timer); let i = 0;
        const step = () => {
          if (done) return;
          const shapes = words[n]?.shapes || [];
          if (i < shapes.length) { this.mascot.setViseme(shapes[i++]); timer = setTimeout(step, perShape); }
          else { this.mascot.setViseme('sil'); then?.(); }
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
      Object.assign(speech, { voice, pitch: 1.5, rate: 0.95 });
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
