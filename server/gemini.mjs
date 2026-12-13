import { randomUUID } from 'node:crypto';
import { config } from './config.mjs';
import { analyzeCobolNumericFields, formatNumericSemanticsForPrompt } from './cobol-numeric.mjs';
import { one, query, withUser } from './db.mjs';
import { HttpError, readBody, send } from './http.mjs';
import { enforceRateLimit } from './ratelimit.mjs';

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const MAX_ATTEMPTS = 1;

async function recordAiUsage({ userId, projectId = null, operation, model, usage = {}, status, durationMs }) {
  try {
    await query(
      `insert into ai_usage_logs (id, user_id, project_id, operation, model, prompt_tokens, candidate_tokens, total_tokens, status, duration_ms)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        randomUUID(),
        userId,
        projectId,
        operation,
        model,
        usage.promptTokens ?? null,
        usage.candidateTokens ?? null,
        usage.totalTokens ?? null,
        status,
        durationMs ?? null,
      ],
    );
  } catch {
    /* telemetry must never break AI calls */
  }
}

export function assertAiConsent(userRow) {
  if (!userRow?.ai_consent_at) {
    throw new HttpError(
      403,
      'AI processing consent is required. Confidential source code is sent to Google Gemini for translation and repair. Enable AI processing in Account settings first.',
      'AI_CONSENT_REQUIRED',
    );
  }
}

export async function callGemini({ systemInstruction, prompt, model, temperature, userId = null, projectId = null, operation = 'translate' }) {
  const key = config.geminiApiKey;
  if (!key) {
    throw new HttpError(503, 'Gemini is not configured on the server. Set GEMINI_API_KEY and restart.', 'GEMINI_NOT_CONFIGURED');
  }
  const started = Date.now();
  const maxAttempts = 3;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: typeof temperature === 'number' ? temperature : 0.2, maxOutputTokens: 8192 },
          }),
          signal: AbortSignal.timeout(config.geminiTimeoutMs),
        },
      );
    } catch {
      lastError = new HttpError(502, 'The Gemini service could not be reached. No change was made.', 'UPSTREAM_UNREACHABLE');
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300 * 2 ** (attempt - 1)));
        continue;
      }
      if (userId) await recordAiUsage({ userId, projectId, operation, model, status: 'FAILED', durationMs: Date.now() - started });
      throw lastError;
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) {
        lastError =
          response.status === 429
            ? new HttpError(429, 'Gemini rate limit reached. Try again later.', 'RATE_LIMITED')
            : new HttpError(502, `The AI service failed (HTTP ${response.status}).`, 'UPSTREAM_ERROR');
        if (attempt < maxAttempts) {
          const retryAfter = Math.min(5, Math.max(0, Number(response.headers.get('retry-after') || 0)));
          const delayMs = retryAfter > 0 ? retryAfter * 1000 : 400 * 2 ** (attempt - 1);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        if (userId) await recordAiUsage({ userId, projectId, operation, model, status: 'FAILED', durationMs: Date.now() - started });
        throw lastError;
      }
      if (response.status === 400 || response.status === 403) {
        console.error('[gemini] request rejected:', response.status);
        if (userId) await recordAiUsage({ userId, projectId, operation, model, status: 'FAILED', durationMs: Date.now() - started });
        throw new HttpError(502, 'The AI service rejected the request. Check the server configuration.', 'UPSTREAM_REJECTED');
      }
      if (userId) await recordAiUsage({ userId, projectId, operation, model, status: 'FAILED', durationMs: Date.now() - started });
      throw new HttpError(502, `The AI service failed (HTTP ${response.status}).`, 'UPSTREAM_ERROR');
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((part) => (typeof part.text === 'string' ? part.text : '')).join('').trim() : '';
    if (!text) {
      if (userId) await recordAiUsage({ userId, projectId, operation, model, status: 'FAILED', durationMs: Date.now() - started });
      throw new HttpError(502, 'The AI service returned an empty response.', 'EMPTY_RESPONSE');
    }
    const usageMeta = data?.usageMetadata || {};
    const usage = {
      promptTokens: usageMeta.promptTokenCount ?? null,
      candidateTokens: usageMeta.candidatesTokenCount ?? null,
      totalTokens: usageMeta.totalTokenCount ?? null,
    };
    if (userId) await recordAiUsage({ userId, projectId, operation, model, usage, status: 'SUCCESS', durationMs: Date.now() - started });
    return {
      text: text.replace(/^```(?:python)?\s*/i, '').replace(/\s*```$/, ''),
      model,
      usage,
    };
  }
  throw lastError || new HttpError(502, 'The AI service failed.', 'UPSTREAM_ERROR');
}

export const SYSTEM_INSTRUCTION = `You are the translation engine inside Parity, a COBOL modernization and behavioural verification platform.
Rules:
- Translate COBOL into readable, fully typed Python 3.11+ that preserves business logic, operation order, prompts and fixed-width formatting.
- Use decimal.Decimal for monetary and implied-decimal fields. Never use binary floats for money.
- Implement COMPUTE ROUNDED at the receiving field's declared scale (nearest, ties away from zero).
- PIC V defines the stored fractional positions of a data item. It does not, by itself, prove how ACCEPT converts console text, so never apply an automatic 10^scale division to accepted input.
- Do not invent business rules. Do not claim the translation is verified.
- Annotate statements with the originating COBOL line numbers as "# COBOL 0042".
Return only Python source, without markdown fences.`;

export const TRANSLATION_INSTRUCTION = SYSTEM_INSTRUCTION;

export const REPAIR_INSTRUCTION = `You repair a Python candidate that failed byte-exact parity against the original COBOL program.
The captured COBOL runtime output is authoritative for the supplied input. Do not reinterpret the COBOL behaviour.
Change only the Python candidate. Use Decimal for decimal arithmetic. Preserve field widths, zero suppression, spaces and line breaks. PIC V does not prove that console text accepted by ACCEPT must be divided by 10^scale; the captured COBOL output is the reference.
Return only the complete corrected Python source, without markdown fences.`;

export function buildTranslationPrompt(body) {
  const copybook = typeof body.copybook === 'string' ? body.copybook : '';
  return [
    `TARGET LANGUAGE: ${body.target || 'Python 3.11 (typed)'}`,
    `MODULE: ${body.module || 'UNKNOWN-MODULE'}`,
    '',
    '--- COBOL SOURCE ---',
    String(body.cobol || '').slice(0, 120_000),
    '',
    '--- MACHINE-ANALYSED COBOL PIC / NUMERIC SEMANTICS ---',
    formatNumericSemanticsForPrompt(
      analyzeCobolNumericFields(String(body.cobol || ''), copybook, typeof body.inputData === 'string' ? body.inputData : ''),
    ),
    '',
    '--- COPYBOOK ---',
    copybook ? copybook.slice(0, 40_000) : '(none supplied)',
    '',
    body.instructions ? `--- ADDITIONAL INSTRUCTIONS ---\n${String(body.instructions).slice(0, 4000)}` : '',
  ].join('\n');
}

export function buildRepairPrompt({ cobol, python, copybook, inputData, evidence, attempt }) {
  return [
    `REPAIR ATTEMPT: ${attempt || 1}`,
    '',
    '--- COBOL SOURCE ---',
    String(cobol).slice(0, 80_000),
    '',
    '--- CURRENT PYTHON CANDIDATE ---',
    String(python).slice(0, 80_000),
    '',
    '--- EXACT TEST INPUT (stdin for both programs) ---',
    JSON.stringify(typeof inputData === 'string' ? inputData : '').slice(0, 20_000),
    '',
    '--- MISMATCH EVIDENCE ---',
    JSON.stringify(evidence ?? {}, null, 2).slice(0, 40_000),
    '',
    '--- COPYBOOK ---',
    typeof copybook === 'string' ? copybook.slice(0, 20_000) : '(none supplied)',
    '',
    '--- MACHINE-ANALYSED COBOL PIC / NUMERIC SEMANTICS ---',
    formatNumericSemanticsForPrompt(
      analyzeCobolNumericFields(String(cobol), typeof copybook === 'string' ? copybook : '', typeof inputData === 'string' ? inputData : ''),
    ),
  ].join('\n');
}

/* ------------------------------- HTTP layer ------------------------------- */

export async function handleGeminiApi(req, res, url, session) {
  if (!session) throw new HttpError(401, 'Authentication required.', 'UNAUTHENTICATED');
  const userRow = await one('select * from users where id = $1', [session.user.id]);

  if (url.pathname === '/api/gemini/status' && req.method === 'GET') {
    const usageRow = await one(
      `select count(*)::int as calls,
              coalesce(sum(total_tokens), 0)::bigint as total_tokens
         from ai_usage_logs
        where user_id = $1 and status = 'SUCCESS'`,
      [session.user.id],
    ).catch(() => ({ calls: 0, total_tokens: 0 }));
    return send(res, 200, {
      configured: Boolean(config.geminiApiKey),
      model: config.geminiModel,
      mode: config.geminiApiKey ? 'live' : 'demonstration',
      provider: 'Google Gemini',
      aiConsent: Boolean(userRow?.ai_consent_at),
      usage: {
        calls: Number(usageRow?.calls || 0),
        totalTokens: Number(usageRow?.total_tokens || 0),
      },
      dataHandling:
        'Source code, copybooks and mismatched output are sent to Google Gemini only when you request translation or repair. Nothing is sent automatically.',
      note: config.geminiApiKey
        ? 'Server-side key detected. Translation calls use the Gemini API.'
        : 'No server-side GEMINI_API_KEY. Translation and repair are unavailable.',
    });
  }

  if (url.pathname === '/api/gemini/translate' && req.method === 'POST') {
    enforceRateLimit(res, `ai-translate:${session.user.id}`, 30, 3600_000, 'AI translation quota reached for this hour.');
    assertAiConsent(userRow);
    const body = await readBody(req);
    if (typeof body.cobol !== 'string' || !body.cobol.trim()) {
      throw new HttpError(400, 'A COBOL source string is required.', 'MISSING_SOURCE');
    }
    if (body.cobol.length > 120_000) throw new HttpError(413, 'COBOL source is too large for one request.', 'TOO_LARGE');
    const result = await callGemini({
      model: typeof body.model === 'string' && /^[a-z0-9.-]{3,60}$/i.test(body.model) ? body.model : config.geminiModel,
      temperature: body.temperature,
      systemInstruction: TRANSLATION_INSTRUCTION,
      prompt: buildTranslationPrompt(body),
      userId: session.user.id,
      projectId: typeof body.project_id === 'string' ? body.project_id : null,
      operation: 'translate',
    });
    return send(res, 200, { ok: true, ...result });
  }

  if (url.pathname === '/api/gemini/repair' && req.method === 'POST') {
    enforceRateLimit(res, `ai-repair:${session.user.id}`, 60, 3600_000, 'AI repair quota reached for this hour.');
    assertAiConsent(userRow);
    const body = await readBody(req);
    if (typeof body.cobol !== 'string' || typeof body.python !== 'string') {
      throw new HttpError(400, 'Both the COBOL source and the current Python candidate are required.', 'MISSING_INPUT');
    }
    const result = await callGemini({
      model: typeof body.model === 'string' && /^[a-z0-9.-]{3,60}$/i.test(body.model) ? body.model : config.geminiModel,
      temperature: body.temperature,
      systemInstruction: REPAIR_INSTRUCTION,
      prompt: buildRepairPrompt(body),
      userId: session.user.id,
      projectId: typeof body.project_id === 'string' ? body.project_id : null,
      operation: 'repair',
    });
    return send(res, 200, { ok: true, ...result });
  }

  return false;
}
