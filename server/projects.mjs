import { createHash, randomUUID } from 'node:crypto';
import { config } from './config.mjs';
import { one, query, withUser } from './db.mjs';
import {
  HttpError,
  clientIp,
  readBody,
  readMultipartFile,
  send,
} from './http.mjs';
import { audit } from './audit.mjs';
import { loadFile, projectPermissions, requireProject } from './access.mjs';
import { enforceRateLimit, acquireExecutionSlot, releaseExecutionSlot } from './ratelimit.mjs';
import {
  createDownloadToken,
  consumeDownloadToken,
  deleteObject,
  enforceQuota,
  purgeProjectStorage,
  readObject,
  readVerifiedObject,
  storageKey,
  writeObject,
} from './storage.mjs';
import {
  assertTextContent,
  compareOutputs,
  extensionOf,
  kindForExtension,
  sanitizeFilename,
  verifyPair,
} from './verification.mjs';
import { inspectCobolProgram } from './cobol-numeric.mjs';
import { assertAiConsent, callGemini, REPAIR_INSTRUCTION, buildRepairPrompt, DEFAULT_MODEL } from './gemini.mjs';
import { sandboxStatus } from './sandbox.mjs';
import { assertId } from './storage.mjs';
import { recordExecutionMetric } from './metrics.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
export const TRANSLATION_PROMPT_VERSION = 'pic-semantics-v2-runtime-accept';
const UUID = /^[0-9a-f-]{36}$/i;

