import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const number = (value, fallback, { min = 1 } = {}) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
};

const list = (value, fallback) =>
  String(value || fallback)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const envStr = (key, fallback = '') => String(process.env[key] ?? fallback).trim();

export function getAppBaseUrl() {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  const fallback = vercelHost
    ? `https://${vercelHost}`
    : list(process.env.APP_ORIGIN, 'http://127.0.0.1:5273')[0] || 'http://127.0.0.1:5273';
  const raw = envStr('APP_BASE_URL') || fallback;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigError('APP_BASE_URL must be a valid http:// or https:// URL.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new ConfigError('APP_BASE_URL must use http:// or https://.');
  }
  if ((process.env.NODE_ENV === 'production' || process.env.VERCEL === '1') && parsed.protocol !== 'https:') {
    throw new ConfigError('APP_BASE_URL must use https:// in production so verification links are HTTPS-only.');
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

export const config = {
  root: ROOT,
  get env() {
    return process.env.NODE_ENV || (process.env.VERCEL === '1' ? 'production' : 'development');
  },
  get isVercel() {
    return process.env.VERCEL === '1';
  },
  get isProduction() {
    return process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  },
  port: Number(process.env.PORT || 8787),
  host: process.env.HOST || '127.0.0.1',
  get databaseUrl() {
    return process.env.DATABASE_URL || '';
  },
  // Optional owner/migration connection. The application itself should connect
  // with a non-superuser role, otherwise PostgreSQL row-level security is bypassed.
  get migrationDatabaseUrl() {
    return process.env.MIGRATION_DATABASE_URL || '';
  },
  appDbRole: process.env.PARITY_APP_DB_USER || 'parity_app',
  get dataDir() {
    if (process.env.PARITYGATE_DATA_DIR) return path.resolve(process.env.PARITYGATE_DATA_DIR);
    if (process.env.VERCEL === '1') return '/tmp/paritygate-data';
    return path.join(ROOT, 'paritygate-data');
  },
  get storageMode() {
    const explicit = envStr('PARITYGATE_STORAGE').toLowerCase();
    if (explicit === 'postgres' || explicit === 'filesystem') return explicit;
    return process.env.VERCEL === '1' ? 'postgres' : 'filesystem';
  },
  legacyDataDirs: [path.join(ROOT, 'paritygate-data-local')],

  sessionCookie: 'pg_session',
  csrfCookie: 'pg_csrf',
  sessionAbsoluteMs: number(process.env.SESSION_ABSOLUTE_HOURS, 12) * 3600_000,
  sessionIdleMs: number(process.env.SESSION_IDLE_MINUTES, 60) * 60_000,
  get cookieSecure() {
    if (process.env.COOKIE_SECURE === '1') return true;
    if (process.env.COOKIE_SECURE === '0') return false;
    return process.env.VERCEL === '1';
  },

  maxUploadBytes: number(process.env.PARITYGATE_MAX_UPLOAD_BYTES, 1_000_000),
  maxJsonBytes: number(process.env.PARITYGATE_MAX_JSON_BYTES, 2_500_000),
  userQuotaBytes: number(process.env.PARITYGATE_USER_QUOTA_BYTES, 100 * 1024 * 1024),
  maxFilesPerProject: number(process.env.PARITYGATE_MAX_FILES_PER_PROJECT, 200),
  maxProjectsPerUser: number(process.env.PARITYGATE_MAX_PROJECTS, 25),

  evidenceRetentionDays: number(process.env.EVIDENCE_RETENTION_DAYS, 365),
  downloadTokenTtlMs: 60_000,

  get bootstrapAdminEmail() {
    return (process.env.PARITYGATE_BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
  },
  get requireEmailVerification() {
    return process.env.PARITYGATE_REQUIRE_EMAIL_VERIFICATION !== '0';
  },

  // Email verification & password reset policy (read dynamically so tests and .env apply cleanly).
  get appBaseUrl() {
    return getAppBaseUrl();
  },
  get emailVerificationTokenExpiryMinutes() {
    return Math.min(10_080, number(process.env.EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES, 30));
  },
  get passwordResetTokenExpiryMinutes() {
    return Math.min(1_440, number(process.env.PASSWORD_RESET_TOKEN_EXPIRY_MINUTES, 30));
  },
  get emailResendCooldownSeconds() {
    return Math.min(3_600, number(process.env.EMAIL_RESEND_COOLDOWN_SECONDS, 60, { min: 0 }));
  },
  get emailSmtpTimeoutMs() {
    return Math.min(60_000, number(process.env.EMAIL_SMTP_TIMEOUT_MS, 10_000));
  },
  get emailMaxRetries() {
    return Math.min(5, number(process.env.EMAIL_MAX_RETRIES, 2, { min: 0 }));
  },

  // Gmail / SMTP configuration (secrets never exposed to frontend or logs).
  get gmailSenderEmail() {
    return envStr('GMAIL_SENDER_EMAIL');
  },
  get gmailAppPassword() {
    return envStr('GMAIL_APP_PASSWORD');
  },
  get gmailFromName() {
    return envStr('GMAIL_FROM_NAME', 'Parity') || 'Parity';
  },
  get gmailClientId() {
    return envStr('GMAIL_CLIENT_ID');
  },
  get gmailClientSecret() {
    return envStr('GMAIL_CLIENT_SECRET');
  },
  get gmailRefreshToken() {
    return envStr('GMAIL_REFRESH_TOKEN');
  },
  get smtpHost() {
    return envStr('SMTP_HOST');
  },
  get smtpPort() {
    return number(process.env.SMTP_PORT, 465);
  },
  get smtpSecure() {
    if (process.env.SMTP_SECURE === '0' || process.env.SMTP_SECURE === 'false') return false;
    if (process.env.SMTP_SECURE === '1' || process.env.SMTP_SECURE === 'true') return true;
    return this.smtpPort === 465;
  },
  get smtpUser() {
    return envStr('SMTP_USER');
  },
  get smtpPass() {
    return envStr('SMTP_PASS');
  },

  geminiTimeoutMs: number(process.env.GEMINI_TIMEOUT_MS, 45_000),
  allowUnsafeExecution: process.env.PARITYGATE_ALLOW_UNSANDBOXED_EXECUTION === '1',
  get sandboxMode() {
    const mode = envStr('PARITYGATE_SANDBOX', 'auto').toLowerCase();
    if (mode === 'auto') {
      if (envStr('PARITYGATE_RUNNER_URL')) return 'remote';
      if (process.env.VERCEL === '1') return 'vercel';
    }
    return mode || 'auto';
  },
  get vercelSnapshotId() {
    return envStr('PARITYGATE_VERCEL_SNAPSHOT_ID');
  },
  get remoteSandboxUrl() {
    return envStr('PARITYGATE_RUNNER_URL');
  },
  get remoteSandboxToken() {
    return envStr('PARITYGATE_RUNNER_TOKEN');
  },
  executionTimeoutMs: number(process.env.PARITYGATE_EXEC_TIMEOUT_MS, 7_000),
  compilationTimeoutMs: number(process.env.PARITYGATE_COMPILE_TIMEOUT_MS, 15_000),
  maxConcurrentExecutions: number(process.env.PARITYGATE_MAX_CONCURRENCY, 2),
  maxOutputBytes: number(process.env.PARITYGATE_MAX_OUTPUT_BYTES, 2_000_000),

  get allowedOrigins() {
    const origins = new Set(
      list(process.env.APP_ORIGIN, 'http://127.0.0.1:5273,http://localhost:5273,http://127.0.0.1:8787,http://localhost:8787'),
    );
    if (process.env.APP_BASE_URL) {
      try {
        origins.add(new URL(process.env.APP_BASE_URL).origin);
      } catch {
        /* validated in assertEnv */
      }
    }
    for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
      if (host) origins.add(`https://${host}`);
    }
    return [...origins];
  },
  get trustProxy() {
    return process.env.TRUST_PROXY === '1' || process.env.VERCEL === '1';
  },
  get rateLimitStore() {
    return envStr('RATE_LIMIT_STORE', 'memory').toLowerCase() === 'postgres' ? 'postgres' : 'memory';
  },
   get geminiApiKey() {
    return process.env.GEMINI_API_KEY || '';
  },
  get geminiModel() {
    return process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  },
};

export class ConfigError extends Error {}

/** Fail fast rather than silently running without durable multi-user storage. */
export function assertEnv() {
  const problems = [];
  if (!config.databaseUrl) {
    problems.push('DATABASE_URL is not set. Parity requires PostgreSQL (for example: postgres://user@127.0.0.1:5432/paritygate).');
  } else if (!/^postgres(ql)?:\/\//i.test(config.databaseUrl)) {
    problems.push('DATABASE_URL must be a postgres:// or postgresql:// connection string.');
  }
  if (config.isProduction && !config.cookieSecure) {
    problems.push('COOKIE_SECURE=1 is required in production so session cookies are HTTPS-only.');
  }
  try {
    getAppBaseUrl();
  } catch (error) {
    problems.push(error.message);
  }
  if (problems.length) throw new ConfigError(problems.join('\n'));
}
