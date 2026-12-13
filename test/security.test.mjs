/**
 * Parity security and isolation test suite.
 *
 * This suite runs the real HTTP server against a real PostgreSQL database created
 * for the run, with the non-superuser application role so row-level security is
 * actually enforced. Nothing is mocked: files are written to disk, COBOL is
 * compiled with GnuCOBOL and Python runs inside the sandbox.
 *
 * Requirements: PostgreSQL reachable at TEST_ADMIN_URL, GnuCOBOL (cobc), python3.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { startSmtpTestServer } from './smtp-test-server.mjs';

const ADMIN_BASE = process.env.TEST_ADMIN_URL || `postgres://${process.env.USER}@127.0.0.1:5432/postgres`;
const APP_ROLE = 'parity_app';
const APP_PASSWORD = process.env.TEST_APP_DB_PASSWORD || 'parity_local_dev_pw';
const DB_NAME = `parity_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

const COBOL_HELLO = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. HELLO.
       PROCEDURE DIVISION.
           DISPLAY "ok".
           STOP RUN.
`;

const PY_HELLO = `print("ok")\n`;

function makeClient(getBaseFn) {
  const getBase = typeof getBaseFn === 'function' ? getBaseFn : () => getBaseFn;
  const cookies = new Map();
  let csrf = '';
  const api = {
    set csrfToken(value) {
      csrf = value;
    },
    get csrfToken() {
      return csrf;
    },
    cookies,
    async req(pathname, { method = 'GET', body, headers = {}, form } = {}) {
      const requestHeaders = { ...headers };
      if (cookies.size) requestHeaders.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
      if (csrf) requestHeaders['x-csrf-token'] = csrf;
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
        if (value === '' || /Max-Age=0/.test(raw)) cookies.delete(name);
        else cookies.set(name, value);
      }
      const text = await response.text();
      let data = text;
      try {
        data = JSON.parse(text);
      } catch {
        /* non-JSON response */
      }
      return { status: response.status, data, headers: response.headers, text };
    },
    async register(email, password = 'CorrectHorse123', aiConsent = true) {
      const res = await this.req('/api/auth/register', { method: 'POST', body: { email, password, aiConsent } });
      assert.equal(res.status, 201, `register ${email}: ${JSON.stringify(res.data)}`);
      return res.data;
    },
    async verify(token) {
      const res = await this.req('/api/auth/verify-email', { method: 'POST', body: { token } });
      assert.equal(res.status, 200);
      return res.data;
    },
    async login(email, password = 'CorrectHorse123') {
      const res = await this.req('/api/auth/login', { method: 'POST', body: { email, password } });
      if (res.status === 200) this.csrfToken = res.data.csrfToken;
      return res;
    },
    async signUpAndLogin(email) {
      await this.register(email);
      const token = smtp.extractToken(email, 'verify-email');
      assert.ok(token, `expected verification email for ${email}`);
      await this.verify(token);
      const login = await this.login(email);
      assert.equal(login.status, 200, `login ${email}: ${JSON.stringify(login.data)}`);
      return login.data.user;
    },
    async upload(projectId, filename, content) {
      const form = new FormData();
      form.append('file', new Blob([content], { type: 'text/plain' }), filename);
      return this.req(`/api/projects/${projectId}/files`, { method: 'POST', form });
    },
  };
  return api;
}

let server;
let base;
let dataDir;
let adminClient;
let smtp;
const modules = {};

async function exec(adminQuery) {
  const client = new Client({ connectionString: ADMIN_BASE });
  await client.connect();
  try {
    return await client.query(adminQuery);
  } finally {
    await client.end();
  }
}

