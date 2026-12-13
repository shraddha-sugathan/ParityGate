/**
 * Frontend component, accessibility, responsive CSS, and hygiene tests.
 * Uses esbuild + react-dom/server without requiring any external DOM framework.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = path.resolve('.');
const outDir = path.join(root, 'node_modules', '.cache', `paritygate-fe-test-${process.pid}`);

async function bundleEntry(stdinContents, outName) {
  const outFile = path.join(outDir, outName);
  await esbuild.build({
    stdin: { contents: stdinContents, resolveDir: root, loader: 'tsx' },
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    packages: 'external',
  });
  return import(pathToFileURL(outFile).href);
}

function bundleComponent(entryRelPath, outName) {
  return bundleEntry(`export * from './${entryRelPath}'; export { default } from './${entryRelPath}';`, outName);
}

test('Frontend component rendering, accessibility, and responsive layout suite', async (t) => {
  await fs.mkdir(outDir, { recursive: true });
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true }).catch(() => {});
  });

  await t.test('CodeBlock renders COBOL highlighting, search matches, error lines, and Python trace lines', async () => {
    const { default: CodeBlock } = await bundleComponent('src/components/CodeBlock.tsx', 'CodeBlock.mjs');

    const cobol = [
      '       IDENTIFICATION DIVISION.',
      '       PROGRAM-ID. PAYROLL.',
      '       PROCEDURE DIVISION.',
      '           COMPUTE GROSS = HOURS * RATE.',
      '           DISPLAY GROSS.',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(CodeBlock, {
        code: cobol,
        language: 'cobol',
        highlight: [2],
        errorLines: [4],
        searchQuery: 'GROSS',
        onLineClick: () => {},
      }),
    );

    assert.match(html, /class="code-line is-hi is-clickable"/);
    assert.match(html, /class="code-line is-err is-match is-clickable"/);
    assert.match(html, /<mark class="tok-hit">GROSS<\/mark>/);
    assert.match(html, /role="button"/);
    assert.match(html, /tabindex="0"/i);

    const py = [
      'def run():',
      '    gross = hours * rate  # COBOL 0004',
      '    print(gross)',
    ].join('\n');

    const pyHtml = renderToStaticMarkup(
      React.createElement(CodeBlock, {
        code: py,
        language: 'python',
        showLineMap: true,
        onTraceLine: () => {},
      }),
    );

    assert.match(pyHtml, /code-map has-trace/);
    assert.match(pyHtml, /Traced to COBOL line 4/);
  });

  await t.test('ErrorBoundary renders children safely and derives fallback state on throw', async () => {
    const { default: ErrorBoundary } = await bundleComponent('src/components/ErrorBoundary.tsx', 'ErrorBoundary.mjs');

    const okHtml = renderToStaticMarkup(
      React.createElement(
        ErrorBoundary,
        { fallbackTitle: 'Surface crashed' },
        React.createElement('p', null, 'Healthy pane'),
      ),
    );
    assert.match(okHtml, /Healthy pane/);

    const errState = ErrorBoundary.getDerivedStateFromError(new Error('Boom in chart'));
    assert.deepEqual(errState, { hasError: true, message: 'Boom in chart' });

    const eb = new ErrorBoundary({ children: null, fallbackTitle: 'Workspace failed' });
    eb.state = errState;
    const errHtml = renderToStaticMarkup(eb.render());
    assert.match(errHtml, /role="alert"/);
    assert.match(errHtml, /Workspace failed/);
    assert.match(errHtml, /Boom in chart/);
    assert.match(errHtml, /Recover view/);
  });

  await t.test('UI primitives render accessible structure and Field style override', async () => {
    const { Panel, Field, Chip, Stat } = await bundleComponent('src/components/ui.tsx', 'ui.mjs');
    const html = renderToStaticMarkup(
      React.createElement(
        Panel,
        { title: 'Organizations', meta: '1 ORG', action: React.createElement(Chip, { tone: 'ok' }, 'VERIFIED') },
        React.createElement(
          Field,
          { label: 'Invite email', hint: 'Uses RLS membership', style: { flex: 2 } },
          React.createElement('input', { type: 'email', placeholder: 'dev@example.com' }),
        ),
        React.createElement(Stat, { label: 'Projects', value: 4, unit: 'total' }),
      ),
    );
    assert.match(html, /Organizations/);
    assert.match(html, /VERIFIED/);
    assert.match(html, /Invite email/);
    assert.match(html, /style="flex:\s*2"/);
    assert.match(html, /Projects/);
  });

  await t.test('AuthScreens renders login form, labels, and navigation controls', async () => {
    const { AuthContext, AuthScreens } = await bundleEntry(
      `export { AuthContext } from './src/auth/AuthContext';
       export { default as AuthScreens } from './src/components/AuthScreens';`,
      'AuthBundle.mjs',
    );
    const noop = async () => {};
    const authValue = {
      ready: true,
      user: null,
      login: noop,
      register: async () => ({ message: 'ok', expiresInMinutes: 30, cooldownSeconds: 60 }),
      logout: noop,
      verifyEmail: noop,
      resendVerification: async () => ({ message: 'ok', cooldownSeconds: 60 }),
      requestReset: async () => 'ok',
      resetPassword: noop,
      refreshUser: noop,
      setUser: () => {},
      lastError: '',
      clearError: () => {},
    };
    const html = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: authValue },
        React.createElement(AuthScreens),
      ),
    );
    assert.match(html, /<form/);
    assert.match(html, /type="email"/);
    assert.match(html, /type="password"/);
    assert.match(html, /Sign in/);
    assert.match(html, /Create an account/);
    assert.match(html, /Forgot password/);
    assert.match(html, /Resend verification/);
  });

  await t.test('Responsive breakpoints, reduced motion, and table-wrap rules are present in CSS', async () => {
    const appsCss = await fs.readFile(path.join(root, 'src/styles/apps.css'), 'utf8');
    const globalCss = await fs.readFile(path.join(root, 'src/styles/global.css'), 'utf8');

    assert.match(appsCss, /@media \(max-width: 1024px\)/);
    assert.match(appsCss, /@media \(max-width: 760px\)/);
    assert.match(appsCss, /@media \(max-width: 480px\)/);
    assert.match(appsCss, /\.win-resize/);
    assert.match(appsCss, /\.table-wrap\s*\{[\s\S]*overflow-x:\s*auto/);
    assert.match(appsCss, /\.tok-hit/);
    assert.match(appsCss, /\.parity-row-diff/);
    assert.match(globalCss, /@media \(prefers-reduced-motion: reduce\)/);
  });

  await t.test('All TSX apps use apiFetch and contain no forbidden client-side fetch or placeholder secrets', async () => {
    const dirs = [path.join(root, 'src/apps'), path.join(root, 'src/components')];
    for (const dir of dirs) {
      const files = await fs.readdir(dir);
      for (const file of files) {
        if (!file.endsWith('.tsx')) continue;
        const src = await fs.readFile(path.join(dir, file), 'utf8');
        assert.ok(
          !/\bfetch\(\s*['"`]\/api\//.test(src),
          `${file} must call apiFetch instead of bare fetch('/api/...')`,
        );
        assert.ok(!src.includes('GMAIL_APP_PASSWORD'), `${file} must never reference Gmail secrets`);
      }
    }
  });
});
