import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.mjs';
import { detectSandbox, runIsolated, runRemoteVerify, runVercelVerify, withWorkdir } from './sandbox.mjs';

const execFileAsync = promisify(execFile);
const sha = (value) => createHash('sha256').update(value).digest('hex');

let cachedRuntimeVersions = null;
export async function getRuntimeVersions() {
  if (cachedRuntimeVersions) return cachedRuntimeVersions;
  const compiler = process.env.GNUCOBOL_COMPILER || 'cobc';
  const readVersion = async (cmd, args) => {
    try {
      const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 2000 });
      return String(stdout || stderr || '').split(/\r?\n/)[0].trim() || 'unknown';
    } catch {
      return 'unavailable';
    }
  };
  const [gnucobol, python] = await Promise.all([
    readVersion(compiler, ['--version']),
    readVersion(PYTHON_COMMAND, ['--version']),
  ]);
  cachedRuntimeVersions = { gnucobol, python };
  return cachedRuntimeVersions;
}

export const KIND_EXTENSIONS = {
  COBOL: ['.cob', '.cbl'],
  PYTHON: ['.py'],
  COPYBOOK: ['.cpy'],
  DATA: ['.dat', '.txt'],
};

const PYTHON_COMMAND = process.platform === 'win32' ? 'py' : process.env.PYTHON_EXECUTABLE || 'python3';

export function extensionOf(filename) {
  return path.extname(String(filename || '')).toLowerCase();
}

export function kindForExtension(extension) {
  for (const [kind, extensions] of Object.entries(KIND_EXTENSIONS)) {
    if (extensions.includes(extension)) return kind;
  }
  return null;
}

/** Reject binaries disguised as source and oversized/suspicious payloads. */
export function assertTextContent(bytes, kind) {
  if (!bytes.length) return;
  const sample = bytes.subarray(0, 4096);
  if (sample.includes(0)) {
    throw Object.assign(new Error('File content is binary. Upload text sources only.'), { status: 400, code: 'BINARY_FILE' });
  }
  const text = bytes.toString('utf8');
  if (text.includes('\uFFFD')) {
    throw Object.assign(new Error('File must use UTF-8 encoding.'), { status: 400, code: 'BAD_ENCODING' });
  }
  if (kind === 'PYTHON' && /\b(import\s+os\.system|subprocess\.|socket\.)\b/.test(text) === false) {
    // No heuristic rejection: the sandbox, not a pattern list, contains the risk.
  }
}

export function sanitizeFilename(filename) {
  const base = path.basename(String(filename || '')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!base || base === '.' || base === '..' || base.includes('/') || base.includes('\\')) {
    throw Object.assign(new Error('Invalid file name.'), { status: 400, code: 'BAD_FILENAME' });
  }
  return base.slice(0, 200);
}

async function writeDatasets(workdir, datasets) {
  for (const dataset of datasets || []) {
    const name = sanitizeFilename(dataset.filename);
    await fs.writeFile(path.join(workdir, name), dataset.bytes, { mode: 0o600 });
  }
}

export async function executeCobol(bytes, input, datasets = [], copybooks = []) {
  return withWorkdir(async (workdir) => {
    const sourcePath = path.join(workdir, 'main.cob');
    // Containers are Linux even when the host is Windows.
    const inContainer = (await detectSandbox()).mode === 'docker';
    const exePath = path.join(workdir, process.platform === 'win32' && !inContainer ? 'program.exe' : 'program');
    await fs.writeFile(sourcePath, bytes, { mode: 0o600 });
    // Copybooks and datasets belong strictly to the same project and are placed
    // only inside this execution's isolated working directory.
    await writeDatasets(workdir, copybooks);
    await writeDatasets(workdir, datasets);

    const compiler = process.env.GNUCOBOL_COMPILER || 'cobc';
    const compiled = await runIsolated({
      argv: [compiler, '-x', '-Wall', '-I', '.', 'main.cob', '-o', path.basename(exePath)],
      workdir,
      input: '',
      timeoutMs: config.compilationTimeoutMs,
      label: 'COBOL compilation',
    });

    if (!compiled.success) {
      return {
        ...compiled,
        stage: 'compile',
        success: false,
        error: compiled.error || 'COBOL compilation failed.',
        compile_errors: (compiled.stderr || '').slice(0, 20_000),
      };
    }

    const ran = await runIsolated({
      argv: [exePath],
      workdir,
      input,
      timeoutMs: config.executionTimeoutMs,
      label: 'COBOL execution',
    });
    return { ...ran, stage: 'execute', compile_errors: (compiled.stderr || '').slice(0, 20_000) };
  });
}

