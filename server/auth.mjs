import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.mjs';
import { getPool, one, query } from './db.mjs';
import { clientIp, HttpError } from './http.mjs';
import { audit } from './audit.mjs';

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';

export const PASSWORD_MIN_LENGTH = 12;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60_000;

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, n, r, p, salt, digest] = String(stored).split('$');
    if (scheme !== 'scrypt' || !salt || !digest) return false;
    const expected = Buffer.from(digest, 'base64');
    const actual = await scryptAsync(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: SCRYPT.maxmem,
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    throw new HttpError(400, `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`, 'WEAK_PASSWORD');
  }
  if (password.length > 512) throw new HttpError(400, 'Password is too long.', 'WEAK_PASSWORD');
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw new HttpError(400, 'Password must contain at least one letter and one number.', 'WEAK_PASSWORD');
  }
}

export function normalizeEmail(email) {
  const value = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) || value.length > 254) {
    throw new HttpError(400, 'A valid email address is required.', 'BAD_EMAIL');
  }
  return value;
}

/* --------------------------------- sessions -------------------------------- */

const cookieValue = (token) => sha256(token);

export async function createSession(user, req, res, { secure }) {
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(24).toString('base64url');
  const id = randomUUID();
  const now = Date.now();
  await query(
    `insert into sessions (id, user_id, token_hash, csrf_token, created_at, last_seen_at, expires_at, ip, user_agent)
     values ($1,$2,$3,$4,now(),now(),$5,$6,$7)`,
    [
      id,
      user.id,
      cookieValue(token),
      csrf,
      new Date(now + config.sessionIdleMs).toISOString(),
      clientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 300),
    ],
  );
  return { token, csrf, id, secure, maxAgeSeconds: Math.floor(config.sessionIdleMs / 1000) };
}

export async function sessionFromRequest(req) {
  const cookies = parseCookieHeader(req);
  const token = cookies[config.sessionCookie];
  if (!token || token.length < 20) return null;
  const row = await one(
    `select s.id, s.user_id, s.csrf_token, s.created_at, s.last_seen_at, s.expires_at, s.revoked_at,
            u.email, u.role, u.status, u.email_verified, u.storage_quota_bytes
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1`,
    [cookieValue(token)],
  );
  if (!row) return null;
  const now = Date.now();
  const absoluteDeadline = new Date(row.created_at).getTime() + config.sessionAbsoluteMs;
  if (row.revoked_at || new Date(row.expires_at).getTime() <= now || absoluteDeadline <= now) return null;
  if (row.status !== 'ACTIVE') return null;

  let expiresAt = new Date(row.expires_at).getTime();
  if (now - new Date(row.last_seen_at).getTime() > 5 * 60_000) {
    expiresAt = Math.min(absoluteDeadline, now + config.sessionIdleMs);
    await query('update sessions set last_seen_at = now(), expires_at = $2 where id = $1', [
      row.id,
      new Date(expiresAt).toISOString(),
    ]);
  }
  return {
    id: row.id,
    csrfToken: row.csrf_token,
    user: {
      id: row.user_id,
      email: row.email,
      role: row.role,
      emailVerified: row.email_verified,
      storageQuotaBytes: Number(row.storage_quota_bytes),
    },
  };
}

