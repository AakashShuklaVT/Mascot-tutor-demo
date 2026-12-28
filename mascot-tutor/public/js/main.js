// THE CONDUCTOR: connects ears -> brain -> voice -> face.
import { Mascot, CHARACTERS } from './mascot.js';
import { Voice } from './voice.js';
import { Tutor, outputIsSafe } from './tutor.js';

const $ = (id) => document.getElementById(id);
const mascot = new Mascot($('canvas')), voice = new Voice(mascot), tutor = new Tutor();
let earsReady = false, brainReady = false, turn = 0, recorder = null, started = false;

// ---------- "How it works" panel ----------
const step = (name) => document.querySelector(`[data-step=${name}]`);
const light = (name, on) => step(name).classList.toggle('on', on);
const state = (name, text) => { step(name).querySelector('.state').textContent = text; };
function progress(name, value) {
  const bar = step(name).querySelector('progress');
  bar.hidden = value == null; bar.value = value ?? 0;
  if (value != null) state(name, value >= 1 ? 'Getting ready…' : `Loading ${Math.round(value * 100)}%`);
}
$('bars').innerHTML = ['aa', 'ee', 'ih', 'oh', 'ou'].map((s) => `<span><i data-shape="${s}"></i>${s}</span>`).join('');
const bars = [...document.querySelectorAll('[data-shape]')];
(function drawBars() {
  for (const bar of bars) bar.style.setProperty('--v', mascot.weights[bar.dataset.shape].toFixed(2));
  $('viseme').textContent = mascot.viseme;
  requestAnimationFrame(drawBars);
})();
for (const v of ['aa', 'E', 'I', 'O', 'U', 'PP', 'FF', 'sil']) {
  const b = document.createElement('button'); b.textContent = v;
  b.onclick = () => { hush(); mascot.setMood('talking'); mascot.setViseme(v); setTimeout(() => { if (mascot.mood === 'talking' && !step('voice').classList.contains('on')) { mascot.setMood('idle'); mascot.setViseme('sil'); } }, 1500); };
  $('shapes').append(b);
}
$('panelToggle').onclick = () => {
  const open = $('panel').classList.toggle('open');
  $('panelToggle').setAttribute('aria-expanded', open);
  $('panelToggle').textContent = open ? 'Close' : 'How it works';
};

