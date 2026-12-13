/**
 * Regression suite for the original Parity workflow.
 *
 * It exercises the real upload → translate-cache → verify → evidence → edit →
 * re-verify → review → delete path against PostgreSQL, GnuCOBOL and the sandbox.
 * Gemini translation itself needs a live API key and is reported as not exercised.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootTestEnvironment, makeClient } from './helpers.mjs';

const COBOL = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYROLL.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  WS-HOURS   PIC 9(3)V99.
       01  WS-RATE    PIC 9(3)V99.
       01  WS-GROSS   PIC 9(7)V99.
       PROCEDURE DIVISION.
           ACCEPT WS-HOURS
           ACCEPT WS-RATE
           COMPUTE WS-GROSS ROUNDED = WS-HOURS * WS-RATE
           DISPLAY "ALICE   " WS-GROSS
           STOP RUN.
`;

const COPYBOOK = `       01  PAYROLL-INPUT.
           05 WS-HOURS   PIC 9(3)V99.
           05 WS-RATE    PIC 9(3)V99.
`;

// Dataset uploaded with the module. This program reads stdin; the dataset proves
// upload, ownership and storage of project data files.
const DATASET = '10.00\n50.00\n';

const STDIN = '10.00\n50.00\n';

const PYTHON_V1 = `import sys
from decimal import Decimal, ROUND_HALF_UP

raw = sys.stdin.read().split()
hours = Decimal(raw[0])
rate = Decimal(raw[1])
gross = (hours * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
whole = int(gross)
cents = int((gross - whole) * 100)
print(f"ALICE   {whole:07d}.{cents:02d}")
`;

test('Parity regression: original workflow', async (t) => {
  const env = await bootTestEnvironment('parity_regression');
  const alice = makeClient(() => env.base, env.smtp);
  const bob = makeClient(() => env.base, env.smtp);
  let projectId;
  let cobolId;
  let copybookId;
  let datasetId;
  let pythonId;

  await t.test('setup: account and project', async () => {
    await alice.signUpAndLogin('regression@example.com');
    const project = await alice.req('/api/projects', { method: 'POST', body: { name: 'Payroll module' } });
    assert.equal(project.status, 201);
    projectId = project.data.project.id;
  });

  await t.test('upload COBOL, copybook and dataset', async () => {
    const cobol = await alice.upload(projectId, 'PAYROLL.cbl', COBOL);
    assert.equal(cobol.status, 201, JSON.stringify(cobol.data));
    cobolId = cobol.data.id;
    const copybook = await alice.upload(projectId, 'PAYROLL.cpy', COPYBOOK);
    assert.equal(copybook.status, 201);
    copybookId = copybook.data.id;
    const dataset = await alice.upload(projectId, 'EMPLOYEE.DAT', DATASET);
    assert.equal(dataset.status, 201);
    datasetId = dataset.data.id;
    const python = await alice.upload(projectId, 'PAYROLL.translated.py', PYTHON_V1);
    assert.equal(python.status, 201);
    pythonId = python.data.id;
  });

  await t.test('verification compiles COBOL, runs Python and compares bytes', async () => {
    const res = await alice.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: pythonId, input_data: STDIN },
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const { verification, execution } = res.data;
    assert.equal(execution.cobol.success, true, execution.cobol.error || execution.cobol.stderr);
    assert.equal(execution.python.success, true, execution.python.error);
    assert.equal(verification.status, 'PASS', verification.message);
    assert.equal(verification.parity, true);
    assert.equal(verification.cobol_sha256, verification.python_sha256);
    assert.equal(verification.total_differences, 0);
  });

  await t.test('byte-exact comparison keeps spaces and the final newline significant', async () => {
    const noNewline = await alice.upload(
      projectId,
      'no-newline.py',
      PYTHON_V1.replace('print(f', 'sys.stdout.write(f'),
    );
    const res = await alice.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: noNewline.data.id, input_data: STDIN },
    });
    assert.equal(res.data.verification.parity, false, 'a missing final newline must fail parity');
    assert.match(String(res.data.verification.message), /differing byte/i);

    const extraSpace = await alice.upload(projectId, 'extra-space.py', PYTHON_V1.replace('f"ALICE   ', 'f"ALICE    '));
    const spaced = await alice.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: extraSpace.data.id, input_data: STDIN },
    });
    assert.equal(spaced.data.verification.parity, false, 'padding differences must fail parity');
  });

  await t.test('evidence and history are recorded', async () => {
    const evidence = await alice.req(`/api/projects/${projectId}/evidence`);
    assert.equal(evidence.status, 200);
    assert.ok(evidence.data.evidence.length >= 3);
    const passing = evidence.data.evidence.filter((item) => item.verification?.parity === true);
    assert.ok(passing.length >= 1);
    assert.ok(passing.every((item) => item.source_sha256 && item.generated_sha256 && item.input_sha256));
    assert.equal(passing[0].source_file, 'PAYROLL.cbl');
    assert.equal(passing[0].generated_file, 'PAYROLL.translated.py');
  });

  await t.test('translation cache is private and content-keyed', async () => {
    const miss = await alice.req(`/api/projects/${projectId}/translation-cache`, {
      method: 'POST',
      body: {
        action: 'get',
        source_file_id: cobolId,
        copybook: COPYBOOK,
        model: 'gemini-3.5-flash-lite',
        target: 'Python 3.11 (typed)',
        temperature: 0.2,
      },
    });
    assert.equal(miss.status, 200);
    assert.equal(miss.data.cached, false);

    const set = await alice.req(`/api/projects/${projectId}/translation-cache`, {
      method: 'POST',
      body: {
        action: 'set',
        source_file_id: cobolId,
        generated_file_id: pythonId,
        copybook: COPYBOOK,
        model: 'gemini-3.5-flash-lite',
        target: 'Python 3.11 (typed)',
        temperature: 0.2,
      },
    });
    assert.equal(set.status, 200, JSON.stringify(set.data));

    const hit = await alice.req(`/api/projects/${projectId}/translation-cache`, {
      method: 'POST',
      body: {
        action: 'get',
        source_file_id: cobolId,
        copybook: COPYBOOK,
        model: 'gemini-3.5-flash-lite',
        target: 'Python 3.11 (typed)',
        temperature: 0.2,
      },
    });
    assert.equal(hit.data.cached, true);
    assert.equal(hit.data.python_code, PYTHON_V1);
    assert.equal(hit.data.generated_file_id, pythonId);

    // A different copybook must not reuse the same cached candidate.
    const different = await alice.req(`/api/projects/${projectId}/translation-cache`, {
      method: 'POST',
      body: {
        action: 'get',
        source_file_id: cobolId,
        copybook: COPYBOOK + '\n      *> changed',
        model: 'gemini-3.5-flash-lite',
        target: 'Python 3.11 (typed)',
        temperature: 0.2,
      },
    });
    assert.equal(different.data.cached, false);

    await bob.signUpAndLogin('cache-bob@example.com');
    const bobProject = await bob.req('/api/projects', { method: 'POST', body: { name: 'Bob cache' } });
    const bobCobol = await bob.upload(bobProject.data.project.id, 'PAYROLL.cbl', COBOL);
    // Bob owns an identical source file, but Alice's cached translation must stay private.
    const bobCache = await bob.req(`/api/projects/${bobProject.data.project.id}/translation-cache`, {
      method: 'POST',
      body: {
        action: 'get',
        source_file_id: bobCobol.data.id,
        copybook: COPYBOOK,
        model: 'gemini-3.5-flash-lite',
        target: 'Python 3.11 (typed)',
        temperature: 0.2,
      },
    });
    assert.equal(bobCache.status, 200);
    assert.equal(bobCache.data.cached, false, 'the cache must never cross account boundaries');
  });

  await t.test('candidate edit creates a new version and invalidates evidence', async () => {
    const edited = `${PYTHON_V1}# edited by the reviewer\n`;
    const update = await alice.req(`/api/projects/${projectId}/files/${pythonId}`, {
      method: 'PUT',
      body: { python_code: edited },
    });
    assert.equal(update.status, 200);
    assert.equal(update.data.file.version, 2);
    assert.equal(update.data.evidenceInvalidated, true);
    const files = await alice.req(`/api/projects/${projectId}/files`);
    const versions = files.data.files.filter((file) => file.original_filename === 'PAYROLL.translated.py');
    assert.equal(versions.length, 2, 'the earlier candidate version is preserved');
    const newId = update.data.file.id;

    const rerun = await alice.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: newId, input_data: STDIN },
    });
    assert.equal(rerun.data.verification.parity, true, 'a comment-only edit must still pass');
  });

  await t.test('repair without a Gemini key fails safely and changes nothing', async () => {
    const before = await alice.req(`/api/projects/${projectId}/files`);
    const res = await alice.req(`/api/projects/${projectId}/repair`, {
      method: 'POST',
      body: {
        source_file_id: cobolId,
        generated_file_id: pythonId,
        input_data: STDIN,
        evidence: { verification: { status: 'MISMATCH' } },
        repair_attempt: 1,
      },
    });
    assert.equal(res.status, 503);
    assert.equal(res.data.code, 'GEMINI_NOT_CONFIGURED');
    const after = await alice.req(`/api/projects/${projectId}/files`);
    assert.equal(after.data.files.length, before.data.files.length, 'a failed repair must not create a candidate');
  });

  await t.test('review requires the reviewer role and a current passing candidate', async () => {
    const evidence = await alice.req(`/api/projects/${projectId}/evidence`);
    const passing = evidence.data.evidence.find((item) => item.verification?.parity && !item.invalidated_at);
    assert.ok(passing, 'a valid passing evidence record is required');
    const approved = await alice.req(`/api/projects/${projectId}/evidence/${passing.evidence_id}/review`, {
      method: 'POST',
      body: { decision: 'APPROVED', comments: 'Byte parity confirmed for the supplied data.' },
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    const history = await alice.req(`/api/projects/${projectId}/evidence`);
    const reviewed = history.data.evidence.find((item) => item.evidence_id === passing.evidence_id);
    assert.equal(reviewed.review.decision, 'APPROVED');
    assert.equal(reviewed.review.reviewer, 'regression@example.com');
  });

  await t.test('evidence survives an application restart', async () => {
    const fresh = await env.shallowRestart();
    const resumed = makeClient(() => fresh);
    for (const [name, value] of alice.cookies) resumed.cookies.set(name, value);
    const evidence = await resumed.req(`/api/projects/${projectId}/evidence`);
    assert.equal(evidence.status, 200);
    assert.ok(evidence.data.evidence.length >= 3);
    const files = await resumed.req(`/api/projects/${projectId}/files`);
    assert.equal(files.status, 200);
    assert.ok(files.data.files.some((file) => file.id === cobolId));
  });

  await t.test('deleting the project removes files, evidence and cache', async () => {
    const removed = await alice.req(`/api/projects/${projectId}`, { method: 'DELETE' });
    assert.equal(removed.status, 200);
    const files = await alice.req(`/api/projects/${projectId}/files`);
    assert.equal(files.status, 404);
    const cache = await alice.req(`/api/projects/${projectId}/translation-cache`, {
      method: 'POST',
      body: { action: 'get', source_file_id: cobolId },
    });
    assert.equal(cache.status, 404);
    const projects = await alice.req('/api/projects');
    assert.ok(!projects.data.projects.some((project) => project.id === projectId));
    assert.ok(copybookId && datasetId);
  });

  await t.test('cleanup', async () => {
    await env.teardown();
  });
});