const sendFile = (res, file, bytes) => {
  if (res.writableEnded) return;
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': String(bytes.length),
    'content-disposition': `attachment; filename="${String(file.original_filename).replace(/["\\\r\n]/g, '_')}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(bytes);
};

const serializeFile = (row, content) => ({
  id: row.id,
  project_id: row.project_id,
  kind: row.kind,
  original_filename: row.original_filename,
  saved_filename: row.id,
  size: Number(row.size),
  sha256: row.sha256,
  version: row.version,
  parent_file_id: row.parent_file_id,
  created_at: row.created_at,
  private: true,
  ...(content !== undefined ? { content } : {}),
});

async function ensureDefaultProject(client, user, req) {
  const existing = await client.query(
    'select * from projects where owner_id = $1 and deleted_at is null order by created_at asc limit 1',
    [user.id],
  );
  if (existing.rows[0]) return existing.rows[0];
  const id = randomUUID();
  const created = await client.query(
    'insert into projects (id, owner_id, name, description) values ($1,$2,$3,$4) returning *',
    [id, user.id, 'My workspace', 'Default private workspace'],
  );
  await audit({ actorId: user.id, actorRole: user.role, action: 'PROJECT_CREATED', projectId: id, resourceType: 'project', resourceId: id, ip: clientIp(req) }, client);
  return created.rows[0];
}

/** Resolve a file by id or by its (project-scoped) original filename. */
async function resolveFile(client, projectId, ref, kinds) {
  if (typeof ref !== 'string' || !ref) throw new HttpError(400, 'A file reference is required.', 'BAD_FILE_REF');
  let row;
  if (UUID.test(ref)) {
    row = await loadFile(client, projectId, ref);
  } else if (!String(ref).includes('/') && !String(ref).includes('\\') && !String(ref).includes('..')) {
    const result = await client.query(
      `select * from files where project_id = $1 and original_filename = $2 and deleted_at is null
        order by created_at desc, version desc limit 1`,
      [projectId, ref],
    );
    row = result.rows[0];
  }
  if (!row) throw new HttpError(404, 'File not found in this project.', 'NOT_FOUND');
  if (kinds && !kinds.includes(row.kind)) {
    throw new HttpError(400, `Expected a ${kinds.join(' or ')} file.`, 'BAD_FILE_KIND');
  }
  return row;
}

async function readBytesFor(projectId, file) {
  try {
    return await readVerifiedObject(file.storage_key, file.sha256);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(500, 'The stored file could not be read.', 'STORAGE_MISSING');
  }
}

/* -------------------------------- uploads -------------------------------- */

async function storeUpload(client, session, projectId, { filename, bytes }, req) {
  const safe = sanitizeFilename(filename);
  const extension = extensionOf(safe);
  const kind = kindForExtension(extension);
  if (!kind) throw new HttpError(400, `Unsupported file type: ${extension || '(none)'}. Allowed: .cob, .cbl, .py, .cpy, .dat, .txt.`, 'BAD_TYPE');
  if (!bytes.length) throw new HttpError(400, 'The file is empty.', 'EMPTY_FILE');
  if (bytes.length > config.maxUploadBytes) {
    throw new HttpError(413, `File exceeds the ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB limit.`, 'FILE_TOO_LARGE');
  }
  assertTextContent(bytes, kind);

  const { project } = await requireProject(client, projectId, session.user, 'write');
  if (!project) throw new HttpError(404, 'Project not found.', 'NOT_FOUND');

  const count = await client.query(
    'select count(*)::int as total from files where project_id = $1 and deleted_at is null',
    [projectId],
  );
  if (count.rows[0].total >= config.maxFilesPerProject) {
    throw new HttpError(413, 'This project has reached its file limit. Delete unused files first.', 'FILE_LIMIT');
  }
  await enforceQuota(client, session.user.id, bytes.length);

  const digest = sha(bytes);
  const existing = await client.query(
    `select * from files where project_id = $1 and owner_id = $2 and sha256 = $3 and kind = $4 and deleted_at is null limit 1`,
    [projectId, session.user.id, digest, kind],
  );
  if (existing.rows[0]) {
    return { reused: true, file: existing.rows[0] };
  }

  const id = randomUUID();
  const key = storageKey(session.user.id, projectId, id);
  const inserted = await client.query(
    `insert into files (id, project_id, owner_id, kind, original_filename, storage_key, size, sha256, version)
     values ($1,$2,$3,$4,$5,$6,$7,$8,1)
     on conflict do nothing
     returning *`,
    [id, projectId, session.user.id, kind, safe, key, bytes.length, digest],
  );
  if (!inserted.rows[0]) {
    const again = await client.query(
      `select * from files where project_id = $1 and owner_id = $2 and sha256 = $3 and kind = $4 and deleted_at is null limit 1`,
      [projectId, session.user.id, digest, kind],
    );
    if (!again.rows[0]) throw new HttpError(409, 'The file could not be registered. Try again.', 'CONFLICT');
    return { reused: true, file: again.rows[0] };
  }
  try {
    await writeObject(key, bytes);
  } catch (error) {
    await deleteObject(key).catch(() => {});
    throw error;
  }
  await audit(
    {
      actorId: session.user.id,
      actorRole: session.user.role,
      projectId,
      action: 'FILE_UPLOADED',
      resourceType: 'file',
      resourceId: id,
      ip: clientIp(req),
      metadata: { kind, size: bytes.length, sha256: digest, filename: safe },
    },
    client,
  );
  return { reused: false, file: inserted.rows[0] };
}

/* ------------------------------- verification ---------------------------- */

async function prepareRun(session, projectId, { source, generated, input }, need = 'read') {
  if (typeof input !== 'string') throw new HttpError(400, 'input_data must be a string.', 'BAD_INPUT');
  if (input.length > 200_000) throw new HttpError(413, 'Input data is too large (200 KB maximum).', 'INPUT_TOO_LARGE');
  return withUser(session.user, async (client) => {
    const { project, permissions } = await requireProject(client, projectId, session.user, need);
    const sourceFile = await resolveFile(client, project.id, source, ['COBOL']);
    const generatedFile = await resolveFile(client, project.id, generated, ['PYTHON']);
    const [cobolBytes, pythonBytes] = await Promise.all([
      readBytesFor(project.id, sourceFile),
      readBytesFor(project.id, generatedFile),
    ]);
    const auxRows = await client.query(
      "select kind, original_filename, storage_key, sha256 from files where project_id = $1 and kind in ('DATA','COPYBOOK') and deleted_at is null order by created_at asc",
      [project.id],
    );
    const datasets = [];
    const copybooks = [];
    for (const row of auxRows.rows) {
      try {
        const bytes = await readVerifiedObject(row.storage_key, row.sha256);
        if (row.kind === 'COPYBOOK') copybooks.push({ filename: row.original_filename, bytes });
        else datasets.push({ filename: row.original_filename, bytes });
      } catch {
        /* unreadable auxiliary file is skipped and the run still reports its real output */
      }
    }
    return { project, permissions, sourceFile, generatedFile, cobolBytes, pythonBytes, datasets, copybooks };
  });
}

async function persistVerification(session, projectId, { project, sourceFile, generatedFile, input, result, runId, parentEvidenceId, attempt }, req) {
  return withUser(session.user, async (client) => {
    await requireProject(client, projectId, session.user, 'read');
    const now = new Date().toISOString();
    const run = runId && UUID.test(runId) ? runId : randomUUID();
    const evidenceId = randomUUID();
    const inputDigest = sha(Buffer.from(input, 'utf8'));

    await client.query(
      `insert into verification_runs
        (id, owner_id, project_id, source_file_id, generated_file_id, source_sha256, generated_sha256,
         input_data, input_sha256, status, parity, requested_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [run, project.owner_id, projectId, sourceFile.id, generatedFile.id, sourceFile.sha256, generatedFile.sha256,
        input, inputDigest, result.comparison.status, Boolean(result.comparison.parity), session.user.id],
    );

    const payload = {
      evidence_id: evidenceId,
      run_id: run,
      parent_evidence_id: parentEvidenceId && UUID.test(parentEvidenceId) ? parentEvidenceId : null,
      repair_attempt: Number.isInteger(attempt) ? attempt : 0,
      timestamp: now,
      project_id: projectId,
      source_file: sourceFile.original_filename,
      source_file_id: sourceFile.id,
      source_sha256: sourceFile.sha256,
      generated_file: generatedFile.original_filename,
      generated_file_id: generatedFile.id,
      generated_sha256: generatedFile.sha256,
      candidate_version: generatedFile.version,
      input_data: input,
      verification: result.comparison,
      execution: {
        cobol: { success: result.cobol.success, return_code: result.cobol.return_code, stdout: result.cobol.stdout, stderr: result.cobol.stderr, execution_time: result.cobol.execution_time, sandbox: result.cobol.sandbox },
        python: { success: result.python.success, return_code: result.python.return_code, stdout: result.python.stdout, stderr: result.python.stderr, execution_time: result.python.execution_time, sandbox: result.python.sandbox },
        runtimes: result.runtimes || null,
      },
      review_history: [],
    };

    await client.query(
      `insert into evidence
        (id, run_id, owner_id, project_id, source_file_id, generated_file_id, source_sha256, generated_sha256,
         input_sha256, parity, status, payload, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [evidenceId, run, project.owner_id, projectId, sourceFile.id, generatedFile.id, sourceFile.sha256,
        generatedFile.sha256, inputDigest, Boolean(result.comparison.parity), result.comparison.status,
        JSON.stringify(payload), now],
    );

    if (parentEvidenceId && UUID.test(parentEvidenceId)) {
      await client.query(
        `update evidence set payload = jsonb_set(payload, '{repair_history}',
            coalesce(payload->'repair_history', '[]'::jsonb) || $2::jsonb)
          where id = $1`,
        [parentEvidenceId, JSON.stringify([{
          attempt: Number.isInteger(attempt) ? attempt : 1,
          evidence_id: evidenceId,
          generated_file: generatedFile.original_filename,
          generated_file_id: generatedFile.id,
          parity: Boolean(result.comparison.parity),
          status: result.comparison.status,
          timestamp: now,
        }])],
      );
    }

    await audit(
      {
        actorId: session.user.id,
        actorRole: session.user.role,
        projectId,
        action: 'VERIFICATION_RUN',
        resourceType: 'evidence',
        resourceId: evidenceId,
        ip: clientIp(req),
        metadata: { status: result.comparison.status, parity: Boolean(result.comparison.parity), total_differences: result.comparison.total_differences ?? 0 },
      },
      client,
    );

    return { evidenceId, runId: run, payload };
  });
}

/* --------------------------------- routes -------------------------------- */

async function handleCreateProject(session, req, res) {
  const body = await readBody(req);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  if (!name) throw new HttpError(400, 'A project name is required.', 'BAD_NAME');
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
  const orgId = typeof body.org_id === 'string' && body.org_id.trim() ? assertId(body.org_id.trim(), 'organization id') : null;
  return withUser(session.user, async (client) => {
    if (orgId) {
      const member = await client.query('select role from org_members where org_id = $1 and user_id = $2', [orgId, session.user.id]);
      if (!member.rows[0] && session.user.role !== 'ADMIN') {
        throw new HttpError(403, 'You must be a member of that organization to create a project in it.', 'FORBIDDEN');
      }
    }
    const count = await client.query('select count(*)::int as total from projects where owner_id = $1 and deleted_at is null', [session.user.id]);
    if (count.rows[0].total >= config.maxProjectsPerUser) {
      throw new HttpError(413, 'Project limit reached. Delete a project first.', 'PROJECT_LIMIT');
    }
    const id = randomUUID();
    const created = await client.query(
      'insert into projects (id, org_id, owner_id, name, description) values ($1,$2,$3,$4,$5) returning *',
      [id, orgId, session.user.id, name, description],
    );
    await audit({ actorId: session.user.id, actorRole: session.user.role, orgId, action: 'PROJECT_CREATED', projectId: id, resourceType: 'project', resourceId: id, ip: clientIp(req) }, client);
    return send(res, 201, { ok: true, project: serializeProject(created.rows[0]) });
  });
}

const serializeProject = (row, extra = {}) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  owner_id: row.owner_id,
  org_id: row.org_id,
  created_at: row.created_at,
  private: true,
  ...extra,
});

async function handleListProjects(session, res, url = null) {
  const limit = Math.min(200, Math.max(1, Number(url?.searchParams?.get('limit') || 100)));
  const offset = Math.max(0, Number(url?.searchParams?.get('offset') || 0));
  return withUser(session.user, async (client) => {
    const result = await client.query(
      `select p.*,
        (select count(*)::int from files f where f.project_id = p.id and f.deleted_at is null) as file_count,
        (select coalesce(sum(size),0)::bigint from files f where f.project_id = p.id and f.deleted_at is null) as used_bytes,
        (select count(*)::int from evidence e where e.project_id = p.id) as evidence_count
       from projects p where p.deleted_at is null order by p.created_at desc limit $1 offset $2`,
      [limit, offset],
    );
    return send(res, 200, {
      ok: true,
      limit,
      offset,
      projects: result.rows.map((row) =>
        serializeProject(row, {
          file_count: row.file_count,
          used_bytes: Number(row.used_bytes),
          evidence_count: row.evidence_count,
          role: row.owner_id === session.user.id ? 'OWNER' : 'MEMBER',
        }),
      ),
    });
  });
}

async function handleProjectDetail(session, res, projectId) {
  return withUser(session.user, async (client) => {
    const { project, permissions } = await requireProject(client, projectId, session.user, 'read');
    const files = await client.query(
      `select * from files where project_id = $1 and deleted_at is null order by created_at asc`,
      [projectId],
    );
    return send(res, 200, {
      ok: true,
      project: serializeProject(project, { permissions }),
      files: files.rows.map((row) => serializeFile(row)),
    });
  });
}

async function handleListFiles(session, res, projectId) {
  return withUser(session.user, async (client) => {
    const { project } = await requireProject(client, projectId, session.user, 'read');
    const files = await client.query(
      `select * from files where project_id = $1 and deleted_at is null order by created_at asc`,
      [projectId],
    );
    const out = [];
    for (const row of files.rows) {
      let content;
      try {
        content = (await readObject(row.storage_key)).toString('utf8');
      } catch {
        content = undefined;
      }
      out.push(serializeFile(row, content));
    }
    return send(res, 200, { ok: true, project_id: projectId, files: out });
  });
}

async function handleDeleteFile(session, req, res, projectId, fileRef) {
  return withUser(session.user, async (client) => {
    await requireProject(client, projectId, session.user, 'write');
    const file = await resolveFile(client, projectId, fileRef);
    await client.query('update files set deleted_at = now() where id = $1', [file.id]);
    await client.query(
      'update evidence set invalidated_at = now() where generated_file_id = $1 and invalidated_at is null',
      [file.id],
    );
    await client.query('delete from translation_cache where generated_file_id = $1 or source_file_id = $1', [file.id]);
    await deleteObject(file.storage_key).catch(() => {});
    await audit(
      { actorId: session.user.id, actorRole: session.user.role, projectId, action: 'FILE_DELETED', resourceType: 'file', resourceId: file.id, ip: clientIp(req), metadata: { filename: file.original_filename } },
      client,
    );
    return send(res, 200, { ok: true, deleted: file.id });
  });
}

async function handleUpdatePython(session, req, res, projectId, fileRef, preBody) {
  if (typeof fileRef !== 'string' || !fileRef) throw new HttpError(400, 'A candidate reference is required.', 'BAD_FILE_REF');
  enforceRateLimit(res, `candidate-write:${session.user.id}`, 120, 60_000);
  const body = preBody ?? (await readBody(req));
  if (typeof body.python_code !== 'string' || !body.python_code.trim()) {
    throw new HttpError(400, 'Python source is required.', 'BAD_PYTHON');
  }
  if (body.python_code.length > 1_000_000) throw new HttpError(413, 'Python source is too large.', 'TOO_LARGE');

  return withUser(session.user, async (client) => {
    const { project } = await requireProject(client, projectId, session.user, 'write');
    const parent = await resolveFile(client, projectId, fileRef, ['PYTHON']);
    const bytes = Buffer.from(body.python_code, 'utf8');
    await enforceQuota(client, session.user.id, bytes.length);
    const id = randomUUID();
    const key = storageKey(session.user.id, project.id, id);
    const digest = sha(bytes);
    const inserted = await client.query(
      `insert into files (id, project_id, owner_id, kind, original_filename, storage_key, size, sha256, version, parent_file_id)
       values ($1,$2,$3,'PYTHON',$4,$5,$6,$7,$8,$9) returning *`,
      [id, projectId, session.user.id, parent.original_filename, key, bytes.length, digest, Number(parent.version) + 1, parent.id],
    );
    try {
      await writeObject(key, bytes);
    } catch (error) {
      await deleteObject(key).catch(() => {});
      throw error;
    }
    // Any evidence produced for an older candidate version is no longer applicable.
    await client.query('update evidence set invalidated_at = now() where generated_file_id = $1 and invalidated_at is null', [parent.id]);
    await audit(
      { actorId: session.user.id, actorRole: session.user.role, projectId, action: 'CANDIDATE_EDITED', resourceType: 'file', resourceId: id, ip: clientIp(req), metadata: { parent: parent.id, version: Number(parent.version) + 1 } },
      client,
    );
    return send(res, 200, {
      ok: true,
      generated_filename: parent.original_filename,
      file: serializeFile(inserted.rows[0], body.python_code),
      saved: true,
      evidenceInvalidated: true,
    });
  });
}

async function handleTranslationCache(session, req, res, projectId) {
  const body = await readBody(req);
  return withUser(session.user, async (client) => {
    const { project } = await requireProject(client, projectId, session.user, 'read');
    const source = await resolveFile(client, projectId, body.source_file_id || body.saved_filename, ['COBOL']);
    const copybook = typeof body.copybook === 'string' ? body.copybook : '';
    const model = typeof body.model === 'string' && /^[a-z0-9.-]{3,60}$/i.test(body.model) ? body.model : DEFAULT_MODEL;
    const target = typeof body.target === 'string' ? body.target.slice(0, 60) : 'Python 3.11';
    const temperature = Number.isFinite(Number(body.temperature)) ? Math.min(2, Math.max(0, Number(body.temperature))) : 0.2;
    const copybookHash = sha(Buffer.from(copybook, 'utf8'));

    if (body.action === 'get') {
      const cached = await client.query(
        `select tc.*, f.original_filename from translation_cache tc
           join files f on f.id = tc.generated_file_id and f.deleted_at is null
          where tc.project_id = $1 and tc.owner_id = $2 and tc.source_sha256 = $3 and tc.copybook_sha256 = $4
            and tc.target = $5 and tc.model = $6 and tc.prompt_version = $7 and tc.temperature = $8
          limit 1`,
        [projectId, session.user.id, source.sha256, copybookHash, target, model, TRANSLATION_PROMPT_VERSION, temperature],
      );
      const hit = cached.rows[0];
      if (!hit) return send(res, 200, { ok: true, cached: false });
      const file = await loadFile(client, projectId, hit.generated_file_id);
      const code = await readBytesFor(projectId, file);
      return send(res, 200, {
        ok: true,
        cached: true,
        generated_filename: file.original_filename,
        generated_file_id: file.id,
        original_filename: file.original_filename,
        python_code: code.toString('utf8'),
      });
    }

    // Registration requires write permission: a viewer must not alter the cache.
    await requireProject(client, projectId, session.user, 'write');
    const generated = await resolveFile(client, projectId, body.generated_file_id || body.generated_filename, ['PYTHON']);
    await client.query(
      `insert into translation_cache
        (id, owner_id, project_id, source_file_id, source_sha256, copybook_sha256, target, model, prompt_version, temperature, generated_file_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (owner_id, project_id, source_sha256, copybook_sha256, target, model, prompt_version, temperature)
       do update set generated_file_id = excluded.generated_file_id, created_at = now()`,
      [randomUUID(), session.user.id, projectId, source.id, source.sha256, copybookHash, target, model, TRANSLATION_PROMPT_VERSION, temperature, generated.id],
    );
    await audit(
      { actorId: session.user.id, actorRole: session.user.role, projectId, action: 'TRANSLATION_CACHE_SET', resourceType: 'file', resourceId: generated.id, ip: clientIp(req), metadata: { source_file_id: source.id } },
      client,
    );
    return send(res, 200, { ok: true, cached: true, generated_filename: generated.original_filename, generated_file_id: generated.id });
  });
}

async function handleVerify(session, req, res, projectId, forcedInput) {
  enforceRateLimit(res, `verify:${session.user.id}`, 20, 60_000, 'Verification limit reached. Wait a minute and retry.');
  const body = forcedInput !== undefined ? forcedInput : await readBody(req);
  const source = body.source_file_id || body.saved_filename;
  const generated = body.generated_file_id || body.generated_filename;
  const input = typeof body.input_data === 'string' ? body.input_data : '';

  const prepared = await prepareRun(session, projectId, { source, generated, input });
  const startedAt = Date.now();
  await acquireExecutionSlot(config.maxConcurrentExecutions);
  let result;
  try {
    result = await verifyPair({
      cobolBytes: prepared.cobolBytes,
      pythonBytes: prepared.pythonBytes,
      input,
      datasets: prepared.datasets,
      copybooks: prepared.copybooks,
    });
  } finally {
    releaseExecutionSlot();
  }
  recordExecutionMetric({ parity: Boolean(result.comparison.parity), durationMs: Date.now() - startedAt });
  const persisted = await persistVerification(session, projectId, { ...prepared, input, result, runId: body.run_id }, req);

  return send(res, 200, {
    ok: true,
    verification: result.comparison,
    execution: { cobol: result.cobol, python: result.python, runtimes: result.runtimes || null },
    evidence: {
      evidence_id: persisted.evidenceId,
      run_id: persisted.runId,
      evidence_file: `${persisted.evidenceId}.json`,
      project_id: projectId,
      generated_sha256: prepared.generatedFile.sha256,
    },
  });
}

async function handleVerifyBatch(session, req, res, projectId) {
  enforceRateLimit(res, `verify-batch:${session.user.id}`, 8, 60_000, 'Batch verification limit reached. Wait a minute.');
  const body = await readBody(req);
  const source = body.source_file_id || body.saved_filename;
  const generated = body.generated_file_id || body.generated_filename;
  const rawCases = Array.isArray(body.cases) ? body.cases : [];
  if (!rawCases.length || rawCases.length > 10) {
    throw new HttpError(400, 'Supply between 1 and 10 test cases in cases[].', 'BAD_CASES');
  }
  const basePrepared = await prepareRun(session, projectId, { source, generated, input: '' });
  const results = [];
  for (let i = 0; i < rawCases.length; i += 1) {
    const item = rawCases[i] || {};
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 120) : `Case ${i + 1}`;
    const input = typeof item.input_data === 'string' ? item.input_data : '';
    if (input.length > 200_000) throw new HttpError(413, 'Input data is too large.', 'INPUT_TOO_LARGE');

    const startedAt = Date.now();
    await acquireExecutionSlot(config.maxConcurrentExecutions);
    let result;
    try {
      result = await verifyPair({
        cobolBytes: basePrepared.cobolBytes,
        pythonBytes: basePrepared.pythonBytes,
        input,
        datasets: basePrepared.datasets,
        copybooks: basePrepared.copybooks,
      });
    } finally {
      releaseExecutionSlot();
    }
    recordExecutionMetric({ parity: Boolean(result.comparison.parity), durationMs: Date.now() - startedAt });
    const persisted = await persistVerification(session, projectId, { ...basePrepared, input, result }, req);
    results.push({
      name,
      evidence_id: persisted.evidenceId,
      run_id: persisted.runId,
      verification: result.comparison,
      execution: { cobol: result.cobol, python: result.python },
    });
  }
  const passed = results.filter((r) => r.verification.parity).length;
  return send(res, 200, {
    ok: true,
    total: results.length,
    passed,
    failed: results.length - passed,
    allPassed: passed === results.length,
    results,
  });
}

async function handleAnalyzeProject(session, res, projectId) {
  return withUser(session.user, async (client) => {
    await requireProject(client, projectId, session.user, 'read');
    const files = await client.query(
      `select id, kind, original_filename, storage_key, sha256
         from files
        where project_id = $1 and kind in ('COBOL','COPYBOOK') and deleted_at is null
        order by created_at desc`,
      [projectId],
    );
    const cobolFile = files.rows.find((r) => r.kind === 'COBOL');
    const copybookRows = files.rows.filter((r) => r.kind === 'COPYBOOK');
    const cobolSource = cobolFile ? (await readVerifiedObject(cobolFile.storage_key, cobolFile.sha256)).toString('utf8') : '';
    const copybooks = [];
    for (const cb of copybookRows) {
      try {
        const content = (await readVerifiedObject(cb.storage_key, cb.sha256)).toString('utf8');
        copybooks.push({ id: cb.id, filename: cb.original_filename, content });
      } catch {
        /* skip unreadable copybook */
      }
    }
    const analysis = inspectCobolProgram(cobolSource, copybooks);
    return send(res, 200, {
      ok: true,
      cobolFile: cobolFile ? cobolFile.original_filename : null,
      copybooks: copybooks.map((c) => c.filename),
      analysis,
    });
  });
}

async function handleRepair(session, req, res, projectId, bodyOverride) {
  enforceRateLimit(res, `repair:${session.user.id}`, 20, 60_000, 'Repair limit reached. Wait a minute and retry.');
  const userRow = await one('select * from users where id = $1', [session.user.id]);
  assertAiConsent(userRow);
  const body = bodyOverride ?? (await readBody(req));
  const input = typeof body.input_data === 'string' ? body.input_data : '';
  const attempt = Number.isInteger(body.repair_attempt) ? Math.max(1, Math.min(3, body.repair_attempt)) : 1;

  const prepared = await prepareRun(session, projectId, {
    source: body.source_file_id || body.saved_filename,
    generated: body.generated_file_id || body.generated_filename,
    input,
  }, 'write');

  const copybookRows = await withUser(session.user, (client) =>
    client.query("select original_filename, storage_key from files where project_id = $1 and kind = 'COPYBOOK' and deleted_at is null", [projectId]),
  );
  let copybook = '';
  for (const row of copybookRows.rows) {
    try {
      copybook += `--- ${row.original_filename} ---\n${(await readObject(row.storage_key)).toString('utf8')}\n\n`;
    } catch {
      /* unreadable copybook is skipped */
    }
  }

  const model = typeof body.model === 'string' && /^[a-z0-9.-]{3,60}$/i.test(body.model) ? body.model : config.geminiModel;
  const ai = await callGemini({
    model,
    temperature: 0.1,
    systemInstruction: REPAIR_INSTRUCTION,
    prompt: buildRepairPrompt({
      cobol: prepared.cobolBytes.toString('utf8'),
      python: prepared.pythonBytes.toString('utf8'),
      copybook,
      inputData: input,
      evidence: body.evidence && typeof body.evidence === 'object' ? body.evidence : {},
      attempt,
    }),
    userId: session.user.id,
    projectId,
    operation: 'repair',
  });

  // Persist the repaired candidate as a new immutable version.
  const created = await withUser(session.user, async (client) => {
    const { project } = await requireProject(client, projectId, session.user, 'write');
    const bytes = Buffer.from(ai.text, 'utf8');
    await enforceQuota(client, session.user.id, bytes.length);
    const id = randomUUID();
    const key = storageKey(session.user.id, project.id, id);
    const digest = sha(bytes);
    const row = await client.query(
      `insert into files (id, project_id, owner_id, kind, original_filename, storage_key, size, sha256, version, parent_file_id)
       values ($1,$2,$3,'PYTHON',$4,$5,$6,$7,$8,$9) returning *`,
      [id, projectId, session.user.id, prepared.generatedFile.original_filename, key, bytes.length, digest,
        Number(prepared.generatedFile.version) + 1, prepared.generatedFile.id],
    );
    try {
      await writeObject(key, bytes);
    } catch (error) {
      await deleteObject(key).catch(() => {});
      throw error;
    }
    return { project, file: row.rows[0], bytes };
  });

  const startedAt = Date.now();
  const result = await (async () => {
    await acquireExecutionSlot(config.maxConcurrentExecutions);
    try {
      return await verifyPair({
        cobolBytes: prepared.cobolBytes,
        pythonBytes: created.bytes,
        input,
        datasets: prepared.datasets,
        copybooks: prepared.copybooks,
      });
    } finally {
      releaseExecutionSlot();
    }
  })();
  recordExecutionMetric({ parity: Boolean(result.comparison.parity), durationMs: Date.now() - startedAt });

  const persisted = await persistVerification(
    session,
    projectId,
    { ...prepared, generatedFile: created.file, input, result, runId: body.run_id, parentEvidenceId: body.parent_evidence_id || body.evidence_id, attempt },
    req,
  );

  await withUser(session.user, async (client) => {
    await client.query(
      'insert into repairs (id, run_id, project_id, owner_id, evidence_id, attempt, model, created_file_id) values ($1,$2,$3,$4,$5,$6,$7,$8)',
      [randomUUID(), persisted.runId, projectId, prepared.project.owner_id, persisted.evidenceId, attempt, model, created.file.id],
    );
    await audit(
      { actorId: session.user.id, actorRole: session.user.role, projectId, action: 'REPAIR_REQUESTED', resourceType: 'file', resourceId: created.file.id, ip: clientIp(req), metadata: { attempt, model, status: result.comparison.status } },
      client,
    );
  });

  return send(res, 200, {
    ok: true,
    generated_filename: created.file.original_filename,
    generated_file_id: created.file.id,
    python_code: ai.text,
    model: ai.model,
    usage: ai.usage,
    verification: result.comparison,
    execution: { cobol: result.cobol, python: result.python },
    evidence: { evidence_id: persisted.evidenceId, run_id: persisted.runId, evidence_file: `${persisted.evidenceId}.json` },
  });
}

async function serializeEvidence(session, rows) {
  const evidenceIds = rows.map((row) => row.id);
  const reviews = evidenceIds.length
    ? await withUser(session.user, (client) =>
        client.query(
          `select r.*, u.email as reviewer_email from reviews r join users u on u.id = r.reviewer_id
            where r.evidence_id = any($1::text[]) order by r.created_at asc`,
          [evidenceIds],
        ),
      )
    : { rows: [] };
  const byEvidence = new Map();
  for (const review of reviews.rows) {
    if (!byEvidence.has(review.evidence_id)) byEvidence.set(review.evidence_id, []);
    byEvidence.get(review.evidence_id).push({
      decision: review.decision,
      reviewer: review.reviewer_email,
      reviewer_id: review.reviewer_id,
      reviewer_role: review.reviewer_role,
      comments: review.comments,
      reviewed_at: review.created_at,
    });
  }
  return rows.map((row) => ({
    evidence_id: row.id,
    ...row.payload,
    project_id: row.project_id,
    generated_sha256: row.generated_sha256,
    source_sha256: row.source_sha256,
    input_sha256: row.input_sha256,
    invalidated_at: row.invalidated_at,
    reviews: byEvidence.get(row.id) || [],
    review: (byEvidence.get(row.id) || []).at(-1) || null,
    review_history: byEvidence.get(row.id) || [],
  }));
}

async function handleListEvidence(session, res, projectId, url = null) {
  const limit = Math.min(500, Math.max(1, Number(url?.searchParams?.get('limit') || 200)));
  const offset = Math.max(0, Number(url?.searchParams?.get('offset') || 0));
  if (projectId) {
    return withUser(session.user, async (client) => {
      await requireProject(client, projectId, session.user, 'read');
      const countRes = await client.query('select count(*)::int as total from evidence where project_id = $1', [projectId]);
      const rows = await client.query(
        'select * from evidence where project_id = $1 order by created_at desc limit $2 offset $3',
        [projectId, limit, offset],
      );
      const evidence = await serializeEvidence(session, rows.rows);
      return send(res, 200, { ok: true, total: countRes.rows[0]?.total ?? evidence.length, limit, offset, evidence });
    });
  }
  return withUser(session.user, async (client) => {
    const countRes = await client.query(
      'select count(*)::int as total from evidence e join projects p on p.id = e.project_id where p.deleted_at is null',
    );
    const rows = await client.query(
      `select e.* from evidence e join projects p on p.id = e.project_id
        where p.deleted_at is null order by e.created_at desc limit $1 offset $2`,
      [limit, offset],
    );
    const evidence = await serializeEvidence(session, rows.rows);
    return send(res, 200, { ok: true, total: countRes.rows[0]?.total ?? evidence.length, limit, offset, evidence });
  });
}

async function handleReview(session, req, res, evidenceId, projectId, preBody) {
  if (!UUID.test(evidenceId || '')) throw new HttpError(400, 'Invalid evidence ID.', 'BAD_ID');
  const body = preBody ?? (await readBody(req));
  if (!['APPROVED', 'REJECTED'].includes(body.decision)) {
    throw new HttpError(400, 'Decision must be APPROVED or REJECTED.', 'BAD_DECISION');
  }
  const comments = typeof body.comments === 'string' ? body.comments.slice(0, 4000) : '';

  return withUser(session.user, async (client) => {
    const found = await client.query('select * from evidence where id = $1', [evidenceId]);
    const evidence = found.rows[0];
    if (!evidence) throw new HttpError(404, 'Evidence record not found.', 'NOT_FOUND');
    const targetProject = projectId || evidence.project_id;
    if (evidence.project_id !== targetProject) throw new HttpError(404, 'Evidence record not found.', 'NOT_FOUND');
    const { permissions } = await requireProject(client, targetProject, session.user, 'read');
    if (!permissions.review) {
      throw new HttpError(403, 'Only a reviewer authorized on this project can record a review decision.', 'FORBIDDEN');
    }
    if (body.decision === 'APPROVED') {
      if (evidence.invalidated_at) {
        throw new HttpError(409, 'This evidence was invalidated by a newer candidate version.', 'EVIDENCE_STALE');
      }
      if (!evidence.parity) {
        throw new HttpError(409, 'Approval is blocked: this evidence does not show successful exact-byte parity.', 'NO_PARITY');
      }
      const current = await client.query('select sha256, deleted_at from files where id = $1', [evidence.generated_file_id]);
      if (!current.rows[0] || current.rows[0].deleted_at || current.rows[0].sha256 !== evidence.generated_sha256) {
        throw new HttpError(409, 'This evidence does not match the current candidate version.', 'EVIDENCE_STALE');
      }
    }
    const reviewId = randomUUID();
    await client.query(
      `insert into reviews (id, evidence_id, project_id, reviewer_id, reviewer_role, decision, comments)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [reviewId, evidenceId, targetProject, session.user.id, session.user.role, body.decision, comments],
    );
    await client.query(
      `update evidence set payload = jsonb_set(payload, '{review_history}',
          coalesce(payload->'review_history','[]'::jsonb) || $2::jsonb)
        where id = $1`,
      [evidenceId, JSON.stringify([{ decision: body.decision, reviewer: session.user.email, reviewer_id: session.user.id, comments, reviewed_at: new Date().toISOString() }])],
    );
    await audit(
      {
        actorId: session.user.id,
        actorRole: session.user.role,
        projectId: targetProject,
        action: body.decision === 'APPROVED' ? 'EVIDENCE_APPROVED' : 'EVIDENCE_REJECTED',
        resourceType: 'evidence',
        resourceId: evidenceId,
        ip: clientIp(req),
        metadata: { comments: comments.slice(0, 200) },
      },
      client,
    );
    return send(res, 200, {
      ok: true,
      evidence_id: evidenceId,
      review: { id: reviewId, decision: body.decision, reviewer: session.user.email, comments, reviewed_at: new Date().toISOString() },
    });
  });
}

