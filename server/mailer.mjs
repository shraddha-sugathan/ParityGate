import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { config, getAppBaseUrl } from './config.mjs';
import { query } from './db.mjs';
import { HttpError } from './http.mjs';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PLACEHOLDER_RE = /^(your[-_]|replace[-_]|change[-_]?me|<.*>|example|none|todo)/i;
const TRANSIENT_CODES = new Set(['ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE']);
const AUTH_CODES = new Set(['EAUTH']);

let lastDelivery = { mode: 'unconfigured', at: null, status: null };
let cachedHealth = null;
let cachedTransportKey = '';
let cachedTransporter = null;

function isPlaceholder(value) {
  return !value || PLACEHOLDER_RE.test(value.trim());
}

function normalizedAppPassword(raw) {
  // Google displays 16-char App Passwords in four groups separated by spaces.
  return String(raw || '').replace(/\s+/g, '');
}

export function validateMailConfig() {
  const issues = [];
  const smtpHost = config.smtpHost;
  const sender = config.gmailSenderEmail;
  const appPassword = normalizedAppPassword(config.gmailAppPassword);
  const clientId = config.gmailClientId;
  const clientSecret = config.gmailClientSecret;
  const refreshToken = config.gmailRefreshToken;

  try {
    getAppBaseUrl();
  } catch (error) {
    issues.push(error.message);
  }

  // Controlled SMTP test mode is allowed only outside production.
  if (smtpHost) {
    if (config.isProduction) {
      issues.push('SMTP_HOST override is disabled in production; configure Gmail SMTP or OAuth2.');
      return { configured: false, mode: 'misconfigured', status: 'misconfigured', issues };
    }
    if (sender && !EMAIL_RE.test(sender)) {
      issues.push('GMAIL_SENDER_EMAIL is not a valid email address.');
      return { configured: false, mode: 'misconfigured', status: 'misconfigured', issues };
    }
    return {
      configured: issues.length === 0,
      mode: issues.length === 0 ? 'smtp_test' : 'misconfigured',
      status: issues.length === 0 ? 'configured' : 'misconfigured',
      issues,
    };
  }

  // HTTPS email API (works where outbound SMTP ports are blocked, e.g. Render free tier).
  if (String(process.env.BREVO_API_KEY || '').trim()) {
    if (!sender || !EMAIL_RE.test(sender)) issues.push('GMAIL_SENDER_EMAIL must be a valid address verified as a sender in Brevo.');
    return issues.length
      ? { configured: false, mode: 'misconfigured', status: 'misconfigured', issues }
      : { configured: true, mode: 'brevo_api', status: 'configured', issues: [] };
  }

  const hasAnyGmail = Boolean(sender || appPassword || clientId || clientSecret || refreshToken);
  if (!hasAnyGmail) {
    return { configured: false, mode: 'unconfigured', status: 'unconfigured', issues: ['Gmail credentials are not configured.'] };
  }

  if (!sender || !EMAIL_RE.test(sender)) {
    issues.push('GMAIL_SENDER_EMAIL must be a valid Gmail address.');
  }

  const hasOAuthPartial = Boolean(clientId || clientSecret || refreshToken);
  const hasOAuthComplete = Boolean(clientId && clientSecret && refreshToken);
  const hasAppPassword = Boolean(appPassword && !isPlaceholder(appPassword));

  if (appPassword && isPlaceholder(appPassword)) {
    issues.push('GMAIL_APP_PASSWORD contains a placeholder value.');
  }
  if (hasOAuthPartial && !hasOAuthComplete) {
    issues.push('Gmail OAuth2 requires GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_REFRESH_TOKEN.');
  }
  if (!hasAppPassword && !hasOAuthComplete) {
    issues.push('Provide GMAIL_APP_PASSWORD (recommended) or complete Gmail OAuth2 credentials.');
  }

  if (issues.length > 0) {
    return { configured: false, mode: 'misconfigured', status: 'misconfigured', issues };
  }

  const mode = hasAppPassword ? 'gmail_smtp' : 'gmail_oauth2';
  return { configured: true, mode, status: 'configured', issues: [] };
}

export function mailMode() {
  return validateMailConfig().mode;
}

function transportSignature() {
  const state = validateMailConfig();
  if (!state.configured) return `${state.mode}:none`;
  if (state.mode === 'smtp_test') {
    return `smtp_test:${config.smtpHost}:${config.smtpPort}:${config.smtpSecure}:${config.smtpUser}:${config.emailSmtpTimeoutMs}`;
  }
  return `${state.mode}:${config.gmailSenderEmail}:${config.emailSmtpTimeoutMs}:${Boolean(config.gmailAppPassword)}`;
}

