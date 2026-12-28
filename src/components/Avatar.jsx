// THE HUMAN: loads the model, then moves its blend shapes (face) and bones (body) every frame.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { face } from '../lib/face.js';

const MODEL = '/models/maya.glb';
const { damp } = THREE.MathUtils;

// How strongly to use each mouth shape. This model has a blend shape for every sound the voice
// reports ("viseme_aa", "viseme_PP"...), so no conversion is needed, only strength.
const STRENGTH = {
  aa: 0.7, E: 0.7, I: 0.75, O: 0.85, U: 0.85, PP: 1, FF: 0.95, TH: 0.8,
  DD: 0.7, kk: 0.7, CH: 0.8, SS: 0.75, nn: 0.7, RR: 0.75,
};

// Expressions, using the model's standard "ARKit" face shapes.
const smile = (n) => ({ mouthSmileLeft: n, mouthSmileRight: n, cheekSquintLeft: n * 0.6, cheekSquintRight: n * 0.6 });
const EXPRESSIONS = {
  idle: { ...smile(0.6), browInnerUp: 0.12 },
  talking: { ...smile(0.35), browInnerUp: 0.25, browOuterUpLeft: 0.12, browOuterUpRight: 0.12 },
  listening: { ...smile(0.4), browInnerUp: 0.35, browOuterUpLeft: 0.2, browOuterUpRight: 0.2, eyeWideLeft: 0.15, eyeWideRight: 0.15 },
  thinking: { ...smile(0.12), browOuterUpRight: 0.5, browInnerUp: 0.2, mouthPucker: 0.15, mouthRight: 0.15 },
  happy: { ...smile(0.85), browInnerUp: 0.3 },
};
const EXPRESSION_SHAPES = [...new Set(Object.values(EXPRESSIONS).flatMap(Object.keys))];

// Rotates bones by angles that mean the same thing on any model: x = nod, y = turn, z = lean.
class Poser {
  constructor(root) {
    this.bones = {}; this.now = {};
    root.traverse((o) => { if (o.isBone) this.bones[o.name] = o; });
  }
  // Point a bone at a direction, for turning the model's stiff default pose into a relaxed one.
  aim(name, childName, direction) {
    const bone = this.bones[name], child = this.bones[childName];
    bone.updateWorldMatrix(true, true);
    const from = child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(from, new THREE.Vector3(...direction).normalize());
    this.#worldTurn(bone, turn, bone.quaternion.clone());
  }
  remember() {
    this.rest = {}; this.parents = {};
    for (const [name, bone] of Object.entries(this.bones)) {
      bone.updateWorldMatrix(true, false);
      this.rest[name] = bone.quaternion.clone();
      this.parents[name] = bone.parent.getWorldQuaternion(new THREE.Quaternion());
      this.now[name] = new THREE.Vector3();
    }
  }
  turn(name, x, y, z, speed, dt) {
    const v = this.now[name]; if (!v) return;
    v.set(damp(v.x, x, speed, dt), damp(v.y, y, speed, dt), damp(v.z, z, speed, dt));
    q.setFromEuler(e.set(v.x, v.y, v.z));
    const parent = this.parents[name];
    this.bones[name].quaternion.copy(p.copy(parent).invert()).multiply(q).multiply(parent).multiply(this.rest[name]);
  }
  #worldTurn(bone, turn, rest) {
    const parent = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.copy(parent.clone().invert().multiply(turn).multiply(parent).multiply(rest));
    bone.updateWorldMatrix(false, true);
  }
}
const q = new THREE.Quaternion(), p = new THREE.Quaternion(), e = new THREE.Euler();

