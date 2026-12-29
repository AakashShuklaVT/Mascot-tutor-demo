// Prepares the squirrel for the app: node tools/make-mascot.mjs MrSquirrel.vrm out.glb   (see README.md)
// It keeps the face shapes we use under simple names, and adds some that the original does not have:
//   round           narrows the lips and pushes them out, for "oo" and "w"
//   wide            stretches the lips sideways, for "ee" and "s"
//   bite            tucks the lower lip under the top teeth, for "f" and "v"
//   press           squeezes the lips together, for "m", "b" and "p"
//   browUp/browDown the eyebrow half of its "sorrow" and "angry" faces, so brows can move during speech
import fs from 'node:fs';

const [, , from, to] = process.argv, file = fs.readFileSync(from), size = file.readUInt32LE(12);
const gltf = JSON.parse(file.subarray(20, 20 + size)), bin = [file.subarray(28 + size, 28 + size + file.readUInt32LE(20 + size))];
let length = bin[0].length;

const read = (index) => { // -> flat list of x, y, z
  const a = gltf.accessors[index], v = gltf.bufferViews[a.bufferView], at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), step = v.byteStride ?? 12;
  return Float32Array.from({ length: a.count * 3 }, (_, i) => bin[0].readFloatLE(at + Math.floor(i / 3) * step + (i % 3) * 4));
};
const write = (data) => { // -> index of a new list in the file
  const bytes = Buffer.from(data.buffer), low = [0, 1, 2].map((d) => Math.min(...data.filter((_, i) => i % 3 === d))), high = [0, 1, 2].map((d) => Math.max(...data.filter((_, i) => i % 3 === d)));
  gltf.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length }); bin.push(bytes); length += bytes.length;
  return gltf.accessors.push({ bufferView: gltf.bufferViews.length - 1, componentType: 5126, count: data.length / 3, type: 'VEC3', min: low, max: high }) - 1;
};
const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const mesh = gltf.meshes[0], [part] = mesh.primitives, place = read(part.attributes.POSITION);
const old = Object.fromEntries((mesh.extras?.targetNames ?? part.extras.targetNames).map((name, i) => [name.split('.')[1], part.targets[i]]));
const masked = (target, keep) => Object.fromEntries(Object.entries(target).map(([kind, index]) => [kind, write(read(index).map((v, i) => v * keep(place[i - (i % 3) + 1])))]));
const brows = (y) => smooth(y, 0.455, 0.485), mouth = (y) => 1 - brows(y); // heights in the original model

const MOUTH_Y = 0.405, [round, wide, bite, press] = [1, 2, 3, 4].map(() => new Float32Array(place.length));
const skin = new Set(), open = read(old.A.POSITION); // the skin's points, and how "A" moves each: up = upper lip, down = lower lip
{
  const a = gltf.accessors[part.indices], v = gltf.bufferViews[a.bufferView], at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  for (let i = 0; i < a.count; i++) skin.add(a.componentType === 5125 ? bin[0].readUInt32LE(at + i * 4) : bin[0].readUInt16LE(at + i * 2));
}
for (let i = 0; i < place.length; i += 3) {
  const [x, y, z] = place.subarray(i, i + 3); if (z > -0.04) continue; // the face points towards -z
  const near = (1 - smooth(Math.abs(x), 0.045, 0.105)) * (1 - smooth(Math.abs(y - MOUTH_Y), 0.045, 0.075));
  round[i] = -x * 0.45 * near; round[i + 2] = -0.014 * near;
  wide[i] = x * 0.22 * near; wide[i + 2] = 0.004 * near;
  if (skin.has(i / 3)) {
    const lower = Math.min(1, Math.max(0, -open[i + 1] / 0.03)), upper = y > 0.46 ? 0 : Math.min(1, Math.max(0, open[i + 1] / 0.019));
    bite[i + 1] = 0.009 * upper + 0.002 * lower; bite[i + 2] = 0.011 * lower;
    press[i + 1] = 0.003 * lower - 0.003 * upper; press[i + 2] = 0.004 * (lower + upper);
  } else if (y < 0.41) { bite[i + 1] = -0.006; bite[i + 2] = 0.016; press[i + 2] = 0.006; } // keep the bottom teeth behind the lip
  else press[i + 2] = 0.006;
}
const still = write(new Float32Array(place.length));
const shapes = {
  A: old.A, E: old.E, I: old.I, O: old.O, U: old.U, 
  ...Object.fromEntries(Object.entries({ round, wide, bite, press }).map(([name, moves]) => [name, { POSITION: write(moves), NORMAL: still }])),
  smile: masked(old.Happy, mouth), grin: masked(old.Joy, mouth), browUp: masked(old.Sorrow, brows), browDown: masked(old.Angry, brows),
  blinkLeft: old.Blink_L, blinkRight: old.Blink_R,
};
for (const p of mesh.primitives) { p.targets = Object.values(shapes); delete p.extras; }
mesh.extras = { targetNames: Object.keys(shapes) }; mesh.weights = Object.values(shapes).map(() => 0); mesh.name = 'Squirrel';

// Let the scene's lights reach him, turn him to face the camera, and scale him to fit the picture.
for (const m of gltf.materials) delete m.extensions;
const roots = gltf.scenes[gltf.scene ?? 0].nodes;
gltf.scenes[gltf.scene ?? 0].nodes = [gltf.nodes.push({ name: 'Mascot', children: roots, rotation: [0, 1, 0, 0], scale: [1.18, 1.18, 1.18], translation: [0, 0.99, 0] }) - 1];
delete gltf.extensions; delete gltf.extensionsRequired; gltf.extensionsUsed = ['KHR_texture_transform'];
gltf.asset = { version: '2.0', generator: 'make-mascot', copyright: 'Mr Squirrel, 100Avatars by Polygonal Mind, CC0' };
gltf.buffers = [{ byteLength: length }];

const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
const json = pad(Buffer.from(JSON.stringify(gltf)), ' '), data = pad(Buffer.concat(bin), 0), head = (n, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.write(type, 4, 'latin1'); return b; };
const start = Buffer.alloc(12); start.write('glTF', 0); start.writeUInt32LE(2, 4); start.writeUInt32LE(28 + json.length + data.length, 8);
fs.writeFileSync(to, Buffer.concat([start, head(json.length, 'JSON'), json, head(data.length, 'BIN\0'), data]));
console.log(Object.keys(shapes).join(', '));
