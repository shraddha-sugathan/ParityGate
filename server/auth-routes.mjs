import { randomUUID } from 'node:crypto';
import { config, getAppBaseUrl } from './config.mjs';
import { one, query, withUser } from './db.mjs';
import {
  authenticateCredentials,
  consumeAuthToken,
  createSession,
  findUserByEmail,
  hashPassword,
  invalidateTokenById,
  issueAuthToken,
  normalizeEmail,
  publicUser,
  registerUser,
  requireAuth,
  revokeAllSessions,
  revokeSession,
  rollbackUnverifiedRegistration,
  sessionFromRequest,
  validatePassword,
  verifyPassword,
  sha256,
} from './auth.mjs';
import { audit } from './audit.mjs';
import {
  HttpError,
  buildCookie,
  clearCookie,
  clientIp,
  isSecureRequest,
  readBody,
  send,
} from './http.mjs';
import { enforceRateLimit, rateLimit } from './ratelimit.mjs';
import { mailMode, sendMail, validateMailConfig } from './mailer.mjs';
import { buildPasswordResetEmail, buildVerificationEmail } from './email-templates.mjs';
import { purgeProjectStorage } from './storage.mjs';

function buildActionUrl(pathname, token) {
  const url = new URL(pathname, `${getAppBaseUrl()}/`);
  url.searchParams.set('token', token);
  return url.toString();
}

function setSessionCookies(res, req, session) {
  const secure = session.secure;
  res.setHeader('set-cookie', [
    buildCookie(config.sessionCookie, session.token, { maxAgeSeconds: session.maxAgeSeconds, secure }),
    buildCookie(config.csrfCookie, session.csrf, { maxAgeSeconds: session.maxAgeSeconds, secure, httpOnly: false }),
  ]);
}

function clearSessionCookies(res, req) {
  const secure = isSecureRequest(req);
  res.setHeader('set-cookie', [clearCookie(config.sessionCookie, secure), clearCookie(config.csrfCookie, secure)]);
}

function assertMailConfigured() {
  const mailState = validateMailConfig();
  if (!mailState.configured) {
    throw new HttpError(
      503,
      'Email delivery is not configured on the server. Contact an administrator.',
      mailState.mode === 'misconfigured' ? 'MAIL_MISCONFIGURED' : 'MAIL_NOT_CONFIGURED',
    );
  }
}

function enforceCooldown(res, key, cooldownSeconds, lastSentAt = null) {
  if (cooldownSeconds <= 0) return;
  if (lastSentAt) {
    const elapsedMs = Date.now() - new Date(lastSentAt).getTime();
    const remaining = Math.ceil((cooldownSeconds * 1000 - elapsedMs) / 1000);
    if (remaining > 0) {
      res.setHeader('retry-after', String(remaining));
      throw new HttpError(429, `Please wait ${remaining} seconds before requesting another email.`, 'COOLDOWN');
    }
  }
  const check = rateLimit(key, 1, cooldownSeconds * 1000);
  if (!check.allowed) {
    res.setHeader('retry-after', String(check.retryAfter));
    throw new HttpError(429, `Please wait ${check.retryAfter} seconds before requesting another email.`, 'COOLDOWN');
  }
}

