import Glyph from './Glyph';
import { DESKTOP_ENTRIES } from '../data/apps';
import { usePg } from '../state/store';

export default function DesktopIcons() {
  const { openApp } = usePg();
  return (
    <div className="desktop-icons" aria-label="Desktop shortcuts">
      {DESKTOP_ENTRIES.map((entry) => (
        <button
          key={entry.id}
          className={`desktop-icon is-${entry.kind}`}
          onDoubleClick={() => openApp(entry.app)}
          onClick={() => openApp(entry.app)}
          title={entry.label}
        >
          <span className="di-glyph">
            <Glyph name={entry.icon} size={25} />
          </span>
          <span className="di-label">{entry.label}</span>
        </button>
      ))}
    </div>
  );
}
