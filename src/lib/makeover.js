// MAYA'S LOOK: colours and materials, set once when the model loads, so it costs nothing per frame.
import * as THREE from 'three';

const BLUSH = new THREE.Color('#ff9d86'), LIPS = new THREE.Color('#e0716a'), WHITE = new THREE.Color('#ffffff');

export function makeover(scene) {
  const part = {};
  scene.traverse((o) => { if (o.isMesh) part[o.name.replace(/^Human/, '') || 'skin'] = o; });
  const { skin } = part, eyes = part['high-poly'], brows = part.mindfront_eyebrows_02, lashes = part.mindfront_eyelashes_02;

  // Brows and lashes share one black material. Give each its own softer brown.
  if (lashes) { lashes.material = lashes.material.clone(); lashes.material.color.set('#1d100b'); }
  if (brows) { brows.material = brows.material.clone(); brows.material.color.set('#4a2c1c'); brows.material.roughness = 0.9; }
  // Wet, shiny eyes catch the light, which makes them look alive.
  if (eyes) { eyes.material.roughness = 0.12; eyes.material.envMapIntensity = 1.5; }
  if (part.ponytail01) { part.ponytail01.material.color.set('#d9b8a0'); part.ponytail01.material.roughness = 0.75; part.ponytail01.material.envMapIntensity = 0.45; }
  // Real mouths are shadowy inside. Without this the tongue is lit as brightly as the face.
  if (part.tongue01) { part.tongue01.material.color.set('#8a4a4a'); part.tongue01.material.envMapIntensity = 0.35; }
  if (part.teeth_base) { part.teeth_base.material.color.set('#e2dad2'); part.teeth_base.material.envMapIntensity = 0.5; }

  if (skin) {
    skin.material.color.set('#fff5ef'); skin.material.roughness = 0.56;
    paintFace(scene, skin);
  }
}

// Tint the cheeks and lips. Each point of the skin gets a colour that multiplies the skin picture.
function paintFace(scene, skin) {
  const left = scene.getObjectByName('LeftEye'), right = scene.getObjectByName('RightEye');
  const { geometry, morphTargetDictionary: shapes } = skin;
  if (!left || !right || geometry.attributes.color) return;
  scene.updateMatrixWorld(true);
  const a = left.getWorldPosition(new THREE.Vector3()), b = right.getWorldPosition(new THREE.Vector3());
  const gap = a.distanceTo(b); // the distance between the eyes is our ruler
  const cheeks = [a, b].map((eye, i) => new THREE.Vector3(eye.x + (i ? -1 : 1) * gap * 0.17, eye.y - gap * 0.62, eye.z));

  // Lips are the points that move most when the lips roll inwards.
  const rolls = ['mouthRollUpper', 'mouthRollLower'].map((n) => geometry.morphAttributes.position?.[shapes[n]]).filter(Boolean);
  const count = geometry.attributes.position.count, moved = new Float32Array(count), v = new THREE.Vector3();
  for (const roll of rolls) {
    let top = 0; const size = new Float32Array(count);
    for (let i = 0; i < count; i++) top = Math.max(top, size[i] = v.fromBufferAttribute(roll, i).length());
    for (let i = 0; i < count; i++) moved[i] = Math.max(moved[i], size[i] / top);
  }

  const colours = new Float32Array(count * 3), colour = new THREE.Color();
  for (let i = 0; i < count; i++) {
    skin.getVertexPosition(i, v); skin.localToWorld(v);
    colour.copy(WHITE);
    for (const cheek of cheeks) {
      const away = Math.hypot(v.x - cheek.x, (v.y - cheek.y) * 1.15) / (gap * 0.55);
      if (away < 1 && v.z > cheek.z - gap * 0.3) colour.lerp(BLUSH, 0.2 * (1 - away * away) ** 2);
    }
    colour.lerp(LIPS, 0.32 * THREE.MathUtils.smoothstep(moved[i], 0.35, 0.8));
    colour.toArray(colours, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  skin.material.vertexColors = true; skin.material.needsUpdate = true;
}
