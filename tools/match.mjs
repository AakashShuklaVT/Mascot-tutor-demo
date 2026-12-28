// Finds when each speech sound happens in the recordings: Maya's voice says the same sentence, and
// we stretch her sound to fit the recording (dynamic time warping). Her sound times are known.
import fs from 'node:fs';
export const DIR = new URL('../recordings/measured/', import.meta.url);
export const read = (n) => JSON.parse(fs.readFileSync(new URL(n, DIR)));
const unpack = (s) => { const b = Buffer.from(s, 'base64'); return Float32Array.from(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), (v) => v / 32768); };
export const HOP = 5;
const N = 512, WIN = 400, MELS = 26, CEPS = 13;

const cos = [], sin = []; for (let i = 0; i < N; i++) { cos.push(Math.cos(2 * Math.PI * i / N)); sin.push(Math.sin(2 * Math.PI * i / N)); }
function fft(re, im) {
  for (let i = 1, j = 0; i < N; i++) { let k = N >> 1; for (; j & k; k >>= 1) j ^= k; j ^= k; if (i < j) [re[i], re[j]] = [re[j], re[i]]; }
  for (let len = 2; len <= N; len <<= 1) for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) {
    const c = cos[k * N / len], s = -sin[k * N / len], a = i + k, b = a + len / 2;
    const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
  }
}
const mel = (f) => 2595 * Math.log10(1 + f / 700), hz = (m) => 700 * (10 ** (m / 2595) - 1);
const edges = Array.from({ length: MELS + 2 }, (_, i) => hz(mel(100) + i * (mel(7000) - mel(100)) / (MELS + 1)) * N / 16000);
function features(pcm) {
  const out = [], loud = [];
  for (let at = 0; at + WIN <= pcm.length; at += HOP * 16) {
    const re = new Float64Array(N), im = new Float64Array(N); let e = 0;
    for (let i = 0; i < WIN; i++) { const v = pcm[at + i] - 0.97 * (pcm[at + i - 1] || 0); e += pcm[at + i] ** 2; re[i] = v * (0.54 - 0.46 * Math.cos(2 * Math.PI * i / WIN)); }
    fft(re, im);
    const bands = []; for (let m = 0; m < MELS; m++) { let s = 1e-7; for (let k = Math.ceil(edges[m]); k < edges[m + 2]; k++) s += (re[k] ** 2 + im[k] ** 2) * Math.max(0, k < edges[m + 1] ? (k - edges[m]) / (edges[m + 1] - edges[m]) : (edges[m + 2] - k) / (edges[m + 2] - edges[m + 1])); bands.push(Math.log(s)); }
    out.push(Array.from({ length: CEPS }, (_, c) => bands.reduce((s, b, m) => s + b * Math.cos(Math.PI * c * (m + 0.5) / MELS), 0)));
    loud.push(Math.sqrt(e / WIN));
  }
  const peak = Math.max(...loud), level = loud.map((v) => Math.max(-3, Math.log10(v / peak + 1e-5)));
  const talk = out.filter((_, i) => level[i] > -1.4); // judge the voice's usual sound from speech only
  for (let c = 0; c < CEPS; c++) {
    const mean = talk.reduce((s, f) => s + f[c], 0) / talk.length, sd = Math.sqrt(talk.reduce((s, f) => s + (f[c] - mean) ** 2, 0) / talk.length);
    for (const f of out) f[c] = Math.max(-3, Math.min(3, (f[c] - mean) / sd));
  }
  return out.map((f, i) => [...f.slice(1), level[i] * 2.5, ...f.slice(0, 5).map((v, c) => ((out[i + 4] ?? f)[c] - (out[i - 4] ?? f)[c]) * 0.7)]);
}

const dist = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += (a[k] - b[k]) ** 2; return Math.sqrt(s); };
const LOUD = CEPS - 1, QUIET = -1.45 * 2.5; // quieter than this (3.5% of the loudest) is a pause

