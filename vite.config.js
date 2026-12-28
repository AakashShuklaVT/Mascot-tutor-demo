import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// These two headers let the AI models use several CPU cores.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'esnext' },
  server: { port: 5173, strictPort: true, headers },
  preview: { headers },
});
