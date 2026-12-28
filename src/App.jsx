import { useCallback, useState, useSyncExternalStore } from 'react';
import Scene from './components/Scene.jsx';
import Controls from './components/Controls.jsx';
import HowItWorks from './components/HowItWorks.jsx';
import { session } from './lib/session.js';

export default function App() {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const [loaded, setLoaded] = useState(false), [panel, setPanel] = useState(false);
  const onReady = useCallback(() => setLoaded(true), []);
  return (
    <main>
      <section className="stage" aria-label="Talking tutor">
        <Scene onReady={onReady} />
        <button className="panel-toggle" aria-expanded={panel} aria-controls="panel" onClick={() => setPanel(!panel)}>
          {panel ? 'Close' : 'How it works'}
        </button>
        <p className="bubble" role="status" aria-live="polite">{state.bubble}</p>
        <Controls state={state} loaded={loaded} />
      </section>
      <HowItWorks state={state} open={panel} />
    </main>
  );
}