function parseCookieHeader(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

export async function revokeSession(sessionId) {
  await query('update sessions set revoked_at = now() where id = $1 and revoked_at is null', [sessionId]);
}

export async function revokeAllSessions(userId, exceptSessionId = null) {
  await query(
    'update sessions set revoked_at = now() where user_id = $1 and revoked_at is null and ($2::text is null or id <> $2)',
    [userId, exceptSessionId],
  );
}

export async function requireAuth(req, { write = false, allowUnverified = false } = {}) {
  const session = await sessionFromRequest(req);
  if (!session) throw new HttpError(401, 'Authentication required.', 'UNAUTHENTICATED');
  if (config.requireEmailVerification && !allowUnverified && !session.user.emailVerified) {
    throw new HttpError(403, 'Verify your email address before accessing Parity.', 'EMAIL_UNVERIFIED');
  }
  if (write) {
    const header = req.headers['x-csrf-token'];
    const provided = typeof header === 'string' ? header : '';
    const expected = session.csrfToken;
    const ok =
      provided.length === expected.length &&
      provided.length > 0 &&
      timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
    if (!ok) throw new HttpError(403, 'The request could not be verified. Refresh the page and try again.', 'CSRF');
  }
  return session;
}

export function hasRole(user, roles) {
  return roles.includes(user.role);
}

export async function requireRole(req, roles) {
  const session = await requireAuth(req, { write: true });
  if (!hasRole(session.user, roles)) {
    throw new HttpError(403, 'Your account does not have permission for this action.', 'FORBIDDEN');
  }
  return session;
}

/* --------------------------------- accounts -------------------------------- */

export async function findUserByEmail(email) {
  return one('select * from users where lower(email) = lower($1)', [email]);
}

export async function registerUser({ email, password, req, aiConsent = false }) {
  const normalized = normalizeEmail(email);
  validatePassword(password);
  const existing = await findUserByEmail(normalized);
  if (existing) throw new HttpError(409, 'An account with that email already exists.', 'EMAIL_IN_USE');

  const role = normalized === config.bootstrapAdminEmail && config.bootstrapAdminEmail ? 'ADMIN' : 'USER';
  const user = {
    id: randomUUID(),
    email: normalized,
    role,
    passwordHash: await hashPassword(password),
  };
  try {
    await query(
      `insert into users (id, email, password_hash, role, storage_quota_bytes, email_verified, ai_consent_at)
       values ($1,$2,$3,$4,$5,$6,case when $7 then now() else null end)`,
      [user.id, user.email, user.passwordHash, user.role, config.userQuotaBytes, false, Boolean(aiConsent)],
    );
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, 'An account with that email already exists.', 'EMAIL_IN_USE');
    throw error;
  }
  await audit({
    actorId: user.id,
    actorRole: user.role,
    action: 'AUTH_REGISTER',
    resourceType: 'user',
    resourceId: user.id,
    ip: clientIp(req),
    outcome: 'SUCCESS',
  });
  return user;
}

export async function recordLoginFailure(user, req) {
  if (!user) return;
  const attempts = Number(user.failed_login_count || 0) + 1;
  const lockedUntil = attempts >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MS).toISOString() : null;
  await query('update users set failed_login_count = $2, locked_until = $3, updated_at = now() where id = $1', [
    user.id,
    lockedUntil ? 0 : attempts,
    lockedUntil,
  ]);
  await audit({
    actorId: user.id,
    actorRole: user.role,
    action: 'AUTH_LOGIN',
    resourceType: 'user',
    resourceId: user.id,
    outcome: 'FAILURE',
    ip: clientIp(req),
    metadata: { reason: lockedUntil ? 'locked_after_failures' : 'bad_credentials' },
  });
}

export async function authenticateCredentials({ email, password, req }) {
  let normalized = '';
  try {
    normalized = normalizeEmail(email);
  } catch {
    await verifyPassword(String(password || 'x'), DUMMY_HASH);
    throw new HttpError(401, 'Invalid email or password.', 'BAD_CREDENTIALS');
  }
  const user = await findUserByEmail(normalized);
  if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    await audit({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN',
      outcome: 'DENIED',
      ip: clientIp(req),
      metadata: { reason: 'account_locked' },
    });
    throw new HttpError(429, 'Too many failed sign-in attempts. Try again later.', 'LOCKED');
  }
  const valid = await verifyPassword(String(password || ''), user?.password_hash || DUMMY_HASH);
  if (!user || !valid || user.status !== 'ACTIVE') {
    await recordLoginFailure(user, req);
    throw new HttpError(401, 'Invalid email or password.', 'BAD_CREDENTIALS');
  }
  // Successful login clears the failure counter. A new session id is always
  // created, which prevents session fixation.
  await query(
    'update users set failed_login_count = 0, locked_until = null, last_login_at = now(), updated_at = now() where id = $1',
    [user.id],
  );
  return user;
}

const TOKEN_FORMAT_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function isValidTokenFormat(token) {
  return typeof token === 'string' && TOKEN_FORMAT_RE.test(token);
}

