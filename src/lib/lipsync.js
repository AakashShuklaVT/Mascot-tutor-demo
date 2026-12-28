// ACCURATE LIP SYNC, in three steps:
//   1. align()     listens to the finished sound and finds where each speech sound really is.
//                  (Kokoro's own timings run 30 to 135 ms late, differently in every sentence.)
//   2. makeTrack() turns speech sounds into mouth shapes, such as "my" = closed lips -> open -> smile.
//   3. mouthAt()   blends neighbouring shapes, because real lips prepare for the next sound early.

const STEP = 5; // look at the sound every 5 ms

// What each kind of sound looks like in the audio: [loudness, hiss], both 0 to 1.
const KINDS = {
  sil: [0, 0], vowel: [0.8, 0.1], soft: [0.6, 0.1], stop: [0.25, 0.2],
  hiss: [0.4, 0.9], voicedHiss: [0.4, 0.7], breath: [0.25, 0.45],
};
const kindOf = (p) =>
  p === 'sil' ? 'sil' : /[AIOQWYaeiouɑɐɒɔæʌɛɜɚəɪʊᵻ]/.test(p) ? 'vowel' : /[pbtdkɡʔ]/.test(p) ? 'stop'
    : /[sʃʧ]/.test(p) ? 'hiss' : /[zʒʤ]/.test(p) ? 'voicedHiss' : /[fθ]/.test(p) ? 'breath' : 'soft';

// Measure loudness and hiss (high, sharp sound, as in "sss") along the clip.
function listen(audio) {
  const x = audio.getChannelData(0), hop = Math.round(audio.sampleRate * STEP / 1000), size = Math.round(audio.sampleRate * 0.012);
  const loud = [], hiss = [];
  for (let at = 0; at + hop <= x.length; at += hop) {
    const from = Math.max(2, at + (hop - size >> 1)), to = Math.min(x.length, from + size);
    let e = 0, h = 0;
    for (let i = from; i < to; i++) { const d = x[i] - 2 * x[i - 1] + x[i - 2]; e += x[i] * x[i]; h += d * d; }
    loud.push(Math.sqrt(e / size)); hiss.push(Math.sqrt(h / size));
  }
  const peak = Math.max(...loud, 1e-6);
  const ratio = loud.map((v, i) => (v > peak * 0.01 ? hiss[i] / (v + peak * 0.02) : 0));
  const top = [...ratio].sort((a, b) => a - b)[Math.floor(ratio.length * 0.95)] || 1;
  return { loud: loud.map((v) => Math.sqrt(v / peak)), hiss: ratio.map((v) => Math.min(1, v / top)) };
}