export default function Avatar({ onReady, ...props }) {
  const { scene } = useGLTF(MODEL);
  const live = useRef({ look: { x: 0, y: 0 }, blinkAt: 2, blink: 0, glanceAt: 1, glance: { x: 0, y: 0 }, values: {} });

  const { poser, meshes } = useMemo(() => {
    const meshes = [];
    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false; o.receiveShadow = true;
      o.castShadow = !/eye|high-poly|teeth|tongue/.test(o.name); // tiny parts (high-poly = eyeballs) need no shadow
      if (o.morphTargetDictionary) meshes.push(o);
      // Real mouths are shadowy inside. Without this the tongue is lit as brightly as the face.
      if (/tongue/.test(o.name)) { o.material.color.set('#8a4a4a'); o.material.envMapIntensity = 0.35; }
      if (/teeth/.test(o.name)) { o.material.color.set('#d8d0c8'); o.material.envMapIntensity = 0.5; }
    });
    const poser = scene.userData.poser ?? new Poser(scene);
    if (!scene.userData.poser) {
      for (const [side, s] of [['Left', 1], ['Right', -1]]) {
        poser.aim(`${side}Arm`, `${side}ForeArm`, [s * 0.2, -1, 0.02]);
        poser.aim(`${side}ForeArm`, `${side}Hand`, [s * 0.06, -1, 0.2]);
        poser.aim(`${side}Hand`, `${side}HandMiddle1`, [0, -1, 0.12]);
      }
      poser.remember();
      scene.userData.poser = poser;
    }
    return { poser, meshes };
  }, [scene]);

  useEffect(() => { onReady?.(); }, [onReady]);

  useFrame(({ clock, pointer }, delta) => {
    const dt = Math.min(delta, 0.05), t = clock.elapsedTime, s = live.current;
    const { mood } = face, talking = mood === 'talking' ? 1 : 0;

    // Slide a blend shape towards a value, on every mesh that has it (skin, teeth, tongue, lashes...).
    const setShape = (name, target, speed) => {
      let value = damp(s.values[name] ?? 0, target, speed, dt);
      if (target === 0 && value < 0.002) value = 0; // the graphics chip skips shapes that are exactly 0
      s.values[name] = value;
      for (const mesh of meshes) {
        const index = mesh.morphTargetDictionary[name];
        if (index !== undefined) mesh.morphTargetInfluences[index] = value;
      }
      return value;
    };

    // --- Lip sync ---
    // The natural voice gives an exact blend for this moment, so use it as it is. The backup
    // voice and the test buttons give one sound at a time, so slide towards that instead.
    const exact = face.mouth?.();
    for (const sound in STRENGTH) {
      const target = exact ? exact[sound] ?? 0 : face.viseme === sound ? STRENGTH[sound] : 0;
      face.weights[sound] = setShape(`viseme_${sound}`, target, exact ? 90 : 20);
    }
    // A smile stretches the lips, which spoils closed and rounded sounds, so ease it off for them.
    const w = face.weights, lipsBusy = Math.min(1, w.PP + w.FF + w.O + w.U + w.CH);

    // --- Expression ---
    const look = EXPRESSIONS[mood] ?? EXPRESSIONS.idle;
    for (const shape of EXPRESSION_SHAPES) {
      const isSmile = shape.startsWith('mouthSmile');
      setShape(shape, (look[shape] ?? 0) * (isSmile ? 1 - 0.8 * lipsBusy : 1), isSmile ? 18 : 6);
    }

    // --- Eyes: blink, follow the pointer, and make the tiny jumps that real eyes make ---
    if (t > s.blinkAt) { s.blink = 1; s.blinkAt = t + 2 + Math.random() * 3.5; }
    s.blink = Math.max(0, s.blink - dt * 6);
    const lid = Math.sin(s.blink * Math.PI);
    setShape('eyeBlinkLeft', lid, 60); setShape('eyeBlinkRight', lid, 60);
    if (t > s.glanceAt) { s.glance = { x: (Math.random() - 0.5) * 0.14, y: (Math.random() - 0.5) * 0.08 }; s.glanceAt = t + 0.8 + Math.random() * 2; }
    const aim = mood === 'thinking' ? { x: 0.75, y: 0.75 } : { x: pointer.x * 0.45, y: pointer.y * 0.3 };
    s.look.x = damp(s.look.x, aim.x, 6, dt); s.look.y = damp(s.look.y, aim.y, 6, dt);
    const ex = s.look.x + s.glance.x, ey = s.look.y + s.glance.y; // +x is the viewer's right, her left
    setShape('eyeLookOutLeft', Math.max(0, ex), 25); setShape('eyeLookInRight', Math.max(0, ex), 25);
    setShape('eyeLookInLeft', Math.max(0, -ex), 25); setShape('eyeLookOutRight', Math.max(0, -ex), 25);
    for (const side of ['Left', 'Right']) { setShape(`eyeLookUp${side}`, Math.max(0, ey), 25); setShape(`eyeLookDown${side}`, Math.max(0, -ey), 25); }

    // --- Body: breathing, nodding, gestures ---
    const breath = Math.sin(t * 1.7), nod = talking * (Math.sin(t * 4.3) * 0.03 + Math.sin(t * 2.1) * 0.025);
    poser.turn('Spine1', breath * 0.008, s.look.x * 0.06, Math.sin(t * 0.6) * 0.012, 5, dt);
    poser.turn('Spine2', -breath * 0.012, s.look.x * 0.05, 0, 5, dt);
    poser.turn('Neck', nod * 0.5, s.look.x * 0.18, 0, 6, dt);
    poser.turn('Head', nod - s.look.y * 0.12 + (mood === 'listening' ? 0.05 : 0), s.look.x * 0.22 + talking * Math.sin(t * 1.3) * 0.05,
      mood === 'listening' ? -0.12 - face.micLevel * 0.04 : mood === 'thinking' ? 0.08 : talking * Math.sin(t * 1.9) * 0.03, 5, dt);

    const waving = performance.now() < face.waveUntil;
    const gestureL = talking * (0.5 + 0.5 * Math.sin(t * 1.5)), gestureR = talking * (0.5 + 0.5 * Math.sin(t * 1.25 + 2));
    poser.turn('LeftArm', -0.12 * gestureL, 0, 0.02 + 0.08 * gestureL, 4, dt);
    poser.turn('LeftForeArm', -1.35 * gestureL, 0.25 * gestureL, 0, 4, dt);
    if (waving) {
      poser.turn('RightArm', -0.35, 0, -0.45, 7, dt);
      poser.turn('RightForeArm', -2.25, 0, -0.25 + Math.sin(t * 11) * 0.22, 9, dt);
    } else {
      poser.turn('RightArm', -0.12 * gestureR, 0, -0.02 - 0.08 * gestureR, 4, dt);
      poser.turn('RightForeArm', -1.35 * gestureR, -0.25 * gestureR, 0, 4, dt);
    }
  });

  return <primitive object={scene} {...props} />;
}
useGLTF.preload(MODEL);
