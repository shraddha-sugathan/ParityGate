import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { config } from './config.mjs';
import { HttpError } from './http.mjs';

/**
 * Isolated code execution.
 *
 * Preference order:
 *   1. Docker container (no network, read-only root, non-root user, memory/pid/cpu caps)
 *   2. bubblewrap on Linux (user namespaces, no network, read-only system, private tmp)
 *   3. sandbox-exec on macOS (deny network, deny reads of the application directory)
 *   4. nothing -> execution is refused unless PARITYGATE_ALLOW_UNSANDBOXED_EXECUTION=1
 *
 * Every mode runs with a scrubbed environment (no GEMINI_API_KEY, no DATABASE_URL),
 * an isolated working directory, output caps, a wall-clock timeout and a
 * kill of the whole process group.
 */

const SANDBOX_BIN = { docker: 'docker', bwrap: 'bwrap', 'sandbox-exec': '/usr/bin/sandbox-exec' };

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function onPath(command) {
  if (command.includes('/')) return exists(command);
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    if (await exists(path.join(dir, command))) return true;
  }
  return false;
}

let detected = null;

export async function detectSandbox() {
  if (detected) return detected;
  if (config.sandboxMode === 'none') {
    detected = { mode: 'none', reason: 'PARITYGATE_SANDBOX=none was set.' };
    return detected;
  }
  if (await onPath(SANDBOX_BIN.docker)) {
    detected = { mode: 'docker', reason: 'Docker CLI found. Requires a running daemon.' };
    return detected;
  }
  if (process.platform === 'linux' && (await onPath('bwrap'))) {
    detected = { mode: 'bwrap', reason: 'bubblewrap found.' };
    return detected;
  }
  if (process.platform === 'darwin' && (await exists(SANDBOX_BIN['sandbox-exec']))) {
    detected = { mode: 'sandbox-exec', reason: 'macOS sandbox profile available.' };
    return detected;
  }
  detected = { mode: 'none', reason: 'No container or OS sandbox (docker, bwrap, sandbox-exec) is available.' };
  return detected;
}

export async function sandboxStatus() {
  const sandbox = await detectSandbox();
  const usable = sandbox.mode !== 'none' || config.allowUnsafeExecution;
  return {
    mode: sandbox.mode,
    usable,
    reason: usable
      ? sandbox.reason
      : `${sandbox.reason} Untrusted execution is disabled until a sandbox is installed.`,
    network: 'blocked',
    timeoutMs: config.executionTimeoutMs,
    maxOutputBytes: config.maxOutputBytes,
  };
}

/**
 * Variables the Docker *client* needs to find its config and daemon pipe on Windows.
 * Docker never forwards the client's environment into the container, so passing these
 * to the CLI does not expose any secret to the untrusted program.
 */
const DOCKER_CLIENT_ENV = [
  'PATH', 'Path', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'USERPROFILE', 'APPDATA',
  'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'TEMP', 'TMP', 'HOME', 'DOCKER_HOST',
  'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY',
];

function scrubbedEnv(workdir, mode) {
  if (mode === 'docker') {
    const env = {};
    for (const key of DOCKER_CLIENT_ENV) if (process.env[key] !== undefined) env[key] = process.env[key];
    return env;
  }
  return {
    PATH: '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: workdir,
    TMPDIR: workdir,
    LANG: 'C',
    LC_ALL: 'C',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONIOENCODING: 'utf-8',
    // Deliberately absent: GEMINI_API_KEY, DATABASE_URL, APP_ORIGIN, everything else.
  };
}

const sandboxProfile = (workdir, deniedPaths) => `(version 1)
(deny default)
(allow process*)
(allow sysctl-read)
(allow mach-lookup)
(allow file-read*)
${deniedPaths.map((dir) => `(deny file-read* (subpath "${dir}"))`).join('\n')}
(allow file-write* (subpath "${workdir}") (subpath "/private/tmp") (subpath "/private/var/folders"))
(deny network*)
`;

/** Resolve symlinks (/tmp -> /private/tmp) so deny rules match the real paths. */
async function deniedPathSet() {
  const paths = new Set([config.root, config.dataDir]);
  for (const value of [...paths]) {
    try {
      paths.add(await fs.realpath(value));
    } catch {
      /* path may not exist yet */
    }
  }
  return [...paths];
}

