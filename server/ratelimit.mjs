import { HttpError } from './http.mjs';
import { config } from './config.mjs';
import { query } from './db.mjs';

/**
 * Rate limiter & bounded execution concurrency.
 *
 * Uses an in-process fixed-window limiter by default and also supports
 * PostgreSQL-backed shared buckets (RATE_LIMIT_STORE=postgres) for
 * multi-instance deployments, falling back safely to the in-process limiter
 * rather than silently disabling protections if DB storage errors.
 */
const buckets = new Map();

function now() {
  return Date.now();
}

export function rateLimit(key, limit, windowMs) {
  const bucket = buckets.get(key);
  const current = now();
  if (!bucket || bucket.resetAt <= current) {
    buckets.set(key, { count: 1, resetAt: current + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfter: 0 };
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return { allowed: false, remaining: 0, retryAfter: Math.ceil((bucket.resetAt - current) / 1000) };
  }
  return { allowed: true, remaining: limit - bucket.count, retryAfter: 0 };
}

export async function rateLimitShared(key, limit, windowMs) {
  if (config.rateLimitStore !== 'postgres') {
    return rateLimit(key, limit, windowMs);
  }
  try {
    const res = await query(
      `insert into rate_limits (key, count, reset_at)
       values ($1, 1, now() + ($2::bigint * interval '1 millisecond'))
       on conflict (key) do update set
         count = case when rate_limits.reset_at <= now() then 1 else rate_limits.count + 1 end,
         reset_at = case when rate_limits.reset_at <= now() then now() + ($2::bigint * interval '1 millisecond') else rate_limits.reset_at end
       returning count, extract(epoch from (reset_at - now())) as remaining_sec`,
      [key, windowMs],
    );
    const row = res.rows[0];
    const count = Number(row?.count || 1);
    const retryAfter = Math.max(1, Math.ceil(Number(row?.remaining_sec || 1)));
    if (count > limit) {
      return { allowed: false, remaining: 0, retryAfter };
    }
    return { allowed: true, remaining: Math.max(0, limit - count), retryAfter: 0 };
  } catch {
    // Never silently disable rate limiting if shared DB store has a transient error.
    return rateLimit(key, limit, windowMs);
  }
}

export function enforceRateLimit(res, key, limit, windowMs, message = 'Too many requests. Try again shortly.') {
  const result = rateLimit(key, limit, windowMs);
  res.setHeader('x-ratelimit-limit', String(limit));
  res.setHeader('x-ratelimit-remaining', String(Math.max(0, result.remaining)));
  if (!result.allowed) {
    res.setHeader('retry-after', String(result.retryAfter));
    throw new HttpError(429, message, 'RATE_LIMITED');
  }
}

setInterval(() => {
  const current = now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= current) buckets.delete(key);
  }
}, 60_000).unref();

export function resetRateLimits() {
  buckets.clear();
}

/* ------------------------- bounded execution concurrency ------------------ */

let activeExecutions = 0;
const waiters = [];

export function executionCapacity(max) {
  return { active: activeExecutions, max, queued: waiters.length };
}

export async function acquireExecutionSlot(max) {
  if (activeExecutions < max) {
    activeExecutions += 1;
    return;
  }
  if (waiters.length >= 8) {
    throw new HttpError(429, 'Too many executions are running. Try again in a moment.', 'EXECUTION_BUSY');
  }
  await new Promise((resolve) => waiters.push(resolve));
  activeExecutions += 1;
}

export function releaseExecutionSlot() {
  activeExecutions = Math.max(0, activeExecutions - 1);
  const next = waiters.shift();
  if (next) next();
}
