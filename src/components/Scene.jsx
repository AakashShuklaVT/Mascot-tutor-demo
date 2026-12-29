// THE STAGE: camera, lights and the classroom behind the character.
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { PerformanceMonitor, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import Avatar from './Avatar.jsx';
import { face } from '../lib/face.js';

// Chalk drawings, painted once onto a canvas and used as the board's picture.
function useChalkboard() {
  return useMemo(() => {
    const c = document.createElement('canvas'); c.width = 1536; c.height = 896;
    const g = c.getContext('2d');
    g.fillStyle = '#2f6b58'; g.fillRect(0, 0, c.width, c.height);
    g.globalAlpha = 0.025; g.strokeStyle = '#fff'; g.lineWidth = 60;
    for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(Math.random() * 1536, 0); g.lineTo(Math.random() * 1536, 896); g.stroke(); }
    g.globalAlpha = 0.9; g.lineCap = g.lineJoin = 'round'; g.lineWidth = 9;
    const chalk = (color) => { g.strokeStyle = g.fillStyle = color; };
    g.font = '700 150px "Baloo 2 Variable","Trebuchet MS",sans-serif';
    chalk('#fff6d8'); g.fillText('2+3=5', 60, 210);
    chalk('#ffd98a'); g.fillText('Abc', 1190, 220);
    // Planet with a ring
    chalk('#ffb59e'); g.beginPath(); g.arc(230, 560, 92, 0, 7); g.stroke();
    g.beginPath(); g.ellipse(230, 560, 165, 38, -0.3, 0, 7); g.stroke();
    // Star
    chalk('#ffe68a'); g.beginPath();
    for (let i = 0; i <= 10; i++) { const r = i % 2 ? 42 : 98, a = (i * Math.PI) / 5 - Math.PI / 2; g.lineTo(1310 + r * Math.cos(a), 520 + r * Math.sin(a)); }
    g.stroke();
    const texture = new THREE.CanvasTexture(c); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
    return texture;
  }, []);
}

// The background uses "basic" materials, which skip lighting. It fills most of the screen, so this
// saves a lot of work on small graphics chips.
function Classroom() {
  const board = useChalkboard();
  return (
    <group position={[0, 0, -1.2]}>
      <mesh position={[0, 1.5, -0.12]}><planeGeometry args={[14, 7]} /><meshBasicMaterial color="#f7cf86" toneMapped={false} /></mesh>
      <RoundedBox args={[1.62, 0.98, 0.05]} radius={0.02} position={[0, 1.62, 0]}><meshBasicMaterial color="#b9743c" toneMapped={false} /></RoundedBox>
      <mesh position={[0, 1.62, 0.027]}><planeGeometry args={[1.54, 0.898]} /><meshBasicMaterial map={board} toneMapped={false} /></mesh>
    </group>
  );
}

// Soft all-round light, built once in code, so there is no lighting file to download.
function SoftLight() {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene);
  useEffect(() => {
    const generator = new THREE.PMREMGenerator(gl);
    const light = generator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = light.texture; scene.environmentIntensity = 0.5;
    return () => { scene.environment = null; light.dispose(); generator.dispose(); };
  }, [gl, scene]);
  return null;
}

// Frame him from the chest up, stepping back on narrow phone screens.
function Framing() {
  const camera = useThree((s) => s.camera), size = useThree((s) => s.size);
  useMemo(() => {
    const aspect = size.width / size.height;
    camera.position.set(0, 1.56, aspect < 0.75 ? 2.6 : 1.75);
    camera.lookAt(0, 1.5, 0); camera.updateProjectionMatrix();
  }, [camera, size]);
  return null;
}

// The AI brain and the drawing share one graphics chip. While the brain works, draw 30 times a
// second instead of 60, so the answer comes sooner. Fast screens (120 Hz and up) are held back too,
// because drawing more often takes time away from making the voice.
function Pace() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let id, last = 0;
    const tick = (now) => {
      id = requestAnimationFrame(tick);
      if (now - last < (face.busy ? 29 : 12)) return;
      last = now; invalidate();
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [invalidate]);
  return null;
}

export default function Scene({ onReady }) {
  const [dpr, setDpr] = useState(() => Math.min(devicePixelRatio, 1.5));
  return (
    <Canvas frameloop="demand" shadows="percentage" gl={{ toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.12 }} dpr={dpr} camera={{ fov: 27, near: 0.1, far: 30 }} aria-hidden="true">
      <color attach="background" args={['#f7c873']} />
      {/* If the frame rate drops, draw at a slightly lower resolution instead of stuttering */}
      <PerformanceMonitor bounds={() => [24, 58]} flipflops={3} onChange={({ factor }) => setDpr(Math.min(devicePixelRatio, 0.75 + factor * 0.75))} />
      <Pace />
      <Framing />
      {/* Three-point lighting, as in a photo studio. Only the main light casts shadows, to stay fast. */}
      <directionalLight position={[1.3, 2.7, 2.8]} intensity={2} color="#fff3e8" castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-radius={5}>
        <orthographicCamera attach="shadow-camera" args={[-1.2, 1.2, 1.2, -1.2, 0.5, 8]} />
      </directionalLight>
      <directionalLight position={[-2.4, 1.5, 2]} intensity={0.6} color="#ffeee6" />
      <directionalLight position={[-1.8, 2.6, -1.6]} intensity={2.2} color="#fff0cf" />
      <directionalLight position={[2, 2.4, -1.6]} intensity={1.6} color="#ffe2b8" />
      <SoftLight />
      <Classroom />
      <Suspense fallback={null}><Avatar onReady={onReady} /></Suspense>
    </Canvas>
  );
}
