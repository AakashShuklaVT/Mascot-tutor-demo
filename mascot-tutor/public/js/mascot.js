// THE BODY AND FACE: loads a VRM character and moves its bones and blend shapes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

// LIP SYNC TABLE. The voice reports 15 "visemes" (mouth sounds). VRM characters have
// 5 mouth blend shapes: aa, ee, ih, oh, ou. This says how to mix them for each sound.
const VISEMES = {
  sil: {}, PP: {},                       // silence, and p/b/m: lips closed
  FF: { ih: 0.25 }, TH: { ih: 0.35 }, DD: { ih: 0.4 }, kk: { ih: 0.4 },
  CH: { ou: 0.5 }, SS: { ih: 0.3 }, nn: { ih: 0.35 }, RR: { ou: 0.4 },
  aa: { aa: 1 }, E: { ee: 0.85 }, I: { ih: 0.8 }, O: { oh: 0.95 }, U: { ou: 0.95 },
};
// Every model is sculpted differently, so each may need its own mix. The shark's resting face
// is an open grin, and "ee" + "oh" together is what closes his mouth.
const SHARK_VISEMES = {
  sil: { ee: 0.8, oh: 0.4 }, PP: { ee: 1, oh: 1 }, FF: { ee: 1, oh: 0.3 }, SS: { ee: 0.9 },
  TH: { ee: 0.6 }, DD: { ee: 0.65 }, nn: { ee: 0.55 }, kk: { ee: 0.4 },
  CH: { oh: 0.6, ou: 0.8 }, RR: { oh: 0.6, ou: 0.5 },
  aa: { aa: 1 }, E: { ih: 0.45 }, I: { ee: 0.75 }, O: { aa: 0.45, oh: 0.7, ou: 0.4 }, U: { oh: 1, ou: 1 },
};
export const CHARACTERS = {
  shark: { name: 'Finn', file: './models/LilShark.vrm', armDown: 0.75, visemes: SHARK_VISEMES },
  pup: { name: 'Bun', file: './models/DogoBurger.vrm', armDown: 0.8, visemes: VISEMES },
};
const MOUTH_SHAPES = ['aa', 'ee', 'ih', 'oh', 'ou'];
const damp = THREE.MathUtils.damp;

