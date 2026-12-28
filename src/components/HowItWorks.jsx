import { useEffect, useRef } from 'react';
import { session } from '../lib/session.js';
import { face } from '../lib/face.js';

const SOUNDS = ['aa', 'E', 'I', 'O', 'U', 'PP', 'FF', 'TH', 'DD', 'kk', 'CH', 'SS', 'nn', 'RR'];

function Step({ title, label, progress, on, children }) {
  return (
    <li className={on ? 'on' : ''}>
      <h2>{title}</h2><span className="state">{label}</span>
      {children}
      {progress != null && <progress max="1" value={progress} />}
    </li>
  );
}

// Press a sound to see its mouth shape. The bars show the live blend shape values.
function MouthShapes() {
  const box = useRef();
  useEffect(() => {
    let id; const draw = () => {
      for (const b of box.current.children) b.style.setProperty('--v', (face.weights[b.dataset.sound] ?? 0).toFixed(2));
      id = requestAnimationFrame(draw);
    };
    draw(); return () => cancelAnimationFrame(id);
  }, []);
  return <div className="shapes" ref={box}>{SOUNDS.map((s) => <button key={s} data-sound={s} onClick={() => session.tryShape(s)}>{s}</button>)}</div>;
}

export default function HowItWorks({ state, open }) {
  const { ears, brain, voice, active, started } = state;
  return (
    <aside id="panel" className={open ? 'panel open' : 'panel'} aria-label="How it works">
      <h1>How it works</h1>
      <p>Each step lights up while it runs. Everything happens on this computer.</p>
      <ol>
        <Step title="Ears" {...ears} on={active.ears}><p>Whisper turns your voice into text. The recording is thrown away straight after.</p></Step>
        <Step title="Brain" {...brain} on={active.brain}>
          <p>Rules handle safety and sums first. The optional AI brain, LFM, answers everything else.</p>
          {!brain.ready && brain.progress == null && <button className="action" disabled={!started} onClick={() => session.loadBrain()}>Switch on AI brain (255 MB, once)</button>}
        </Step>
        <Step title="Voice" {...voice} on={active.voice}>
          <p>Kitten turns text into speech. Your computer's own voice is used only if Kitten cannot load.</p>
          {voice.ready && <button className="action" onClick={() => session.swapVoice()}>{voice.label === 'Natural voice ready' ? "Use the computer's voice" : 'Use the natural voice'}</button>}
        </Step>
        <Step title="Lip sync" on={active.lips}>
          <p>The voice says which mouth sound is happening. The model has a blend shape for each one. Press a sound to see it:</p>
          <MouthShapes />
        </Step>
      </ol>
    </aside>
  );
}
