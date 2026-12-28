import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { session } from './lib/session.js';
import './style.css';

session.loadVoice();

createRoot(document.getElementById('root')).render(<App />);
