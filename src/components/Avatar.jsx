// THE SQUIRREL: loads the model, then moves its blend shapes (face) and bones (body) every frame.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { face } from '../lib/face.js';

const MODEL = '/models/squirrel.glb';
const { damp } = THREE.MathUtils;

// The voice reports mouth sounds measured from a real person (see mouth.js). This turns each one into
// the squirrel's own shapes. Numbers are above 1 because cartoon mouths move more than real ones.
// A, E, I, O, U open the mouth. round, wide, bite (teeth on the lower lip) and press (lips squeezed shut)
// shape the lips. tongueOut and tongueUp move his tongue.
const MOUTH = {
  aa: { A: 3.2 }, E: { E: 1.8, wide: 0.4 }, I: { E: 1, wide: 2.2 }, O: { O: 1.6, round: 1.6 }, U: { U: 0.85, round: 1.8 },
  PP: { press: 1 }, FF: { bite: 1.05 }, TH: { I: 0.9, tongueOut: 1.7 }, DD: { I: 0.7, E: 0.2, wide: 0.5, tongueUp: 1 }, kk: { E: 1 },
  CH: { I: 0.7, round: 1.3 }, SS: { E: 0.45, wide: 1.3 }, nn: { I: 1, tongueUp: 2 }, RR: { U: 0.8, round: 1.2 }, jaw: { A: 1.1 },
  tongueOut: { tongueOut: 1 }, tongueUp: { tongueUp: 1 },
};
const OPENING = ['A', 'E', 'I', 'O', 'U'], MOUTH_SHAPES = [...OPENING, 'round', 'wide', 'bite', 'press', 'tongueOut', 'tongueUp'];

// The model has no tongue, so give him one: a soft pink shape that sits in his head, hidden until a sound needs it.
function addTongue(scene) {
  const head = scene.getObjectByName('Head'), holder = new THREE.Group();
  scene.updateWorldMatrix(true, true);
  head.matrixWorld.clone().invert().multiply(scene.matrixWorld).decompose(holder.position, holder.quaternion, holder.scale);
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshStandardMaterial({ color: '#d9707a', roughness: 0.6 }));
  tongue.name = 'Tongue'; tongue.visible = false; holder.add(tongue); head.add(holder);
  return tongue;
}

// How strongly the "Lip sync" test buttons and silent sentences use each sound.
const STRENGTH = {
  aa: 0.5, E: 0.55, I: 0.55, O: 0.6, U: 0.65, PP: 1, FF: 0.95, TH: 0.8,
  DD: 0.6, kk: 0.6, CH: 0.7, SS: 0.6, nn: 0.6, RR: 0.75,
};

