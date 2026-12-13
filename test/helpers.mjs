import assert from 'node:assert/strict';
import { Client } from 'pg';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startSmtpTestServer } from './smtp-test-server.mjs';

export const ADMIN_BASE = process.env.TEST_ADMIN_URL || `postgres://${process.env.USER}@127.0.0.1:5432/postgres`;
export const APP_ROLE = 'parity_app';
export const APP_PASSWORD = process.env.TEST_APP_DB_PASSWORD || 'parity_local_dev_pw';

export async function adminQuery(sql, params = []) {
  const client = new Client({ connectionString: ADMIN_BASE });
  await client.connect();
  try {
    return await client.query(sql, params);
  } finally {
    await client.end();
  }
}

/** Boot an isolated database, data directory, test SMTP server and API server for a test file. */
export async function bootTestEnvironment(prefix) {
  const dbName = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  await adminQuery(`create database "${dbName}"`);
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), `${prefix}-`));
  const smtp = await startSmtpTestServer();

  process.env.DATABASE_URL = `postgres://${APP_ROLE}:${APP_PASSWORD}@127.0.0.1:5432/${dbName}`;
  process.env.MIGRATION_DATABASE_URL = ADMIN_BASE.replace(/\/postgres$/, `/${dbName}`);
  process.env.PARITYGATE_DATA_DIR = dataDir;
  process.env.NODE_ENV = 'development';
  process.env.PARITYGATE_REQUIRE_EMAIL_VERIFICATION = '1';
  process.env.COOKIE_SECURE = '0';
  process.env.SMTP_HOST = smtp.host;
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_SECURE = '0';
  process.env.GMAIL_SENDER_EMAIL = 'parity-test@example.com';
  delete process.env.GEMINI_API_KEY;

  const db = await import('../server/db.mjs');
  await db.initDb();
  await db.provisionAppRole({ adminUrl: process.env.MIGRATION_DATABASE_URL, role: APP_ROLE, password: APP_PASSWORD });
  await db.closeDb();

  const { createServer } = await import('../server/index.mjs');
  const server = await createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    dbName,
    dataDir,
    server,
    base,
    smtp,
    async shallowRestart() {
      await new Promise((resolve) => this.server.close(resolve));
      const { createServer: again } = await import('../server/index.mjs');
      const next = await again();
      await new Promise((resolve) => next.listen(0, '127.0.0.1', resolve));
      this.server = next;
      this.base = `http://127.0.0.1:${next.address().port}`;
      return this.base;
    },
    async teardown() {
      await new Promise((resolve) => this.server.close(resolve));
      await smtp.close();
      const mod = await import('../server/db.mjs');
      await mod.closeDb();
      const { resetMailerCache } = await import('../server/mailer.mjs');
      resetMailerCache();
      await adminQuery(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${dbName}'`);
      await adminQuery(`drop database if exists "${dbName}"`);
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

export function makeClient(getBaseFn, smtp = null) {
  const getBase = typeof getBaseFn === 'function' ? getBaseFn : () => getBaseFn;
  const cookies = new Map();
  const client = {
    cookies,
    csrfToken: '',
    async req(pathname, { method = 'GET', body, headers = {}, form } = {}) {
      const requestHeaders = { ...headers };
      if (cookies.size) requestHeaders.cookie = [...cookies].map(([key, value]) => `${key}=${value}`).join('; ');
      if (client.csrfToken) requestHeaders['x-csrf-token'] = client.csrfToken;
      let payload;
      if (form) payload = form;
      else if (body !== undefined) {
        requestHeaders['content-type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      const response = await fetch(getBase() + pathname, { method, headers: requestHeaders, body: payload, redirect: 'manual' });
      const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
      for (const raw of setCookies) {
        const [pair] = raw.split(';');
        const index = pair.indexOf('=');
        const name = pair.slice(0, index).trim();
        const value = pair.slice(index + 1).trim();
        if (!value || /Max-Age=0/.test(raw)) cookies.delete(name);
        else cookies.set(name, value);
      }
      const text = await response.text();
      let data = text;
      try {
        data = JSON.parse(text);
      } catch {
        /* plain text */
      }
      return { status: response.status, data, text, headers: response.headers };
    },
    async register(email, password = 'CorrectHorse123', aiConsent = true) {
      const res = await client.req('/api/auth/register', { method: 'POST', body: { email, password, aiConsent } });
      assert.equal(res.status, 201, `register ${email}: ${JSON.stringify(res.data)}`);
      return res.data;
    },
    async verify(token) {
      const res = await client.req('/api/auth/verify-email', { method: 'POST', body: { token } });
      assert.equal(res.status, 200);
    },
    async login(email, password = 'CorrectHorse123') {
      const res = await client.req('/api/auth/login', { method: 'POST', body: { email, password } });
      if (res.status === 200) client.csrfToken = res.data.csrfToken;
      return res;
    },
    async signUpAndLogin(email) {
      await client.register(email);
      assert.ok(smtp, 'smtp test server is required to read delivered verification tokens');
      const token = smtp.extractToken(email, 'verify-email');
      assert.ok(token, `expected verification email for ${email}`);
      await client.verify(token);
      const login = await client.login(email);
      assert.equal(login.status, 200, `login ${email}: ${JSON.stringify(login.data)}`);
      return login.data.user;
    },
    async upload(projectId, filename, content) {
      const form = new FormData();
      form.append('file', new Blob([content], { type: 'text/plain' }), filename);
      return client.req(`/api/projects/${projectId}/files`, { method: 'POST', form });
    },
  };
  return client;
}