export async function handleAuthApi(req, res, url) {
  const path = url.pathname;
  const ip = clientIp(req);

  /* ------------------------------- register ------------------------------- */
  if (path === '/api/auth/register' && req.method === 'POST') {
    enforceRateLimit(res, `register:${ip}`, 20, 3600_000, 'Too many registration attempts. Try again later.');
    const body = await readBody(req);
    const normalized = normalizeEmail(body.email);
    validatePassword(body.password);
    enforceRateLimit(res, `register-email:${normalized}`, 5, 3600_000, 'Too many registration attempts for this email. Try again later.');

    assertMailConfigured();

    const expiryMinutes = config.emailVerificationTokenExpiryMinutes;
    const expiryMs = expiryMinutes * 60_000;
    const existing = await findUserByEmail(normalized);

    if (existing) {
      await audit({
        actorId: existing.id,
        actorRole: existing.role,
        action: 'AUTH_REGISTER_DUPLICATE',
        resourceType: 'user',
        resourceId: existing.id,
        ip,
        outcome: 'IGNORED',
        metadata: { emailVerified: Boolean(existing.email_verified) },
      });

      if (!existing.email_verified) {
        const cooldownSec = config.emailResendCooldownSeconds;
        const lastSent = existing.last_verification_sent_at ? new Date(existing.last_verification_sent_at).getTime() : 0;
        if (!lastSent || Date.now() - lastSent >= cooldownSec * 1000) {
          const { token, tokenId } = await issueAuthToken(existing, 'verify_email', expiryMs, { ip, isResend: true });
          const link = buildActionUrl('/verify-email', token);
          const emailMsg = buildVerificationEmail({ verificationUrl: link, expiryMinutes });
          try {
            await sendMail({
              to: existing.email,
              subject: emailMsg.subject,
              text: emailMsg.text,
              html: emailMsg.html,
              userId: existing.id,
              purpose: 'verify_email',
            });
          } catch (error) {
            await invalidateTokenById(tokenId).catch(() => {});
            throw error;
          }
        }
      }

      return send(
        res,
        201,
        {
          ok: true,
          verificationRequired: config.requireEmailVerification,
          expiresInMinutes: expiryMinutes,
          cooldownSeconds: config.emailResendCooldownSeconds,
          mailMode: mailMode(),
          message: 'If this email address is eligible for registration, a verification email has been sent.',
          user: { email: normalized, role: 'USER', emailVerified: false },
        },
        { 'cache-control': 'no-store' },
      );
    }

    const user = await registerUser({ email: normalized, password: body.password, req, aiConsent: body.aiConsent === true });
    const { token, tokenId } = await issueAuthToken(user, 'verify_email', expiryMs, { ip });
    const link = buildActionUrl('/verify-email', token);
    const emailMsg = buildVerificationEmail({ verificationUrl: link, expiryMinutes });
    try {
      await sendMail({
        to: user.email,
        subject: emailMsg.subject,
        text: emailMsg.text,
        html: emailMsg.html,
        userId: user.id,
        purpose: 'verify_email',
      });
    } catch (error) {
      await invalidateTokenById(tokenId).catch(() => {});
      await rollbackUnverifiedRegistration(user.id).catch(() => {});
      await audit({
        actorId: user.id,
        actorRole: user.role,
        action: 'AUTH_EMAIL_SEND_FAILED',
        resourceType: 'user',
        resourceId: user.id,
        ip,
        outcome: 'FAILURE',
        metadata: { purpose: 'verify_email', code: error?.code || 'MAIL_FAILED' },
      });
      throw error;
    }

    await audit({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_VERIFICATION_SENT',
      resourceType: 'user',
      resourceId: user.id,
      ip,
      outcome: 'SUCCESS',
    });

    return send(
      res,
      201,
      {
        ok: true,
        verificationRequired: config.requireEmailVerification,
        expiresInMinutes: expiryMinutes,
        cooldownSeconds: config.emailResendCooldownSeconds,
        mailMode: mailMode(),
        message: 'If this email address is eligible for registration, a verification email has been sent.',
        user: { email: user.email, role: 'USER', emailVerified: false },
      },
      { 'cache-control': 'no-store' },
    );
  }

  /* -------------------------------- verify -------------------------------- */
  if (path === '/api/auth/verify-email' && req.method === 'POST') {
    enforceRateLimit(res, `verify:${ip}`, 20, 15 * 60_000, 'Too many verification attempts. Try again shortly.');
    const body = await readBody(req);
    if (body.userId !== undefined || body.user_id !== undefined || body.email !== undefined) {
      await audit({
        action: 'AUTH_EMAIL_VERIFY_FAILED',
        resourceType: 'auth_token',
        ip,
        outcome: 'DENIED',
        metadata: { reason: 'identity_parameter_rejected' },
      });
      throw new HttpError(400, 'Email verification identifies the account solely from the token.', 'INVALID_VERIFICATION_REQUEST');
    }

    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (token) {
      enforceRateLimit(res, `verify-tok:${sha256(token).slice(0, 16)}`, 10, 15 * 60_000, 'Too many verification attempts for this token.');
    }

    const activeSession = await sessionFromRequest(req);
    if (activeSession) {
      const peek = token.length >= 20
        ? await one('select user_id from auth_tokens where token_hash = $1', [sha256(token)])
        : null;
      if (peek && peek.user_id !== activeSession.user.id) {
        await audit({
          actorId: activeSession.user.id,
          actorRole: activeSession.user.role,
          action: 'AUTH_EMAIL_VERIFY_FAILED',
          resourceType: 'user',
          resourceId: peek.user_id,
          ip,
          outcome: 'DENIED',
          metadata: { reason: 'cross_account_session_mismatch' },
        });
        throw new HttpError(403, 'You cannot verify another user account while signed in.', 'FORBIDDEN');
      }
    }

    const consumed = await consumeAuthToken(token, 'verify_email');
    if (consumed.status !== 'OK') {
      await audit({
        actorId: consumed.userId || null,
        action: 'AUTH_EMAIL_VERIFY_FAILED',
        resourceType: 'auth_token',
        resourceId: consumed.userId || null,
        ip,
        outcome: 'FAILURE',
        metadata: { reason: consumed.reason },
      });
      if (consumed.status === 'EXPIRED') {
        throw new HttpError(410, 'This verification link has expired. Request a new verification email.', 'TOKEN_EXPIRED');
      }
      if (consumed.status === 'USED' || consumed.status === 'REVOKED') {
        throw new HttpError(400, 'This verification link has already been used or replaced by a newer link.', 'TOKEN_USED');
      }
      throw new HttpError(400, 'This verification link is invalid.', 'BAD_TOKEN');
    }

    await audit({
      actorId: consumed.user.id,
      actorRole: consumed.user.role,
      action: 'AUTH_EMAIL_VERIFIED',
      resourceType: 'user',
      resourceId: consumed.user.id,
      ip,
      outcome: 'SUCCESS',
    });
    return send(res, 200, { ok: true, emailVerified: true });
  }

  if (path === '/api/auth/verify-email/resend' && req.method === 'POST') {
    enforceRateLimit(res, `verify-resend-ip:${ip}`, 10, 3600_000, 'Too many verification email requests. Try again later.');
    const body = await readBody(req);
    if (body.userId !== undefined || body.user_id !== undefined) {
      throw new HttpError(403, 'You can only request a verification email for your own account.', 'FORBIDDEN');
    }

    const existingSession = await sessionFromRequest(req);
    let targetEmail = '';
    if (existingSession) {
      const authed = await requireAuth(req, { write: true, allowUnverified: true });
      if (body.email !== undefined) {
        const requested = normalizeEmail(body.email);
        if (requested !== authed.user.email.toLowerCase()) {
          await audit({
            actorId: authed.user.id,
            actorRole: authed.user.role,
            action: 'AUTH_VERIFICATION_RESEND',
            ip,
            outcome: 'DENIED',
            metadata: { reason: 'cross_account_resend_denied' },
          });
          throw new HttpError(403, 'You can only request a verification email for your own account.', 'FORBIDDEN');
        }
      }
      if (authed.user.emailVerified) {
        return send(res, 200, { ok: true, alreadyVerified: true, message: 'Your email address is already verified.' });
      }
      targetEmail = authed.user.email;
    } else {
      targetEmail = normalizeEmail(body.email);
    }

    enforceRateLimit(
      res,
      `verify-resend-email:${targetEmail}`,
      5,
      3600_000,
      'Too many verification email requests for this email. Try again later.',
    );
    const user = await findUserByEmail(targetEmail);
    enforceCooldown(res, `verify-cooldown:${targetEmail}`, config.emailResendCooldownSeconds, user?.last_verification_sent_at);

    assertMailConfigured();

    if (user && !user.email_verified) {
      const expiryMinutes = config.emailVerificationTokenExpiryMinutes;
      const { token, tokenId } = await issueAuthToken(user, 'verify_email', expiryMinutes * 60_000, { ip, isResend: true });
      const link = buildActionUrl('/verify-email', token);
      const emailMsg = buildVerificationEmail({ verificationUrl: link, expiryMinutes });
      try {
        await sendMail({
          to: user.email,
          subject: emailMsg.subject,
          text: emailMsg.text,
          html: emailMsg.html,
          userId: user.id,
          purpose: 'verify_email',
        });
      } catch (error) {
        await invalidateTokenById(tokenId).catch(() => {});
        await audit({
          actorId: user.id,
          actorRole: user.role,
          action: 'AUTH_EMAIL_SEND_FAILED',
          resourceType: 'user',
          resourceId: user.id,
          ip,
          outcome: 'FAILURE',
          metadata: { purpose: 'verify_email_resend', code: error?.code || 'MAIL_FAILED' },
        });
        throw error;
      }
      await audit({
        actorId: user.id,
        actorRole: user.role,
        action: 'AUTH_VERIFICATION_RESEND',
        resourceType: 'user',
        resourceId: user.id,
        ip,
        outcome: 'SUCCESS',
      });
    } else {
      await audit({
        actorId: user?.id || null,
        actorRole: user?.role || null,
        action: 'AUTH_VERIFICATION_RESEND',
        resourceType: 'user',
        resourceId: user?.id || null,
        ip,
        outcome: 'IGNORED',
        metadata: { reason: user ? 'already_verified' : 'unknown_email' },
      });
    }

    return send(res, 200, {
      ok: true,
      cooldownSeconds: config.emailResendCooldownSeconds,
      mailMode: mailMode(),
      message: 'If an unverified account exists for that email address, a new verification link has been sent.',
    });
  }

  /* --------------------------------- login -------------------------------- */
  if (path === '/api/auth/login' && req.method === 'POST') {
    enforceRateLimit(res, `login-ip:${ip}`, 30, 5 * 60_000, 'Too many sign-in attempts from this address. Try again in a few minutes.');
    const body = await readBody(req);
    const emailKey = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 320) : 'unknown';
    enforceRateLimit(res, `login-user:${emailKey}`, 10, 5 * 60_000, 'Too many sign-in attempts for this account. Try again in a few minutes.');

    const user = await authenticateCredentials({ email: body.email, password: body.password, req });
    if (config.requireEmailVerification && !user.email_verified) {
      await audit({
        actorId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        resourceType: 'user',
        resourceId: user.id,
        ip,
        outcome: 'DENIED',
        metadata: { reason: 'email_unverified' },
      });
      throw new HttpError(403, 'Verify your email address before signing in.', 'EMAIL_UNVERIFIED');
    }
    const session = await createSession(user, req, res, { secure: isSecureRequest(req) });
    setSessionCookies(res, req, session);
    await audit({ actorId: user.id, actorRole: user.role, action: 'AUTH_LOGIN', resourceType: 'user', resourceId: user.id, ip, metadata: { email: user.email } });
    return send(res, 200, { ok: true, user: publicUser(user), csrfToken: session.csrf, expiresInMs: session.maxAgeSeconds * 1000 });
  }

  /* -------------------------------- session ------------------------------- */
  if (path === '/api/auth/session' && req.method === 'GET') {
    const session = await requireAuth(req);
    return send(res, 200, { ok: true, user: publicUser({ ...session.user, created_at: session.user.createdAt }), csrfToken: session.csrfToken });
  }

  if (path === '/api/auth/logout' && req.method === 'POST') {
    const session = await requireAuth(req, { write: true, allowUnverified: true });
    await revokeSession(session.id);
    clearSessionCookies(res, req);
    await audit({ actorId: session.user.id, actorRole: session.user.role, action: 'AUTH_LOGOUT', outcome: 'SUCCESS', ip });
    return send(res, 200, { ok: true });
  }

  /* ---------------------------- password reset ---------------------------- */
  if (path === '/api/auth/password/forgot' && req.method === 'POST') {
    enforceRateLimit(res, `forgot:${ip}`, 10, 3600_000, 'Too many password reset requests. Try again later.');
    const body = await readBody(req);
    let email = '';
    try {
      email = normalizeEmail(body.email);
    } catch {
      email = '';
    }
    if (email) {
      enforceRateLimit(res, `forgot-email:${email}`, 5, 3600_000, 'Too many password reset requests for this email. Try again later.');
      const user = await findUserByEmail(email);
      enforceCooldown(res, `forgot-cooldown:${email}`, config.emailResendCooldownSeconds, user?.last_password_reset_sent_at);
      assertMailConfigured();

      if (user && user.status === 'ACTIVE') {
        const expiryMinutes = config.passwordResetTokenExpiryMinutes;
        const { token, tokenId } = await issueAuthToken(user, 'reset_password', expiryMinutes * 60_000, { ip });
        const link = buildActionUrl('/reset-password', token);
        const emailMsg = buildPasswordResetEmail({ resetUrl: link, expiryMinutes });
        try {
          await sendMail({
            to: user.email,
            subject: emailMsg.subject,
            text: emailMsg.text,
            html: emailMsg.html,
            userId: user.id,
            purpose: 'reset_password',
          });
        } catch (error) {
          await invalidateTokenById(tokenId).catch(() => {});
          await audit({
            actorId: user.id,
            actorRole: user.role,
            action: 'AUTH_EMAIL_SEND_FAILED',
            resourceType: 'user',
            resourceId: user.id,
            ip,
            outcome: 'FAILURE',
            metadata: { purpose: 'reset_password', code: error?.code || 'MAIL_FAILED' },
          });
          throw error;
        }
        await audit({
          actorId: user.id,
          actorRole: user.role,
          action: 'AUTH_RESET_REQUESTED',
          resourceType: 'user',
          resourceId: user.id,
          ip,
          outcome: 'SUCCESS',
        });
      } else {
        await audit({
          actorId: user?.id || null,
          action: 'AUTH_RESET_REQUESTED',
          resourceType: 'user',
          resourceId: user?.id || null,
          ip,
          outcome: 'IGNORED',
          metadata: { reason: user ? 'account_disabled' : 'unknown_email' },
        });
      }
    }
    // Same response whether or not the account exists.
    return send(res, 200, {
      ok: true,
      message: 'If an account exists for that address, a reset link has been sent.',
      mailMode: mailMode(),
    });
  }

  if (path === '/api/auth/password/reset' && req.method === 'POST') {
    enforceRateLimit(res, `reset:${ip}`, 15, 3600_000, 'Too many password reset attempts. Try again later.');
    const body = await readBody(req);
    validatePassword(body.password);
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (token) {
      enforceRateLimit(res, `reset-tok:${sha256(token).slice(0, 16)}`, 10, 15 * 60_000, 'Too many reset attempts for this token.');
    }
    const consumed = await consumeAuthToken(token, 'reset_password');
    if (consumed.status !== 'OK') {
      await audit({
        actorId: consumed.userId || null,
        action: 'AUTH_RESET_FAILED',
        resourceType: 'auth_token',
        resourceId: consumed.userId || null,
        ip,
        outcome: 'FAILURE',
        metadata: { reason: consumed.reason },
      });
      if (consumed.status === 'EXPIRED') {
        throw new HttpError(410, 'This reset link has expired. Request a new password reset.', 'TOKEN_EXPIRED');
      }
      if (consumed.status === 'USED' || consumed.status === 'REVOKED') {
        throw new HttpError(400, 'This reset link has already been used or replaced.', 'TOKEN_USED');
      }
      throw new HttpError(400, 'This reset link is invalid.', 'BAD_TOKEN');
    }
    const user = consumed.user;
    await query('update users set password_hash = $2, password_changed_at = now(), updated_at = now() where id = $1', [
      user.id,
      await hashPassword(body.password),
    ]);
    await revokeAllSessions(user.id);
    await audit({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_PASSWORD_RESET',
      resourceType: 'user',
      resourceId: user.id,
      ip,
      outcome: 'SUCCESS',
    });
    clearSessionCookies(res, req);
    return send(res, 200, { ok: true });
  }

  if (path === '/api/auth/password/change' && req.method === 'POST') {
    const session = await requireAuth(req, { write: true });
    const body = await readBody(req);
    validatePassword(body.newPassword);
    const user = await one('select * from users where id = $1', [session.user.id]);
    if (!(await verifyPassword(String(body.currentPassword || ''), user.password_hash))) {
      throw new HttpError(401, 'Current password is incorrect.', 'BAD_CREDENTIALS');
    }
    await query('update users set password_hash = $2, password_changed_at = now(), updated_at = now() where id = $1', [
      user.id,
      await hashPassword(body.newPassword),
    ]);
    await revokeAllSessions(user.id, session.id);
    await audit({ actorId: user.id, actorRole: user.role, action: 'AUTH_PASSWORD_CHANGED', resourceType: 'user', resourceId: user.id, ip: clientIp(req) });
    return send(res, 200, { ok: true });
  }

  /* ------------------------------- sessions ------------------------------- */
  if (path === '/api/auth/sessions' && req.method === 'GET') {
    const session = await requireAuth(req);
    const rows = await query(
      'select id, created_at, last_seen_at, expires_at, ip, user_agent from sessions where user_id = $1 and revoked_at is null and expires_at > now() order by last_seen_at desc',
      [session.user.id],
    );
    return send(res, 200, {
      ok: true,
      sessions: rows.rows.map((row) => ({ ...row, current: row.id === session.id })),
    });
  }

  const sessionMatch = /^\/api\/auth\/sessions\/([0-9a-f-]{36})$/i.exec(path);
  if (sessionMatch && req.method === 'DELETE') {
    const session = await requireAuth(req, { write: true });
    const rows = await query('select id from sessions where id = $1 and user_id = $2', [sessionMatch[1], session.user.id]);
    if (!rows.rows[0]) throw new HttpError(404, 'Session not found.', 'NOT_FOUND');
    await revokeSession(sessionMatch[1]);
    await audit({ actorId: session.user.id, action: 'AUTH_SESSION_REVOKED', resourceId: sessionMatch[1], outcome: 'SUCCESS', ip: clientIp(req) });
    if (sessionMatch[1] === session.id) clearSessionCookies(res, req);
    return send(res, 200, { ok: true });
  }

  /* -------------------------------- account ------------------------------- */
  if (path === '/api/auth/account' && req.method === 'DELETE') {
    const session = await requireAuth(req, { write: true });
    const body = await readBody(req);
    const user = await one('select * from users where id = $1', [session.user.id]);
    if (!(await verifyPassword(String(body.password || ''), user.password_hash))) {
      throw new HttpError(401, 'Password is incorrect.', 'BAD_CREDENTIALS');
    }
    const projects = await query('select id from projects where owner_id = $1', [user.id]);
    for (const project of projects.rows) {
      await purgeProjectStorage(user.id, project.id).catch(() => {});
    }
    await query('delete from users where id = $1', [user.id]);
    clearSessionCookies(res, req);
    await audit({ actorId: user.id, actorRole: user.role, action: 'ACCOUNT_DELETED', resourceType: 'user', resourceId: user.id, ip: clientIp(req), outcome: 'SUCCESS' });
    return send(res, 200, { ok: true });
  }

  if (path === '/api/auth/account' && req.method === 'PATCH') {
    const session = await requireAuth(req, { write: true });
    const body = await readBody(req);
    if (body.aiConsent !== undefined) {
      await query('update users set ai_consent_at = case when $2 then now() else null end, updated_at = now() where id = $1', [
        session.user.id,
        Boolean(body.aiConsent),
      ]);
      await audit({ actorId: session.user.id, action: 'ACCOUNT_AI_CONSENT', outcome: 'SUCCESS', ip: clientIp(req), metadata: { aiConsent: Boolean(body.aiConsent) } });
    }
    const user = await one('select * from users where id = $1', [session.user.id]);
    return send(res, 200, { ok: true, user: { ...publicUser(user), aiConsent: Boolean(user.ai_consent_at) } });
  }

  if (path === '/api/auth/account' && req.method === 'GET') {
    const session = await requireAuth(req);
    const user = await one('select * from users where id = $1', [session.user.id]);
    const usage = await withUser(session.user, async (client) => {
      const result = await client.query(
        `select
           (select coalesce(sum(size),0)::bigint from files where owner_id = $1 and deleted_at is null) as used,
           (select count(*)::int from projects where owner_id = $1 and deleted_at is null) as projects`,
        [session.user.id],
      );
      return result.rows[0];
    });
    return send(res, 200, {
      ok: true,
      user: { ...publicUser(user), aiConsent: Boolean(user.ai_consent_at) },
      storage: { usedBytes: Number(usage.used), quotaBytes: Number(user.storage_quota_bytes), projects: usage.projects },
      mailMode: mailMode(),
    });
  }

  if (path === '/api/auth/audit' && req.method === 'GET') {
    const session = await requireAuth(req);
    const rows = await withUser(session.user, (client) =>
      client.query(
        `select id, action, resource_type, resource_id, project_id, outcome, metadata, created_at
           from audit_events where actor_id = $1 order by created_at desc limit 200`,
        [session.user.id],
      ),
    );
    return send(res, 200, { ok: true, events: rows.rows });
  }

  return false;
}

export const __testables = { sha256, randomUUID };
