import { config } from './config.mjs';

export class HttpError extends Error {
  constructor(status, message, code = undefined) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const baseHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'content-security-policy':
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; " +
    "img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
    "connect-src 'self'; form-action 'self'",
};

export function securityHeaders(secure) {
  const headers = { ...baseHeaders };
  if (secure) headers['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  return headers;
}

export function send(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export function isSecureRequest(req) {
  if (config.cookieSecure) return true;
  if (config.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https') return true;
  return Boolean(req.socket?.encrypted);
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      out[key] = part.slice(index + 1).trim();
    }
  }
  return out;
}

export function buildCookie(name, value, { maxAgeSeconds, secure, httpOnly = true, sameSite = 'Strict' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (typeof maxAgeSeconds === 'number') parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  return parts.join('; ');
}

export function clearCookie(name, secure) {
  return buildCookie(name, '', { maxAgeSeconds: 0, secure });
}

export function clientIp(req) {
  if (config.trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket?.remoteAddress || 'unknown';
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeParsedJson(value) {
  if (Array.isArray(value)) return value.map(sanitizeParsedJson);
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(value)) {
      if (UNSAFE_KEYS.has(key)) continue;
      clean[key] = sanitizeParsedJson(val);
    }
    return clean;
  }
  return value;
}

export function readBody(req, limit = config.maxJsonBytes) {
  if (req.readableEnded) {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && !Array.isArray(req.body)) {
      return Promise.resolve(sanitizeParsedJson(req.body));
    }
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
      if (!raw) return Promise.resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return Promise.reject(new HttpError(400, 'Request body must be a JSON object.', 'BAD_JSON'));
        }
        return Promise.resolve(sanitizeParsedJson(parsed));
      } catch {
        return Promise.reject(new HttpError(400, 'Invalid JSON request body.', 'BAD_JSON'));
      }
    }
    return Promise.resolve({});
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request body is too large.', 'BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'Request body must be a JSON object.', 'BAD_JSON'));
        }
        resolve(sanitizeParsedJson(parsed));
      } catch {
        reject(new HttpError(400, 'Invalid JSON request body.', 'BAD_JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** Minimal, strict multipart parser: one file field, bounded in size. */
export async function readMultipartFile(req) {
  const limit = config.maxUploadBytes + 64_000;
  const chunks = [];
  let size = 0;
  let oversize = false;
  // Drain a bounded oversize body so the client can read the 413 instead of a reset.
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      oversize = true;
      chunks.length = 0;
      if (size > limit * 4) {
        req.destroy();
        break;
      }
      continue;
    }
    chunks.push(Buffer.from(chunk));
  }
  if (oversize) throw new HttpError(413, 'Upload exceeds the size limit.', 'FILE_TOO_LARGE');
  const body = Buffer.concat(chunks);
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(req.headers['content-type'] || '');
  if (!boundary) throw new HttpError(400, 'Expected a multipart/form-data upload.', 'BAD_UPLOAD');
  const marker = Buffer.from(`--${boundary[1] || boundary[2]}`);
  let cursor = 0;
  while (true) {
    const start = body.indexOf(marker, cursor);
    if (start < 0) break;
    let partStart = start + marker.length;
    if (body.subarray(partStart, partStart + 2).toString() === '--') break;
    if (body.subarray(partStart, partStart + 2).toString() === '\r\n') partStart += 2;
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), partStart);
    if (headerEnd < 0) break;
    const headers = body.subarray(partStart, headerEnd).toString('utf8');
    const next = body.indexOf(marker, headerEnd + 4);
    if (next < 0) break;
    let contentEnd = next;
    if (body.subarray(contentEnd - 2, contentEnd).toString() === '\r\n') contentEnd -= 2;
    const disposition = /content-disposition:[^\r\n]*filename="([^"]+)"/i.exec(headers);
    if (disposition) {
      const filename = disposition[1];
      const bytes = body.subarray(headerEnd + 4, contentEnd);
      const fieldKind = /name="([^"]+)"/i.exec(headers)?.[1] || 'file';
      return { filename, bytes, field: fieldKind };
    }
    cursor = next;
  }
  throw new HttpError(400, 'No file field was included in the upload.', 'NO_FILE');
}

/** Reject cross-site state-changing requests. Cookies are SameSite=Strict; this is defence in depth. */
export function checkOrigin(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients: they still need the CSRF header + session cookie.
  try {
    const host = new URL(origin).host;
    return config.allowedOrigins.some((allowed) => new URL(allowed).host === host) || host === req.headers.host;
  } catch {
    return false;
  }
}

export function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  const allowed = config.allowedOrigins.includes(origin);
  if (allowed) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-credentials', 'true');
    res.setHeader('vary', 'Origin');
  }
}

export function safeError(error) {
  if (error instanceof HttpError) return { status: error.status, message: error.message, code: error.code };
  if (error?.status && Number.isInteger(error.status)) {
    return { status: error.status, message: error.message || 'Request failed.' };
  }
  return { status: 500, message: 'The request could not be completed.', code: 'INTERNAL' };
}
