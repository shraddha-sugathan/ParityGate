import { useEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import { APPS } from '../data/apps';
import { usePg } from '../state/store';

export default function Launchpad() {
  const { state, openApp, toggleLaunchpad } = usePg();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.launchpadOpen) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [state.launchpadOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        toggleLaunchpad();
        return;
      }
      if (event.key === 'Escape' && state.launchpadOpen) toggleLaunchpad();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.launchpadOpen, toggleLaunchpad]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return APPS;
    return APPS.filter((app) =>
      `${app.name} ${app.title} ${app.blurb} ${app.eyebrow}`.toLowerCase().includes(q),
    );
  }, [query]);

  if (!state.launchpadOpen) return null;

  return (
    <div className="launchpad" role="dialog" aria-modal="true" aria-label="Launchpad">
      <div className="launchpad-backdrop" onClick={toggleLaunchpad} />
      <div className="launchpad-panel">
        <header className="launchpad-head">
          <div>
            <span className="launchpad-kicker">PARITYGATE / NAVIGATION</span>
            <h2>Modules</h2>
          </div>
          <div className="launchpad-search">
            <Glyph name="search" size={14} />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a surface — parity, repair, settings…"
              aria-label="Search applications"
            />
            {query ? (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search">
                <Glyph name="close" size={12} />
              </button>
            ) : null}
          </div>
          <button type="button" className="launchpad-close" onClick={toggleLaunchpad} aria-label="Close launchpad">
            <Glyph name="close" size={15} />
          </button>
        </header>

        <div className="launchpad-grid">
          {filtered.map((app) => (
            <button type="button" key={app.id} className="lp-app" onClick={() => openApp(app.id)}>
              <span className="lp-icon">
                <Glyph name={app.icon} size={22} />
              </span>
              <span className="lp-name">{app.name}</span>
              <span className="lp-blurb">{app.blurb}</span>
            </button>
          ))}
          {filtered.length === 0 ? (
            <p className="lp-empty">No surface matches “{query}”. Try “parity”, “review” or “logs”.</p>
          ) : null}
        </div>

        <footer className="launchpad-foot">
          <span>{APPS.length} surfaces · Cmd/Ctrl + K to toggle</span>
          <span>ESC to close</span>
        </footer>
      </div>
    </div>
  );
}