export class Mascot {
  constructor(canvas) {
    this.stage = canvas.parentElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xc4dcff, 2.3));
    const sun = new THREE.DirectionalLight(0xfff0d8, 1.7);
    sun.position.set(1.5, 2.5, 3); this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.05, 50);
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 48),
      new THREE.MeshBasicMaterial({ color: 0x14506b, transparent: true, opacity: 0.22 }));
    this.shadow.rotation.x = -Math.PI / 2; this.scene.add(this.shadow);

    this.loader = new GLTFLoader();
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.weights = Object.fromEntries(MOUTH_SHAPES.map((s) => [s, 0]));
    this.viseme = 'sil'; this.mood = 'idle'; this.micLevel = 0;
    this.time = 0; this.last = performance.now(); this.blinkAt = 2; this.blink = 0;
    this.waveTime = 0; this.hopTime = 0; this.happy = 0;
    this.look = { x: 0, y: 0 }; this.pointer = { x: 0, y: 0 };
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1;

    addEventListener('pointermove', (e) => {
      this.pointer = { x: (e.clientX / innerWidth) * 2 - 1, y: (e.clientY / innerHeight) * 2 - 1 };
    });
    new ResizeObserver(() => this.#fit()).observe(this.stage);
    this.renderer.setAnimationLoop(() => this.#frame());
  }

  async load(id) {
    const character = CHARACTERS[id];
    const gltf = await this.loader.loadAsync(character.file);
    const vrm = gltf.userData.vrm;
    VRMUtils.rotateVRM0(vrm); // older VRM files face backwards
    vrm.scene.traverse((o) => { o.frustumCulled = false; });
    if (this.vrm) { this.scene.remove(this.vrm.scene); VRMUtils.deepDispose(this.vrm.scene); }
    this.vrm = vrm; this.character = character;
    this.flip = vrm.meta?.metaVersion === '0' ? 1 : -1; // bone directions differ by version
    this.bones = Object.fromEntries(
      ['hips', 'spine', 'head', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm']
        .map((b) => [b, vrm.humanoid.getNormalizedBoneNode(b)]));
    this.hipsY = this.bones.hips.position.y;
    this.scene.add(vrm.scene);
    vrm.scene.updateMatrixWorld(true);
    this.box = new THREE.Box3().setFromObject(vrm.scene);
    this.#fit();
  }

  setViseme(name) { this.viseme = name in VISEMES ? name : 'sil'; }
  setMood(mood) { this.mood = mood; } // idle | listening | thinking | talking | happy
  wave() { this.waveTime = 2; }
  hop() { this.hopTime = 0.6; }

  #fit() {
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.box) {
      const tall = this.box.max.y, wide = tall * 1.15;
      const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      const distance = Math.max((tall * 1.22) / 2 / half, wide / 2 / (half * this.camera.aspect));
      this.camera.position.set(0, tall * 0.62, distance + tall * 0.3);
      this.camera.lookAt(0, tall * 0.52, 0);
      this.shadow.scale.setScalar(tall * 0.36); this.shadow.position.y = 0.002;
    }
    this.camera.updateProjectionMatrix();
  }

  #frame() {
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now; this.time += dt;
    if (this.vrm) { this.#face(dt); this.#body(dt); this.vrm.update(dt); }
    this.renderer.render(this.scene, this.camera);
  }

  #face(dt) {
    const face = this.vrm.expressionManager, resting = this.viseme === 'sil' && this.mood !== 'talking';
    const target = resting ? {} : this.character.visemes[this.viseme];
    // Glide between mouth shapes instead of snapping, so speech looks smooth.
    for (const shape of MOUTH_SHAPES) {
      this.weights[shape] = damp(this.weights[shape], target[shape] || 0, 24, dt);
      face.setValue(shape, this.weights[shape]);
    }
    if (this.time > this.blinkAt) { this.blink = 1; this.blinkAt = this.time + 2 + Math.random() * 3.5; }
    this.blink = Math.max(0, this.blink - dt * 6);
    face.setValue('blink', Math.sin(this.blink * Math.PI));
    this.happy = damp(this.happy, this.mood === 'happy' ? 0.7 : 0, 6, dt);
    face.setValue('happy', this.happy);
  }

  #body(dt) {
    const { bones: b, mood, time: t, calm, flip } = this, talking = mood === 'talking' ? 1 : 0;
    const ease = (bone, axis, value, speed = 7) => { if (bone) bone.rotation[axis] = damp(bone.rotation[axis], value, speed, dt); };

    const aim = mood === 'thinking' ? { x: 0.7, y: -0.8 } : this.pointer;
    this.look.x = damp(this.look.x, aim.x, 5, dt); this.look.y = damp(this.look.y, aim.y, 5, dt);
    const nod = talking * Math.sin(t * 5) * 0.045 * calm;
    ease(b.head, 'y', this.look.x * 0.3);
    ease(b.head, 'x', -flip * (this.look.y * 0.14 + nod + (mood === 'listening' ? 0.06 : 0)));
    ease(b.head, 'z', mood === 'listening' ? 0.16 + this.micLevel * 0.08 : mood === 'thinking' ? -0.12 : talking * Math.sin(t * 2.3) * 0.05 * calm);
    ease(b.spine, 'z', Math.sin(t * 1.4) * 0.025 * calm + talking * Math.sin(t * 2.6) * 0.03 * calm);
    ease(b.spine, 'y', this.look.x * 0.1);

    this.waveTime = Math.max(0, this.waveTime - dt); this.hopTime = Math.max(0, this.hopTime - dt);
    const hop = this.hopTime > 0 ? Math.sin((1 - this.hopTime / 0.6) * Math.PI) * 0.12 * calm : 0;
    this.vrm.scene.position.y = hop * this.box.max.y;
    b.hips.position.y = this.hipsY * (1 + Math.sin(t * 2.2) * 0.008 * calm);

    // Arms: 0 = straight out sideways, positive = down.
    let left = this.character.armDown + Math.sin(t * 2.2) * 0.04 * calm, right = left;
    if (talking) { left -= 0.3 + Math.sin(t * 3.1) * 0.25 * calm; right -= 0.3 + Math.sin(t * 2.7 + 2) * 0.25 * calm; }
    if (mood === 'happy') left = right = -0.6;
    if (this.waveTime > 0) right = -0.7 + Math.sin(t * 12) * 0.28 * calm;
    ease(b.leftUpperArm, 'z', flip * left, 9); ease(b.rightUpperArm, 'z', -flip * right, 9);
  }
}