const EXPRESSIONS = {
  idle: { smile: 0.7, browUp: 0.12 },
  talking: { smile: 0.6, browUp: 0.12 },
  listening: { smile: 0.8, browUp: 0.35 },
  thinking: { smile: 0.2, browUp: 0.6 },
  happy: { smile: 1, browUp: 0.3 },
};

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
    const from = child
      ? child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize()
      : new THREE.Vector3(0, 1, 0).applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion())); // end of a chain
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
  const live = useRef({ look: { x: 0, y: 0 }, blinkAt: 2, blink: 0, glanceAt: 1, glance: { x: 0, y: 0 }, values: {}, tongueOut: 0, tongueUp: 0, brow: 0, browAt: 0, wasOpen: 0, tail: 0 });

  const { poser, meshes, tongue } = useMemo(() => {
    const meshes = [];
    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false; o.castShadow = o.receiveShadow = true;
      o.material.roughness = 0.85; o.material.envMapIntensity = 0.7;
      if (o.morphTargetDictionary) meshes.push(o);
    });
    const poser = scene.userData.poser ?? new Poser(scene);
    if (!scene.userData.poser) {
      for (const [side, s] of [['Left', 1], ['Right', -1]]) {
        poser.aim(`${side}Arm`, `${side}ForeArm`, [s * 0.8, -1, 0.15]);
        poser.aim(`${side}ForeArm`, `${side}Hand`, [s * 0.35, -1, 0.45]);
      }
      scene.userData.tongue = addTongue(scene);
      poser.remember();
      scene.userData.poser = poser;
    }
    return { poser, meshes, tongue: scene.userData.tongue };
  }, [scene]);

  useEffect(() => { onReady?.(); }, [onReady]);

  useFrame(({ clock, pointer }, delta) => {
    const dt = Math.min(delta, 0.05), t = clock.elapsedTime, s = live.current;
    const { mood } = face, talking = mood === 'talking' ? 1 : 0;

    // Slide a blend shape towards a value.
    const setShape = (name, target, speed) => {
      let value = damp(s.values[name] ?? 0, target, speed, dt);
      if (target === 0 && value < 0.002) value = 0; // the graphics chip skips shapes that are exactly 0
      s.values[name] = value;
      for (const mesh of meshes) mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]] = value;
      return value;
    };

    // --- Lip sync ---
    // The voice gives an exact blend for this moment, so use it as it is. Silent sentences
    // and the test buttons give one sound at a time, so slide towards that instead.
    const exact = face.mouth?.(), sounds = exact ?? { [face.viseme]: STRENGTH[face.viseme] ?? 0 }, speed = exact ? 90 : 20;
    for (const sound in STRENGTH) face.weights[sound] = damp(face.weights[sound] ?? 0, sounds[sound] ?? 0, speed, dt);
    const shapes = Object.fromEntries(MOUTH_SHAPES.map((name) => [name, 0]));
    for (const sound in MOUTH) for (const shape in MOUTH[sound]) shapes[shape] += (sounds[sound] ?? 0) * MOUTH[sound][shape];
    // Never open wider than the widest shape, and always shut the lips for "m", "b" and "p".
    for (const name of MOUTH_SHAPES) if (!OPENING.includes(name)) shapes[name] = Math.min(1, shapes[name]);
    const total = OPENING.reduce((sum, name) => sum + shapes[name], 0), parted = 1 - shapes.press;
    const limit = parted * (1 - 0.8 * shapes.bite) / Math.max(1, total);
    for (const name of OPENING) setShape(name, shapes[name] * limit, speed);
    for (const name of ['round', 'bite', 'press']) setShape(name, shapes[name], speed);
    setShape('wide', shapes.wide * parted * (1 - shapes.round), speed);
    const open = Math.min(1, total) * parted * (1 - 0.8 * shapes.bite); // how open his mouth is

    // The tongue comes forward between the teeth for "th", and lifts behind them for "l", "n", "t" and "d".
    const out = s.tongueOut = damp(s.tongueOut, shapes.tongueOut * parted, Math.min(speed, 40), dt);
    const up = s.tongueUp = damp(s.tongueUp, shapes.tongueUp * parted, Math.min(speed, 40), dt);
    tongue.visible = Math.max(out, up) > 0.08 && open > 0.12;
    tongue.position.set(0, 1.462 + 0.008 * up + 0.006 * out, 0.150 + 0.026 * out + 0.004 * up);
    tongue.rotation.x = -0.45 * up; tongue.scale.set(0.03, 0.009, 0.034);

    // --- Expression ---
    // Raise the eyebrows on important words. Do it as he opens up on a strong vowel.
    if (talking && open > 0.55 && s.wasOpen <= 0.55 && t > s.browAt) { s.brow = 0.75; s.browAt = t + 1 + Math.random() * 1.6; }
    s.wasOpen = open; s.brow = damp(s.brow, 0, 3.5, dt);
    const look = EXPRESSIONS[mood] ?? EXPRESSIONS.idle;
    setShape('smile', look.smile * (1 - 0.7 * open) * (1 - 0.8 * shapes.round) * (1 - 0.6 * Math.max(shapes.press, shapes.bite)), 14); // a big smile spoils round and closed lips
    setShape('browUp', Math.min(1, look.browUp + s.brow), 12);

    // --- Eyes: his pupils are painted on, so he looks around by turning his head ---
    if (t > s.blinkAt) { s.blink = 1; s.blinkAt = t + (Math.random() < 0.2 ? 0.35 : 2 + Math.random() * 3.5); } // sometimes twice
    s.blink = Math.max(0, s.blink - dt * 5.5);
    const lid = Math.sin(s.blink * Math.PI);
    setShape('blinkLeft', lid, 60); setShape('blinkRight', lid, 60);
    if (t > s.glanceAt) { s.glance = { x: (Math.random() - 0.5) * 0.5, y: (Math.random() - 0.5) * 0.3 }; s.glanceAt = t + 1.2 + Math.random() * 2.4; }
    const aim = mood === 'thinking' ? { x: 0.7, y: 0.9 } : { x: pointer.x * 0.6 + s.glance.x, y: pointer.y * 0.4 + s.glance.y };
    s.look.x = damp(s.look.x, aim.x, 7, dt); s.look.y = damp(s.look.y, aim.y, 7, dt);

    // --- Body: breathing, bouncing, nodding, gestures. Bigger than a person's, like a cartoon ---
    const breath = Math.sin(t * 2.2), sway = Math.sin(t * 0.8), bounce = mood === 'happy' ? Math.abs(Math.sin(t * 8)) : 0;
    const nod = talking * (Math.sin(t * 2.6) * 0.04) + s.brow * 0.12; // a small nod goes with each raised brow
    scene.position.y = damp(scene.position.y, bounce * 0.045 + breath * 0.003, 16, dt);
    poser.turn('Spine1', breath * 0.015, s.look.x * 0.08, sway * 0.035, 5, dt);
    poser.turn('Spine2', -breath * 0.02, s.look.x * 0.06, talking * Math.sin(t * 1.7) * 0.03, 5, dt);
    poser.turn('Neck', nod * 0.5, s.look.x * 0.12, 0, 6, dt);
    poser.turn('Head', nod - s.look.y * 0.14 + (mood === 'listening' ? 0.05 : 0), s.look.x * 0.2 + talking * Math.sin(t * 1.3) * 0.06,
      mood === 'listening' ? -0.16 - face.micLevel * 0.06 : mood === 'thinking' ? 0.14 : mood === 'happy' ? Math.sin(t * 8) * 0.07 : -sway * 0.03 + talking * Math.sin(t * 1.9) * 0.05, 6, dt);
    const wag = Math.sin(t * (mood === 'happy' ? 14 : 2.5)) * (mood === 'happy' ? 0.35 : 0.14);
    for (const bone of ['bn_tail_01', 'bn_tail_02', 'bn_tail_03']) poser.turn(bone, 0, wag, 0, 12, dt);

    const waving = performance.now() < face.waveUntil, cheer = mood === 'happy' ? 1 : 0;
    const gestureL = Math.max(cheer, talking * (0.5 + 0.5 * Math.sin(t * 2))), gestureR = Math.max(cheer, talking * (0.5 + 0.5 * Math.sin(t * 1.7 + 2)));
    poser.turn('LeftArm', -0.3 * gestureL, 0, 0.35 * gestureL, 5, dt);
    poser.turn('LeftForeArm', -1.0 * gestureL, 0.2 * gestureL, 0.3 * gestureL, 5, dt);
    if (waving) {
      poser.turn('RightArm', -0.25, 0, -0.95, 8, dt);
      poser.turn('RightForeArm', -0.2, 0, -1.25 + Math.sin(t * 12) * 0.35, 12, dt);
    } else {
      poser.turn('RightArm', -0.3 * gestureR, 0, -0.35 * gestureR, 5, dt);
      poser.turn('RightForeArm', -1.0 * gestureR, -0.2 * gestureR, -0.3 * gestureR, 5, dt);
    }
  });

  return <primitive object={scene} {...props} />;
}
useGLTF.preload(MODEL);
