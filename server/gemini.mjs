/**
 * ParityGate — server-side Gemini proxy.
 *
 * The API key lives only in the server process environment (GEMINI_API_KEY).
 * It is never sent to the browser, logged, or embedded in any response.
 * Requests are bounded: at most 3 upstream attempts with backoff, honouring
 * Retry-After for 429 rate limits.
 */

const DEFAULT_MODEL = 'gemini-2.5-flash';
const MAX_ATTEMPTS = 3;
const MAX_BODY_BYTES = 1_500_000;

const SYSTEM_INSTRUCTION = `You are the translation engine inside ParityGate, a legacy code modernization and behavioural verification platform.

Rules you must follow:
- Translate COBOL into readable, idiomatic, fully typed Python 3.11+.
- Preserve fixed-width record layouts, PIC clause semantics, signed/implied decimal handling, and file iteration order exactly.
- Use decimal.Decimal for every monetary or implied-decimal field. Never use binary floats for money.
- Do not add business rules that are not present in the COBOL source.
- Do not claim the translation is verified. It is an untrusted candidate until executable parity is proven.
- Annotate generated statements with the originating COBOL line numbers as "# COBOL 0042" comments.
Return only the Python source, no markdown fences.`;

const REPAIR_INSTRUCTION = `You are the repair engine inside ParityGate. A generated Python module failed executable parity against the original COBOL.

You receive the COBOL source, the current Python candidate, and mismatch evidence (field, offset, expected bytes, actual bytes, record number).
Diagnose the most likely cause and return a corrected, complete Python file that preserves the original business logic.
If the evidence shows a rounding discrepancy, prefer decimal.Decimal with ROUND_HALF_UP rather than binary float rounding.
Add a short comment at the top explaining the repair. Return only the Python source, no markdown fences.`;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function extractText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

