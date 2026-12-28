// THE CONDUCTOR: connects ears -> brain -> voice -> face, and tells React what to show.
import { face } from './face.js';
import { Voice } from './voice.js';
import { Tutor, outputIsSafe, pick, THINKING } from './tutor.js';

export const NAME = 'Maya';
const GREETING = `Hi! I'm ${NAME}. What shall we learn today?`;

class Session {
  #listeners = new Set(); #turn = 0; #recorder = null; #ears; #brain;
  voice = new Voice(face); tutor = new Tutor();
  state = {
    started: false, listening: false, bubble: `Hi! Press the yellow button to say hello.`, hint: '',
    ears: { label: 'Off' }, brain: { label: 'Built-in answers' }, voice: { label: 'Off' }, // label, progress, ready
    voiceSettled: false, // true once we know which voice Maya will use
    active: {}, // which panel steps are lit up
  };

  // --- React reads the state through these two ---
  subscribe = (fn) => { this.#listeners.add(fn); return () => this.#listeners.delete(fn); };
  snapshot = () => this.state;
  #set(patch) { this.state = { ...this.state, ...patch }; this.#listeners.forEach((fn) => fn()); }
  #part(name, patch) { this.#set({ [name]: { ...this.state[name], ...patch } }); }
  #light(patch) { this.#set({ active: { ...this.state.active, ...patch } }); }

  // --- Starting up. Must come from a click, or the browser blocks sound ---
  async start() {
    await this.voice.unlock();
    this.#set({ started: true, hint: 'My ears are loading. You can type or tap a question now.' });
    this.#loadEars();
    const mine = ++this.#turn; face.wave();
    await this.#speak(GREETING, mine);
    if (mine === this.#turn) this.#rest();
  }

  async #loadEars() {
    this.#ears = this.#worker('ears');
    try {
      await this.#ears.run('loadEars');
      this.#part('ears', { label: 'Ready', ready: true, progress: null });
      this.#set({ hint: 'Tap the microphone and talk.' });
    } catch (e) {
      console.warn(e); this.#part('ears', { label: 'Not available', progress: null });
      this.#set({ hint: 'Listening is not available here, but you can type.' });
    }
  }

  // Runs as soon as the page opens. Maya waits for it, so she has the same voice from her first
  // word. The computer's own voice is only used if this one cannot load.
  async loadVoice() {
    if (this.state.voice.progress != null || this.state.voiceSettled) return;
    this.#progress('voice', 0);
    try {
      await this.voice.loadNatural(GREETING, (v) => this.#progress('voice', v));
      this.#part('voice', { label: 'Natural voice ready', ready: true, progress: null });
    } catch (e) { console.warn(e); this.#part('voice', { label: "Computer's voice", progress: null }); }
    this.#set({ voiceSettled: true });
  }

  async loadBrain() {
    this.#progress('brain', 0);
    this.#brain = this.#worker('brain');
    try {
      await this.#brain.run('loadBrain', { warmUp: this.tutor.messages('Hello!', NAME) });
      this.#part('brain', { label: 'AI brain ready', ready: true, progress: null });
    } catch (e) { console.warn(e); this.#part('brain', { label: 'AI could not load', progress: null }); this.#set({ hint: e.message }); }
  }

  swapVoice() {
    this.hush();
    const natural = this.voice.engine === 'natural';
    this.voice.engine = natural ? 'browser' : 'natural';
    this.#part('voice', { label: natural ? "Computer's voice" : 'Natural voice ready' });
  }

  #progress(name, value) {
    this.#part(name, { progress: value, label: value >= 1 ? 'Getting ready…' : `Loading ${Math.round(value * 100)}%` });
  }

  // Each AI model gets its own background worker, so they never block one another.
  #worker(kind) {
    this.#progress(kind, 0);
    const worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    const waiting = new Map(); let next = 0;
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') return this.#progress(kind, data.value);
      const job = waiting.get(data.id); if (!job) return;
      if (data.type === 'token') return job.onToken?.(data.text);
      waiting.delete(data.id);
      if (data.type === 'done') job.resolve(data.result); else job.reject(new Error(data.error));
    };
    worker.onerror = (e) => { for (const j of waiting.values()) j.reject(new Error(e.message || 'could not start')); waiting.clear(); };
    return {
      run: (job, data = {}, transfer = [], onToken) => new Promise((resolve, reject) => {
        const id = ++next; waiting.set(id, { resolve, reject, onToken });
        worker.postMessage({ job, id, ...data }, transfer);
      }),
      stop: () => worker.postMessage({ job: 'stop' }),
    };
  }

  // --- Answering ---
  #rest() { face.setMood('idle'); face.setViseme('sil'); this.#light({ brain: false, voice: false, lips: false }); }
  hush() { this.#turn++; face.busy = false; this.voice.stop(); this.#brain?.stop(); this.#rest(); }

  async #speak(text, mine) {
    if (mine !== this.#turn) return;
    await this.voice.say(text, () => {
      if (mine !== this.#turn) return;
      this.#set({ bubble: text }); face.setMood('talking'); this.#light({ voice: true, lips: true });
    });
  }

  async ask(input) {
    input = input.trim(); if (!input) return;
    this.hush(); const mine = this.#turn;
    face.setMood('thinking'); this.#light({ brain: true });
    this.#set({ bubble: 'Hmm…', hint: `You asked: ${input}` });
    const quick = this.tutor.quick(input, NAME, this.state.brain.ready);
    this.#part('brain', { label: `Used: ${quick ? quick.by : 'AI brain'}` });
    if (quick) {
      this.#light({ brain: false });
      this.tutor.remember(input, quick.text);
      await this.#speak(quick.text, mine);
      if (mine === this.#turn && quick.mood === 'happy') { face.setMood('happy'); await new Promise((r) => setTimeout(r, 1300)); }
    } else await this.#askBrain(input, mine);
    if (mine === this.#turn) this.#rest();
  }

  // Speak each sentence as soon as the AI finishes it, instead of waiting for the whole answer.
  async #askBrain(input, mine) {
    let buffer = '', reply = '', blocked = false, last = Promise.resolve();
    const send = (sentence) => {
      sentence = sentence.replace(/[*_#`]|\p{Extended_Pictographic}/gu, '').trim();
      if (!sentence || blocked || mine !== this.#turn) return;
      if (!outputIsSafe(sentence)) { blocked = true; this.#brain.stop(); sentence = "Let's ask a grown-up about that one. Want to try a quiz instead?"; }
      reply += `${sentence} `; last = this.#speak(sentence, mine);
    };
    this.#speak(pick(THINKING), mine); // fills the wait, like a person would
    face.busy = true;
    try {
      await this.#brain.run('think', { messages: this.tutor.messages(input, NAME) }, [], (token) => {
        buffer += token;
        const cut = buffer.match(/^([\s\S]*?[.!?])\s+([\s\S]*)$/);
        if (cut) { send(cut[1]); buffer = cut[2]; }
      });
      // Only finish with a complete sentence: the length limit can cut one short.
      if (/[.!?]["']?\s*$/.test(buffer) || !reply) send(buffer);
      if (!reply) send("I'm not sure about that one. Can you ask it another way?");
    } catch (e) { console.warn(e); send('My brain got muddled. Can you ask again?'); }
    if (mine === this.#turn) face.busy = false;
    if (mine !== this.#turn) return;
    this.#light({ brain: false });
    if (!blocked) this.tutor.remember(input, reply.trim());
    await last;
  }

  // --- Listening ---
  toggleMic() { if (this.#recorder) this.#recorder.stop(); else this.#listen(); }

  async #listen() {
    this.hush();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { this.#set({ hint: 'I need permission to use the microphone. You can also type.' }); return; }
    const chunks = [], rec = this.#recorder = new MediaRecorder(stream);
    const source = this.voice.ctx.createMediaStreamSource(stream), meter = this.voice.ctx.createAnalyser();
    source.connect(meter); const wave = new Float32Array(meter.fftSize);
    const began = performance.now(); let heard = false, quietSince = began;

    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop()); source.disconnect(); this.#recorder = null; face.micLevel = 0;
      face.setMood('thinking'); this.#set({ listening: false, hint: 'Working out what you said…' });
      let text = '';
      try { if (heard) text = await this.#transcribe(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer()); } catch (e) { console.warn(e); }
      this.#light({ ears: false }); this.#part('ears', { label: 'Ready' });
      if (/[a-z0-9]/i.test(text)) this.ask(text);
      else { face.setMood('idle'); this.#set({ bubble: "I didn't hear that. Can you try again?", hint: 'Tap the microphone and talk.' }); }
    };
    rec.start(); face.setMood('listening'); this.#light({ ears: true }); this.#part('ears', { label: 'Listening' });
    this.#set({ listening: true, bubble: "I'm listening!", hint: 'I stop when you go quiet, or tap again.' });

    const watch = () => { // stop after a pause, or after 12 seconds
      if (rec.state !== 'recording') return;
      meter.getFloatTimeDomainData(wave);
      const now = performance.now(), level = Math.min(1, Math.sqrt(wave.reduce((s, v) => s + v * v, 0) / wave.length) * 9);
      face.micLevel = level;
      if (level > 0.13) { heard = true; quietSince = now; }
      if (now - began > 12000 || now - quietSince > (heard ? 1400 : 5000)) rec.stop(); else setTimeout(watch, 50);
    };
    watch();
  }

  async #transcribe(bytes) {
    const reader = new OfflineAudioContext(1, 1, 16000); // Whisper expects 16,000 samples a second
    const audio = (await reader.decodeAudioData(bytes)).getChannelData(0).slice();
    return this.#ears.run('listen', { audio }, [audio.buffer]);
  }

  // For the "Try the mouth shapes" buttons
  tryShape(name) {
    this.hush(); const mine = this.#turn;
    face.setViseme(name);
    setTimeout(() => { if (mine === this.#turn) face.setViseme('sil'); }, 1500);
  }
}

export const session = new Session();
if (import.meta.env.DEV) window.demo = { session, face }; // handy in the browser console