/** Minimal nodemailer-compatible transport that sends through Brevo's HTTPS API. */
function brevoTransport() {
  const base = process.env.BREVO_API_URL || 'https://api.brevo.com/v3';
  const headers = () => ({ 'api-key': String(process.env.BREVO_API_KEY).trim(), 'content-type': 'application/json', accept: 'application/json' });
  const fail = (status, body) => {
    const error = new Error(`Brevo API ${status}: ${String(body).slice(0, 200)}`);
    if (status === 401 || status === 403) error.code = 'EAUTH';
    else if (status === 429) error.responseCode = 421;
    else if (status >= 500) error.responseCode = 450;
    else error.responseCode = 550;
    return error;
  };
  const call = async (path, init) => {
    let response;
    try {
      response = await fetch(`${base}${path}`, { ...init, headers: headers(), signal: AbortSignal.timeout(config.emailSmtpTimeoutMs) });
    } catch (cause) {
      const error = new Error('Brevo API unreachable');
      error.code = 'ETIMEDOUT';
      throw error;
    }
    const text = await response.text();
    if (!response.ok) throw fail(response.status, text);
    try { return JSON.parse(text); } catch { return {}; }
  };
  return {
    async sendMail({ to, subject, text, html }) {
      const result = await call('/smtp/email', {
        method: 'POST',
        body: JSON.stringify({
          sender: { name: config.gmailFromName.replace(/["\r\n<>]/g, '').trim() || 'Parity', email: config.gmailSenderEmail },
          to: [{ email: to }],
          subject,
          textContent: text,
          ...(html ? { htmlContent: html } : {}),
        }),
      });
      return { messageId: result.messageId || 'brevo' };
    },
    async verify() {
      await call('/account', { method: 'GET' });
      return true;
    },
    close() {},
  };
}

function getTransporter() {
  const validation = validateMailConfig();
  if (!validation.configured) {
    const code = validation.mode === 'misconfigured' ? 'MAIL_MISCONFIGURED' : 'MAIL_NOT_CONFIGURED';
    throw new HttpError(
      503,
      'Email delivery is not configured on the server. Contact an administrator.',
      code,
    );
  }

  if (validation.mode === 'brevo_api') {
    return { transporter: brevoTransport(), mode: validation.mode };
  }

  const sig = transportSignature();
  if (cachedTransporter && cachedTransportKey === sig) {
    return { transporter: cachedTransporter, mode: validation.mode };
  }

  const timeout = config.emailSmtpTimeoutMs;
  let transporter;
  if (validation.mode === 'smtp_test') {
    const transportOpts = {
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
      tls: { rejectUnauthorized: false },
    };
    if (config.smtpUser && config.smtpPass) {
      transportOpts.auth = { user: config.smtpUser, pass: config.smtpPass };
    }
    transporter = nodemailer.createTransport(transportOpts);
  } else if (validation.mode === 'gmail_smtp') {
    transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      },
      auth: {
        user: config.gmailSenderEmail,
        pass: normalizedAppPassword(config.gmailAppPassword),
      },
    });
  } else {
    transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      },
      auth: {
        type: 'OAuth2',
        user: config.gmailSenderEmail,
        clientId: config.gmailClientId,
        clientSecret: config.gmailClientSecret,
        refreshToken: config.gmailRefreshToken,
      },
    });
  }

  cachedTransporter = transporter;
  cachedTransportKey = sig;
  return { transporter, mode: validation.mode };
}

export function resetMailerCache() {
  if (cachedTransporter && typeof cachedTransporter.close === 'function') {
    try {
      cachedTransporter.close();
    } catch {
      /* ignore */
    }
  }
  cachedTransporter = null;
  cachedTransportKey = '';
  cachedHealth = null;
}

function classifySmtpError(error) {
  const code = String(error?.code || '');
  const responseCode = Number(error?.responseCode || 0);
  if (AUTH_CODES.has(code) || responseCode === 535 || responseCode === 534) {
    return { retryable: false, errorCode: 'MAIL_AUTH_FAILED', status: 503, message: 'Email delivery authentication failed. Contact an administrator.' };
  }
  if (responseCode === 421 || responseCode === 454 || responseCode === 450) {
    return { retryable: true, errorCode: 'MAIL_RATE_LIMITED', status: 503, message: 'The email service is temporarily busy. Please try again in a few moments.' };
  }
  if (TRANSIENT_CODES.has(code) || (responseCode >= 400 && responseCode < 500)) {
    return { retryable: true, errorCode: 'MAIL_UNAVAILABLE', status: 503, message: 'The email service is temporarily unavailable. Please try again shortly.' };
  }
  return { retryable: false, errorCode: 'MAIL_DELIVERY_FAILED', status: 502, message: 'The email could not be delivered right now. Please try again later.' };
}

