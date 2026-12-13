import { useEffect } from 'react';
import Glyph from './Glyph';
import { usePg } from '../state/store';

export default function ContextMenu() {
  const { state, openApp, closeContextMenu, closeAll, tileWindows, toggleTheme } = usePg();

  useEffect(() => {
    if (!state.contextMenu) return;
    const close = () => closeContextMenu();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [state.contextMenu, closeContextMenu]);

  if (!state.contextMenu) return null;
  const { x, y } = state.contextMenu;
  const left = Math.min(x, window.innerWidth - 240);
  const top = Math.min(y, window.innerHeight - 240);

  const run = (action: () => void) => (event: React.MouseEvent) => {
    event.stopPropagation();
    action();
    closeContextMenu();
  };

  return (
    <div className="ctx-menu" style={{ left, top }} role="menu" aria-label="Desktop actions">
      <span className="ctx-kicker">DESKTOP</span>
      <button role="menuitem" onClick={run(() => openApp('settings'))}>
        <Glyph name="layers" size={13} />
        Change Wallpaper
      </button>
      <button role="menuitem" onClick={run(toggleTheme)}>
        <Glyph name={state.theme === 'dark' ? 'sun' : 'moon'} size={13} />
        Toggle Dark / Light Mode
      </button>
      <button role="menuitem" onClick={run(tileWindows)}>
        <Glyph name="tile" size={13} />
        Tile Windows
      </button>
      <span className="ctx-rule" />
      <button role="menuitem" className="is-danger" onClick={run(closeAll)} disabled={!state.windows.length}>
        <Glyph name="close" size={12} />
        Close All Windows
      </button>
    </div>
  );
}
