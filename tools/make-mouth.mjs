// Learns from all the recordings and writes src/lib/mouth.js.   node tools/make-mouth.mjs
import fs from 'node:fs';
import { BEFORE, load, learn, compare, summary, oldFeatures, shapeOf, kind, OLD_TIMING, NEW_TIMING } from './fit.mjs';
import { SHAPES } from './maya-face.mjs';

const CLARITY = 1.25; // children read lips more easily if a character moves a little more than a real person
const clips = load(), both = (name) => [0, 1, 2].map((d) => SHAPES[`${name}Left`][d] + SHAPES[`${name}Right`][d]);
// Extra face shapes that let the jaw and lips move separately: [effect, most allowed, how reluctantly it is used]
const EXTRAS = { jaw: [SHAPES.jawOpen, 0.45, 0.006], pucker: [SHAPES.mouthPucker, 0.3, 0.004], close: [SHAPES.mouthClose, 0.3, 0.02] };

// Maya smiles a little while she talks (0.32 in Avatar.jsx), which already widens her mouth, except on sounds that need the lips.
const smile = both('mouthSmile').map((v) => v * 0.32), LIPS = ['PP', 'FF', 'O', 'U', 'CH'];
const smiling = (shape) => { const k = 1 - 0.8 * Math.min(1, LIPS.reduce((s, l) => s + (shape[l] ?? 0), 0)); return smile.map((v) => v * k); };

// Finds blend shape strengths that give the learned lip gap, width and jaw drop.
function build(key, features) {
  // Where the sound needs a wider mouth, the smile provides it.
  const old = shapeOf(key), base = oldFeatures(key), want = features.map((v) => v * CLARITY), teeth = kind(key) === 'teeth';
  const parts = [teeth ? [base, 1, 1, 1, 1] : [base, 0.35, 1.2, 0.01, 0.6], ...Object.entries(EXTRAS).map(([k, [e, top, price]]) => [e, 0, teeth && k !== 'pucker' ? 0 : top, price, 0])], x = parts.map((p) => p[4]);
  want[1] = Math.min(want[1], base[1] * 0.6);
  for (let pass = 0; pass < 300; pass++) parts.forEach(([e, low, high, price, start], i) => {
    let top = price * start, bottom = price;
    for (let d = 0; d < 3; d++) { const others = parts.reduce((s, p, k) => s + (k === i ? 0 : x[k] * p[0][d]), 0); top += e[d] * (want[d] - others); bottom += e[d] ** 2; }
    x[i] = Math.max(low, Math.min(high, top / bottom));
  });
  const shape = {}, put = (k, v) => { if (v >= 0.02) shape[k] = +v.toFixed(2); };
  for (const k in old) put(k, old[k] * x[0]);
  Object.keys(EXTRAS).forEach((k, i) => put(k, x[i + 1]));
  return shape;
}
const effect = (shape) => [0, 1, 2].map((d) => Object.entries(shape).reduce((s, [k, v]) => s + v * (EXTRAS[k]?.[0] ?? SHAPES[`viseme_${k}`])[d], 0));
const make = (features) => Object.fromEntries(Object.keys(features).map((k) => [k, kind(k) === 'shut' ? shapeOf(k) : build(k, features[k])]));
const effects = (shapes) => Object.fromEntries(Object.entries(shapes).map(([k, s]) => [k, effect(s).map((v, d) => v + smiling(s)[d])]));

const before = effects(Object.fromEntries(Object.keys(learn(clips, NEW_TIMING)).map((k) => [k, shapeOf(k)])));
// Score on unseen sentences: learn from 16, test on the other 4, five times over.
const rounds = [0, 1, 2, 3, 4].map((f) => { const train = clips.filter((c) => c.id % 5 !== f), test = clips.filter((c) => c.id % 5 === f), learned = learn(train, NEW_TIMING); return { old: compare(test, OLD_TIMING, before), learned: compare(test, NEW_TIMING, learned), maya: compare(test, NEW_TIMING, effects(make(learned))) }; });
for (const [k, label] of [['old', 'Before            '], ['learned', 'Learned           '], ['maya', 'Learned, on Maya  ']]) console.log(label, summary([0, 1, 2].map((d) => rounds.flatMap((r) => r[k][d]))));

const shapes = make(learn(clips, NEW_TIMING));
// Sounds that were not in the 20 sentences borrow from their nearest relative.
const BORROW = { ɒ: 'ɑ', a: 'ɑ', ɐ: 'ʌ', ɚ: 'ɜ', e: 'ɛ', ᵻ: 'ɪ', o: 'ɔ', Q: 'O', ɾ: 'd', r: 'ɹ' };
const text = (s) => `{ ${Object.entries(s).map(([k, v]) => `${k}: ${v}`).join(', ')} }`;
const lines = Object.entries(BEFORE).filter(([k]) => k !== 'sil').map(([k, list]) => { const from = shapes[k] || shapes[`${k}0`] ? k : BORROW[k]; return `  ${k}: [${(BEFORE[from].length > 1 ? [shapes[`${from}0`], shapes[`${from}1`]] : [shapes[from]]).map(text).join(', ')}],`; });
fs.writeFileSync(new URL('../src/lib/mouth.js', import.meta.url), `// THE MOUTH SHAPE FOR EACH SPEECH SOUND, measured from a real person saying 20 sentences on video.
// Made by tools/make-mouth.mjs, so change that rather than this. See "Learning from a real mouth" in README.md.
//
// Letters on the left are the phonetic alphabet. Two shapes = a gliding vowel, such as "my".
// aa, E, PP...  the model's ready-made mouth shapes
// jaw, pucker, close  extra shapes, so that the jaw and the lips can move separately
export const MOUTH = {
${lines.join('\n')}
  sil: [{}],
};
`);
