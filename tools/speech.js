// Gets the sound out of each recording, checks its words, and makes Maya's voice say the same sentences.
// Open it on the app's own address (port 5173), where the voice and listening models are already stored.
import { SENTENCES } from './sentences.js';
import { align } from '../src/lib/lipsync.js';

const say = (t) => { document.getElementById('status').textContent = t; };
const SAVE = 'http://localhost:5180/api/save?name=';
const save = (name, data) => fetch(SAVE + name, { method: 'POST', mode: 'no-cors', body: JSON.stringify(data) });
const pack = (x) => { const b = new Uint8Array(Int16Array.from(x, (v) => Math.max(-1, Math.min(1, v)) * 32767).buffer); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
async function to16k(buffer) {
  const ctx = new OfflineAudioContext(1, Math.ceil(buffer.duration * 16000), 16000), src = ctx.createBufferSource();
  src.buffer = buffer; src.connect(ctx.destination); src.start();
  return (await ctx.startRendering()).getChannelData(0);
}
const decoder = new OfflineAudioContext(1, 1, 48000);

window.human = async (files) => {
  const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2');
  env.allowLocalModels = false;
  const ears = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base.en', { device: 'wasm', dtype: 'q8' });
  const out = [];
  for (const [i, file] of files.entries()) {
    say(`Listening to ${file}`);
    const buffer = await decoder.decodeAudioData(await (await fetch(`/recordings/${file}`)).arrayBuffer());
    const pcm = await to16k(buffer), { text } = await ears(pcm);
    await save(`human-${String(i).padStart(2, '0')}.json`, { file, heard: text.trim(), pcm: pack(pcm) });
    out.push(`${i + 1}. ${text.trim()}`);
  }
  say('Finished listening'); return out;
};
window.maya = async () => {
  const { Voice } = await import('../src/lib/voice.js');
  const voice = new Voice({}); voice.ctx = new OfflineAudioContext(1, 1, 24000);
  await voice.loadNatural('Hello there.', (p) => say(`Voice ${Math.round(p * 100)}%`));
  const out = [];
  for (const [i, text] of SENTENCES.entries()) {
    say(`Speaking ${i + 1}`);
    const parts = (await voice.tts.synthesize({ input: text })).filter((m) => m.type === 'audio');
    const clip = parts[0].data, { sounds } = align(clip);
    await save(`maya-${String(i).padStart(2, '0')}.json`, { text, parts: parts.length, sounds, pcm: pack(await to16k(clip.audio)) });
    out.push(`${i + 1}. ${parts.length} ${sounds.map((s) => s.sound).join(' ')}`);
  }
  say('Finished speaking'); return out;
};