function stripFences(text) {
  const fenced = text.match(/```(?:python)?\n([\s\S]*?)```/);
  return (fenced ? fenced[1] : text).trim();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callGemini({ key, model, temperature, systemInstruction, prompt }) {
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let response;
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model,
        )}:generateContent`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: typeof temperature === 'number' ? temperature : 0.2,
              maxOutputTokens: 8192,
            },
          }),
        },
      );
    } catch (err) {
      lastError = {
        status: 502,
        code: 'UPSTREAM_UNREACHABLE',
        message: `Gemini endpoint could not be reached (${err.message}).`,
      };
      if (attempt < MAX_ATTEMPTS) {
        await sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      break;
    }

    if (response.ok) {
      const data = await response.json();
      const text = extractText(data);
      if (!text) {
        return {
          ok: false,
          status: 502,
          code: 'EMPTY_RESPONSE',
          message: 'Gemini returned no text for this request.',
          attempts: attempt,
        };
      }
      const usage = data?.usageMetadata || {};
      return {
        ok: true,
        text: stripFences(text),
        model,
        attempts: attempt,
        usage: {
          promptTokens: usage.promptTokenCount ?? null,
          candidateTokens: usage.candidatesTokenCount ?? null,
          totalTokens: usage.totalTokenCount ?? null,
        },
      };
    }

    const retryable = response.status === 429 || response.status >= 500;
    let detail = '';
    try {
      const errBody = await response.json();
      detail = errBody?.error?.message || '';
    } catch {
      /* ignore */
    }

    if (response.status === 400 || response.status === 403) {
      return {
        ok: false,
        status: response.status,
        code: response.status === 403 ? 'KEY_REJECTED' : 'BAD_REQUEST',
        message:
          response.status === 403
            ? 'Gemini rejected the server API key. Rotate GEMINI_API_KEY on the server.'
            : `Gemini rejected the request: ${detail || 'invalid parameters'}`,
        attempts: attempt,
      };
    }

    lastError = {
      status: response.status,
      code: response.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
      message:
        response.status === 429
          ? 'Gemini rate limit reached (HTTP 429). The request was retried with backoff.'
          : `Gemini upstream error (HTTP ${response.status}).`,
      detail,
      attempts: attempt,
    };

    if (!retryable || attempt === MAX_ATTEMPTS) break;

    const retryAfter = Number(response.headers.get('retry-after'));
    const delay = Number.isFinite(retryAfter)
      ? Math.min(retryAfter * 1000, 5000)
      : 600 * 2 ** (attempt - 1);
    await sleep(delay);
  }

  return {
    ok: false,
    status: lastError?.status || 502,
    code: lastError?.code || 'UPSTREAM_ERROR',
    message:
      (lastError?.message || 'Gemini request failed.') +
      ` Bounded retry stopped after ${lastError?.attempts || MAX_ATTEMPTS} attempts.`,
    detail: lastError?.detail || '',
    attempts: lastError?.attempts || MAX_ATTEMPTS,
  };
}

export async function handleApi(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');

  if (url.pathname === '/api/gemini/status' && req.method === 'GET') {
    const configured = Boolean(process.env.GEMINI_API_KEY);
    return send(res, 200, {
      configured,
      model: process.env.GEMINI_MODEL || DEFAULT_MODEL,
      mode: configured ? 'live' : 'demonstration',
      maxAttempts: MAX_ATTEMPTS,
      note: configured
        ? 'Server-side key detected. Translation calls will use the Gemini API.'
        : 'No server-side GEMINI_API_KEY detected. The interface runs on labelled demonstration data.',
    });
  }

  if (url.pathname === '/api/gemini/translate' && req.method === 'POST') {
    if (!process.env.GEMINI_API_KEY) {
      return send(res, 503, {
        ok: false,
        code: 'GEMINI_NOT_CONFIGURED',
        message:
          'Gemini is not configured on the server. Set GEMINI_API_KEY and restart. Showing labelled demonstration data instead.',
      });
    }
    const body = await readBody(req);
    if (!body?.cobol || typeof body.cobol !== 'string') {
      return send(res, 400, { ok: false, code: 'MISSING_SOURCE', message: 'A COBOL source string is required.' });
    }
    const model = typeof body.model === 'string' && body.model ? body.model : DEFAULT_MODEL;
    const prompt = [
      `TARGET LANGUAGE: ${body.target || 'Python 3.11 (typed)'}`,
      `MODULE: ${body.module || 'UNKNOWN-MODULE'}`,
      '',
      '--- COBOL SOURCE ---',
      body.cobol.slice(0, 120_000),
      '',
      '--- COPYBOOK ---',
      typeof body.copybook === 'string' ? body.copybook.slice(0, 40_000) : '(none supplied)',
      '',
      body.instructions ? `--- ADDITIONAL INSTRUCTIONS ---\n${body.instructions}` : '',
    ].join('\n');

    try {
      const result = await callGemini({
        key: process.env.GEMINI_API_KEY,
        model,
        temperature: body.temperature,
        systemInstruction: SYSTEM_INSTRUCTION,
        prompt,
      });
      return send(res, result.ok ? 200 : result.status || 502, result);
    } catch (err) {
      return send(res, err.status || 500, {
        ok: false,
        code: 'PROXY_ERROR',
        message: err.message || 'The Gemini proxy failed.',
      });
    }
  }

  if (url.pathname === '/api/gemini/repair' && req.method === 'POST') {
    if (!process.env.GEMINI_API_KEY) {
      return send(res, 503, {
        ok: false,
        code: 'GEMINI_NOT_CONFIGURED',
        message:
          'Gemini is not configured on the server, so repair evidence cannot be submitted. Demonstration repair history is shown instead.',
      });
    }
    const body = await readBody(req);
    if (!body?.cobol || !body?.python) {
      return send(res, 400, {
        ok: false,
        code: 'MISSING_INPUT',
        message: 'Both the COBOL source and the current Python candidate are required.',
      });
    }
    const prompt = [
      `MODULE: ${body.module || 'UNKNOWN-MODULE'}`,
      `REPAIR ATTEMPT: ${body.attempt || 1} of ${body.maxAttempts || 3}`,
      '',
      '--- COBOL SOURCE ---',
      String(body.cobol).slice(0, 80_000),
      '',
      '--- CURRENT PYTHON CANDIDATE ---',
      String(body.python).slice(0, 80_000),
      '',
      '--- MISMATCH EVIDENCE ---',
      JSON.stringify(body.evidence ?? {}, null, 2).slice(0, 40_000),
      '',
      '--- COPYBOOK ---',
      typeof body.copybook === 'string' ? body.copybook.slice(0, 20_000) : '(none supplied)',
    ].join('\n');

    try {
      const result = await callGemini({
        key: process.env.GEMINI_API_KEY,
        model: typeof body.model === 'string' && body.model ? body.model : DEFAULT_MODEL,
        temperature: body.temperature,
        systemInstruction: REPAIR_INSTRUCTION,
        prompt,
      });
      return send(res, result.ok ? 200 : result.status || 502, result);
    } catch (err) {
      return send(res, err.status || 500, {
        ok: false,
        code: 'PROXY_ERROR',
        message: err.message || 'The Gemini proxy failed.',
      });
    }
  }

  return send(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Unknown API route.' });
}
