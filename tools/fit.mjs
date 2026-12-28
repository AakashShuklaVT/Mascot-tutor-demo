// Learns Maya's mouth numbers from a real mouth, and scores them on sentences kept out of the learning.
import fs from 'node:fs';
import { matchAll, read } from './match.mjs';
import { SHAPES } from './maya-face.mjs';

// The numbers used before learning (read from the version of lipsync.js on the main branch).
const source = fs.readFileSync(new URL('./before.txt', import.meta.url), 'utf8');
export const BEFORE = new Function(`return {${source}}`)();
const isVowel = (p) => /[AIOQWYaeiouɑɐɒɔæʌɛɜɚəɪʊᵻ]/.test(p);
export const kind = (p) => (p === 'sil' ? 'sil' : /[pbm]/.test(p) ? 'shut' : /[fv]/.test(p) ? 'teeth' : p === 'w' ? 'lip' : /[ʃʒʧʤθð]/.test(p) ? 'mid' : /[tdɾnlkɡŋ]/.test(p) ? 'weak' : 'vowel');
const dist = (p, a, b) => Math.hypot(p[2 * a] - p[2 * b], p[2 * a + 1] - p[2 * b + 1]);
const median = (x) => [...x].sort((a, b) => a - b)[x.length >> 1];

// The phone saved its sound about 50 ms late. We know because when lips open or close on a "b" or "m",
// the sound should change at that instant, and in these recordings it changed 50 to 60 ms afterwards.
const PHONE_DELAY = 50;

export function load() {
  const clips = matchAll().map((c, id) => {
    const v = read(c.file.replace('.mp4', '-turbo.json'));
    const raw = v.frames.filter((f) => f.ok).map((f) => { const e = dist(f.p, 33, 263); return { t: f.t - v.audioShift + PHONE_DELAY, g: dist(f.p, 13, 14) / e, w: dist(f.p, 61, 291) / e, j: dist(f.p, 152, 168) / e }; });
    return { id, raw, ...c };
  });
  // Rest = lips closed and quiet, before speaking.
  const rest = clips.flatMap((c) => c.raw.filter((f) => f.t < 400 && f.g < 0.01));
  const W = median(rest.map((f) => f.w)), J = median(rest.map((f) => f.j));
  for (const c of clips) {
    const from = c.sounds[1].start - 60, to = c.sounds.at(-1).start + 60;
    c.frames = c.raw.filter((f) => f.t > from && f.t < to).map((f) => ({ t: f.t, y: [f.g / W, f.w / W - 1, (f.j - J) / W] }));
    const level = (s) => { let m = 0; for (let k = Math.floor(s.start / 5); k < s.end / 5; k++) m = Math.max(m, Math.sqrt(10 ** (c.loud[k] ?? -3))); return m; };
    const vowels = c.sounds.filter((s) => isVowel(s.sound)), usual = vowels.reduce((t, s) => t + level(s), 0) / vowels.length;
    c.track = [];
    c.sounds.forEach((s, k) => {
      const gap = k && s.start - c.sounds[k - 1].end;
      if (gap > 60) c.track.push({ key: 'sil', kind: 'sil', loud: 1, start: c.sounds[k - 1].end, end: s.start });
      const two = BEFORE[s.sound]?.length > 1, middle = s.start + (s.end - s.start) * 0.55;
      for (let i = 0; i < (two ? 2 : 1); i++) c.track.push({ key: two ? s.sound + i : s.sound, kind: kind(s.sound), loud: isVowel(s.sound) ? level(s) / usual : 1, start: i ? middle : s.start, end: two && !i ? middle : s.end });
    });
  }
  return clips;
}
export const OLD_TIMING = { fade: 70, lipFade: 35, shut: 14, teeth: 14, lip: 14, mid: 2, weak: 0.7, sil: 1, low: 0.7, high: 1.15 };
export const NEW_TIMING = { ...OLD_TIMING, fade: 90, weak: 0.3 }; // chosen by trying a few on unseen sentences
// How much each sound pulls on the mouth at each picture.
export function pulls(clip, T) {
  return clip.frames.map(({ t }) => {
    const row = {}; let total = 0;
    for (const s of clip.track) {
      const now = t, firm = ['shut', 'teeth', 'lip'].includes(s.kind), away = Math.max(s.start - now, now - s.end, 0), fade = firm ? T.lipFade : T.fade;
      if (away >= fade) continue;
      const pull = (s.kind === 'vowel' ? 1 : T[s.kind]) * (0.5 + 0.5 * Math.cos(away / fade * Math.PI)) ** 3;
      total += pull; row[s.key] = (row[s.key] || 0) + pull * Math.max(T.low, Math.min(T.high, s.loud));
    }
    for (const k in row) row[k] /= total;
    return row;
  });
}
export const shapeOf = (key) => { const list = BEFORE[key] ?? BEFORE[key.slice(0, -1)]; return key === 'sil' ? {} : list.length > 1 ? list[+key.at(-1)] : list[0]; };
const measure = (shape) => [0, 1, 2].map((d) => Object.entries(shape).reduce((s, [k, v]) => s + v * SHAPES[`viseme_${k}`][d], 0));
export const oldFeatures = (key) => measure(shapeOf(key));
// Lips must fully close for p, b, m. For f and v a front camera cannot see the teeth on the lip, so keep their lip gap (0) but learn the rest.
export const isFixed = (key, d = 0) => kind(key) === 'shut' || (kind(key) === 'teeth' && d === 0);

