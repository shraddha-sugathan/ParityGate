// @ts-nocheck
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApi } from './server/gemini.mjs';

export default defineConfig(({ mode }) => {
  // Server-side environment only. The key is read by the API middleware and is
  // never exposed through import.meta.env or the client bundle.
  const env = loadEnv(mode, process.cwd(), '');
  if (env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY) {
    process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
  }
  if (env.GEMINI_MODEL && !process.env.GEMINI_MODEL) {
    process.env.GEMINI_MODEL = env.GEMINI_MODEL;
  }

  return {
    plugins: [
      react(),
      {
        name: 'paritygate-api',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (req.url && req.url.startsWith('/api/')) {
              handleApi(req, res);
              return;
            }
            next();
          });
        },
      },
    ],
    server: {
      port: 5273,
      strictPort: true,
      host: '127.0.0.1',
    },
  };
});