// STEP 1. Returns [{ sound, start, end }] in milliseconds.
export function align({ audio, phonemes, vtimes, vdurations }, use = { loud: 1, hiss: 1 }) {
  const heard = listen(audio), frames = heard.loud.length, last = phonemes.length - 1;
  if (last < 0) return { sounds: [], loud: heard.loud, offset: 0 };
  let voiceEnd = frames - 1; while (voiceEnd > 0 && heard.loud[voiceEnd] < 0.2) voiceEnd--;

  // A list of sounds, with silence before, after and in any pauses.
  const list = [{ sound: 'sil', start: 0 }];
  phonemes.forEach((p, i) => {
    const before = i && vtimes[i - 1] + vdurations[i - 1];
    if (i && vtimes[i] - before > 90) list.push({ sound: 'sil', start: before });
    list.push({ sound: p, start: vtimes[i] });
  });
  list.push({ sound: 'sil', start: voiceEnd * STEP, fixed: true });

  // Running totals of "how badly does this stretch of audio fit this kind of sound?"
  const misfit = {};
  for (const [kind, [l, h]] of Object.entries(KINDS)) {
    const sum = misfit[kind] = new Float64Array(frames + 1);
    for (let f = 0; f < frames; f++) sum[f + 1] = sum[f] + use.loud * (heard.loud[f] - l) ** 2 + use.hiss * (heard.hiss[f] - h) ** 2 * (heard.loud[f] > 0.1 ? 1 : 0.2);
  }
  const clamp = (f) => Math.max(0, Math.min(frames, Math.round(f)));
  const cost = (item, from, to) => misfit[kindOf(item.sound)][to] - misfit[kindOf(item.sound)][from];

  // First slide the whole sentence to its best position...
  let offset = 0, best = Infinity;
  for (let o = -180; o <= 60; o += STEP) {
    const at = list.map((s, i) => (i === 0 ? 0 : s.fixed ? voiceEnd : Math.min(voiceEnd, clamp((s.start + o) / STEP))));
    let total = 0; list.forEach((s, i) => { total += cost(s, at[i], Math.max(at[i], at[i + 1] ?? frames)); });
    if (total < best) { best = total; offset = o; }
  }

  // ...then let each boundary move up to 50 ms, choosing the best combination of all of them.
  const REACH = 10, MIN = 4;
  const guess = list.map((s, i) => (i === 0 ? 0 : s.fixed ? voiceEnd : clamp((s.start + offset) / STEP)));
  let row = [{ at: 0, total: 0, prev: null }];
  for (let i = 1; i < list.length; i++) {
    const next = [];
    for (let d = -REACH; d <= REACH; d++) {
      const at = guess[i] + d; if (at < 0 || at > frames) continue;
      let pick = null;
      for (const p of row) {
        if (at - p.at < (i === 1 ? 0 : MIN)) continue;
        const total = p.total + cost(list[i - 1], p.at, at) + 0.004 * d * d;
        if (!pick || total < pick.total) pick = { at, total, prev: p };
      }
      if (pick) next.push(pick);
    }
    if (!next.length) { row = null; break; }
    row = next;
  }
  let starts;
  if (row) {
    let p = row.reduce((a, b) => (a.total + cost(list.at(-1), a.at, frames) <= b.total + cost(list.at(-1), b.at, frames) ? a : b));
    starts = []; while (p) { starts.unshift(p.at); p = p.prev; }
  } else starts = guess; // sounds too squashed to refine: the overall shift is still right
  const sounds = list.map((s, i) => ({ sound: s.sound, start: starts[i] * STEP, end: (starts[i + 1] ?? frames) * STEP }));
  return { sounds, loud: heard.loud, offset };
}

// STEP 2. The mouth shapes for each speech sound (letters are the phonetic alphabet).
// Two shapes = a gliding vowel. "firm" = how strongly it resists its neighbours: lips MUST
// close for "m", while the tongue sounds "t" and "k" mostly keep the shape of the vowel nearby.
const VOWEL = 1, FIRM = 14, WEAK = 0.7;
const MOUTH = {
  ɑ: [{ aa: 0.8 }], ɒ: [{ aa: 0.7, O: 0.2 }], a: [{ aa: 0.8 }], ɐ: [{ aa: 0.6 }], æ: [{ aa: 0.6, E: 0.3 }], ʌ: [{ aa: 0.5 }],
  ə: [{ E: 0.3, aa: 0.1 }], ɚ: [{ RR: 0.6 }], ɜ: [{ RR: 0.45, E: 0.3 }], ɛ: [{ E: 0.7 }], e: [{ E: 0.7 }],
  ɪ: [{ I: 0.6 }], i: [{ I: 0.85 }], ᵻ: [{ I: 0.5 }], ʊ: [{ U: 0.6 }], u: [{ U: 0.95 }], ɔ: [{ O: 0.8 }], o: [{ O: 0.85 }],
  A: [{ E: 0.7 }, { I: 0.65 }], I: [{ aa: 0.75 }, { I: 0.65 }], O: [{ O: 0.85 }, { U: 0.75 }], Q: [{ O: 0.7 }, { U: 0.75 }],
  W: [{ aa: 0.75 }, { U: 0.8 }], Y: [{ O: 0.85 }, { I: 0.65 }],
  p: [{ PP: 1 }], b: [{ PP: 1 }], m: [{ PP: 1 }], f: [{ FF: 0.95 }], v: [{ FF: 0.95 }], w: [{ U: 1 }],
  θ: [{ TH: 0.85 }], ð: [{ TH: 0.75 }], t: [{ DD: 0.6 }], d: [{ DD: 0.6 }], ɾ: [{ DD: 0.45 }], n: [{ nn: 0.6 }], l: [{ nn: 0.65 }],
  k: [{ kk: 0.6 }], ɡ: [{ kk: 0.6 }], ŋ: [{ kk: 0.5 }], j: [{ I: 0.6 }], ɹ: [{ RR: 0.75 }], r: [{ RR: 0.75 }],
  s: [{ SS: 0.75 }], z: [{ SS: 0.7 }], ʃ: [{ CH: 0.85 }], ʒ: [{ CH: 0.8 }], ʧ: [{ CH: 0.85 }], ʤ: [{ CH: 0.85 }],
  sil: [{}],
};
const firmness = (p) => (/[pbmfvw]/.test(p) ? FIRM : /[ʃʒʧʤθð]/.test(p) ? 2 : /[tdɾnlkɡŋ]/.test(p) ? WEAK : VOWEL);

