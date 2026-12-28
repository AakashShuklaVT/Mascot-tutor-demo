// Measures Maya's own face: how far each blend shape opens the lips, widens the mouth and drops the jaw.
import fs from 'node:fs';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
await MeshoptDecoder.ready;
const b = fs.readFileSync(new URL('../public/models/maya.glb', import.meta.url)), n = b.readUInt32LE(12);
const j = JSON.parse(b.toString('utf8', 20, 20 + n)), bin = b.subarray(28 + n), views = {};
const view = (i) => views[i] ??= (() => {
  const v = j.bufferViews[i], x = v.extensions?.EXT_meshopt_compression;
  if (!x) return bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
  const out = new Uint8Array(x.count * x.byteStride);
  MeshoptDecoder.decodeGltfBuffer(out, x.count, x.byteStride, bin.subarray(x.byteOffset || 0, (x.byteOffset || 0) + x.byteLength), x.mode, x.filter);
  return out;
})();
const TYPES = { 5120: ['getInt8', 1, 127], 5122: ['getInt16', 2, 32767], 5121: ['getUint8', 1, 255], 5123: ['getUint16', 2, 65535], 5125: ['getUint32', 4, 1], 5126: ['getFloat32', 4, 1] };
function values(i, width = 3) {
  const a = j.accessors[i], out = new Float32Array(a.count * width);
  const fill = (viewIndex, offset, type, stride, count, w, put) => { const v = view(viewIndex), d = new DataView(v.buffer, v.byteOffset), [get, size, top] = TYPES[type]; for (let k = 0; k < count; k++) for (let c = 0; c < w; c++) put(k, c, d[get](offset + k * stride + c * size, true) / (a.normalized && w === width ? top : 1)); };
  if (a.bufferView !== undefined) fill(a.bufferView, a.byteOffset || 0, a.componentType, j.bufferViews[a.bufferView].byteStride || TYPES[a.componentType][1] * width, a.count, width, (k, c, x) => { out[k * width + c] = x; });
  if (a.sparse) {
    const { count, indices: I, values: V } = a.sparse, at = [];
    fill(I.bufferView, I.byteOffset || 0, I.componentType, TYPES[I.componentType][1], count, 1, (k, c, x) => { at[k] = x; });
    const size = TYPES[a.componentType][1];
    fill(V.bufferView, V.byteOffset || 0, a.componentType, j.bufferViews[V.bufferView].byteStride || size * width, count, width, (k, c, x) => { out[at[k] * width + c] = x; });
  }
  return out;
}
const mesh = j.meshes.find((m) => m.name === 'base'), prim = mesh.primitives[0], P = values(prim.attributes.POSITION), names = mesh.extras.targetNames;
const D = Object.fromEntries(names.map((name, i) => [name, values(prim.targets[i].POSITION)]));
const count = P.length / 3, at = (v) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
// The middle of the upper lip, lower lip and chin, found by their place in the model.
const spot = (x, y, z) => { let best = 0, d = 9; for (let v = 0; v < count; v++) { const e = Math.hypot(P[3 * v] - x, P[3 * v + 1] - y, P[3 * v + 2] - z); if (e < d) { d = e; best = v; } } return best; };
const upper = spot(0, 0.7926, 0.0333), lower = spot(0, 0.7908, 0.0337), chin = spot(0, 0.7446, 0.0127);
// The mouth corners are the lip points that a smile moves the most.
const corner = (name, side) => { let best = 0, d = 0; for (let v = 0; v < count; v++) { if (P[3 * v] * side <= 0 || Math.abs(P[3 * v + 1] - 0.79) > 0.012) continue; const e = Math.hypot(D[name][3 * v], D[name][3 * v + 1], D[name][3 * v + 2]); if (e > d) { d = e; best = v; } } return best; };
const left = corner('mouthSmileLeft', 1), right = corner('mouthSmileRight', -1);
export const restWidth = P[3 * left] - P[3 * right];
export const points = { upper, lower, chin, left: at(left), right: at(right) };
// What each shape does at full strength, measured in mouth widths: [lip gap, extra width, jaw drop]
export const SHAPES = Object.fromEntries(names.map((name) => { const m = D[name]; return [name, [
  (m[3 * upper + 1] - m[3 * lower + 1]) / restWidth, (m[3 * left] - m[3 * right]) / restWidth, -m[3 * chin + 1] / restWidth,
]]; }));
