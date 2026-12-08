import Glyph from './Glyph';
import { appById, dockApps } from '../data/apps';
import { usePg, gateStatus } from '../state/store';

export default function Dock() {
  const { state, clickDock, toggleLaunchpad, runDemo } = usePg();
  const gate = gateStatus(state);

  return (
    <div className="dock-wrap">
      <nav className="dock" aria-label="Applications">
        <button className="dock-start" onClick={toggleLaunchpad} aria-label="Open launchpad">
          <Glyph name="launchpad" size={16} />
          <span>START</span>
        </button>

        <span className="dock-divider" />

        {dockApps.map((app) => {
          const win = state.windows.find((w) => w.id === app.id);
          const isOpen = Boolean(win);
          const isActive = isOpen && !win?.minimized && state.app === app.id;
          const isMin = Boolean(win?.minimized);
          return (
            <button
              key={app.id}
              className={`dock-app${isActive ? ' is-active' : ''}${isOpen ? ' is-open' : ''}${isMin ? ' is-min' : ''}`}
              onClick={() => clickDock(app.id)}
              aria-label={`${app.name}${isMin ? ' (minimized)' : ''}`}
              title={`${app.name} — ${app.blurb}`}
            >
              <span className="dock-glyph">
                <Glyph name={app.icon} size={17} />
              </span>
              <span className="dock-label">{app.short}</span>
              <i
                className={`dock-dot${isOpen ? ' is-open' : ''}${isActive ? ' is-active' : ''}${isMin ? ' is-min' : ''}`}
                aria-hidden="true"
              />
            </button>
          );
        })}

        <span className="dock-divider" />

        <button
          className={`dock-run${state.running ? ' is-running' : ''}`}
          onClick={runDemo}
          disabled={state.running}
          title="Run the full demonstration pipeline"
        >
          <Glyph name="play" size={13} />
          <span>{state.running ? 'RUNNING' : 'RUN'}</span>
          <i className={`dock-gate gate-${gate.tone}`} />
        </button>
      </nav>
    </div>
  );
}