async function recordDeliveryLog({ userId = null, purpose = 'system', provider, status, attempts, errorCode = null }) {
  try {
    await query(
      `insert into email_delivery_logs (id, user_id, purpose, provider, status, attempts, error_code)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [randomUUID(), userId, purpose, provider, status, attempts, errorCode],
    );
  } catch (error) {
    console.error('[mail] failed to persist delivery log:', error.message);
  }
}

function formatFromHeader() {
  const sender = config.gmailSenderEmail || (config.smtpHost ? 'no-reply@parity.local' : '');
  const name = config.gmailFromName.replace(/["\r\n<>]/g, '').trim() || 'Parity';
  return `"${name}" <${sender}>`;
}

export async function sendMail({ to, subject, text, html, userId = null, purpose = 'system' }) {
  const { transporter, mode } = getTransporter();
  const maxAttempts = 1 + config.emailMaxRetries;
  let lastClassified = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attempts = attempt;
    try {
      const info = await transporter.sendMail({
        from: formatFromHeader(),
        to,
        subject,
        text,
        ...(html ? { html } : {}),
      });
      lastDelivery = { mode, at: new Date().toISOString(), status: 'SENT' };
      cachedHealth = { ok: true, configured: true, provider: mode, status: 'connected', checkedAt: lastDelivery.at, sig: transportSignature() };
      console.info(`[mail] sent purpose=${purpose} provider=${mode} attempts=${attempt} messageId=${String(info?.messageId || 'n/a')}`);
      await recordDeliveryLog({ userId, purpose, provider: mode, status: 'SENT', attempts: attempt });
      return { delivered: true, mode, attempts: attempt };
    } catch (error) {
      lastClassified = classifySmtpError(error);
      console.error(`[mail] attempt=${attempt}/${maxAttempts} failed purpose=${purpose} provider=${mode} code=${lastClassified.errorCode}`);
      if (!lastClassified.retryable || attempt === maxAttempts) break;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }

  lastDelivery = { mode, at: new Date().toISOString(), status: 'FAILED' };
  cachedHealth = { ok: false, configured: true, provider: mode, status: 'unavailable', checkedAt: lastDelivery.at, errorCode: lastClassified.errorCode, sig: transportSignature() };
  await recordDeliveryLog({
    userId,
    purpose,
    provider: mode,
    status: 'FAILED',
    attempts,
    errorCode: lastClassified.errorCode,
  });
  throw new HttpError(lastClassified.status, lastClassified.message, lastClassified.errorCode);
}

export async function checkEmailHealth({ fresh = false } = {}) {
  const validation = validateMailConfig();
  const sig = transportSignature();
  const nowIso = new Date().toISOString();

  if (!validation.configured) {
    return {
      ok: false,
      configured: false,
      provider: validation.mode,
      status: validation.mode,
      checkedAt: nowIso,
      message:
        validation.mode === 'misconfigured'
          ? 'Email provider configuration is incomplete or invalid.'
          : 'Email provider is not configured.',
      lastDelivery,
    };
  }

  if (!fresh && cachedHealth && cachedHealth.sig === sig && Date.now() - Date.parse(cachedHealth.checkedAt) < 30_000) {
    const { sig: _sig, ...rest } = cachedHealth;
    return { ...rest, lastDelivery };
  }

  try {
    const { transporter, mode } = getTransporter();
    await transporter.verify();
    cachedHealth = { ok: true, configured: true, provider: mode, status: 'connected', checkedAt: nowIso, sig };
    return {
      ok: true,
      configured: true,
      provider: mode,
      status: 'connected',
      checkedAt: nowIso,
      lastDelivery,
    };
  } catch (error) {
    const classified = classifySmtpError(error);
    cachedHealth = { ok: false, configured: true, provider: validation.mode, status: 'unavailable', checkedAt: nowIso, errorCode: classified.errorCode, sig };
    return {
      ok: false,
      configured: true,
      provider: validation.mode,
      status: 'unavailable',
      errorCode: classified.errorCode,
      message: classified.message,
      checkedAt: nowIso,
      lastDelivery,
    };
  }
}

export function mailDiagnostics() {
  const validation = validateMailConfig();
  return {
    mode: validation.mode,
    configured: validation.configured,
    status: validation.status,
    issues: validation.configured ? [] : validation.issues,
    lastDelivery,
  };
}