export function makeTrack(clip) {
  const { sounds, loud, offset } = align(clip), track = [];
  // Louder vowels open the mouth wider.
  const vowels = sounds.filter((s) => kindOf(s.sound) === 'vowel');
  const level = (s) => { let m = 0; for (let f = s.start / STEP; f < s.end / STEP; f++) m = Math.max(m, loud[f] || 0); return m; };
  const usual = vowels.reduce((t, s) => t + level(s), 0) / (vowels.length || 1) || 1;
  for (const s of sounds) {
    const shapes = MOUTH[s.sound] ?? [{ E: 0.3 }], firm = firmness(s.sound);
    const size = kindOf(s.sound) === 'vowel' ? Math.max(0.7, Math.min(1.15, level(s) / usual)) : 1;
    const middle = s.start + (s.end - s.start) * 0.55;
    shapes.forEach((shape, i) => track.push({
      shape, size, firm,
      start: i ? middle : s.start, end: shapes.length > 1 && !i ? middle : s.end,
    }));
  }
  return { track, sounds, offset };
}

// STEP 3. The shape of the mouth at one moment. Each sound pulls on the mouth while it lasts and
// fades out over the 70 ms either side; firm sounds pull harder, but for less time. The result is the weighted average.
const FADE = 70, FIRM_FADE = 35;
export function mouthAt(track, ms, out = {}) {
  for (const k in out) out[k] = 0;
  let total = 0;
  for (const s of track) {
    const away = Math.max(s.start - ms, ms - s.end, 0);
    const fade = s.firm === FIRM ? FIRM_FADE : FADE;
    if (away >= fade) continue;
    const pull = s.firm * (0.5 + 0.5 * Math.cos((away / fade) * Math.PI)) ** 3;
    total += pull;
    for (const k in s.shape) out[k] = (out[k] || 0) + pull * s.shape[k] * s.size;
  }
  if (total) for (const k in out) out[k] = Math.min(1, out[k] / total);
  return out;
}

// On a slow computer a quick "p" can start and finish between two pictures and never be seen.
// If lips should have closed since the last picture, show that now, up to 120 ms late.
export function mouthSince(track, last, now, out) {
  if (now - last > 25) {
    const missed = track.findLast((s) => {
      const middle = (s.start + s.end) / 2;
      return s.firm === FIRM && middle > last && middle <= now && now - middle < 120;
    });
    if (missed) return mouthAt(track, (missed.start + missed.end) / 2, out);
  }
  return mouthAt(track, now, out);
}
