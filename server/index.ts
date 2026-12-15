/**
 * Production server (Docker): serves the Vite build from `dist/` and provides `/api/*`.
 * Start: `npm run build && npm start` (bundled to dist-server/ by esbuild).
 */
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';
import { apiMiddleware } from './api.ts';

const port = Number(process.env.PORT) || 5173;
const host = process.env.HOST || '127.0.0.1';
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const assets = sirv(distDir, { single: true, etag: true, gzip: true });

const server = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  apiMiddleware(req, res, () => assets(req, res));
});

server.listen(port, host, () => {
  console.log(`Manga Studio running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