// ---------- Background AI workers (one each, so they never block one another) ----------
function aiWorker(kind) {
  const worker = new Worker('./js/ai-worker.js', { type: 'module' });
  const waiting = new Map(); let next = 0;
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') return progress(kind, data.value);
    const job = waiting.get(data.id); if (!job) return;
    if (data.type === 'token') return job.onToken?.(data.text);
    waiting.delete(data.id);
    data.type === 'done' ? job.resolve(data.result) : job.reject(new Error(data.error));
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
let ears, brain;

async function loadEars() {
  ears = aiWorker('ears'); progress('ears', 0);
  try { await ears.run('loadEars'); earsReady = true; $('mic').disabled = false; state('ears', 'Ready'); hint('Tap the microphone and talk.'); }
  catch (e) { console.warn(e); state('ears', 'Not available'); hint('Listening is not available here, but you can type.'); }
  progress('ears', null);
}
async function loadVoice() {
  progress('voice', 0);
  try { await voice.loadNatural((v) => progress('voice', v)); state('voice', 'Kokoro ready'); $('swapVoice').hidden = false; }
  catch (e) { console.warn(e); state('voice', "Computer's voice"); }
  progress('voice', null);
}
$('swapVoice').onclick = () => { // Kokoro sounds better; the computer's voice answers sooner
  hush();
  const natural = voice.engine === 'natural';
  voice.engine = natural ? 'browser' : 'natural';
  state('voice', natural ? "Computer's voice" : 'Kokoro ready');
  $('swapVoice').textContent = natural ? 'Use the natural voice' : 'Use the faster computer voice';
};
$('loadBrain').onclick = async () => {
  $('loadBrain').disabled = true; progress('brain', 0);
  brain = aiWorker('brain');
  try { await brain.run('loadBrain', { warmUp: tutor.messages('Hello!', name()) }); brainReady = true; state('brain', 'Qwen ready'); $('loadBrain').hidden = true; }
  catch (e) { console.warn(e); state('brain', 'AI could not load'); hint(e.message); $('loadBrain').disabled = false; }
  progress('brain', null);
};

// ---------- Talking ----------
const name = () => mascot.character?.name ?? 'Finn';
const say = (text) => { $('bubble').textContent = text; };
const hint = (text) => { $('hint').textContent = text; };
function hush() { turn++; voice.stop(); brain?.stop(); mascot.setMood('idle'); for (const s of ['brain', 'voice', 'lips']) light(s, false); }

async function speak(sentence, mine) {
  if (mine !== turn) return;
  await voice.say(sentence, () => {
    if (mine !== turn) return;
    say(sentence); mascot.setMood('talking'); light('voice', true); light('lips', true);
  });
}

async function ask(input) {
  input = input.trim(); if (!input) return;
  hush(); const mine = turn;
  mascot.setMood('thinking'); light('brain', true); say('Hmm…'); hint(`You asked: ${input}`);
  const quick = tutor.quick(input, name(), brainReady);
  if (quick) {
    state('brain', `Used: ${quick.by}`); light('brain', false);
    tutor.remember(input, quick.text);
    await speak(quick.text, mine);
    if (mine === turn && quick.mood === 'happy') { mascot.setMood('happy'); mascot.hop(); await new Promise((r) => setTimeout(r, 1100)); }
  } else {
    state('brain', 'Used: Qwen AI');
    await askBrain(input, mine);
  }
  if (mine === turn) { mascot.setMood('idle'); light('brain', false); light('voice', false); light('lips', false); }
}

// Speak each sentence as soon as the AI finishes it, instead of waiting for the whole answer.
async function askBrain(input, mine) {
  let buffer = '', reply = '', blocked = false, last = Promise.resolve();
  const send = (sentence) => {
    sentence = sentence.replace(/[*_#`]|\p{Extended_Pictographic}/gu, '').trim();
    if (!sentence || blocked || mine !== turn) return;
    if (!outputIsSafe(sentence)) { blocked = true; brain.stop(); sentence = "Let's ask a grown-up about that one. Want to try a quiz instead?"; }
    reply += `${sentence} `; last = speak(sentence, mine);
  };
  try {
    await brain.run('think', { messages: tutor.messages(input, name()) }, [], (token) => {
      buffer += token;
      const cut = buffer.match(/^([\s\S]*?[.!?])\s+([\s\S]*)$/);
      if (cut) { send(cut[1]); buffer = cut[2]; }
    });
    // Only finish with a complete sentence: the length limit can cut one short.
    if (/[.!?]["']?\s*$/.test(buffer) || !reply) send(buffer);
    if (!reply) send("I'm not sure about that one. Can you ask it another way?");
  } catch (e) { console.warn(e); send('My brain got muddled. Can you ask again?'); }
  light('brain', false);
  if (mine === turn && !blocked) tutor.remember(input, reply.trim());
  await last;
}

// ---------- Listening ----------
async function startListening() {
  hush();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { hint('I need permission to use the microphone. You can also type.'); return; }
  const chunks = [], rec = new MediaRecorder(stream);
  const source = voice.ctx.createMediaStreamSource(stream), meter = voice.ctx.createAnalyser();
  source.connect(meter); const wave = new Float32Array(meter.fftSize);
  const began = performance.now(); let heard = false, quietSince = began;
  recorder = rec; rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop()); source.disconnect(); recorder = null;
    $('mic').classList.remove('live'); $('mic').setAttribute('aria-label', 'Talk'); mascot.micLevel = 0;
    mascot.setMood('thinking'); hint('Working out what you said…');
    let text = '';
    try { if (heard) text = await transcribe(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer()); } catch (e) { console.warn(e); }
    light('ears', false); state('ears', 'Ready');
    if (/[a-z0-9]/i.test(text)) ask(text);
    else { mascot.setMood('idle'); say("I didn't hear that. Can you try again?"); hint('Tap the microphone and talk.'); }
  };
  rec.start(); light('ears', true); state('ears', 'Listening'); mascot.setMood('listening');
  $('mic').classList.add('live'); $('mic').setAttribute('aria-label', 'Stop talking');
  say("I'm listening!"); hint('I stop when you go quiet, or tap again.');
  (function watch() { // stop by itself after a pause, or after 12 seconds
    if (recorder !== rec || rec.state !== 'recording') return;
    meter.getFloatTimeDomainData(wave);
    const level = Math.min(1, Math.sqrt(wave.reduce((s, v) => s + v * v, 0) / wave.length) * 9), now = performance.now();
    mascot.micLevel = level; $('mic').style.setProperty('--level', level);
    if (level > 0.13) { heard = true; quietSince = now; }
    if (now - began > 12000 || now - quietSince > (heard ? 1400 : 5000)) return rec.stop();
    setTimeout(watch, 50);
  })();
}
async function transcribe(bytes) {
  const reader = new OfflineAudioContext(1, 1, 16000); // Whisper expects 16,000 samples a second
  const audio = (await reader.decodeAudioData(bytes)).getChannelData(0).slice();
  return ears.run('listen', { audio }, [audio.buffer]);
}

// ---------- Buttons ----------
$('mic').onclick = () => (recorder ? recorder.stop() : startListening());
$('form').onsubmit = (e) => { e.preventDefault(); const text = $('text').value; $('text').value = ''; ask(text); };
$('ideas').onclick = (e) => { if (e.target.tagName === 'BUTTON') ask(e.target.textContent); };
async function choose(id) {
  await mascot.load(id);
  document.title = `Talk with ${name()}`;
  document.querySelectorAll('[data-character]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.character === id));
}
document.querySelectorAll('[data-character]').forEach((b) => {
  b.onclick = async () => { hush(); await choose(b.dataset.character); if (started) { mascot.wave(); const mine = turn; speak(`Hi! I'm ${name()}.`, mine).then(() => { if (mine === turn) hush(); }); } };
});
$('start').onclick = async () => {
  started = true; await voice.unlock();
  $('start').hidden = true; $('form').hidden = false; $('ideas').hidden = false; $('loadBrain').disabled = false;
  hint('My ears are loading. You can type or tap a question now.');
  state('voice', "Computer's voice"); loadEars(); loadVoice();
  const mine = ++turn; mascot.wave();
  await speak(`Hi! I'm ${name()}. What shall we learn today?`, mine);
  if (mine === turn) { mascot.setMood('idle'); light('voice', false); light('lips', false); }
};

try { await choose('shark'); $('start').disabled = false; $('start').textContent = `Wake up ${CHARACTERS.shark.name}`; }
catch (e) { console.error(e); say('The character could not load. Check your internet connection and refresh.'); $('start').textContent = 'Not loaded'; }

window.demo = { mascot, voice, tutor, ask, transcribe, get ready() { return { earsReady, brainReady, voice: voice.engine }; } }; // for testing
