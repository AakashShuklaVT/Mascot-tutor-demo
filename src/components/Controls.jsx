import { useEffect, useRef, useState } from 'react';
import { session, NAME } from '../lib/session.js';
import { face } from '../lib/face.js';

const IDEAS = ['What is 7 plus 5?', 'Why is the sky blue?', 'Quiz me', 'Tell me a joke'];

function MicButton({ ready, listening }) {
  const button = useRef();
  useEffect(() => { // the ring grows with the child's voice
    if (!listening) return;
    let id; const draw = () => { button.current?.style.setProperty('--level', face.micLevel); id = requestAnimationFrame(draw); };
    draw(); return () => cancelAnimationFrame(id);
  }, [listening]);
  return (
    <button ref={button} type="button" className={listening ? 'mic live' : 'mic'} disabled={!ready}
      aria-label={listening ? 'Stop talking' : 'Talk'} onClick={() => session.toggleMic()}>
      <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M12 15a4 4 0 0 0 4-4V6a4 4 0 0 0-8 0v5a4 4 0 0 0 4 4Zm7-4a1 1 0 1 0-2 0 5 5 0 0 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.9V20H8.500a1 1 0 1 0 0 2h7a1 1 0 1 0 0-2H13v-2.100A7 7 0 0 0 19 11Z" /></svg>
    </button>
  );
}

export default function Controls({ state, loaded }) {
  const [text, setText] = useState('');
  if (!state.started) {
    // One percentage for everything Squishyy needs: his voice (90 parts) and his 3D model (10 parts).
    const { voice, voiceFailed } = state, ready = loaded && voice.ready;
    const percent = Math.min(99, Math.floor((voice.ready ? 1 : voice.progress ?? 0) * 90 + (loaded ? 10 : 0)));
    if (voiceFailed) return (
      <div className="controls">
        <button className="start" onClick={() => session.loadVoice()}>Try again</button>
        <p className="hint" role="alert">{NAME}'s voice could not download. Check the internet connection.</p>
      </div>
    );
    return (
      <div className="controls">
        <button className="start" disabled={!ready} onClick={() => session.start()}>
          {ready ? `Say hello to ${NAME}` : `Loading ${NAME}… ${percent}%`}
        </button>
      </div>
    );
  }
  return (
    <div className="controls">
      <div className="ideas">{IDEAS.map((idea) => <button key={idea} onClick={() => session.ask(idea)}>{idea}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); session.ask(text); setText(''); }}>
        <MicButton ready={state.ears.ready} listening={state.listening} />
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} autoComplete="off" placeholder="Type a question" aria-label="Type a question" />
        <button className="send">Ask</button>
      </form>
      <p className="hint">{state.hint}</p>
    </div>
  );
}
