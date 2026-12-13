import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.mjs';
import { closeDb } from './db.mjs';
import { createApiHandler } from './api.mjs';
import { isSecureRequest } from './http.mjs';
import { pruneExpired } from './auth.mjs';
import { sandboxStatus } from './sandbox.mjs';
import { validateMailConfig } from './mailer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, '..', 'dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

export async function createServer() {
  const api = await createApiHandler();

  const server = http.createServer(async (req, res) => {
    if (await api(req, res)) return;
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405).end('Method not allowed');
        return;
      }
      if (config.isProduction && process.env.ENFORCE_HTTPS === '1' && !isSecureRequest(req)) {
        res.writeHead(308, { location: `https://${req.headers.host}${req.url}` }).end();
        return;
      }
      const urlPath = decodeURIComponent(url.pathname);
      let filePath = path.join(DIST, urlPath);
      if (!filePath.startsWith(DIST + path.sep) && filePath !== DIST) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      try {
        const info = await stat(filePath);
        if (info.isDirectory()) filePath = path.join(filePath, 'index.html');
      } catch {
        filePath = path.join(DIST, 'index.html');
      }
      const file = await readFile(filePath);
      res.writeHead(200, {
        'content-type': TYPES[path.extname(filePath)] || 'application/octet-stream',
        'cache-control': filePath.endsWith('index.html') ? 'no-store' : 'public, max-age=3600',
      });
      res.end(file);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    }
  });

  server.requestTimeout = 120_000;
  server.headersTimeout = 30_000;
  const prune = setInterval(() => {
    pruneExpired().catch((error) => console.error('[auth] prune failed:', error.message));
  }, 3600_000);
  prune.unref();
  server.on('close', () => clearInterval(prune));

  return server;
}

const isEntryPoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntryPoint) {
  createServer()
    .then((server) => {
      server.listen(config.port, config.host, async () => {
        const sandbox = await sandboxStatus();
        console.log(`Parity running at http://${config.host}:${config.port}`);
        try {
          const parsed = new URL(config.databaseUrl);
          console.log(`Database: PostgreSQL ${parsed.host}${parsed.pathname}`);
        } catch {
          /* validated at startup */
        }
        console.log(`Execution sandbox: ${sandbox.mode} (${sandbox.usable ? 'available' : 'unavailable'})`);
        const mailState = validateMailConfig();
        console.log(`Email: ${mailState.mode} (${mailState.status})`);
        console.log(`Gemini: ${config.geminiApiKey ? 'configured' : 'not configured'}`);
      });
      let shuttingDown = false;
      const shutdown = async () => {
        if (shuttingDown) return;
        shuttingDown = true;
        const forceExit = setTimeout(() => process.exit(1), 10_000);
        forceExit.unref();
        await new Promise((resolve) => {
          server.close(() => resolve());
          if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
        });
        await closeDb();
        clearTimeout(forceExit);
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((error) => {
      console.error('Parity could not start:');
      console.error(error.message);
      process.exit(1);
    });
}