function wrap({ mode, argv, workdir, profilePath }) {
  // Container modes mount the work directory at /work, so absolute host paths
  // inside it must be rewritten.
  const remap = (args) =>
    args.map((arg) =>
      arg.startsWith(workdir + path.sep) ? ('/work' + arg.slice(workdir.length)).replaceAll('\\', '/') : arg,
    );
  if (mode === 'docker') {
    const image = process.env.PARITYGATE_SANDBOX_IMAGE || 'paritygate-runner:latest';
    const [command, ...args] = remap(argv);
    const program = [command, ...args].map((part) => `'${String(part).replaceAll("'", "'\\''")}'`).join(' ');
    return {
      command: 'docker',
      args: [
        'run', '--rm', '-i',
        '--network', 'none',
        '--memory', '256m', '--memory-swap', '256m',
        '--pids-limit', '64',
        '--cpus', '1',
        '--read-only',
        '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges',
        '--user', '65534:65534',
        '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
        '-v', `${workdir}:/work:rw`,
        '-w', '/work',
        image,
        '/bin/sh', '-c', `ulimit -t 10 -f 20000 2>/dev/null; exec ${program}`,
      ],
    };
  }
  if (mode === 'bwrap') {
    return {
      command: 'bwrap',
      args: [
        '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
        '--ro-bind', '/usr', '/usr',
        '--ro-bind', '/bin', '/bin',
        '--ro-bind', '/lib', '/lib',
        ...(exists('/lib64') ? ['--ro-bind', '/lib64', '/lib64'] : []),
        '--proc', '/proc', '--dev', '/dev',
        '--tmpfs', '/tmp',
        '--bind', workdir, '/work',
        '--chdir', '/work',
        '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
        '--setenv', 'HOME', '/work',
        '--setenv', 'LANG', 'C',
        '--',
        ...remap(argv),
      ],
    };
  }
  if (mode === 'sandbox-exec') {
    return { command: SANDBOX_BIN['sandbox-exec'], args: ['-f', profilePath, ...argv] };
  }
  return { command: argv[0], args: argv.slice(1) };
}

export async function runIsolated({ argv, workdir, input = '', timeoutMs = config.executionTimeoutMs, label = 'run' }) {
  const sandbox = await detectSandbox();
  if (sandbox.mode === 'none' && !config.allowUnsafeExecution) {
    throw new HttpError(
      503,
      'Code execution is disabled: this host has no sandbox (docker, bwrap or sandbox-exec). Install one, or set PARITYGATE_ALLOW_UNSANDBOXED_EXECUTION=1 for trusted local use only.',
      'SANDBOX_UNAVAILABLE',
    );
  }

  let profilePath = null;
  if (sandbox.mode === 'sandbox-exec') {
    profilePath = path.join(workdir, '.sandbox.sb');
    await fs.writeFile(profilePath, sandboxProfile(workdir, await deniedPathSet()), 'utf8');
  }

  const { command, args } = wrap({ mode: sandbox.mode, argv, workdir, profilePath });

  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    let settled = false;
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;

    const child = spawn(command, args, {
      cwd: workdir,
      env: scrubbedEnv(workdir, sandbox.mode),
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const killGroup = () => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          /* already gone */
        }
      }
    };

    const finish = (extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdoutBuffer = Buffer.concat(stdout);
      const stderrBuffer = Buffer.concat(stderr);
      resolve({
        ...extra,
        sandbox: sandbox.mode,
        stdout: stdoutBuffer.toString('utf8'),
        stderr: stderrBuffer.toString('utf8'),
        stdout_base64: stdoutBuffer.toString('base64'),
        stderr_base64: stderrBuffer.toString('base64'),
        stdout_bytes: stdoutBuffer.length,
        stderr_bytes: stderrBuffer.length,
        truncated,
        execution_time: Number(process.hrtime.bigint() - started) / 1e9,
      });
    };

    const timer = setTimeout(() => {
      killGroup();
      finish({
        success: false,
        timedOut: true,
        outputLimitExceeded: false,
        return_code: -1,
        error: `${label} exceeded the ${Math.round(timeoutMs / 1000)}s time limit and was terminated.`,
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > config.maxOutputBytes) {
        truncated = true;
        killGroup();
        return;
      }
      stdout.push(Buffer.from(chunk));
    });
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > Math.floor(config.maxOutputBytes / 4)) {
        truncated = true;
        killGroup();
        return;
      }
      stderr.push(Buffer.from(chunk));
    });
    child.on('error', (error) => {
      finish({
        success: false,
        return_code: -1,
        error:
          error.code === 'ENOENT'
            ? 'The execution sandbox could not start (command not found).'
            : `Execution could not start (${error.code || 'error'}).`,
      });
    });
    child.on('close', (code) => {
      finish({
        success: code === 0,
        timedOut: false,
        outputLimitExceeded: truncated,
        return_code: code,
        ...(truncated ? { error: 'Output limit exceeded; the process was stopped.' } : {}),
      });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

export async function withWorkdir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pg-run-'));
  try {
    await fs.chmod(dir, 0o700);
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}