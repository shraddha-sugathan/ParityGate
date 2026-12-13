import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { config } from './config.mjs';
import { HttpError } from './http.mjs';
import { one, query } from './db.mjs';

/**
 * Private object storage on the application host.
 *
 * Layout: <dataDir>/storage/u/<userId>/p/<projectId>/<fileId>
 * The path is internal only. It is never returned to a client, never served by
 * the static handler, and downloads go through a short-lived signed token that
 * is bound to the authenticated session.
 */
const STORAGE_ROOT = path.join(config.dataDir, 'storage');
const QUARANTINE_ROOT = path.join(config.dataDir, 'quarantine');
const ID_PATTERN = /^[0-9a-f-]{36}$/i;

export function assertId(id, label = 'identifier') {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new HttpError(400, `Invalid ${label}.`, 'BAD_ID');
  }
  return id;
}

export async function ensureStorage() {
  await fs.mkdir(STORAGE_ROOT, { recursive: true, mode: 0o700 });
  await fs.mkdir(QUARANTINE_ROOT, { recursive: true, mode: 0o700 });
}

export function storageKey(userId, projectId, fileId) {
  assertId(userId, 'user id');
  assertId(projectId, 'project id');
  assertId(fileId, 'file id');
  return path.posix.join('u', userId, 'p', projectId, fileId);
}

function absolutePath(key) {
  const resolved = path.resolve(STORAGE_ROOT, key);
  if (!resolved.startsWith(STORAGE_ROOT + path.sep)) {
    throw new HttpError(400, 'Invalid storage key.', 'BAD_PATH');
  }
  return resolved;
}

export async function writeObject(key, bytes) {
  const target = absolutePath(key);
  const dir = path.dirname(target);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = `${target}.tmp-${randomUUID()}`;
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

export async function readObject(key) {
  return fs.readFile(absolutePath(key));
}

export async function readVerifiedObject(key, expectedSha256 = null) {
  const bytes = await readObject(key);
  if (expectedSha256) {
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expectedSha256) {
      throw new HttpError(500, 'Stored file integrity check failed.', 'STORAGE_CORRUPT');
    }
  }
  return bytes;
}

export async function deleteObject(key) {
  await fs.rm(absolutePath(key), { force: true });
}

export async function usedBytes(client, userId) {
  const result = await client.query(
    'select coalesce(sum(size), 0)::bigint as used from files where owner_id = $1 and deleted_at is null',
    [userId],
  );
  return Number(result.rows[0]?.used || 0);
}

export async function enforceQuota(client, userId, additionalBytes) {
  const used = await usedBytes(client, userId);
  if (used + additionalBytes > config.userQuotaBytes) {
    throw new HttpError(413, 'Storage quota reached. Delete files before uploading more.', 'QUOTA_EXCEEDED');
  }
  return { used, quota: config.userQuotaBytes };
}

/** Remove a project's stored objects. Database rows cascade separately. */
export async function purgeProjectStorage(userId, projectId) {
  const directory = path.dirname(absolutePath(storageKey(userId, projectId, randomUUID())));
  await fs.rm(directory, { recursive: true, force: true });
}

export async function createDownloadToken({ fileId, userId }) {
  const id = randomUUID();
  await query(
    'insert into download_tokens (id, file_id, user_id, expires_at) values ($1,$2,$3,$4)',
    [id, fileId, userId, new Date(Date.now() + config.downloadTokenTtlMs).toISOString()],
  );
  return { token: id, expiresInMs: config.downloadTokenTtlMs };
}

export async function consumeDownloadToken(token, userId) {
  assertId(token, 'download token');
  const redeemed = await one(
    `update download_tokens
        set used_at = now()
      where id = $1
        and user_id = $2
        and used_at is null
        and expires_at > now()
      returning file_id`,
    [token, userId],
  );
  if (redeemed?.file_id) return redeemed.file_id;

  const existing = await one(
    'select expires_at, used_at from download_tokens where id = $1 and user_id = $2',
    [token, userId],
  );
  if (existing && !existing.used_at && new Date(existing.expires_at).getTime() <= Date.now()) {
    throw new HttpError(410, 'Download link has expired.', 'EXPIRED_DOWNLOAD');
  }
  throw new HttpError(404, 'Download link is invalid or has expired.', 'BAD_DOWNLOAD');
}

/**
 * Existing shared artefacts from earlier builds are quarantined, never adopted
 * automatically. An administrator must migrate them explicitly.
 */
export async function quarantineLegacyData(dirs) {
  const moved = [];
  for (const dir of dirs) {
    try {
      const info = await fs.stat(dir);
      if (!info.isDirectory()) continue;
      const target = path.join(QUARANTINE_ROOT, `legacy-${new Date().toISOString().replace(/[:.]/g, '-')}-${path.basename(dir)}`);
      await fs.mkdir(QUARANTINE_ROOT, { recursive: true, mode: 0o700 });
      await fs.rename(dir, target);
      moved.push({ from: dir, to: target });
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error('[storage] could not quarantine', dir, error.message);
      }
    }
  }
  return moved;
}