// The cheapest way to line up two clips. Pauses in the recording can be skipped for free.
function warp(H, M, first, last) {
  const nh = H.length, nm = M.length;
  const total = Array.from({ length: nh }, () => new Float64Array(nm).fill(Infinity)), from = Array.from({ length: nh }, () => new Uint8Array(nm));
  for (let h = 0; h < nh; h++) {
    const pause = H[h][LOUD] < QUIET;
    for (let m = 0; m < nm; m++) {
      // Before and after her sentence, her voice is silent and must only meet silence.
      const outside = m <= first || m >= last;
      const d = outside ? (pause ? 0 : 6) : dist(H[h], M[m]);
      let best = h || m ? Infinity : 0, way = 0;
      if (h && m && total[h - 1][m - 1] + d < best) { best = total[h - 1][m - 1] + d; way = 1; }
      if (h) { const c = total[h - 1][m] + (pause ? 0.4 : d + (outside ? 0 : 1)); if (c < best) { best = c; way = 2; } }
      if (m) { const c = total[h][m - 1] + (outside ? 0 : d * 0.6 + 1); if (c < best) { best = c; way = 3; } }
      total[h][m] = best; from[h][m] = way;
    }
  }
  const at = Array.from({ length: nm }, () => []); let h = nh - 1, m = nm - 1;
  while (true) { if (from[h][m] !== 2 || H[h][LOUD] >= QUIET) at[m].push(h); const w = from[h][m]; if (!w) break; if (w !== 3) h--; if (w !== 2) m--; }
  for (let k = 0; k < nm; k++) if (!at[k].length) at[k] = at[k - 1] ?? [0];
  return at;
}
// Least squares: the best straight-line change that makes her sound features look like the speaker's.
function learn(pairs) {
  const n = pairs[0][0].length + 1, o = pairs[0][1].length, A = Array.from({ length: n }, () => new Float64Array(n + o));
  for (const [x, y] of pairs) { const v = [...x, 1]; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += v[i] * v[j]; for (let j = 0; j < o; j++) A[i][n + j] += v[i] * y[j]; } }
  for (let i = 0; i < n; i++) { A[i][i] += pairs.length * 0.05; if (i < o) A[i][n + i] += pairs.length * 0.05; } // stay near "no change"
  for (let i = 0; i < n; i++) { let p = i; for (let r = i; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]]; const d = A[i][i]; for (let j = i; j < n + o; j++) A[i][j] /= d; for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i]; if (f) for (let j = i; j < n + o; j++) A[r][j] -= f * A[i][j]; } }
  return (x) => { const v = [...x, 1], y = new Array(o).fill(0); for (let i = 0; i < n; i++) for (let j = 0; j < o; j++) y[j] += v[i] * A[i][n + j]; return y; };
}
export function matchAll(rounds = 5) {
  const clips = Array.from({ length: 20 }, (_, i) => {
    const id = String(i).padStart(2, '0'), human = read(`human-${id}.json`), maya = read(`maya-${id}.json`);
    const H = features(unpack(human.pcm)), M = features(unpack(maya.pcm)), loudAt = M.map((f, k) => (f[LOUD] > QUIET ? k : -1)).filter((k) => k >= 0);
    return { file: human.file, maya, H, M, first: loudAt[0] - 1, last: loudAt.at(-1) + 1 };
  });
  let change = (x) => x;
  for (let r = 0; r < rounds; r++) {
    for (const c of clips) c.at = warp(c.H, c.M.map((f, k) => (k <= c.first || k >= c.last ? f : change(f))), c.first, c.last);
    const pairs = clips.flatMap((c) => c.at.flatMap((hs, m) => (m > c.first && m < c.last ? hs.map((h) => [c.M[m], c.H[h]]) : [])));
    change = learn(pairs);
  }
  return clips.map(({ file, maya, H, M, at }) => {
    const spot = (ms) => at[Math.max(0, Math.min(M.length - 1, Math.round(ms / HOP - 2.5)))];
    // A sound starts where her frame first meets the recording, and ends where her last frame does, so pauses belong to nobody.
    const sounds = maya.sounds.map((s) => {
      const a = spot(s.start), b = spot(s.end - HOP);
      return { sound: s.sound, start: (Math.min(...a) + 2.5) * HOP, end: (Math.max(...b) + 3.5) * HOP };
    });
    sounds[0].start = 0; sounds.at(-1).end = H.length * HOP;
    for (let k = 1; k < sounds.length; k++) { const m = (sounds[k - 1].end + sounds[k].start) / 2; if (sounds[k - 1].end > sounds[k].start) sounds[k - 1].end = sounds[k].start = m; }
    return { file, sounds, mayaSounds: maya.sounds, loud: H.map((f) => f[LOUD] / 2.5) };
  });
}
