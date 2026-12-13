import { Suspense, lazy, useRef } from 'react';
import { appById } from '../data/apps';
import { usePg, gateStatus, type WindowState } from '../state/store';
import ErrorBoundary from './ErrorBoundary';
import Glyph, { Logo } from './Glyph';
import type { AppId } from '../state/store';

const Overview = lazy(() => import('../apps/Overview'));
const Workspace = lazy(() => import('../apps/Workspace'));
const SourceApp = lazy(() => import('../apps/SourceApp'));
const PythonApp = lazy(() => import('../apps/PythonApp'));
const TestsApp = lazy(() => import('../apps/TestsApp'));
const ExecuteApp = lazy(() => import('../apps/ExecuteApp'));
const ParityApp = lazy(() => import('../apps/ParityApp'));
const RepairApp = lazy(() => import('../apps/RepairApp'));
const ReviewApp = lazy(() => import('../apps/ReviewApp'));
const LogsApp = lazy(() => import('../apps/LogsApp'));
const BenchmarksApp = lazy(() => import('../apps/BenchmarksApp'));
const HistoryApp = lazy(() => import('../apps/HistoryApp'));
const SettingsApp = lazy(() => import('../apps/SettingsApp'));
const AboutApp = lazy(() => import('../apps/AboutApp'));
const ComingUpApp = lazy(() => import('../apps/ComingUpApp'));
const CopybookApp = lazy(() => import('../apps/CopybookApp'));
const AccountApp = lazy(() => import('../apps/AccountApp'));

const NAV: Array<{ label: string; app: AppId }> = [
  { label: 'Product', app: 'overview' },
  { label: 'Workspace', app: 'workspace' },
  { label: 'Evidence', app: 'parity' },
  { label: 'Review', app: 'review' },
  { label: 'Execute', app: 'execute' },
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
    case 'account':
      return <AccountApp />;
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
    resizeWindow,
    openApp,
    toggleLaunchpad,
  } = usePg();
  const meta = appById(win.id);
  const gate = gateStatus(state);
  const activeProject = state.projects.find((p) => p.id === state.activeProjectId);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const resize = useRef<{ startX: number; startY: number; startW: number; startH: number } | null>(null);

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

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    focusWindow(win.id);
    if (win.maximized) return;
    resize.current = { startX: event.clientX, startY: event.clientY, startW: win.w, startH: win.h };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!resize.current) return;
    resizeWindow(
      win.id,
      resize.current.startW + (event.clientX - resize.current.startX),
      resize.current.startH + (event.clientY - resize.current.startY),
    );
  };

  const endResize = (event: React.PointerEvent<HTMLDivElement>) => {
    resize.current = null;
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
              type="button"
              className="wc-dot wc-red"
              onClick={() => closeWindow(win.id)}
              aria-label={`Close ${meta.name}`}
              title="Close"
            />
            <button
              type="button"
              className="wc-dot wc-amber"
              onClick={() => minimizeWindow(win.id)}
              aria-label={`Minimize ${meta.name}`}
              title="Minimize"
            />
            <button
              type="button"
              className="wc-dot wc-grey"
              onClick={() => toggleMaximize(win.id)}
              aria-label={win.maximized ? `Restore ${meta.name}` : `Maximize ${meta.name}`}
              title={win.maximized ? 'Restore' : 'Maximize'}
            />
            <span className="wc-path">
              paritygate / {activeProject ? activeProject.name.toLowerCase().slice(0, 22) : 'workspace'} / {win.id === 'overview' ? 'home' : meta.id}
            </span>
          </div>
          <div className="wc-right">
            <span className="wc-note">
              {state.running && win.id === 'workspace' ? state.activity : meta.eyebrow}
            </span>
            <button type="button" className="wc-btn" onClick={() => minimizeWindow(win.id)} aria-label="Minimize window">
              <Glyph name="minus" size={12} />
            </button>
            <button
              type="button"
              className="wc-btn"
              onClick={() => toggleMaximize(win.id)}
              aria-label={win.maximized ? 'Restore window' : 'Maximize window'}
            >
              <Glyph name={win.maximized ? 'tile' : 'maximize'} size={12} />
            </button>
            <button type="button" className="wc-btn" onClick={() => closeWindow(win.id)} aria-label="Close window">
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
            <button type="button" className="sh-brand" onClick={() => openApp('overview')} aria-label="ParityGate home">
              <Logo size={20} />
              <span className="sh-word">ParityGate</span><span className="sh-note">IGNITE</span>
              <sup>®</sup>
            </button>

            <nav className="sh-nav" aria-label="Product areas">
              {NAV.map((item) => (
                <button
                  type="button"
                  key={item.app}
                  className={win.id === item.app ? 'is-active' : ''}
                  onClick={() => openApp(item.app)}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="sh-actions">
              <button type="button" className={`sh-gate gate-${gate.tone}`} onClick={() => openApp('parity')}>
                <span />
                {gate.label}
              </button>
              <button type="button" className="sh-run" onClick={() => openApp('execute')}>
                <Glyph name="play" size={11} /> LIVE VERIFY
              </button>
              <button type="button" className="sh-menu" onClick={toggleLaunchpad} aria-label="Open module menu" aria-haspopup="dialog">
                <Glyph name="launchpad" size={13} /> <span>Modules</span>
              </button>
            </div>
          </header>

          <div className="window-body" key={win.id}>
            <div className="surface">
              <ErrorBoundary key={win.id} fallbackTitle={`${meta.name} failed to render`} onReset={() => closeWindow(win.id)}>
                <Suspense
                  fallback={
                    <div className="surface-pad" role="status" aria-live="polite">
                      <p className="panel-note">Loading {meta.name}…</p>
                    </div>
                  }
                >
                  <Surface app={win.id} />
                </Suspense>
              </ErrorBoundary>
            </div>
            {win.id !== 'overview' ? (
              <footer className="app-footer">
                <div>
                  <span className="af-dot" />
                  PARITYGATE / {meta.eyebrow.toUpperCase()}
                </div>
                <div className="af-meta">
                  {activeProject ? activeProject.name.toUpperCase() : 'WORKSPACE'} · {state.uploads.length} FILE{state.uploads.length === 1 ? '' : 'S'} ·{' '}
                  {state.gemini.mode === 'live' ? 'LIVE GEMINI' : 'SANDBOX READY'}
                </div>
                <div className="af-links">
                  <button type="button" onClick={() => openApp('logs')}>Audit trail</button>
                  <button type="button" onClick={() => openApp('overview')}>Overview</button>
                </div>
              </footer>
            ) : null}
          </div>
        </div>
        {!win.maximized ? (
          <div
            className="win-resize"
            onPointerDown={startResize}
            onPointerMove={onResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            aria-hidden="true"
            title="Drag to resize window"
          />
        ) : null}
      </div>
    </section>
  );
}

export default function WindowManager() {
  const { state } = usePg();
  return (
    <main className={`win-layer${state.windows.length ? '' : ' is-empty'}`} aria-label="Workspace windows">
      {state.windows.map((win) => (
        <Window key={win.id} win={win} />
      ))}
    </main>
  );
}