async function handleAccessList(session, res, projectId) {
  return withUser(session.user, async (client) => {
    const { project, permissions } = await requireProject(client, projectId, session.user, 'read');
    const rows = await client.query(
      `select a.user_id, a.role, a.created_at, u.email from project_access a join users u on u.id = a.user_id where a.project_id = $1`,
      [projectId],
    );
    return send(res, 200, {
      ok: true,
      owner: { id: project.owner_id, email: (await client.query('select email from users where id = $1', [project.owner_id])).rows[0]?.email },
      grants: rows.rows.map((row) => ({ user_id: row.user_id, email: row.email, role: row.role, created_at: row.created_at })),
      canManage: permissions.manage,
    });
  });
}

async function handleAccessGrant(session, req, res, projectId) {
  const body = await readBody(req);
  const role = body.role === 'REVIEWER' ? 'REVIEWER' : 'VIEWER';
  return withUser(session.user, async (client) => {
    const { project, permissions } = await requireProject(client, projectId, session.user, 'read');
    if (!permissions.manage) throw new HttpError(403, 'Only the project owner can manage access.', 'FORBIDDEN');
    const target = await client.query('select * from users where lower(email) = lower($1)', [String(body.email || '').trim()]);
    const user = target.rows[0];
    if (!user) throw new HttpError(404, 'No account uses that email address.', 'NOT_FOUND');
    if (user.id === project.owner_id) throw new HttpError(400, 'The owner already has full access.', 'BAD_GRANT');
    if (role === 'REVIEWER' && !['REVIEWER', 'ADMIN'].includes(user.role)) {
      throw new HttpError(400, 'That account does not hold the reviewer role.', 'REVIEWER_ROLE_REQUIRED');
    }
    await client.query(
      `insert into project_access (project_id, user_id, role, granted_by) values ($1,$2,$3,$4)
       on conflict (project_id, user_id) do update set role = excluded.role`,
      [projectId, user.id, role, session.user.id],
    );
    await audit(
      { actorId: session.user.id, actorRole: session.user.role, projectId, action: 'ACCESS_GRANTED', resourceType: 'project', resourceId: projectId, ip: clientIp(req), metadata: { grantedTo: user.email, role } },
      client,
    );
    return send(res, 200, { ok: true, grant: { user_id: user.id, email: user.email, role } });
  });
}

