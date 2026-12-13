// @ts-nocheck
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createApiHandler } from './server/api.mjs';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'parity-api',
      configureServer(server) {
        // The development server runs the same authenticated API handler as production.
        let handler;
        server.middlewares.use(async (req, res, next) => {
          if (!req.url || !req.url.startsWith('/api/')) return next();
          try {
            handler ??= await createApiHandler();
            const handled = await handler(req, res);
            if (!handled) next();
          } catch (error) {
            if (!res.headersSent) res.writeHead(503, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: false, message: 'The API could not start. Check DATABASE_URL and the server log.' }));
            console.error('[dev api]', error.message);
          }
        });
      },
    },
  ],
  server: {
    port: 5273,
    strictPort: true,
    host: '127.0.0.1',
  },
});
