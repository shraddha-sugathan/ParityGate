/**
 * Comprehensive email verification, Gmail/SMTP integration, and password reset tests.
 *
 * Uses a real local RFC-5321 SMTP test server (mode: smtp_test) and an isolated
 * PostgreSQL database. Distinguishes controlled test SMTP delivery from live
 * production Gmail SMTP (smtp.gmail.com).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ADMIN_BASE, APP_PASSWORD, APP_ROLE, adminQuery, makeClient } from './helpers.mjs';
import { startSmtpTestServer } from './smtp-test-server.mjs';

const DB_NAME = `parity_email_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

test('Parity email verification & password reset suite', async (t) => {
  const smtp = await startSmtpTestServer();
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'parity-email-'));

  const capturedLogs = [];
  const origConsole = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };
  for (const level of ['log', 'info', 'warn', 'error']) {
    console[level] = (...args) => {
      capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };
  }

  let server;
  let base;
  let adminClient;
  let mailer;
  let ratelimit;
  let configMod;
  const observedSecrets = [];
  const observedTokens = [];

  try {
    await adminQuery(`create database "${DB_NAME}"`);
    process.env.DATABASE_URL = `postgres://${APP_ROLE}:${APP_PASSWORD}@127.0.0.1:5432/${DB_NAME}`;
    process.env.MIGRATION_DATABASE_URL = ADMIN_BASE.replace(/\/postgres$/, `/${DB_NAME}`);
    process.env.PARITYGATE_DATA_DIR = dataDir;
    process.env.NODE_ENV = 'development';
    process.env.PARITYGATE_REQUIRE_EMAIL_VERIFICATION = '1';
    process.env.PARITYGATE_BOOTSTRAP_ADMIN_EMAIL = 'admin-verify@example.com';
    process.env.COOKIE_SECURE = '0';
    process.env.APP_BASE_URL = 'http://127.0.0.1:5273';
    process.env.EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES = '30';
    process.env.PASSWORD_RESET_TOKEN_EXPIRY_MINUTES = '30';
    process.env.EMAIL_RESEND_COOLDOWN_SECONDS = '60';
    process.env.EMAIL_MAX_RETRIES = '1';
    process.env.EMAIL_SMTP_TIMEOUT_MS = '3000';
    process.env.SMTP_HOST = smtp.host;
    process.env.SMTP_PORT = String(smtp.port);
    process.env.SMTP_SECURE = '0';
    process.env.GMAIL_SENDER_EMAIL = 'parity-noreply@example.com';

    const db = await import('../server/db.mjs');
    await db.initDb();
    await db.provisionAppRole({ adminUrl: process.env.MIGRATION_DATABASE_URL, role: APP_ROLE, password: APP_PASSWORD });
    await db.closeDb();

    mailer = await import('../server/mailer.mjs');
    ratelimit = await import('../server/ratelimit.mjs');
    configMod = await import('../server/config.mjs');

    const { createServer } = await import('../server/index.mjs');
    server = await createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    adminClient = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
    await adminClient.connect();

    await t.test('1-3. registration creates unverified user, sends branded SMTP email with 30-min verification link', async () => {
      smtp.clear();
      const alice = makeClient(() => base, smtp);
      const reg = await alice.register('alice.verify@example.com', 'CorrectHorse123');
      assert.equal(reg.verificationRequired, true);
      assert.equal(reg.expiresInMinutes, 30);
      assert.equal(reg.mailMode, 'smtp_test', 'controlled test SMTP must be distinguished from production gmail_smtp');
      assert.equal(reg.verificationToken, undefined, 'token must never be returned to frontend');

      const dbUser = (await adminClient.query('select * from users where email = $1', ['alice.verify@example.com'])).rows[0];
      assert.ok(dbUser);
      assert.equal(dbUser.email_verified, false);
      assert.equal(dbUser.email_verified_at, null);

      const tokenRow = (await adminClient.query('select * from auth_tokens where user_id = $1 and purpose = $2', [dbUser.id, 'verify_email'])).rows[0];
      assert.ok(tokenRow);
      assert.equal(tokenRow.used_at, null);

      const delivered = smtp.latestFor('alice.verify@example.com');
      assert.ok(delivered, 'verification email must be delivered via SMTP');
      assert.equal(delivered.subject, 'Verify your email address — Parity');
      assert.match(delivered.html, /PARITY/i);
      assert.match(delivered.html, /30 minutes/i);
      assert.match(delivered.html, /ignore this email/i);
      assert.match(delivered.text, /http:\/\/127\.0\.0\.1:5273\/verify-email\?token=[A-Za-z0-9_-]{32,}/);
      assert.ok(!delivered.html.includes('CorrectHorse123'), 'password must never appear in email');
      assert.ok(!delivered.html.includes(dbUser.id), 'internal user ID must never appear in email');

      const token = smtp.extractToken('alice.verify@example.com', 'verify-email');
      assert.ok(token);
      observedTokens.push(token);
      assert.notEqual(tokenRow.token_hash, token, 'only token hash may be stored in database');
    });

    await t.test('3b. production HTTPS enforcement validates APP_BASE_URL and startup Gmail config', async () => {
      const prevEnv = process.env.NODE_ENV;
      const prevBase = process.env.APP_BASE_URL;
      const prevSmtp = process.env.SMTP_HOST;
      const prevPass = process.env.GMAIL_APP_PASSWORD;
      try {
        process.env.NODE_ENV = 'production';
        process.env.APP_BASE_URL = 'http://insecure.parity.example';
        delete process.env.SMTP_HOST;
        process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
        const prodCheck = mailer.validateMailConfig();
        assert.equal(prodCheck.configured, false);
        assert.match(prodCheck.issues.join(' '), /https:\/\//i);

        process.env.APP_BASE_URL = 'https://parity.example';
        const gmailCheck = mailer.validateMailConfig();
        assert.equal(gmailCheck.configured, true);
        assert.equal(gmailCheck.mode, 'gmail_smtp');
      } finally {
        process.env.NODE_ENV = prevEnv;
        process.env.APP_BASE_URL = prevBase;
        process.env.SMTP_HOST = prevSmtp;
        if (prevPass === undefined) delete process.env.GMAIL_APP_PASSWORD;
        else process.env.GMAIL_APP_PASSWORD = prevPass;
        mailer.resetMailerCache();
      }
    });

    await t.test('11-12 & 4. unverified login restricted, verification succeeds, verified login permitted', async () => {
      const alice = makeClient(() => base, smtp);
      const blockedLogin = await alice.login('alice.verify@example.com', 'CorrectHorse123');
      assert.equal(blockedLogin.status, 403);
      assert.equal(blockedLogin.data.code, 'EMAIL_UNVERIFIED');

      // Protected endpoints reject unauthenticated / unverified caller
      const protectedCheck = await alice.req('/api/projects');
      assert.equal(protectedCheck.status, 401);

      const token = smtp.extractToken('alice.verify@example.com', 'verify-email');
      const verifyRes = await alice.req('/api/auth/verify-email', { method: 'POST', body: { token } });
      assert.equal(verifyRes.status, 200);
      assert.equal(verifyRes.data.emailVerified, true);

      const dbUser = (await adminClient.query('select email_verified, email_verified_at from users where email = $1', ['alice.verify@example.com'])).rows[0];
      assert.equal(dbUser.email_verified, true);
      assert.ok(dbUser.email_verified_at, 'verification timestamp must be recorded');

      const login = await alice.login('alice.verify@example.com', 'CorrectHorse123');
      assert.equal(login.status, 200);
      const projects = await alice.req('/api/projects');
      assert.equal(projects.status, 200);

      // Defense-in-depth: if user becomes unverified in DB, existing session is blocked from protected resources
      await adminClient.query('update users set email_verified = false where email = $1', ['alice.verify@example.com']);
      const blockedSession = await alice.req('/api/projects');
      assert.equal(blockedSession.status, 403);
      assert.equal(blockedSession.data.code, 'EMAIL_UNVERIFIED');
      await adminClient.query('update users set email_verified = true where email = $1', ['alice.verify@example.com']);
    });

    await t.test('5 & 7. invalid token and reuse of consumed token rejected (including concurrent replay)', async () => {
      const client = makeClient(() => base, smtp);
      const invalid = await client.req('/api/auth/verify-email', {
        method: 'POST',
        body: { token: 'invalid-token-format-12345678901234567890' },
      });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.data.code, 'BAD_TOKEN');

      const reusedToken = observedTokens[0];
      const reuse = await client.req('/api/auth/verify-email', {
        method: 'POST',
        body: { token: reusedToken },
      });
      assert.equal(reuse.status, 400);
      assert.equal(reuse.data.code, 'TOKEN_USED');

      // Concurrent replay race on a fresh user
      await client.register('race@example.com', 'CorrectHorse123');
      const raceToken = smtp.extractToken('race@example.com', 'verify-email');
      observedTokens.push(raceToken);
      const [r1, r2] = await Promise.all([
        client.req('/api/auth/verify-email', { method: 'POST', body: { token: raceToken } }),
        client.req('/api/auth/verify-email', { method: 'POST', body: { token: raceToken } }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, [200, 400], 'exactly one concurrent replay request may succeed');
    });

    await t.test('6. expired verification token rejected', async () => {
      const client = makeClient(() => base, smtp);
      await client.register('expired@example.com', 'CorrectHorse123');
      const token = smtp.extractToken('expired@example.com', 'verify-email');
      observedTokens.push(token);

      await adminClient.query(
        `update auth_tokens set expires_at = now() - interval '1 minute'
          where user_id = (select id from users where email = $1)`,
        ['expired@example.com'],
      );

      const res = await client.req('/api/auth/verify-email', { method: 'POST', body: { token } });
      assert.equal(res.status, 410);
      assert.equal(res.data.code, 'TOKEN_EXPIRED');

      const dbUser = (await adminClient.query('select email_verified from users where email = $1', ['expired@example.com'])).rows[0];
      assert.equal(dbUser.email_verified, false);
    });

    await t.test('8. verification of another user account rejected', async () => {
      const userA = makeClient(() => base, smtp);
      const userB = makeClient(() => base, smtp);
      await userA.register('targeta@example.com', 'CorrectHorse123');
      const tokenA = smtp.extractToken('targeta@example.com', 'verify-email');
      observedTokens.push(tokenA);

      await userB.signUpAndLogin('attackerb@example.com');
      const userBRow = (await adminClient.query('select id from users where email = $1', ['attackerb@example.com'])).rows[0];

      // Parameter manipulation rejected
      const tamper1 = await userB.req('/api/auth/verify-email', {
        method: 'POST',
        body: { token: tokenA, userId: userBRow.id },
      });
      assert.equal(tamper1.status, 400);
      assert.equal(tamper1.data.code, 'INVALID_VERIFICATION_REQUEST');

      // Authenticated cross-account verify attempt rejected without consuming User A token
      const tamper2 = await userB.req('/api/auth/verify-email', {
        method: 'POST',
        body: { token: tokenA },
      });
      assert.equal(tamper2.status, 403);

      // Authenticated User B cannot resend verification for User A
      const tamperResend = await userB.req('/api/auth/verify-email/resend', {
        method: 'POST',
        body: { email: 'targeta@example.com' },
      });
      assert.equal(tamperResend.status, 403);

      // User A's token is still intact and verifies User A
      const okA = await userA.req('/api/auth/verify-email', { method: 'POST', body: { token: tokenA } });
      assert.equal(okA.status, 200);
    });

    await t.test('9 & 10. resend cooldown enforced, old token invalidated, anti-enumeration preserved', async () => {
      const client = makeClient(() => base, smtp);
      await client.register('resend@example.com', 'CorrectHorse123');
      const firstToken = smtp.extractToken('resend@example.com', 'verify-email');
      observedTokens.push(firstToken);

      // Immediate resend hits 60s cooldown
      const tooSoon = await client.req('/api/auth/verify-email/resend', {
        method: 'POST',
        body: { email: 'resend@example.com' },
      });
      assert.equal(tooSoon.status, 429);
      assert.equal(tooSoon.data.code, 'COOLDOWN');

      // Unknown email returns identical privacy-preserving 200, and second call hits same cooldown (no enumeration)
      const unknown1 = await client.req('/api/auth/verify-email/resend', {
        method: 'POST',
        body: { email: 'does-not-exist@example.com' },
      });
      assert.equal(unknown1.status, 200);
      const unknown2 = await client.req('/api/auth/verify-email/resend', {
        method: 'POST',
        body: { email: 'does-not-exist@example.com' },
      });
      assert.equal(unknown2.status, 429);

      // Simulate cooldown elapsed in DB + limiter
      await adminClient.query(
        "update users set last_verification_sent_at = now() - interval '65 seconds' where email = $1",
        ['resend@example.com'],
      );
      ratelimit.resetRateLimits();

      const resendOk = await client.req('/api/auth/verify-email/resend', {
        method: 'POST',
        body: { email: 'resend@example.com' },
      });
      assert.equal(resendOk.status, 200);
      const secondToken = smtp.extractToken('resend@example.com', 'verify-email');
      observedTokens.push(secondToken);
      assert.notEqual(secondToken, firstToken);

      // Duplicate registration does not reveal account existence or overwrite password
      const dup = await client.req('/api/auth/register', {
        method: 'POST',
        body: { email: 'resend@example.com', password: 'DifferentPassword999' },
      });
      assert.equal(dup.status, 201);

      // Old token must be invalidated
      const oldTry = await client.req('/api/auth/verify-email', { method: 'POST', body: { token: firstToken } });
      assert.equal(oldTry.status, 400);
      assert.equal(oldTry.data.code, 'TOKEN_USED');

      // New token succeeds
      const newTry = await client.req('/api/auth/verify-email', { method: 'POST', body: { token: secondToken } });
      assert.equal(newTry.status, 200);

      // Original password still works (duplicate registration did not overwrite it)
      const loginOrig = await client.login('resend@example.com', 'CorrectHorse123');
      assert.equal(loginOrig.status, 200);
    });

    await t.test('13 & 14. password reset delivery, token isolation, session revocation, and expiration', async () => {
      ratelimit.resetRateLimits();
      const client = makeClient(() => base, smtp);
      await client.signUpAndLogin('resetuser@example.com');
      const beforeSession = await client.req('/api/auth/session');
      assert.equal(beforeSession.status, 200);

      smtp.clear();
      const forgot = await client.req('/api/auth/password/forgot', {
        method: 'POST',
        body: { email: 'resetuser@example.com' },
      });
      assert.equal(forgot.status, 200);
      assert.equal(forgot.data.resetToken, undefined, 'reset token must never be returned in API response');

      const mail = smtp.latestFor('resetuser@example.com');
      assert.ok(mail);
      assert.equal(mail.subject, 'Reset your Parity password');
      const resetToken = smtp.extractToken('resetuser@example.com', 'reset-password');
      assert.ok(resetToken);
      observedTokens.push(resetToken);

      // Token isolation: reset token cannot verify email
      const wrongPurpose = await client.req('/api/auth/verify-email', {
        method: 'POST',
        body: { token: resetToken },
      });
      assert.equal(wrongPurpose.status, 400);
      assert.equal(wrongPurpose.data.code, 'BAD_TOKEN');

      // Complete password reset
      const resetRes = await client.req('/api/auth/password/reset', {
        method: 'POST',
        body: { token: resetToken, password: 'NewCorrectHorse456' },
      });
      assert.equal(resetRes.status, 200);

      // Prior session must be revoked
      const afterSession = await client.req('/api/auth/session');
      assert.equal(afterSession.status, 401);

      // Old password fails, new password works
      const oldPw = await client.login('resetuser@example.com', 'CorrectHorse123');
      assert.equal(oldPw.status, 401);
      const newPw = await client.login('resetuser@example.com', 'NewCorrectHorse456');
      assert.equal(newPw.status, 200);

      // Reset token expiration
      await adminClient.query(
        "update users set last_password_reset_sent_at = now() - interval '65 seconds' where email = $1",
        ['resetuser@example.com'],
      );
      ratelimit.resetRateLimits();
      await client.req('/api/auth/password/forgot', {
        method: 'POST',
        body: { email: 'resetuser@example.com' },
      });
      const expResetToken = smtp.extractToken('resetuser@example.com', 'reset-password');
      observedTokens.push(expResetToken);
      await adminClient.query(
        `update auth_tokens set expires_at = now() - interval '1 minute'
          where user_id = (select id from users where email = $1) and purpose = 'reset_password' and used_at is null`,
        ['resetuser@example.com'],
      );
      const expiredReset = await client.req('/api/auth/password/reset', {
        method: 'POST',
        body: { token: expResetToken, password: 'AnotherPassword789' },
      });
      assert.equal(expiredReset.status, 410);
      assert.equal(expiredReset.data.code, 'TOKEN_EXPIRED');
    });

    await t.test('15. Gmail/SMTP transient retry and outage handled safely', async () => {
      ratelimit.resetRateLimits();
      const client = makeClient(() => base, smtp);

      // Transient 421 on first DATA attempt -> retries without creating duplicate active tokens
      smtp.setFailMode('flaky_once');
      await client.register('retry@example.com', 'CorrectHorse123');
      const retryTokens = (
        await adminClient.query(
          `select id from auth_tokens where user_id = (select id from users where email = $1) and purpose = 'verify_email' and invalidated_at is null`,
          ['retry@example.com'],
        )
      ).rows;
      assert.equal(retryTokens.length, 1, 'retries must not create multiple valid tokens');

      // Persistent outage -> fails safely, rolls back initial unverified user, health reports unavailable
      smtp.setFailMode('421');
      mailer.resetMailerCache();
      const healthDown = await client.req('/api/health/email?fresh=1');
      assert.equal(healthDown.status, 503);
      assert.equal(healthDown.data.ok, false);
      assert.equal(healthDown.data.status, 'unavailable');

      const outageReg = await client.req('/api/auth/register', {
        method: 'POST',
        body: { email: 'outage@example.com', password: 'CorrectHorse123', aiConsent: true },
      });
      assert.equal(outageReg.status, 503);
      assert.equal(outageReg.data.code, 'MAIL_RATE_LIMITED');

      const outageUser = (await adminClient.query('select * from users where email = $1', ['outage@example.com'])).rows[0];
      assert.equal(outageUser, undefined, 'failed initial delivery must not leave a stuck unverified account');

      smtp.setFailMode(null);
      mailer.resetMailerCache();
      const healthUp = await client.req('/api/health/email?fresh=1');
      assert.equal(healthUp.status, 200);
      assert.equal(healthUp.data.ok, true);
    });

    await t.test('16. missing Gmail configuration handled safely', async () => {
      ratelimit.resetRateLimits();
      const prevHost = process.env.SMTP_HOST;
      const prevSender = process.env.GMAIL_SENDER_EMAIL;
      const prevPass = process.env.GMAIL_APP_PASSWORD;
      try {
        delete process.env.SMTP_HOST;
        delete process.env.GMAIL_SENDER_EMAIL;
        delete process.env.GMAIL_APP_PASSWORD;
        mailer.resetMailerCache();

        const client = makeClient(() => base, smtp);
        const health = await client.req('/api/health/email?fresh=1');
        assert.equal(health.status, 503);
        assert.equal(health.data.configured, false);
        assert.equal(health.data.provider, 'unconfigured');

        const reg = await client.req('/api/auth/register', {
          method: 'POST',
          body: { email: 'noconfig@example.com', password: 'CorrectHorse123' },
        });
        assert.equal(reg.status, 503);
        assert.equal(reg.data.code, 'MAIL_NOT_CONFIGURED');

        // Partial config -> misconfigured
        process.env.GMAIL_SENDER_EMAIL = 'onlysender@gmail.com';
        const partial = await client.req('/api/health/email?fresh=1');
        assert.equal(partial.status, 503);
        assert.equal(partial.data.provider, 'misconfigured');
      } finally {
        process.env.SMTP_HOST = prevHost;
        process.env.GMAIL_SENDER_EMAIL = prevSender;
        if (prevPass === undefined) delete process.env.GMAIL_APP_PASSWORD;
        else process.env.GMAIL_APP_PASSWORD = prevPass;
        mailer.resetMailerCache();
      }
    });

    await t.test('17. rate limits enforced across verify-email and resend', async () => {
      ratelimit.resetRateLimits();
      const client = makeClient(() => base, smtp);
      let limited = false;
      for (let i = 0; i < 25; i += 1) {
        const res = await client.req('/api/auth/verify-email', {
          method: 'POST',
          body: { token: `nonexistent_token_value_${String(i).padStart(20, '0')}` },
        });
        if (res.status === 429) {
          limited = true;
          break;
        }
      }
      assert.ok(limited, 'verify-email must enforce rate limits');
      ratelimit.resetRateLimits();
    });

    await t.test('18. no credentials or plaintext tokens exposed in logs, DB audit, or responses', async () => {
      observedSecrets.push(process.env.GMAIL_SENDER_EMAIL, configMod.config.appDbRole);
      const joinedLogs = capturedLogs.join('\n');
      for (const token of observedTokens) {
        assert.ok(!joinedLogs.includes(token), 'plaintext verification/reset token must never appear in logs');
      }

      const auditRows = (await adminClient.query('select action, outcome, metadata from audit_events')).rows;
      const auditJson = JSON.stringify(auditRows);
      for (const token of observedTokens) {
        assert.ok(!auditJson.includes(token), 'plaintext token must never appear in audit_events');
      }
      assert.ok(!auditJson.includes('CorrectHorse123'));

      const deliveryRows = (await adminClient.query('select * from email_delivery_logs')).rows;
      assert.ok(deliveryRows.length >= 1, 'delivery outcomes must be logged');
      const deliveryJson = JSON.stringify(deliveryRows);
      for (const token of observedTokens) {
        assert.ok(!deliveryJson.includes(token));
      }

      const client = makeClient(() => base, smtp);
      const pubHealth = await client.req('/api/health');
      assert.equal(pubHealth.status, 200);
      assert.ok(!JSON.stringify(pubHealth.data).includes('parity-noreply@example.com'), 'public health must not expose sender address');
    });
  } finally {
    for (const [level, fn] of Object.entries(origConsole)) console[level] = fn;
    await adminClient?.end().catch(() => {});
    if (server) await new Promise((resolve) => server.close(resolve));
    await smtp.close();
    const db = await import('../server/db.mjs');
    await db.closeDb();
    mailer?.resetMailerCache();
    await adminQuery(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${DB_NAME}'`).catch(() => {});
    await adminQuery(`drop database if exists "${DB_NAME}"`).catch(() => {});
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});
