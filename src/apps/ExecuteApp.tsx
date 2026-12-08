import { useEffect, useRef, useState } from 'react';
import {
  COBOL_EXECUTION,
  PYTHON_EXECUTION_V1,
  PYTHON_EXECUTION_V2,
  PY_VERSION_LABEL,
} from '../data/demo';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, Stat, Terminal } from '../components/ui';

export default function ExecuteApp() {
  const { state, runDemo, openApp, toast } = usePg();
  const [busy, setBusy] = useState(false);
  const [ranAt, setRanAt] = useState('08:38:33');
  const timer = useRef<number | null>(null);
  const python = state.pythonVersion === 2 ? PYTHON_EXECUTION_V2 : PYTHON_EXECUTION_V1;
  const checksumsMatch = python.checksum === COBOL_EXECUTION.checksum;

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const rerun = () => {
    setBusy(true);
    timer.current = window.setTimeout(() => {
      setBusy(false);
      setRanAt(new Date().toLocaleTimeString('en-GB', { hour12: false }));
      toast(
        'Demonstration runner replayed the recorded execution. This environment cannot start GnuCOBOL or CPython servers.',
        'warn',
      );
    }, 1300);
  };

  const RunPanel = ({
    title,
    sub,
    run,
    tone,
    logs,
  }: {
    title: string;
    sub: string;
    run: typeof COBOL_EXECUTION;
    tone: 'red' | 'blue';
    logs: string[];
  }) => (
    <section className={`exec-panel exec-${tone}`}>
      <header className="exec-head">
        <div>
          <span className="mono-label">{sub}</span>
          <h3>{title}</h3>
        </div>
        <Chip tone={busy ? 'warn' : 'ok'}>{busy ? 'REPLAYING' : 'EXIT 0'}</Chip>
      </header>
      <div className="exec-meta">
        <Stat label="RECORDS" value={busy ? '—' : run.records} note="emitted" />
        <Stat label="BYTES" value={busy ? '—' : run.bytes} note="raw output" />
        <Stat label="RUNTIME" value={busy ? '…' : run.runtime} note="wall clock" />
        <Stat label="WARNINGS" value={busy ? '—' : run.warnings} note="compiler" />
      </div>
      <MetaRow
        items={[
          ['RUNTIME', run.compiler],
          ['COMMAND', run.command],
          ['RETURN CODE', String(run.exitCode)],
          ['CHECKSUM', `${run.checksum.slice(0, 24)}…`],
          ['COMPLETED', ranAt],
        ]}
      />
      <Terminal lines={busy ? [{ text: 'replaying recorded stdout…', tone: 'dim' }] : logs.map((text) => ({ text }))} title={`${tone === 'red' ? 'gnucobol' : 'cpython'} / stdout`} height={210} />
    </section>
  );

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>EXECUTION · IDENTICAL INPUTS</Eyebrow>
          <h1>Two runtimes. One dataset.</h1>
          <p className="surface-lede">
            The original COBOL is compiled with GnuCOBOL and run beside the generated Python. Both read the
            same fixed-width records and emit the same 80-byte report format. Return codes and raw output are
            captured before anything is called parity.
          </p>
        </div>
        <div className="surface-head-side">
          <div className="head-actions">
            <button className="btn btn-red" onClick={rerun} disabled={busy}>
              <Glyph name="play" size={12} /> {busy ? 'EXECUTING…' : 'RE-RUN BOTH'}
            </button>
            <button className="btn btn-outline" onClick={runDemo} disabled={state.running}>
              Full pipeline
            </button>
          </div>
          <DemoTag>Recorded demonstration execution</DemoTag>
        </div>
      </header>

      <div className="exec-grid">
        <RunPanel
          title="Original COBOL"
          sub="ORIGINAL · GnuCOBOL 3.2.0"
          run={COBOL_EXECUTION}
          tone="red"
          logs={COBOL_EXECUTION.logs}
        />
        <RunPanel
          title="Generated Python"
          sub={`${PY_VERSION_LABEL[state.pythonVersion].toUpperCase()} · CPYTHON 3.11`}
          run={python}
          tone="blue"
          logs={python.logs}
        />
      </div>

      <div className={`exec-verdict ${checksumsMatch ? 'is-match' : 'is-diff'}`}>
        <span className="exec-verdict-icon">
          <Glyph name={checksumsMatch ? 'check' : 'warn'} size={18} />
        </span>
        <div>
          <strong>
            {checksumsMatch
              ? 'Raw outputs are byte-identical across both runtimes.'
              : 'Raw outputs diverge: 1 record, 2 fields, checksum mismatch.'}
          </strong>
          <span>
            {checksumsMatch
              ? '8 records · 640 bytes · same sha256. Byte identity still requires a human decision before deployment.'
              : 'COBOL sha256 9f2c41d8… vs Python sha256 b41d0c77… — execute the comparison to inspect the exact bytes.'}
          </span>
        </div>
        <button className="btn btn-outline sm" onClick={() => openApp('parity')}>
          OPEN PARITY GATE
        </button>
      </div>

      <div className="grid-3">
        <Panel title="Instrumentation" meta="CAPTURED PER RUN" className="span-2">
          <div className="data-table">
            <div className="dt-head">
              <span>METRIC</span>
              <span>COBOL</span>
              <span>PYTHON</span>
              <span>REQUIRED</span>
              <span>RESULT</span>
            </div>
            {[
              ['Return code', '0', '0', 'equal', 'PASS'],
              ['Records emitted', '8', '8', 'equal', 'PASS'],
              ['Bytes written', '640', '640', 'equal', 'PASS'],
              ['Checksum', '9f2c41d8…', `${python.checksum.slice(0, 8)}…`, 'equal', checksumsMatch ? 'PASS' : 'FAIL'],
              ['Wall clock', '0.018 s', python.runtime, 'informational', '—'],
              ['Errors', '0', '0', 'zero', 'PASS'],
            ].map(([metric, a, b, req, result]) => (
              <div className="dt-row" key={metric}>
                <span>{metric}</span>
                <span className="mono">{a}</span>
                <span className="mono">{b}</span>
                <span className="dt-dim">{req}</span>
                <span className={result === 'FAIL' ? 'dt-fail' : result === 'PASS' ? 'dt-pass' : 'dt-dim'}>
                  {result}
                </span>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Isolation" meta="RUNNER CONTRACT">
          <ul className="rail-list">
            <li>Fixed-width input mounted read-only.</li>
            <li>Output captured as raw bytes, not console text.</li>
            <li>Network access disabled in the runner.</li>
            <li>Time limit 30 s per implementation.</li>
            <li>Compiler warnings retained in the audit trail.</li>
          </ul>
          <p className="panel-note">
            The demonstration environment replays recorded output. It does not claim a live compiler run.
          </p>
        </Panel>
      </div>
    </div>
  );
}
