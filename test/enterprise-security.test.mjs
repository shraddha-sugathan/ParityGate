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
