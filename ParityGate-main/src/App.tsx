import { PgProvider, usePg, WALLPAPERS } from './state/store';
import MenuBar from './components/MenuBar';
import DesktopIcons from './components/DesktopIcons';
import WindowManager from './components/WindowManager';
import Dock from './components/Dock';
import Launchpad from './components/Launchpad';
import ContextMenu from './components/ContextMenu';
import Glyph from './components/Glyph';

function Toast() {
  const { state, dismissToast } = usePg();
  if (!state.toast) return null;
  return (
    <div className={`toast toast-${state.toast.tone}`} role="status">
      <Glyph name={state.toast.tone === 'ok' ? 'check' : 'warn'} size={14} />
      <p>{state.toast.text}</p>
      <button onClick={dismissToast} aria-label="Dismiss message">
        <Glyph name="close" size={12} />
      </button>
    </div>
  );
}

function WallpaperLayer() {
  const { state } = usePg();
  const preset = WALLPAPERS.find((w) => w.id === state.wallpaper) ?? WALLPAPERS[0];
  const css =
    state.wallpaper === 'custom' && state.customWallpaper
      ? `url(${state.customWallpaper})`
      : preset.css;
  return (
    <div className={`wallpaper wp-${state.wallpaper}`} aria-hidden="true">
      <div className="wallpaper-image" style={{ backgroundImage: css }} />
      <div className="wallpaper-dim" style={{ opacity: state.wallpaperDim / 100 }} />
      <div className="wallpaper-veil" />
      <div className="wallpaper-scan" />
    </div>
  );
}

function Desktop() {
  const { state, openContextMenu, closeContextMenu, closeAll, toggleLaunchpad, toggleNotifications } = usePg();

  const onContextMenu = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('.win, .menubar, .dock, .launchpad, .ctx-menu, .toast')) return;
    event.preventDefault();
    openContextMenu(event.clientX, event.clientY);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (state.contextMenu) closeContextMenu();
      if (state.launchpadOpen) toggleLaunchpad();
      if (state.ncOpen) toggleNotifications();
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'w') {
      event.preventDefault();
      closeAll();
    }
  };

  return (
    <div className="os" onContextMenu={onContextMenu} onKeyDown={onKeyDown} tabIndex={-1}>
      <WallpaperLayer />
      <MenuBar />
      <DesktopIcons />
      <WindowManager />
      <Dock />
      <Launchpad />
      <ContextMenu />
      <Toast />
    </div>
  );
}

export default function App() {
  return (
    <PgProvider>
      <Desktop />
    </PgProvider>
  );
}
