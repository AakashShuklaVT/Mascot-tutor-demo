// Plays Maya's own sentences through the finished lip sync and checks what her lips would do.
import { mouthAt, makeTrack } from '../src/lib/lipsync.js';
import { SHAPES } from './maya-face.mjs';
import { read } from './match.mjs';
const EXTRAS = { jaw: ['jawOpen'], pucker: ['mouthPucker'], close: ['mouthClose'], tongueOut: [], tongueUp: [] };
const feature = (m, d) => Object.entries(m).reduce((s, [k, v]) => s + v * (EXTRAS[k] ?? [`viseme_${k}`]).reduce((a, n) => a + SHAPES[n][d], 0), 0);
let shut = 0, all = 0, most = 0, strange = 0; const gaps = [], opens = [], worst = [];
for (let i = 0; i < 20; i++) {
  const c = read(`maya-${String(i).padStart(2, '0')}.json`), b = Buffer.from(c.pcm, 'base64'), pcm = Float32Array.from(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), (v) => v / 32768);
  const heard = c.sounds.filter((s) => s.sound !== 'sil');
  const { track } = makeTrack({ audio: { getChannelData: () => pcm, sampleRate: 16000 }, phonemes: heard.map((s) => s.sound), vtimes: heard.map((s) => s.start), vdurations: heard.map((s) => s.end - s.start) });
  for (const s of track) if (s.shape.PP) { all++; const m = mouthAt(track, (s.start + s.end) / 2), g = feature(m, 0); if (g < 0.01) shut++; else worst.push(g.toFixed(3)); }
  for (let t = 0; t < track.at(-1).end; t += 10) { const m = mouthAt(track, t), g = feature(m, 0); for (const k in m) if (!(m[k] >= 0 && m[k] <= 1) || (!EXTRAS[k] && !SHAPES[`viseme_${k}`])) strange++; gaps.push(g); }
}
gaps.sort((a, b) => a - b); const at = (q) => gaps[Math.floor(q * (gaps.length - 1))].toFixed(2);
console.log(`lips fully shut for p, b, m: ${shut} of ${all}`, worst.join(' '), `| lip gap: middle ${at(0.5)}, wide ${at(0.95)}, widest ${at(1)} mouth widths | invalid values: ${strange}`);
process.exitCode = shut === all && !strange ? 0 : 1;
