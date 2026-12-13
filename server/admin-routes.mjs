import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { config } from './config.mjs';
import { one, query, withUser } from './db.mjs';
import { HttpError, clientIp, readBody, send } from './http.mjs';
import { audit } from './audit.mjs';
import { requireRole } from './auth.mjs';
import { kindForExtension, extensionOf, assertTextContent } from './verification.mjs';
import { enforceQuota, storageKey, writeObject } from './storage.mjs';

const QUARANTINE = path.join(config.dataDir, 'quarantine');
const sha = (value) => createHash('sha256').update(value).digest('hex');

function requireAdminSession(session) {
  if (session.user.role !== 'ADMIN') {
    throw new HttpError(403, 'Administrator access is required.', 'FORBIDDEN');
  }
}

export async function handleAdminApi(req, res, url, session) {
  requireAdminSession(session);
  const ip = clientIp(req);

  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 200)));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const rows = await query(
      `select id, email, role, status, email_verified, storage_quota_bytes, created_at, last_login_at
         from users order by created_at desc limit $1 offset $2`,
      [limit, offset],
    );
    return send(res, 200, { ok: true, limit, offset, users: rows.rows });
  }

  const userMatch = /^\/api\/admin\/users\/([0-9a-f-]{36})$/i.exec(url.pathname);
  if (userMatch && req.method === 'PATCH') {
    const body = await readBody(req);
    const target = await one('select * from users where id = $1', [userMatch[1]]);
    if (!target) throw new HttpError(404, 'User not found.', 'NOT_FOUND');
    const role = body.role === undefined ? target.role : String(body.role).toUpperCase();
    const status = body.status === undefined ? target.status : String(body.status).toUpperCase();
    if (!['USER', 'REVIEWER', 'ADMIN'].includes(role)) throw new HttpError(400, 'Invalid role.', 'BAD_ROLE');
    if (!['ACTIVE', 'DISABLED'].includes(status)) throw new HttpError(400, 'Invalid status.', 'BAD_STATUS');
    if (target.id === session.user.id && (role !== 'ADMIN' || status !== 'ACTIVE')) {
      throw new HttpError(400, 'You cannot remove your own administrator access.', 'SELF_DEMOTE');
    }
    await query('update users set role = $2, status = $3, updated_at = now() where id = $1', [target.id, role, status]);
    if (status === 'DISABLED') {
      await query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [target.id]);
    }
    await audit({
      actorId: session.user.id,
      actorRole: session.user.role,
      action: 'ADMIN_USER_UPDATED',
      resourceType: 'user',
      resourceId: target.id,
      ip,
      metadata: { role, status, previousRole: target.role, previousStatus: target.status },
    });
    return send(res, 200, { ok: true, user: { id: target.id, email: target.email, role, status } });
  }

  if (url.pathname === '/api/admin/audit' && req.method === 'GET') {
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 200)));
    const rows = await query(
      `select id, actor_id, actor_role, project_id, action, resource_type, resource_id, outcome, metadata, ip, created_at
         from audit_events order by created_at desc limit $1`,
      [limit],
    );
    return send(res, 200, { ok: true, events: rows.rows });
  }

  if (url.pathname === '/api/admin/quarantine' && req.method === 'GET') {
    let entries = [];
    try {
      entries = await fs.readdir(QUARANTINE, { withFileTypes: true });
    } catch {
      entries = [];
    }
    const directories = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(QUARANTINE, entry.name);
      const files = [];
      const walk = async (dir, depth) => {
        if (depth > 2) return;
        for (const item of await fs.readdir(dir, { withFileTypes: true })) {
          if (item.isSymbolicLink()) continue;
          const target = path.join(dir, item.name);
          if (item.isDirectory()) await walk(target, depth + 1);
          else if (item.isFile()) files.push(path.relative(QUARANTINE, target));
        }
      };
      await walk(full, 0).catch(() => {});
      directories.push({ name: entry.name, path: full, files: files.slice(0, 500) });
    }
    return send(res, 200, { ok: true, quarantined: directories });
  }

  if (url.pathname === '/api/admin/quarantine/adopt' && req.method === 'POST') {
    const body = await readBody(req);
    const directory = String(body.directory || '');
    const ownerEmail = String(body.ownerEmail || '').toLowerCase().trim();
    if (!directory.startsWith(QUARANTINE + path.sep)) {
      throw new HttpError(400, 'Only quarantined directories can be adopted.', 'BAD_PATH');
    }
    const owner = await one('select * from users where lower(email) = $1', [ownerEmail]);
    if (!owner) throw new HttpError(404, 'The owner account does not exist.', 'NOT_FOUND');
    const adopted = [];
    const projectId = randomUUID();
    await withUser({ userId: owner.id, role: owner.role }, async (client) => {
      await client.query('insert into projects (id, owner_id, name, description) values ($1,$2,$3,$4)', [
        projectId,
        owner.id,
        String(body.projectName || 'Recovered artefacts').slice(0, 120),
        'Created by an administrator from quarantined legacy storage.',
      ]);
      for (const rel of body.files || []) {
        const full = path.join(QUARANTINE, rel);
        if (!full.startsWith(directory + path.sep)) continue;
        let bytes;
        try {
          bytes = await fs.readFile(full);
        } catch {
          continue;
        }
        const kind = kindForExtension(extensionOf(rel));
        if (!kind || !bytes.length || bytes.length > config.maxUploadBytes) continue;
        try {
          assertTextContent(bytes, kind);
        } catch {
          continue;
        }
        await enforceQuota(client, owner.id, bytes.length).catch(() => {});
        const id = randomUUID();
        const key = storageKey(owner.id, projectId, id);
        const inserted = await client.query(
          `insert into files (id, project_id, owner_id, kind, original_filename, storage_key, size, sha256, version)
           values ($1,$2,$3,$4,$5,$6,$7,$8,1) on conflict do nothing returning id`,
          [id, projectId, owner.id, kind, path.basename(rel), key, bytes.length, sha(bytes)],
        );
        if (!inserted.rows[0]) continue;
        await writeObject(key, bytes);
        adopted.push({ id, filename: path.basename(rel), kind });
      }
    });
    await audit({
      actorId: session.user.id,
      actorRole: session.user.role,
      action: 'ADMIN_QUARANTINE_ADOPTED',
      resourceType: 'project',
      resourceId: projectId,
      projectId,
      ip,
      metadata: { ownerEmail, adopted: adopted.length, directory: path.basename(directory) },
    });
    return send(res, 200, { ok: true, projectId, adopted });
  }

  if (url.pathname === '/api/admin/system' && req.method === 'GET') {
    const counts = await query(
      `select (select count(*)::int from users) as users,
              (select count(*)::int from projects where deleted_at is null) as projects,
              (select count(*)::int from files where deleted_at is null) as files,
              (select count(*)::int from evidence) as evidence,
              (select count(*)::int from sessions where revoked_at is null and expires_at > now()) as sessions`,
    );
    return send(res, 200, {
      ok: true,
      counts: counts.rows[0],
      sandbox: await (await import('./sandbox.mjs')).sandboxStatus(),
      mail: (await import('./mailer.mjs')).mailDiagnostics(),
      metrics: (await import('./metrics.mjs')).metricsSnapshot(),
      dataDir: config.dataDir,
      environment: config.env,
    });
  }

  throw new HttpError(404, 'Unknown admin route.', 'NOT_FOUND');
}