test('Parity security suite', async (t) => {
  await t.test('setup: isolated PostgreSQL database and API server', async () => {
    smtp = await startSmtpTestServer();
    await exec(`create database "${DB_NAME}"`);
    process.env.DATABASE_URL = `postgres://${APP_ROLE}:${APP_PASSWORD}@127.0.0.1:5432/${DB_NAME}`;
    process.env.MIGRATION_DATABASE_URL = ADMIN_BASE.replace(/\/postgres$/, `/${DB_NAME}`);
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'parity-test-'));
    process.env.PARITYGATE_DATA_DIR = dataDir;
    process.env.NODE_ENV = 'development';
    process.env.PARITYGATE_REQUIRE_EMAIL_VERIFICATION = '1';
    process.env.PARITYGATE_BOOTSTRAP_ADMIN_EMAIL = 'admin@example.com';
    process.env.COOKIE_SECURE = '0';
    process.env.SMTP_HOST = smtp.host;
    process.env.SMTP_PORT = String(smtp.port);
    process.env.SMTP_SECURE = '0';
    process.env.GMAIL_SENDER_EMAIL = 'parity-test@example.com';

    const db = await import('../server/db.mjs');
    modules.db = db;
    await db.initDb();
    await db.provisionAppRole({ adminUrl: process.env.MIGRATION_DATABASE_URL, role: APP_ROLE, password: APP_PASSWORD });
    await db.closeDb();

    const { createServer } = await import('../server/index.mjs');
    server = await createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    adminClient = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
    await adminClient.connect();
  });

  const admin = makeClient(() => base);
  const alice = makeClient(() => base);
  const bob = makeClient(() => base);
  let aliceProject;
  let aliceEvidence;
  let alicePythonId;
  let aliceCobolId;

  await t.test('A. authentication: unauthenticated access is rejected', async () => {
    for (const route of ['/api/projects', '/api/projects/files', '/api/projects/evidence', '/api/gemini/status', '/api/admin/users']) {
      const res = await alice.req(route);
      assert.equal(res.status, 401, `${route} should require authentication, got ${res.status}`);
    }
    const write = await alice.req('/api/projects', { method: 'POST', body: { name: 'x' } });
    assert.equal(write.status, 401);
  });

  await t.test('A. authentication: registration, verification, login, session cookie', async () => {
    const registration = await alice.register('alice@example.com');
    assert.equal(registration.user.email, 'alice@example.com');
    assert.equal(registration.user.role, 'USER', 'a client cannot choose its own role');
    assert.equal(registration.verificationToken, undefined, 'verification token must never be exposed in API response');
    const premature = await alice.login('alice@example.com');
    assert.equal(premature.status, 403, 'unverified email must be blocked');
    const token = smtp.extractToken('alice@example.com', 'verify-email');
    assert.ok(token, 'verification email must be delivered via SMTP');
    await alice.verify(token);
    const login = await alice.login('alice@example.com');
    assert.equal(login.status, 200);
    const setCookie = login.headers.getSetCookie().join(';');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    const session = await alice.req('/api/auth/session');
    assert.equal(session.status, 200);
    assert.equal(session.data.user.email, 'alice@example.com');
  });

  await t.test('A. authentication: invalid credentials and brute-force lockout', async () => {
    const wrong = await alice.login('alice@example.com', 'WrongPassword123');
    assert.equal(wrong.status, 401);
    const carol = makeClient(() => base);
    await carol.signUpAndLogin('carol@example.com');
    let locked = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const res = await carol.login('carol@example.com', 'WrongPassword123');
      if (res.status === 429) locked = true;
    }
    assert.ok(locked, 'repeated failed logins must lock the account');
    const stillLocked = await carol.login('carol@example.com');
    assert.equal(stillLocked.status, 429, 'a correct password must not bypass the lockout');
  });

  await t.test('A. authentication: CSRF token is required for state changes', async () => {
    const saved = alice.csrfToken;
    alice.csrfToken = '';
    const noCsrf = await alice.req('/api/projects', { method: 'POST', body: { name: 'No CSRF' } });
    assert.equal(noCsrf.status, 403);
    alice.csrfToken = saved;
    const withCsrf = await alice.req('/api/projects', { method: 'POST', body: { name: 'Alice secret project' } });
    assert.equal(withCsrf.status, 201);
    aliceProject = withCsrf.data.project.id;
  });

  await t.test('B. files: upload, path traversal, unsupported and oversized files', async () => {
    const traversal = await alice.upload(aliceProject, '../../evil.cob', COBOL_HELLO);
    assert.equal(traversal.status, 201);
    assert.equal(traversal.data.original_filename, 'evil.cob', 'a traversal name must be reduced to a basename');
    assert.ok(!String(traversal.data.saved_filename).includes('/'), 'storage identifiers must not be client paths');

    const unsupported = await alice.upload(aliceProject, 'payload.exe', 'MZ binary');
    assert.equal(unsupported.status, 400);

    const binary = await alice.upload(aliceProject, 'binary.cob', Buffer.from([0x00, 0x01, 0x02, 0x03]));
    assert.equal(binary.status, 400, 'binary content must be rejected');

    const big = await alice.upload(aliceProject, 'big.cob', 'A'.repeat(1_200_000));
    assert.equal(big.status, 413);

    const cobol = await alice.upload(aliceProject, 'HELLO.cbl', COBOL_HELLO);
    assert.equal(cobol.status, 200, 'identical content inside one project is reused, not duplicated');
    assert.equal(cobol.data.reused, true);
    aliceCobolId = cobol.data.id;
    const python = await alice.upload(aliceProject, 'hello.py', PY_HELLO);
    assert.equal(python.status, 201);
    alicePythonId = python.data.id;
  });

  await t.test('B. files: listing returns only the caller own project files', async () => {
    const files = await alice.req(`/api/projects/${aliceProject}/files`);
    assert.equal(files.status, 200);
    assert.ok(files.data.files.length >= 2, `expected at least 2 files, got ${files.data.files.length}`);
    assert.ok(files.data.files.every((file) => file.private === true));
    assert.ok(!JSON.stringify(files.data).includes(dataDir), 'internal storage paths must never be exposed');
  });

  await t.test('C. verification: exact byte parity produces evidence', async () => {
    const res = await alice.req(`/api/projects/${aliceProject}/verify`, {
      method: 'POST',
      body: { source_file_id: aliceCobolId, generated_file_id: alicePythonId, input_data: '' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.verification.status, 'PASS', 'identical stdout must be a PASS');
    assert.equal(res.data.verification.parity, true);
    assert.equal(res.data.execution.python.sandbox !== 'none', true, 'execution must run in a sandbox');
    aliceEvidence = res.data.evidence.evidence_id;
  });

  await t.test('C. verification: a differing byte fails parity', async () => {
    const wrong = await alice.upload(aliceProject, 'wrong.py', 'print("OK")\n');
    const res = await alice.req(`/api/projects/${aliceProject}/verify`, {
      method: 'POST',
      body: { source_file_id: aliceCobolId, generated_file_id: wrong.data.id, input_data: '' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.verification.parity, false);
    assert.equal(res.data.verification.status, 'MISMATCH');
    assert.ok(res.data.verification.total_differences > 0);
  });

  await t.test('D. multi-user isolation: Bob cannot reach Alice data', async () => {
    await bob.signUpAndLogin('bob@example.com');
    const own = await bob.req('/api/projects');
    assert.equal(own.status, 200);
    assert.ok(!JSON.stringify(own.data).includes('Alice secret project'), 'project list must not leak other users');

    const cases = [
      ['GET', `/api/projects/${aliceProject}`, 404],
      ['GET', `/api/projects/${aliceProject}/files`, 404],
      ['GET', `/api/projects/${aliceProject}/evidence`, 404],
      ['GET', `/api/projects/${aliceProject}/usage`, 404],
      ['GET', `/api/projects/${aliceProject}/access`, 404],
      ['DELETE', `/api/projects/${aliceProject}`, 404],
      ['POST', `/api/projects/${aliceProject}/verify`, 404],
      ['POST', `/api/projects/${aliceProject}/repair`, 404],
    ];
    for (const [method, route, expected] of cases) {
      const res = await bob.req(route, { method, body: method === 'GET' || method === 'DELETE' ? undefined : { source_file_id: aliceCobolId, generated_file_id: alicePythonId } });
      assert.equal(res.status, expected, `${method} ${route} -> ${res.status}`);
    }

    const overwrite = await bob.req(`/api/projects/${aliceProject}/files/${alicePythonId}`, {
      method: 'PUT',
      body: { python_code: 'print("owned")' },
    });
    assert.ok([400, 403, 404].includes(overwrite.status), `overwrite attempt returned ${overwrite.status}`);

    const evidenceLeak = await bob.req(`/api/projects/${aliceProject}/evidence/${aliceEvidence}/review`, {
      method: 'POST',
      body: { decision: 'APPROVED' },
    });
    assert.ok([403, 404].includes(evidenceLeak.status), `approval attempt returned ${evidenceLeak.status}`);

    const download = await bob.req(`/api/projects/${aliceProject}/files/${aliceCobolId}/download-url`, { method: 'POST' });
    assert.equal(download.status, 404);

    const cache = await bob.req(`/api/projects/${aliceProject}/translation-cache`, {
      method: 'POST',
      body: { action: 'get', source_file_id: aliceCobolId },
    });
    assert.equal(cache.status, 404);

    const deleteFile = await bob.req(`/api/projects/${aliceProject}/files/${aliceCobolId}`, { method: 'DELETE' });
    assert.equal(deleteFile.status, 404);
  });

  await t.test('D. multi-user isolation: legacy workspace routes stay scoped', async () => {
    const bobFiles = await bob.req('/api/projects/files');
    assert.equal(bobFiles.status, 200);
    const names = (bobFiles.data.files || []).map((file) => file.original_filename);
    assert.ok(!names.includes('HELLO.cbl'), 'Bob must not see Alice files through the default project route');

    const bobEvidence = await bob.req('/api/projects/evidence');
    assert.equal(bobEvidence.status, 200);
    assert.equal(bobEvidence.data.total, 0, 'Bob must not see Alice evidence');

    const res = await bob.req('/api/projects/review', { method: 'POST', body: { evidence_id: aliceEvidence, decision: 'APPROVED' } });
    assert.ok([403, 404].includes(res.status), `Bob review attempt returned ${res.status}`);
  });

  await t.test('E. download: signed link is session-bound and single use', async () => {
    const url = await alice.req(`/api/projects/${aliceProject}/files/${aliceCobolId}/download-url`, { method: 'POST' });
    assert.equal(url.status, 200);
    assert.match(url.data.url, /^\/api\/download\/[0-9a-f-]{36}$/i);
    assert.ok(!url.data.url.includes(dataDir));

    const stolen = await bob.req(url.data.url);
    assert.ok([400, 404].includes(stolen.status), 'the token is bound to another user');

    const fetched = await alice.req(url.data.url);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.text, COBOL_HELLO);

    const reused = await alice.req(url.data.url);
    assert.equal(reused.status, 404, 'a download token must be single use');
  });

  await t.test('F. evidence: only an authorized reviewer can approve', async () => {
    const ownerApprove = await alice.req(`/api/projects/${aliceProject}/evidence/${aliceEvidence}/review`, {
      method: 'POST',
      body: { decision: 'APPROVED' },
    });
    assert.equal(ownerApprove.status, 200, 'the owner is an authorized reviewer of their own project');

    await admin.signUpAndLogin('admin@example.com');
    const adminSession = await admin.req('/api/auth/session');
    assert.equal(adminSession.data.user.role, 'ADMIN', 'the bootstrap account receives the admin role from server configuration');

    const reviewer = makeClient(() => base);
    const reviewerUser = await reviewer.signUpAndLogin('reviewer@example.com');
    const promote = await admin.req(`/api/admin/users/${reviewerUser.id}`, { method: 'PATCH', body: { role: 'REVIEWER' } });
    assert.equal(promote.status, 200);
    await reviewer.req('/api/auth/logout', { method: 'POST' });
    await reviewer.login('reviewer@example.com');

    const noGrant = await reviewer.req(`/api/projects/${aliceProject}/evidence/${aliceEvidence}/review`, {
      method: 'POST',
      body: { decision: 'REJECTED' },
    });
    assert.equal(noGrant.status, 404, 'reviewer must be granted access to the project first');

    const grant = await alice.req(`/api/projects/${aliceProject}/access`, {
      method: 'POST',
      body: { email: 'reviewer@example.com', role: 'REVIEWER' },
    });
    assert.equal(grant.status, 200, JSON.stringify(grant.data));

    const granted = await reviewer.req(`/api/projects/${aliceProject}/evidence/${aliceEvidence}/review`, {
      method: 'POST',
      body: { decision: 'APPROVED', comments: 'Verified.' },
    });
    assert.equal(granted.status, 200, JSON.stringify(granted.data));
    assert.equal(granted.data.review.reviewer, 'reviewer@example.com', 'reviewer identity comes from the session');

    const viewer = await bob.req(`/api/projects/${aliceProject}/evidence/${aliceEvidence}/review`, {
      method: 'POST',
      body: { decision: 'APPROVED' },
    });
    assert.ok([403, 404].includes(viewer.status));
  });

  await t.test('F. evidence: editing a candidate invalidates older evidence', async () => {
    const updated = await alice.req(`/api/projects/${aliceProject}/files/${alicePythonId}`, {
      method: 'PUT',
      body: { python_code: 'print("ok")\n# edited\n' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.evidenceInvalidated, true);

    const stale = await alice.req(`/api/projects/${aliceProject}/evidence/${aliceEvidence}/review`, {
      method: 'POST',
      body: { decision: 'APPROVED' },
    });
    assert.equal(stale.status, 409, 'evidence for an older candidate version cannot be approved');
  });

  await t.test('G. execution sandbox: secrets, filesystem, network, timeout, output cap', async () => {
    const sandboxProject = await bob.req('/api/projects', { method: 'POST', body: { name: 'Sandbox probes' } });
    const projectId = sandboxProject.data.project.id;
    const cobol = await bob.upload(projectId, 'PROBE.cbl', COBOL_HELLO);

    const probe = `import os, socket
print("GEMINI_API_KEY=" + str("GEMINI_API_KEY" in os.environ))
print("DATABASE_URL=" + str("DATABASE_URL" in os.environ))
try:
    os.listdir(${JSON.stringify(dataDir)} + '/storage')
    print("DATA_DIR=readable")
except Exception:
    print("DATA_DIR=blocked")
try:
    socket.create_connection(("1.1.1.1", 53), timeout=2)
    print("NETWORK=open")
except Exception:
    print("NETWORK=blocked")
`;
    const probeFile = await bob.upload(projectId, 'probe.py', probe);
    const probeRun = await bob.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobol.data.id, generated_file_id: probeFile.data.id },
    });
    assert.equal(probeRun.status, 200, JSON.stringify(probeRun.data));
    const out = probeRun.data.execution.python.stdout;
    assert.match(out, /GEMINI_API_KEY=False/, 'the AI key must not reach executed code');
    assert.match(out, /DATABASE_URL=False/, 'database credentials must not reach executed code');
    assert.match(out, /DATA_DIR=blocked/, 'executed code must not read application storage');
    assert.match(out, /NETWORK=blocked/, 'executed code must not reach the network');

    const loop = await bob.upload(projectId, 'loop.py', 'while True:\n    pass\n');
    const loopRun = await bob.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobol.data.id, generated_file_id: loop.data.id },
    });
    assert.equal(loopRun.status, 200);
    assert.equal(loopRun.data.execution.python.success, false);
    assert.match(String(loopRun.data.execution.python.error), /time limit/i);

    const flood = await bob.upload(projectId, 'flood.py', 'print("A" * 3000000)\n');
    const floodRun = await bob.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobol.data.id, generated_file_id: flood.data.id },
    });
    assert.equal(floodRun.status, 200);
    assert.equal(floodRun.data.execution.python.success, false, 'excessive output must stop the process');
  });

  await t.test('H. rate limiting blocks abusive verification requests', async () => {
    // A dedicated account, so the quota exhaustion cannot mask later functional tests.
    const limitedClient = makeClient(() => base);
    await limitedClient.signUpAndLogin('ratelimit@example.com');
    const project = await limitedClient.req('/api/projects', { method: 'POST', body: { name: 'Rate limit probes' } });
    const projectId = project.data.project.id;
    const cobol = await limitedClient.upload(projectId, 'RL.cbl', COBOL_HELLO);
    let limited = false;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const res = await limitedClient.req(`/api/projects/${projectId}/verify`, {
        method: 'POST',
        body: { source_file_id: cobol.data.id, generated_file_id: alicePythonId },
      });
      if (res.status === 429) {
        limited = true;
        break;
      }
    }
    assert.ok(limited, 'verification must be rate limited');
  });

  await t.test('I. concurrency: parallel uploads all persist', async () => {
    const project = await alice.req('/api/projects', { method: 'POST', body: { name: 'Concurrent uploads' } });
    const projectId = project.data.project.id;
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => alice.upload(projectId, `file-${index}.cbl`, `${COBOL_HELLO}      *> ${index}\n`)),
    );
    assert.ok(results.every((res) => res.status === 201), 'every upload must be accepted');
    const files = await alice.req(`/api/projects/${projectId}/files`);
    assert.equal(files.data.files.length, 8, 'no manifest entry may be lost');
  });

  await t.test('J. deletion removes the file, its evidence and its stored object', async () => {
    const project = await alice.req('/api/projects', { method: 'POST', body: { name: 'Deletion test' } });
    const projectId = project.data.project.id;
    const cobol = await alice.upload(projectId, 'DEL.cbl', COBOL_HELLO);
    const python = await alice.upload(projectId, 'del.py', PY_HELLO);
    const run = await alice.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobol.data.id, generated_file_id: python.data.id },
    });
    assert.equal(run.data.verification.parity, true);

    const removed = await alice.req(`/api/projects/${projectId}/files/${python.data.id}`, { method: 'DELETE' });
    assert.equal(removed.status, 200);
    const files = await alice.req(`/api/projects/${projectId}/files`);
    assert.ok(!files.data.files.some((file) => file.id === python.data.id));
    const evidence = await alice.req(`/api/projects/${projectId}/evidence`);
    assert.ok(evidence.data.evidence.every((item) => item.invalidated_at !== null), 'evidence for a deleted candidate is invalidated');

    const projectDelete = await alice.req(`/api/projects/${projectId}`, { method: 'DELETE' });
    assert.equal(projectDelete.status, 200);
    const gone = await alice.req(`/api/projects/${projectId}`);
    assert.equal(gone.status, 404);

    const storageDir = path.join(dataDir, 'storage', 'u');
    const leftovers = await fs.readdir(storageDir).catch(() => []);
    let projectDirStillExists = false;
    for (const user of leftovers) {
      const candidate = path.join(storageDir, user, 'p', projectId);
      if (await fs.stat(candidate).then(() => true).catch(() => false)) projectDirStillExists = true;
    }
    assert.equal(projectDirStillExists, false, 'project storage must be removed with the project');
  });

  await t.test('K. account: Alice can still read her own data', async () => {
    const project = await alice.req(`/api/projects/${aliceProject}`);
    assert.equal(project.status, 200);
    assert.equal(project.data.project.id, aliceProject);
    const evidence = await alice.req(`/api/projects/${aliceProject}/evidence`);
    assert.equal(evidence.status, 200);
    assert.ok(evidence.data.evidence.length >= 1);
    const account = await alice.req('/api/auth/account');
    assert.equal(account.status, 200);
    assert.ok(account.data.storage.usedBytes > 0);
  });

  await t.test('L. sessions: logout revokes, restart preserves valid records', async () => {
    const doomed = makeClient(() => base);
    await doomed.signUpAndLogin('logout@example.com');
    const before = await doomed.req('/api/auth/session');
    assert.equal(before.status, 200);
    const logout = await doomed.req('/api/auth/logout', { method: 'POST' });
    assert.equal(logout.status, 200);
    const after = await doomed.req('/api/auth/session');
    assert.equal(after.status, 401, 'a revoked session must not be reusable');

    await new Promise((resolve) => server.close(resolve));
    const { createServer } = await import('../server/index.mjs');
    server = await createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    // A fresh client with the same cookie jar values must be able to resume.
    const resumed = makeClient(() => base);
    for (const [name, value] of alice.cookies) resumed.cookies.set(name, value);
    const session = await resumed.req('/api/auth/session');
    assert.equal(session.status, 200, 'sessions and accounts must survive a restart');
    assert.equal(session.data.user.email, 'alice@example.com');
  });

  await t.test('M. audit trail records the security-relevant events', async () => {
    const rows = await queryAudit();
    const actions = new Set(rows.map((row) => row.action));
    for (const action of ['AUTH_LOGIN', 'AUTH_LOGOUT', 'FILE_UPLOADED', 'VERIFICATION_RUN', 'EVIDENCE_APPROVED', 'PROJECT_DELETED']) {
      assert.ok(actions.has(action), `audit is missing ${action}: ${[...actions].join(',')}`);
    }
    assert.ok(rows.some((row) => row.outcome === 'FAILURE'), 'failed logins must be recorded as failures');
    const serialized = JSON.stringify(rows);
    assert.ok(!serialized.includes('CorrectHorse123'), 'audit records must not contain passwords');
    const update = await adminClient.query('update audit_events set outcome = $1 where id = (select id from audit_events limit 1)', ['TAMPERED']).catch((error) => error);
    assert.ok(update instanceof Error, 'audit rows must be immutable');
  });

  async function queryAudit() {
    const res = await adminClient.query('select action, outcome, actor_id, project_id, created_at from audit_events order by created_at asc');
    return res.rows;
  }

  await t.test('cleanup: drop the test database and data directory', async () => {
    await adminClient.end().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    await smtp.close();
    const db = await import('../server/db.mjs');
    await db.closeDb();
    const { resetMailerCache } = await import('../server/mailer.mjs');
    resetMailerCache();
    await exec(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${DB_NAME}'`);
    await exec(`drop database if exists "${DB_NAME}"`);
    await fs.rm(dataDir, { recursive: true, force: true });
  });
});