export async function issueAuthToken(user, purpose, ttlMs, { ip = null, isResend = false } = {}) {
  const token = randomBytes(32).toString('base64url');
  const tokenId = randomUUID();
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query(
      'update auth_tokens set invalidated_at = now() where user_id = $1 and purpose = $2 and used_at is null and invalidated_at is null',
      [user.id, purpose],
    );
    await client.query(
      `insert into auth_tokens (id, user_id, purpose, token_hash, expires_at, requested_ip)
       values ($1,$2,$3,$4,$5,$6)`,
      [tokenId, user.id, purpose, cookieValue(token), expiresAt, ip],
    );
    if (purpose === 'verify_email') {
      await client.query(
        `update users
            set last_verification_sent_at = now(),
                verification_resend_count = verification_resend_count + case when $2 then 1 else 0 end,
                updated_at = now()
          where id = $1`,
        [user.id, Boolean(isResend)],
      );
    } else if (purpose === 'reset_password') {
      await client.query(
        'update users set last_password_reset_sent_at = now(), updated_at = now() where id = $1',
        [user.id],
      );
    }
    await client.query('commit');
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    client.release();
  }
  return { token, tokenId, expiresAt };
}

export async function invalidateTokenById(tokenId) {
  if (!tokenId) return;
  await query('update auth_tokens set invalidated_at = now() where id = $1 and used_at is null and invalidated_at is null', [
    tokenId,
  ]);
}

export async function rollbackUnverifiedRegistration(userId) {
  if (!userId) return;
  await query('delete from users where id = $1 and email_verified = false', [userId]);
}

export async function consumeAuthToken(token, expectedPurpose) {
  if (!isValidTokenFormat(token)) {
    return { status: 'INVALID', reason: 'malformed', user: null, userId: null };
  }
  const tokenHash = cookieValue(token);
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const found = await client.query('select * from auth_tokens where token_hash = $1 for update', [tokenHash]);
    const row = found.rows[0];
    if (!row) {
      await client.query('commit');
      return { status: 'INVALID', reason: 'not_found', user: null, userId: null };
    }
    if (row.purpose !== expectedPurpose) {
      await client.query('commit');
      return { status: 'PURPOSE_MISMATCH', reason: 'purpose_mismatch', user: null, userId: row.user_id };
    }
    if (row.used_at) {
      await client.query('commit');
      return { status: 'USED', reason: 'already_used', user: null, userId: row.user_id };
    }
    if (row.invalidated_at) {
      await client.query('commit');
      return { status: 'REVOKED', reason: 'invalidated', user: null, userId: row.user_id };
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await client.query('commit');
      return { status: 'EXPIRED', reason: 'expired', user: null, userId: row.user_id };
    }
    const updated = await client.query(
      'update auth_tokens set used_at = now() where id = $1 and used_at is null and invalidated_at is null returning *',
      [row.id],
    );
    if (!updated.rows[0]) {
      await client.query('commit');
      return { status: 'USED', reason: 'concurrent_use', user: null, userId: row.user_id };
    }
    let userRow;
    if (expectedPurpose === 'verify_email') {
      const verified = await client.query(
        `update users
            set email_verified = true,
                email_verified_at = coalesce(email_verified_at, now()),
                updated_at = now()
          where id = $1
          returning *`,
        [row.user_id],
      );
      userRow = verified.rows[0];
    } else {
      const userRes = await client.query('select * from users where id = $1', [row.user_id]);
      userRow = userRes.rows[0];
    }
    await client.query('commit');
    if (!userRow) return { status: 'INVALID', reason: 'user_missing', user: null, userId: row.user_id };
    return { status: 'OK', reason: 'verified', user: userRow, userId: userRow.id };
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    client.release();
  }
}

export function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    // Accept both the database row shape and the in-memory session shape.
    emailVerified: Boolean(user.email_verified ?? user.emailVerified),
    emailVerifiedAt: user.email_verified_at ?? user.emailVerifiedAt ?? null,
    storageQuotaBytes: Number(user.storage_quota_bytes ?? user.storageQuotaBytes ?? config.userQuotaBytes),
    createdAt: user.created_at ?? user.createdAt ?? null,
  };
}

export async function pruneExpired() {
  await query('delete from sessions where expires_at < now() - interval \'1 day\'');
  await query('delete from auth_tokens where expires_at < now() - interval \'1 day\'');
  await query('delete from download_tokens where expires_at < now() - interval \'1 hour\'');
  await query('delete from rate_limits where reset_at < now()');
}