async function handleAccessRevoke(session, req, res, projectId, userId) {
  return withUser(session.user, async (client) => {
    const { permissions } = await requireProject(client, projectId, session.user, 'read');
    if (!permissions.manage) throw new HttpError(403, 'Only the project owner can manage access.', 'FORBIDDEN');
    await client.query('delete from project_access where project_id = $1 and user_id = $2', [projectId, userId]);
    await audit({ actorId: session.user.id, actorRole: session.user.role, projectId, action: 'ACCESS_REVOKED', resourceId: userId, ip: clientIp(req) }, client);
    return send(res, 200, { ok: true });
  });
}

async function handleDeleteProject(session, req, res, projectId) {
  return withUser(session.user, async (client) => {
    const { project, permissions } = await requireProject(client, projectId, session.user, 'read');
    if (!permissions.manage) throw new HttpError(403, 'Only the project owner can delete this project.', 'FORBIDDEN');
    await client.query(
      `update files set deleted_at = now() where project_id = $1 and deleted_at is null`,
      [projectId],
    );
    await client.query('delete from translation_cache where project_id = $1', [projectId]);
    await client.query('delete from reviews where project_id = $1', [projectId]);
    await client.query('delete from repairs where project_id = $1', [projectId]);
    await client.query('delete from verification_runs where project_id = $1', [projectId]);
    await client.query('delete from evidence where project_id = $1', [projectId]);
    await client.query('delete from project_access where project_id = $1', [projectId]);
    await client.query('update projects set deleted_at = now() where id = $1', [projectId]);
    await purgeProjectStorage(project.owner_id, projectId);
    await audit(
      { actorId: session.user.id, actorRole: session.user.role, projectId, action: 'PROJECT_DELETED', resourceType: 'project', resourceId: projectId, ip: clientIp(req), outcome: 'SUCCESS' },
      client,
    );
    return send(res, 200, { ok: true });
  });
}

