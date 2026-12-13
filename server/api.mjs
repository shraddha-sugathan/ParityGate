import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, assertEnv, ConfigError } from './config.mjs';
import { initDb, query } from './db.mjs';
import { HttpError, applyCors, clientIp, isSecureRequest, send, securityHeaders } from './http.mjs';
import { requireAuth } from './auth.mjs';
import { handleAuthApi } from './auth-routes.mjs';
import { handleProjectsApi } from './projects.mjs';
import { handleOrgsApi } from './org-routes.mjs';
import { handleGeminiApi } from './gemini.mjs';
import { handleAdminApi } from './admin-routes.mjs';
import { ensureStorage, quarantineLegacyData } from './storage.mjs';
import { sandboxStatus } from './sandbox.mjs';
import { checkEmailHealth, validateMailConfig } from './mailer.mjs';
import { enforceRateLimit } from './ratelimit.mjs';
import { recordApiMetric } from './metrics.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadRootEnv() {
  try {
    const contents = await readFile(path.join(__dirname, '..', '.env'), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || line.trim().startsWith('#')) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[match[1]] === undefined) process.env[match[1]] = value;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

let bootstrap = null;

/** Boot the API once per process (used by both the HTTP server and Vite dev middleware). */
export function createApiHandler() {
  if (!bootstrap) {
    bootstrap = (async () => {
      await loadRootEnv();
      assertEnv();
      const mailState = validateMailConfig();
      if (!mailState.configured) {
        if (process.env.EMAIL_REQUIRE_CONFIG_ON_STARTUP === '1') {
          throw new ConfigError(`Email configuration error: ${mailState.issues.join(' ')}`);
        }
        console.warn(`[mail] startup validation status=${mailState.status}: ${mailState.issues.join(' ')}`);
      }
      if (process.env.PARITYGATE_SKIP_INIT_ON_BOOT !== '1' && (!config.isVercel || config.migrationDatabaseUrl)) {
        await initDb();
      }
      await ensureStorage();
      if (!config.isVercel && config.storageMode !== 'postgres') {
        const moved = await quarantineLegacyData(config.legacyDataDirs);
        if (moved.length) {
          console.warn('[storage] Legacy shared directories were quarantined. An administrator must adopt them explicitly.');
        }
      }
      return true;
    })();
  }
  return bootstrap.then(() => handle);
}

async function handle(req, res) {
  const startedAt = Date.now();
  const rawReqId = String(req.headers['x-request-id'] || '').trim();
  const requestId = /^[A-Za-z0-9_-]{8,64}$/.test(rawReqId) ? rawReqId : randomUUID();
  res.setHeader('x-request-id', requestId);

  const secure = isSecureRequest(req);
  for (const [name, value] of Object.entries(securityHeaders(secure))) res.setHeader(name, value);
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,x-csrf-token,x-request-id',
      'access-control-max-age': '600',
    }).end();
    return true;
  }

  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400).end('Bad request');
    return true;
  }
  if (!url.pathname.startsWith('/api/')) return false;

  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    recordApiMetric({ status: res.statusCode, durationMs });
    if (process.env.LOG_STRUCTURED === '1' || config.isProduction) {
      console.info(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
          requestId,
          method: req.method,
          path: url.pathname,
          status: res.statusCode,
          durationMs,
        }),
      );
    }
  });

  try {
    if (url.pathname === '/api/health/live' && req.method === 'GET') {
      send(res, 200, { ok: true, status: 'alive', time: new Date().toISOString() });
      return true;
    }

    if (url.pathname === '/api/health' || url.pathname === '/api/health/ready') {
      let database = 'ok';
      try {
        await query('select 1');
      } catch {
        database = 'unavailable';
      }
      const mailState = validateMailConfig();
      const healthy = database === 'ok';
      send(res, healthy ? 200 : 503, {
        ok: healthy,
        status: healthy ? 'healthy' : 'degraded',
        database,
        email: {
          configured: mailState.configured,
          provider: mailState.mode,
          status: mailState.status,
        },
        sandbox: (await sandboxStatus()).mode,
        time: new Date().toISOString(),
      });
      return true;
    }

    if (url.pathname === '/api/health/email' && req.method === 'GET') {
      enforceRateLimit(res, `health-email:${clientIp(req)}`, 20, 60_000, 'Too many email health checks.');
      const fresh = url.searchParams.get('fresh') === '1';
      const health = await checkEmailHealth({ fresh });
      send(res, health.ok ? 200 : 503, health);
      return true;
    }

    if (url.pathname.startsWith('/api/auth/')) {
      const handled = await handleAuthApi(req, res, url);
      if (handled !== false) return true;
      throw new HttpError(404, 'Unknown authentication route.', 'NOT_FOUND');
    }

    if (url.pathname === '/api/privacy' && req.method === 'GET') {
      send(res, 200, {
        ok: true,
        storage: 'Uploaded files are stored privately per user and project. They are never publicly served.',
        aiProcessing:
          'COBOL source, copybooks and mismatch output are sent to Google Gemini only when you request translation or repair, and only after you enable AI processing in Account settings.',
        retention: {
          evidenceDays: config.evidenceRetentionDays,
          accountDeletion: 'Deleting an account removes its projects, files, candidates, evidence and cache entries.',
        },
        cookies: 'One HttpOnly, SameSite=Strict session cookie. No analytics or advertising cookies.',
      });
      return true;
    }

    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    const session = await requireAuth(req, { write: !readOnly });

    if (url.pathname.startsWith('/api/projects') || url.pathname.startsWith('/api/download/')) {
      await handleProjectsApi(req, res, url, session);
      return true;
    }
    if (url.pathname === '/api/orgs' || url.pathname.startsWith('/api/orgs/')) {
      const handled = await handleOrgsApi(req, res, url, session);
      if (handled !== false) return true;
    }
    if (url.pathname.startsWith('/api/gemini')) {
      const handled = await handleGeminiApi(req, res, url, session);
      if (handled !== false) return true;
    }
    if (url.pathname.startsWith('/api/admin')) {
      await handleAdminApi(req, res, url, session);
      return true;
    }
    throw new HttpError(404, 'Unknown API route.', 'NOT_FOUND');
  } catch (error) {
    const { status, message, code } = safeErrorOf(error);
    if (status >= 500) console.error(`[api] req=${requestId} ${req.method} ${url.pathname} -> ${status}:`, error?.message || error);
    send(res, status, { ok: false, requestId, code: code || 'ERROR', detail: message, message });
    return true;
  }
}

function safeErrorOf(error) {
  if (error instanceof HttpError) return { status: error.status, message: error.message, code: error.code };
  if (error?.status && Number.isInteger(error.status)) {
    return { status: error.status, message: error.message || 'Request failed.' };
  }
  return { status: 500, message: 'The request could not be completed.', code: 'INTERNAL' };
}
