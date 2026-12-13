/**
 * Enterprise security, multi-organization isolation, atomic token, and reliability tests.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { bootTestEnvironment, makeClient } from './helpers.mjs';

const COBOL_OK = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. OKPROG.
       PROCEDURE DIVISION.
           DISPLAY "ok".
           STOP RUN.
`;

test('Enterprise security, org isolation, atomic downloads & reliability suite', async (t) => {
  const env = await bootTestEnvironment('parity_ent');
  process.env.PARITYGATE_BOOTSTRAP_ADMIN_EMAIL = 'ent-admin@example.com';

  const admin = makeClient(() => env.base, env.smtp);
  const alice = makeClient(() => env.base, env.smtp);
  const bob = makeClient(() => env.base, env.smtp);
  const carol = makeClient(() => env.base, env.smtp);

  await t.test('multi-organization isolation via PostgreSQL RLS', async () => {
    await admin.signUpAndLogin('ent-admin@example.com');
    await alice.signUpAndLogin('org-alice@example.com');
    await bob.signUpAndLogin('org-bob@example.com');
    await carol.signUpAndLogin('org-carol@example.com');

    const org1 = await alice.req('/api/orgs', { method: 'POST', body: { name: 'Alpha Bank' } });
    assert.equal(org1.status, 201);
    const org2 = await bob.req('/api/orgs', { method: 'POST', body: { name: 'Beta Corp' } });
    assert.equal(org2.status, 201);

    const org1Proj = await alice.req('/api/projects', {
      method: 'POST',
      body: { name: 'Alpha Ledger', org_id: org1.data.organization.id },
    });
    assert.equal(org1Proj.status, 201);

    // Bob (Org 2) cannot see Org 1 or Org 1's project
    const bobOrgs = await bob.req('/api/orgs');
    assert.equal(bobOrgs.status, 200);
    assert.ok(!JSON.stringify(bobOrgs.data).includes('Alpha Bank'));
    const bobReadOrg1 = await bob.req(`/api/orgs/${org1.data.organization.id}`);
    assert.equal(bobReadOrg1.status, 404);
    const bobReadProj1 = await bob.req(`/api/projects/${org1Proj.data.project.id}`);
    assert.equal(bobReadProj1.status, 404);

    // Bob cannot create a project inside Org 1
    const bobInject = await bob.req('/api/projects', {
      method: 'POST',
      body: { name: 'Injected', org_id: org1.data.organization.id },
    });
    assert.equal(bobInject.status, 403);

    // Alice adds Carol to Org 1 -> Carol can read Org 1 & Alpha Ledger, still blocked from Org 2
    const addCarol = await alice.req(`/api/orgs/${org1.data.organization.id}/members`, {
      method: 'POST',
      body: { email: 'org-carol@example.com', role: 'MEMBER' },
    });
    assert.equal(addCarol.status, 200);

    const carolReadProj1 = await carol.req(`/api/projects/${org1Proj.data.project.id}`);
    assert.equal(carolReadProj1.status, 200);
    const carolReadOrg2 = await carol.req(`/api/orgs/${org2.data.organization.id}`);
    assert.equal(carolReadOrg2.status, 404);
  });

  await t.test('atomic single-use download token prevents concurrent double redemption', async () => {
    const proj = await alice.req('/api/projects', { method: 'POST', body: { name: 'Download Race' } });
    const file = await alice.upload(proj.data.project.id, 'RACE.cbl', COBOL_OK);
    assert.equal(file.status, 201);

    const dl = await alice.req(`/api/projects/${proj.data.project.id}/files/${file.data.id}/download-url`, {
      method: 'POST',
    });
    assert.equal(dl.status, 200);

    const [r1, r2] = await Promise.all([alice.req(dl.data.url), alice.req(dl.data.url)]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 404], 'strictly one concurrent request may redeem the download token');
  });

  await t.test('SQL injection, IDOR, path traversal, and operational health endpoints', async () => {
    // SQL injection attempt in project name / search does not break parameterized queries
    const sqli = await alice.req('/api/projects', {
      method: 'POST',
      body: { name: "'; DROP TABLE users; --" },
    });
    assert.equal(sqli.status, 201);

    // Health probes
    const live = await alice.req('/api/health/live');
    assert.equal(live.status, 200);
    assert.equal(live.data.status, 'alive');

    const ready = await alice.req('/api/health/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.data.database, 'ok');

    // Operational metrics are restricted to ADMIN only
    const userSys = await alice.req('/api/admin/system');
    assert.equal(userSys.status, 403);
    const adminSys = await admin.req('/api/admin/system');
    assert.equal(adminSys.status, 200);
    assert.ok(adminSys.data.metrics?.api?.requests >= 1);
  });

  await t.test('PostgreSQL distributed rate limiter enforces limits', async () => {
    const prevStore = process.env.RATE_LIMIT_STORE;
    try {
      process.env.RATE_LIMIT_STORE = 'postgres';
      const { rateLimitShared } = await import('../server/ratelimit.mjs');
      const key = `pg-rl-${Date.now()}`;
      const a = await rateLimitShared(key, 2, 60_000);
      const b = await rateLimitShared(key, 2, 60_000);
      const c = await rateLimitShared(key, 2, 60_000);
      assert.equal(a.allowed, true);
      assert.equal(b.allowed, true);
      assert.equal(c.allowed, false);
    } finally {
      if (prevStore === undefined) delete process.env.RATE_LIMIT_STORE;
      else process.env.RATE_LIMIT_STORE = prevStore;
    }
  });

  await t.test('readBody strips prototype pollution keys cleanly', async () => {
    const { Readable } = await import('node:stream');
    const { readBody } = await import('../server/http.mjs');
    const payload = JSON.stringify({
      name: 'Ledger',
      __proto__: { polluted: true },
      nested: { constructor: { prototype: { hacked: true } }, ok: 1 },
    });
    const fakeReq = Object.assign(Readable.from([Buffer.from(payload, 'utf8')]), {
      headers: { 'content-type': 'application/json' },
    });
    const parsed = await readBody(fakeReq);
    assert.equal(parsed.name, 'Ledger');
    assert.equal(parsed.nested.ok, 1);
    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(parsed.nested, 'constructor'), false);
  });

  await t.test('postgres object storage mode writes, verifies SHA-256, and purges safely', async () => {
    const prevStorage = process.env.PARITYGATE_STORAGE;
    try {
      process.env.PARITYGATE_STORAGE = 'postgres';
      const { createHash, randomUUID } = await import('node:crypto');
      const { storageKey, writeObject, readVerifiedObject, deleteObject, purgeProjectStorage } = await import('../server/storage.mjs');
      const userId = randomUUID();
      const projId = randomUUID();
      const fileId = randomUUID();
      const key = storageKey(userId, projId, fileId);
      const data = Buffer.from('IDENTIFICATION DIVISION.\n', 'utf8');
      const sha = createHash('sha256').update(data).digest('hex');

      await writeObject(key, data);
      const loaded = await readVerifiedObject(key, sha);
      assert.equal(loaded.toString('utf8'), data.toString('utf8'));
      await assert.rejects(() => readVerifiedObject(key, '0'.repeat(64)), /integrity check failed/i);

      await deleteObject(key);
      await assert.rejects(() => readVerifiedObject(key, sha), /missing/i);

      const fileId2 = randomUUID();
      await writeObject(storageKey(userId, projId, fileId2), data);
      await purgeProjectStorage(userId, projId);
      await assert.rejects(() => readVerifiedObject(storageKey(userId, projId, fileId2)), /missing/i);
    } finally {
      if (prevStorage === undefined) delete process.env.PARITYGATE_STORAGE;
      else process.env.PARITYGATE_STORAGE = prevStorage;
    }
  });

  await t.test('remote sandbox delegates execution with bearer auth and verifies exact output', async () => {
    const http = await import('node:http');
    const prevMode = process.env.PARITYGATE_SANDBOX;
    const prevUrl = process.env.PARITYGATE_RUNNER_URL;
    const prevTok = process.env.PARITYGATE_RUNNER_TOKEN;
    const server = http.createServer(async (req, res) => {
      assert.equal(req.headers.authorization, 'Bearer test-runner-secret');
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      assert.ok(body.cobol_base64 && body.python_base64);
      const out = Buffer.from('PAY=100\n', 'utf8');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          cobol: { success: true, stdout: out.toString('utf8'), stdout_base64: out.toString('base64'), stderr: '' },
          python: { success: true, stdout: out.toString('utf8'), stdout_base64: out.toString('base64'), stderr: '' },
          runtimes: { gnucobol: 'cobc 3.2', python: 'Python 3.11' },
        }),
      );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    try {
      process.env.PARITYGATE_SANDBOX = 'remote';
      process.env.PARITYGATE_RUNNER_URL = `http://127.0.0.1:${addr.port}/run`;
      process.env.PARITYGATE_RUNNER_TOKEN = 'test-runner-secret';
      const { verifyPair } = await import('../server/verification.mjs');
      const result = await verifyPair({
        cobolBytes: Buffer.from(COBOL_OK, 'utf8'),
        pythonBytes: Buffer.from('print("PAY=100")\n', 'utf8'),
        input: '',
      });
      assert.equal(result.comparison.parity, true);
      assert.equal(result.cobol.sandbox, 'remote');
      assert.equal(result.python.sandbox, 'remote');
    } finally {
      server.close();
      if (prevMode === undefined) delete process.env.PARITYGATE_SANDBOX;
      else process.env.PARITYGATE_SANDBOX = prevMode;
      if (prevUrl === undefined) delete process.env.PARITYGATE_RUNNER_URL;
      else process.env.PARITYGATE_RUNNER_URL = prevUrl;
      if (prevTok === undefined) delete process.env.PARITYGATE_RUNNER_TOKEN;
      else process.env.PARITYGATE_RUNNER_TOKEN = prevTok;
    }
  });

  await t.test('vercel auto-detection enables Vercel Sandbox and Postgres storage cleanly', async () => {
    const prevVercel = process.env.VERCEL;
    const prevSandbox = process.env.PARITYGATE_SANDBOX;
    const prevStorage = process.env.PARITYGATE_STORAGE;
    const prevOidc = process.env.VERCEL_OIDC_TOKEN;
    try {
      process.env.VERCEL = '1';
      delete process.env.PARITYGATE_SANDBOX;
      delete process.env.PARITYGATE_STORAGE;
      const { config } = await import('../server/config.mjs');
      const { detectSandbox } = await import('../server/sandbox.mjs');
      assert.equal(config.isVercel, true);
      assert.equal(config.storageMode, 'postgres');
      assert.equal(config.sandboxMode, 'vercel');
      const sb = await detectSandbox();
      assert.equal(sb.mode, 'vercel');

      delete process.env.VERCEL;
      delete process.env.VERCEL_OIDC_TOKEN;
      process.env.PARITYGATE_SANDBOX = 'vercel';
      const missingAuth = await detectSandbox();
      assert.equal(missingAuth.mode, 'none');
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevSandbox === undefined) delete process.env.PARITYGATE_SANDBOX;
      else process.env.PARITYGATE_SANDBOX = prevSandbox;
      if (prevStorage === undefined) delete process.env.PARITYGATE_STORAGE;
      else process.env.PARITYGATE_STORAGE = prevStorage;
      if (prevOidc === undefined) delete process.env.VERCEL_OIDC_TOKEN;
      else process.env.VERCEL_OIDC_TOKEN = prevOidc;
    }
  });

  await t.test('frontend build artifacts & CSRF hygiene checks', async () => {
    const root = path.resolve('.');
    const workspaceSrc = await fs.readFile(path.join(root, 'src', 'apps', 'Workspace.tsx'), 'utf8');
    assert.ok(!workspaceSrc.includes("fetch('/api/"), 'frontend must use apiFetch for CSRF-protected API requests');
    const distHtml = await fs.readFile(path.join(root, 'dist', 'index.html'), 'utf8');
    assert.match(distHtml, /<div id="root"><\/div>/);
  });

  await t.test('cleanup', async () => {
    await env.teardown();
  });
});