export async function handleProjectsApi(req, res, url, session) {
  if (!session) throw new HttpError(401, 'Authentication required.', 'UNAUTHENTICATED');
  const ip = clientIp(req);
  const projectMatch = /^\/api\/projects\/([0-9a-f-]{36})(\/.*)?$/i.exec(url.pathname);

  if (url.pathname === '/api/projects' && req.method === 'GET') return handleListProjects(session, res, url);
  if (url.pathname === '/api/projects' && req.method === 'POST') return handleCreateProject(session, req, res);

  if (projectMatch) {
    const projectId = projectMatch[1];
    const rest = projectMatch[2] || '';
    if (!rest && req.method === 'GET') return handleProjectDetail(session, res, projectId);
    if (!rest && req.method === 'DELETE') return handleDeleteProject(session, req, res, projectId);

    if (rest === '/files' && req.method === 'POST') {
      enforceRateLimit(res, `upload:${session.user.id}`, 60, 60_000, 'Upload limit reached. Wait a minute.');
      const { filename, bytes } = await readMultipartFile(req);
      const stored = await withUser(session.user, (client) => storeUpload(client, session, projectId, { filename, bytes }, req));
      return send(res, stored.reused ? 200 : 201, {
        ok: true,
        reused: stored.reused,
        id: stored.file.id,
        original_filename: stored.file.original_filename,
        saved_filename: stored.file.id,
        size: Number(stored.file.size),
        file_size: Number(stored.file.size),
        kind: stored.file.kind,
        sha256: stored.file.sha256,
        version: stored.file.version,
        private: true,
        preview: (stored.file.kind === 'PYTHON' || stored.file.kind === 'DATA' ? '' : bytes.toString('utf8').slice(0, 2000)),
      });
    }
    if (rest === '/files' && req.method === 'GET') return handleListFiles(session, res, projectId);
    if (rest === '/evidence' && req.method === 'GET') return handleListEvidence(session, res, projectId, url);
    if (rest === '/analyze' && req.method === 'GET') return handleAnalyzeProject(session, res, projectId);
    if (rest === '/verify' && req.method === 'POST') return handleVerify(session, req, res, projectId);
    if (rest === '/verify-batch' && req.method === 'POST') return handleVerifyBatch(session, req, res, projectId);
    if (rest === '/repair' && req.method === 'POST') return handleRepair(session, req, res, projectId);
    if (rest === '/translation-cache' && req.method === 'POST') return handleTranslationCache(session, req, res, projectId);
    if (rest === '/access' && req.method === 'GET') return handleAccessList(session, res, projectId);
    if (rest === '/access' && req.method === 'POST') return handleAccessGrant(session, req, res, projectId);
    if (rest === '/usage' && req.method === 'GET') {
      return withUser(session.user, async (client) => {
        await requireProject(client, projectId, session.user, 'read');
        const usage = await client.query(
          `select coalesce(sum(size),0)::bigint as used, count(*)::int as files from files where project_id = $1 and deleted_at is null`,
          [projectId],
        );
        return send(res, 200, {
          ok: true,
          storage: { usedBytes: Number(usage.rows[0].used), quotaBytes: config.userQuotaBytes, files: usage.rows[0].files },
        });
      });
    }
    const fileMatch = /^\/files\/([^/]+)(\/download-url)?$/.exec(rest);
    if (fileMatch && !fileMatch[2] && req.method === 'PUT') {
      return handleUpdatePython(session, req, res, projectId, decodeURIComponent(fileMatch[1]));
    }
    if (fileMatch && !fileMatch[2] && req.method === 'DELETE') {
      return handleDeleteFile(session, req, res, projectId, decodeURIComponent(fileMatch[1]));
    }
    if (fileMatch && fileMatch[2] && req.method === 'POST') {
      return withUser(session.user, async (client) => {
        await requireProject(client, projectId, session.user, 'read');
        const file = await resolveFile(client, projectId, decodeURIComponent(fileMatch[1]));
        const { token, expiresInMs } = await createDownloadToken({ fileId: file.id, userId: session.user.id });
        await audit({ actorId: session.user.id, projectId, action: 'FILE_DOWNLOAD_URL', resourceType: 'file', resourceId: file.id, ip, outcome: 'SUCCESS' }, client);
        return send(res, 200, { ok: true, url: `/api/download/${token}`, expiresInMs, filename: file.original_filename });
      });
    }
    const reviewMatch = /^\/evidence\/([0-9a-f-]{36})\/review$/i.exec(rest);
    if (reviewMatch && req.method === 'POST') return handleReview(session, req, res, reviewMatch[1], projectId);
    const grantMatch = /^\/access\/([0-9a-f-]{36})$/i.exec(rest);
    if (grantMatch && req.method === 'DELETE') return handleAccessRevoke(session, req, res, projectId, grantMatch[1]);
  }

  if (url.pathname === '/api/download' || url.pathname.startsWith('/api/download/')) {
    // Download tokens are only redeemable by the session that created them.
    const target = decodeURIComponent(url.pathname.slice('/api/download/'.length));
    assertId(target, 'download token');
    return withUser(session.user, async (client) => {
      const fileId = await consumeDownloadToken(target, session.user.id);
      const found = await client.query(
        `select f.*, p.id as project_check from files f join projects p on p.id = f.project_id
          where f.id = $1 and f.deleted_at is null and p.deleted_at is null`,
        [fileId],
      );
      const file = found.rows[0];
      if (!file) throw new HttpError(404, 'File not found.', 'NOT_FOUND');
      await requireProject(client, file.project_id, session.user, 'read');
      const bytes = await readBytesFor(file.project_id, file);
      await audit({ actorId: session.user.id, projectId: file.project_id, action: 'FILE_DOWNLOADED', resourceType: 'file', resourceId: file.id, ip, outcome: 'SUCCESS' }, client);
      return sendFile(res, file, bytes);
    });
  }

  /* ------------------- backwards-compatible workspace routes ------------- */
  // The single-workspace UI calls these; each resolves to the caller's own
  // default project. Ownership is still enforced on every read and write.
  const legacy = {
    '/api/projects/upload': 'upload',
    '/api/projects/files': 'files',
    '/api/projects/python': 'python',
    '/api/projects/verify': 'verify',
    '/api/projects/repair': 'repair',
    '/api/projects/translation-cache': 'cache',
    '/api/projects/evidence': 'evidence',
    '/api/projects/review': 'review',
  }[url.pathname];

  if (legacy && !projectMatch) {
    const project = await withUser(session.user, (client) => ensureDefaultProject(client, session.user, req));
    if (legacy === 'upload' && req.method === 'POST') {
      enforceRateLimit(res, `upload:${session.user.id}`, 60, 60_000, 'Upload limit reached. Wait a minute.');
      const { filename, bytes } = await readMultipartFile(req);
      const stored = await withUser(session.user, (client) => storeUpload(client, session, project.id, { filename, bytes }, req));
      return send(res, stored.reused ? 200 : 201, {
        ok: true,
        success: true,
        reused: stored.reused,
        id: stored.file.id,
        original_filename: stored.file.original_filename,
        saved_filename: stored.file.id,
        size: Number(stored.file.size),
        file_size: Number(stored.file.size),
        kind: stored.file.kind,
        sha256: stored.file.sha256,
        version: stored.file.version,
        project_id: project.id,
        private: true,
        preview: stored.file.kind === 'DATA' ? '' : bytes.toString('utf8').slice(0, 2000),
      });
    }
    if (legacy === 'files' && req.method === 'GET') return handleListFiles(session, res, project.id);
    if (legacy === 'python' && req.method === 'PUT') {
      const body = await readBody(req);
      return handleUpdatePython(session, req, res, project.id, body.generated_file_id || body.generated_filename, body);
    }
    if (legacy === 'cache' && req.method === 'POST') return handleTranslationCache(session, req, res, project.id);
    if (legacy === 'verify' && req.method === 'POST') return handleVerify(session, req, res, project.id);
    if (legacy === 'repair' && req.method === 'POST') return handleRepair(session, req, res, project.id);
    if (legacy === 'evidence' && req.method === 'GET') return handleListEvidence(session, res, project.id);
    if (legacy === 'review' && req.method === 'POST') {
      const body = await readBody(req);
      return handleReview(session, req, res, body.evidence_id, project.id, body);
    }
  }

  // Evidence review without a project segment (used by the Review app).
  const plainReview = /^\/api\/projects\/evidence\/([0-9a-f-]{36})\/review$/i.exec(url.pathname);
  if (plainReview && req.method === 'POST') return handleReview(session, req, res, plainReview[1], null);

  throw new HttpError(404, 'Unknown project API route.', 'NOT_FOUND');
}

export const __testables = { compareOutputs };
