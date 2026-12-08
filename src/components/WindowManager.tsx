import { useRef } from 'react';
import { appById } from '../data/apps';
import { usePg, gateStatus, type WindowState } from '../state/store';
import Glyph, { Logo } from './Glyph';
import Overview from '../apps/Overview';
import Workspace from '../apps/Workspace';
import SourceApp from '../apps/SourceApp';
import PythonApp from '../apps/PythonApp';
import TestsApp from '../apps/TestsApp';
import ExecuteApp from '../apps/ExecuteApp';
import ParityApp from '../apps/ParityApp';
import RepairApp from '../apps/RepairApp';
import ReviewApp from '../apps/ReviewApp';
import LogsApp from '../apps/LogsApp';
import BenchmarksApp from '../apps/BenchmarksApp';
import HistoryApp from '../apps/HistoryApp';
import SettingsApp from '../apps/SettingsApp';
import AboutApp from '../apps/AboutApp';
import ComingUpApp from '../apps/ComingUpApp';
import CopybookApp from '../apps/CopybookApp';
import type { AppId } from '../state/store';

const NAV: Array<{ label: string; app: AppId }> = [
  { label: 'Product', app: 'overview' },
  { label: 'Workspace', app: 'workspace' },
  { label: 'Evidence', app: 'parity' },
  { label: 'Review', app: 'review' },
  { label: 'Benchmarks', app: 'benchmarks' },
];

function Surface({ app }: { app: AppId }) {
  switch (app) {
    case 'workspace':
      return <Workspace />;
    case 'source':
      return <SourceApp />;
    case 'python':
      return <PythonApp />;
    case 'tests':
      return <TestsApp />;
    case 'execute':
      return <ExecuteApp />;
    case 'parity':
      return <ParityApp />;
    case 'repair':
      return <RepairApp />;
    case 'review':
      return <ReviewApp />;
    case 'logs':
      return <LogsApp />;
    case 'benchmarks':
      return <BenchmarksApp />;
    case 'history':
      return <HistoryApp />;
    case 'settings':
      return <SettingsApp />;
    case 'about':
      return <AboutApp />;
    case 'comingup':
      return <ComingUpApp />;
    case 'copybook':
      return <CopybookApp />;
    default:
      return <Overview />;
  }
}

function Window({ win }: { win: WindowState }) {
  const {
    state,
    closeWindow,
    minimizeWindow,
    toggleMaximize,
    focusWindow,
    moveWindow,
    openApp,
    runDemo,
    toggleLaunchpad,
  } = usePg();
  const meta = appById(win.id);
  const gate = gateStatus(state);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    focusWindow(win.id);
    if (win.maximized) return;
    drag.current = { dx: event.clientX - win.x, dy: event.clientY - win.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    moveWindow(win.id, event.clientX - drag.current.dx, event.clientY - drag.current.dy);
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <section
      className={`win${win.maximized ? ' is-max' : ''}${win.minimized ? ' is-min' : ''}${state.app === win.id ? ' is-focus' : ''}`}
      style={{
        left: win.maximized ? undefined : win.x,
        top: win.maximized ? undefined : win.y,
        width: win.maximized ? undefined : win.w,
        height: win.maximized ? undefined : win.h,
        zIndex: win.z,
      }}
      aria-label={meta.title}
      onPointerDown={() => focusWindow(win.id)}
    >
      <div className="window">
        <div
          className="wc"
          onPointerDown={startDrag}
          onPointerMove={onDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => toggleMaximize(win.id)}
        >
          <div className="wc-left">
            <button
              className="wc-dot wc-red"
              onClick={() => closeWindow(win.id)}
              aria-label="Close window"
              title="Close"
            />
            <button
              className="wc-dot wc-amber"
              onClick={() => minimizeWindow(win.id)}
              aria-label="Minimize window"
              title="Minimize"
            />
            <button
              className="wc-dot wc-grey"
              onClick={() => toggleMaximize(win.id)}
              aria-label={win.maximized ? 'Restore window' : 'Maximize window'}
              title={win.maximized ? 'Restore' : 'Maximize'}
            />
            <span className="wc-path">
              paritygate / runs / {win.id === 'overview' ? 'home' : meta.id}
            </span>
          </div>
          <div className="wc-right">
            <span className="wc-note">
              {state.running && win.id === 'workspace' ? state.activity : meta.eyebrow}
            </span>
            <button className="wc-btn" onClick={() => minimizeWindow(win.id)} aria-label="Minimize window">
              <Glyph name="minus" size={12} />
            </button>
            <button
              className="wc-btn"
              onClick={() => toggleMaximize(win.id)}
              aria-label={win.maximized ? 'Restore window' : 'Maximize window'}
            >
              <Glyph name={win.maximized ? 'tile' : 'maximize'} size={12} />
            </button>
            <button className="wc-btn" onClick={() => closeWindow(win.id)} aria-label="Close window">
              <Glyph name="close" size={11} />
            </button>
          </div>
        </div>

        {state.running && win.id === 'workspace' ? (
          <div className="wc-progress" aria-hidden="true">
            <span style={{ width: `${state.progress}%` }} />
          </div>
        ) : null}

        <div className="window-inner">
          <header className="site-head">
            <button className="sh-brand" onClick={() => openApp('overview')} aria-label="ParityGate home">
              <Logo size={20} />
              <span className="sh-word">ParityGate</span>
              <sup>®</sup>
            </button>

            <nav className="sh-nav" aria-label="Product areas">
              {NAV.map((item) => (
                <button
                  key={item.app}
                  className={win.id === item.app ? 'is-active' : ''}
                  onClick={() => openApp(item.app)}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="sh-actions">
              <button className={`sh-gate gate-${gate.tone}`} onClick={() => openApp('parity')}>
                <span />
                {gate.label}
              </button>
              <button className="sh-run" onClick={runDemo} disabled={state.running}>
                {state.running ? (
                  <>
                    <span className="spin" /> {Math.round(state.progress)}%
                  </>
                ) : (
                  <>
                    <Glyph name="play" size={11} /> RUN PIPELINE
                  </>
                )}
              </button>
              <button className="sh-menu" onClick={toggleLaunchpad}>
                Menu
              </button>
            </div>
          </header>

          <div className="window-body" key={win.id}>
            <div className="surface">
              <Surface app={win.id} />
            </div>
            {win.id !== 'overview' ? (
              <footer className="app-footer">
                <div>
                  <span className="af-dot" />
                  PARITYGATE / {meta.eyebrow.toUpperCase()}
                </div>
                <div className="af-meta">
                  MODULE {meta.short.toUpperCase()} · RUN 2481 ·{' '}
                  {state.gemini.mode === 'live' ? 'LIVE GEMINI' : 'DEMONSTRATION DATA'}
                </div>
                <div className="af-links">
                  <button onClick={() => openApp('logs')}>Audit trail</button>
                  <button onClick={() => openApp('overview')}>Overview</button>
                </div>
              </footer>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function WindowManager() {
  const { state } = usePg();
  return (
    <div className={`win-layer${state.windows.length ? '' : ' is-empty'}`}>
      {state.windows.map((win) => (
        <Window key={win.id} win={win} />
      ))}
    </div>
  );
}