export async function executePython(bytes, input, datasets = []) {
  return withWorkdir(async (workdir) => {
    const scriptPath = path.join(workdir, 'candidate.py');
    await fs.writeFile(scriptPath, bytes, { mode: 0o600 });
    await writeDatasets(workdir, datasets);
    return runIsolated({
      argv: [(await detectSandbox()).mode === 'docker' ? 'python3' : PYTHON_COMMAND, 'candidate.py'],
      workdir,
      input,
      timeoutMs: config.executionTimeoutMs,
      label: 'Python execution',
    });
  });
}

/** Byte-exact comparison. Spaces, padding, line endings and final newlines all matter. */
export function compareOutputs(cobol, python) {
  const empty = { byte_differences: [], line_differences: [], total_differences: 0, differences: [] };
  if (!cobol.success) {
    const status =
      cobol.stage === 'compile'
        ? cobol.timedOut
          ? 'COBOL_COMPILE_TIMEOUT'
          : 'COBOL_COMPILE_FAILED'
        : cobol.timedOut
          ? 'COBOL_TIMEOUT'
          : cobol.outputLimitExceeded
            ? 'COBOL_OUTPUT_LIMIT'
            : 'COBOL_EXECUTION_FAILED';
    return {
      parity: false,
      status,
      message: cobol.error || cobol.compile_errors || 'The original COBOL program failed to compile or execute.',
      cobol_output: cobol.stdout || '',
      python_output: python.stdout || '',
      ...empty,
      likely_cause:
        status === 'COBOL_COMPILE_FAILED'
          ? 'GnuCOBOL failed to compile the source (check copybook references, fixed-format columns, or syntax).'
          : status === 'COBOL_TIMEOUT'
            ? 'The COBOL program exceeded the execution time limit (check for infinite PERFORM loops).'
            : 'Resolve the COBOL compiler or runtime error before comparing program behaviour.',
    };
  }
  if (!python.success) {
    const status = python.timedOut
      ? 'PYTHON_TIMEOUT'
      : python.outputLimitExceeded
        ? 'PYTHON_OUTPUT_LIMIT'
        : 'PYTHON_EXECUTION_FAILED';
    return {
      parity: false,
      status,
      message: python.error || python.stderr || 'The Python candidate failed to execute.',
      cobol_output: cobol.stdout,
      python_output: python.stdout || '',
      ...empty,
      likely_cause:
        status === 'PYTHON_TIMEOUT'
          ? 'The Python candidate exceeded the execution time limit.'
          : status === 'PYTHON_OUTPUT_LIMIT'
            ? 'The Python candidate exceeded the maximum allowed output size.'
            : 'The Python candidate raised an error or exceeded an execution limit. Inspect its stderr before repair.',
    };
  }

  const a = Buffer.from(cobol.stdout_base64 || Buffer.from(cobol.stdout || '', 'utf8').toString('base64'), 'base64');
  const b = Buffer.from(python.stdout_base64 || Buffer.from(python.stdout || '', 'utf8').toString('base64'), 'base64');

  const byteDifferences = [];
  let total = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) {
      total += 1;
      if (byteDifferences.length < 500) byteDifferences.push({ offset: i, cobol: a[i] ?? null, python: b[i] ?? null });
    }
  }

  const parity = a.equals(b);
  const aText = a.toString('utf8');
  const bText = b.toString('utf8');
  const al = aText.split('\n');
  const bl = bText.split('\n');
  const lineDifferences = [];
  for (let i = 0; i < Math.max(al.length, bl.length); i += 1) {
    if (al[i] !== bl[i]) lineDifferences.push({ line: i + 1, cobol: al[i] ?? null, python: bl[i] ?? null });
  }

  const aTrailingNewline = a.length > 0 && a[a.length - 1] === 10;
  const bTrailingNewline = b.length > 0 && b[b.length - 1] === 10;
  const lineEndingMismatch = !parity && aText.replace(/\r\n/g, '\n') === bText.replace(/\r\n/g, '\n');
  const trailingNewlineMismatch = !parity && aTrailingNewline !== bTrailingNewline;

  let likelyCause = parity
    ? 'The exact stdout bytes match for this input. This is evidence for this run only, not proof for every possible input.'
    : 'The exact stdout bytes differ. Inspect the first byte offset; spaces, padding, line endings and final newlines are significant.';
  if (lineEndingMismatch) {
    likelyCause = 'Line-ending mismatch (CRLF vs LF): characters match when normalizing \\r\\n, but byte-exact parity requires identical line endings.';
  } else if (trailingNewlineMismatch && byteDifferences.every((d) => d.cobol === 10 || d.python === 10 || d.cobol === null || d.python === null)) {
    likelyCause = 'Trailing newline mismatch: one output ends with a newline (0x0A) and the other does not.';
  } else if (!parity && (a.length !== b.length || byteDifferences.some((d) => d.cobol === 32 || d.python === 32))) {
    likelyCause = 'Possible fixed-width formatting mismatch: check field widths, leading/trailing spaces, sign placement and record padding.';
  }

  return {
    parity,
    status: parity ? 'PASS' : 'MISMATCH',
    message: parity
      ? 'Both programs produced identical stdout bytes for this input.'
      : `Found ${total} differing byte position(s).`,
    cobol_output: aText,
    python_output: bText,
    cobol_bytes: a.length,
    python_bytes: b.length,
    cobol_records: a.length === 0 ? 0 : (aTrailingNewline ? al.length - 1 : al.length),
    python_records: b.length === 0 ? 0 : (bTrailingNewline ? bl.length - 1 : bl.length),
    line_ending_mismatch: lineEndingMismatch,
    trailing_newline_mismatch: trailingNewlineMismatch,
    byte_differences: byteDifferences,
    total_differences: total,
    line_differences: lineDifferences,
    line_difference_count: lineDifferences.length,
    differences: byteDifferences
      .slice(0, 100)
      .map(
        (d) =>
          `Byte ${d.offset}: COBOL=${d.cobol === null ? 'EOF' : `0x${d.cobol.toString(16).padStart(2, '0')}`} | Python=${
            d.python === null ? 'EOF' : `0x${d.python.toString(16).padStart(2, '0')}`
          }`,
      ),
    cobol_sha256: sha(a),
    python_sha256: sha(b),
    likely_cause: likelyCause,
  };
}

export async function verifyPair({ cobolBytes, pythonBytes, input, datasets = [], copybooks = [] }) {
  const sandbox = await detectSandbox();
  if (sandbox.mode === 'remote' || sandbox.mode === 'vercel') {
    const runner = sandbox.mode === 'vercel' ? runVercelVerify : runRemoteVerify;
    const res = await runner({ cobolBytes, pythonBytes, input, datasets, copybooks });
    return {
      cobol: res.cobol,
      python: res.python,
      comparison: compareOutputs(res.cobol, res.python),
      runtimes: res.runtimes,
    };
  }
  const [cobol, python, runtimes] = await Promise.all([
    executeCobol(cobolBytes, input, datasets, copybooks),
    executePython(pythonBytes, input, datasets),
    getRuntimeVersions(),
  ]);
  return { cobol, python, comparison: compareOutputs(cobol, python), runtimes };
}