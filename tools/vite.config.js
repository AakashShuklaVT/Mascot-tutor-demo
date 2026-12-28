// A private measuring page: npx vite --config tools/vite.config.js
// It reads the videos in recordings/ and saves its measurements to recordings/measured/.
import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const videos = path.join(root, 'recordings'), out = path.join(videos, 'measured');

export default defineConfig({
  root,
  cacheDir: path.join(root, 'node_modules/.vite-tools'),
  optimizeDeps: { entries: ['tools/measure.html'], exclude: ['gnm-tracker'] },
  server: {
    host: '127.0.0.1', port: 5180, strictPort: true,
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' },
    // The tracker's downloader rejects compressed files, so ask for them uncompressed.
    proxy: { '/tracker-models': {
      target: 'https://d-nyamkhuu.github.io', changeOrigin: true, headers: { 'accept-encoding': 'identity' },
      rewrite: (p) => p.replace('/tracker-models', '/gnm-tracker'),
    } },
    watch: { ignored: ['**/recordings/**'] },
  },
  plugins: [{
    name: 'recordings',
    configureServer(server) {
      server.middlewares.use('/api/videos', (req, res) => res.end(JSON.stringify(fs.readdirSync(videos).filter((f) => f.endsWith(".mp4")).sort())));
      server.middlewares.use('/api/save', (req, res) => {
        const name = path.basename(new URL(req.url, 'http://x').searchParams.get('name') || '');
        if (req.method !== 'POST' || !/^[\w-]+\.json$/.test(name)) { res.statusCode = 400; return res.end(); }
        fs.mkdirSync(out, { recursive: true });
        req.pipe(fs.createWriteStream(path.join(out, name))).on('finish', () => res.end('saved'));
      });
    },
  }],
});
