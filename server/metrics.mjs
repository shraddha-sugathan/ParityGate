import { config } from './config.mjs';
import { executionCapacity } from './ratelimit.mjs';

const MAX_SAMPLES = 500;
const apiDurations = [];
const execDurations = [];

const state = {
  startedAt: new Date().toISOString(),
  apiRequests: 0,
  api4xx: 0,
  api5xx: 0,
  executionsTotal: 0,
  executionsPassed: 0,
  executionsFailed: 0,
};

function pushBounded(list, value) {
  list.push(value);
  if (list.length > MAX_SAMPLES) list.shift();
}

function summarizeDurations(list) {
  if (!list.length) return { samples: 0, avgMs: 0, p95Ms: 0, maxMs: 0 };
  const sorted = [...list].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    samples: sorted.length,
    avgMs: Math.round((sum / sorted.length) * 10) / 10,
    p95Ms: Math.round(sorted[p95Index] * 10) / 10,
    maxMs: Math.round(sorted[sorted.length - 1] * 10) / 10,
  };
}

export function recordApiMetric({ status, durationMs }) {
  state.apiRequests += 1;
  if (status >= 400 && status < 500) state.api4xx += 1;
  if (status >= 500) state.api5xx += 1;
  if (Number.isFinite(durationMs)) pushBounded(apiDurations, durationMs);
}

export function recordExecutionMetric({ parity, durationMs }) {
  state.executionsTotal += 1;
  if (parity) state.executionsPassed += 1;
  else state.executionsFailed += 1;
  if (Number.isFinite(durationMs)) pushBounded(execDurations, durationMs);
}

export function metricsSnapshot() {
  const execTotal = state.executionsTotal;
  return {
    startedAt: state.startedAt,
    uptimeSeconds: Math.round(process.uptime()),
    api: {
      requests: state.apiRequests,
      clientErrors: state.api4xx,
      serverErrors: state.api5xx,
      latency: summarizeDurations(apiDurations),
    },
    executions: {
      total: execTotal,
      passed: state.executionsPassed,
      failed: state.executionsFailed,
      successRate: execTotal ? Math.round((state.executionsPassed / execTotal) * 1000) / 10 : null,
      failureRate: execTotal ? Math.round((state.executionsFailed / execTotal) * 1000) / 10 : null,
      duration: summarizeDurations(execDurations),
      capacity: executionCapacity(config.maxConcurrentExecutions),
    },
  };
}
