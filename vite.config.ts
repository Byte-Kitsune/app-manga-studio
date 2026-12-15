import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { apiMiddleware } from './server/api.ts';

/** Mounts the backend API (`/api/llm`, `/api/status`) on the Vite dev and preview servers. */
function backendApi(): Plugin {
  return {
    name: 'manga-studio-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => void apiMiddleware(req, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => void apiMiddleware(req, res, next));
    },
  };
}

const inDocker = process.env.IN_DOCKER === '1';

export default defineConfig({
  plugins: [react(), backendApi()],
  server: {
    port: Number(process.env.PORT) || 5173,
    strictPort: true,
    host: inDocker ? '0.0.0.0' : 'localhost',
    open: !inDocker,
    allowedHosts: (process.env.ALLOWED_HOSTS ?? '').split(',').filter(Boolean),
  },
  preview: { port: Number(process.env.PORT) || 5173, strictPort: true },
});