function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i] / A[i][i]; if (f) { for (let j = i; j < n; j++) A[r][j] -= f * A[i][j]; b[r] -= f * b[i]; } }
  }
  return b.map((v, i) => v / A[i][i]);
}
// For each measurement: one overall size for the old shapes, plus a small change for each sound.
// CAUTION keeps those changes small unless the recordings clearly support them.
const CAUTION = 10;
export function learn(clips, T) {
  const rows = clips.flatMap((c) => pulls(c, T).map((row, i) => ({ row, y: c.frames[i].y })));
  const keys = [...new Set(clips.flatMap((c) => c.track.map((s) => s.key)))].filter((k) => k !== 'sil');
  const old = Object.fromEntries(keys.map((k) => [k, oldFeatures(k)])), result = Object.fromEntries(keys.map((k) => [k, [...old[k]]]));
  for (let d = 0; d < 3; d++) {
    const free = keys.filter((k) => !isFixed(k, d));
    const n = 1 + free.length, A = Array.from({ length: n }, () => new Float64Array(n)), b = new Float64Array(n);
    for (const { row, y } of rows) {
      const v = new Float64Array(n); let rest = y[d];
      for (const k in row) { if (k === 'sil') continue; if (isFixed(k, d)) rest -= row[k] * old[k][d]; else { v[0] += row[k] * old[k][d]; v[1 + free.indexOf(k)] = row[k]; } }
      for (let i = 0; i < n; i++) if (v[i]) { b[i] += v[i] * rest; for (let j = 0; j < n; j++) A[i][j] += v[i] * v[j]; }
    }
    for (let i = 1; i < n; i++) A[i][i] += CAUTION; A[0][0] += 1e-6;
    const x = solve(A, b); free.forEach((k, i) => { result[k][d] = x[0] * old[k][d] + x[1 + i]; });
  }
  return result;
}
// [prediction, truth] pairs for the three measurements
export function compare(clips, T, features) {
  const out = [[], [], []];
  for (const c of clips) pulls(c, T).forEach((row, i) => { for (let d = 0; d < 3; d++) { let p = 0; for (const k in row) if (k !== 'sil') p += row[k] * (features?.[k] ?? oldFeatures(k))[d]; out[d].push([d ? p : Math.max(0, p), c.frames[i].y[d]]); } });
  return out;
}
export function summary(pairs) {
  return pairs.map((list, d) => {
    const n = list.length, mean = (q) => list.reduce((s, a) => s + a[q], 0) / n, mp = mean(0), my = mean(1); let pp = 0, yy = 0, py = 0, e = 0;
    for (const [p, y] of list) { pp += (p - mp) ** 2; yy += (y - my) ** 2; py += (p - mp) * (y - my); e += (p - y) ** 2; }
    return `${['lip gap', 'width', 'jaw'][d]}: match ${(py / Math.sqrt(pp * yy)).toFixed(2)}, error ${Math.sqrt(e / n).toFixed(3)}, movement ${Math.sqrt(pp / yy).toFixed(2)}x`;
  }).join(' | ');
}
