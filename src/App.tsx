import { useEffect, useState } from 'react';
import { PgProvider, usePg, WALLPAPERS } from './state/store';
import { AuthProvider, useAuth } from './auth/AuthContext';
import AuthScreens from './components/AuthScreens';
import MenuBar from './components/MenuBar';
import DesktopIcons from './components/DesktopIcons';
import WindowManager from './components/WindowManager';
import Dock from './components/Dock';
import Launchpad from './components/Launchpad';
import ContextMenu from './components/ContextMenu';
import ErrorBoundary from './components/ErrorBoundary';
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
  const { state, openContextMenu, closeContextMenu, closeAll, minimizeWindow, toggleLaunchpad, toggleNotifications } = usePg();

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
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'm' && state.app) {
      event.preventDefault();
      minimizeWindow(state.app);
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

function StartupScreen() {
  return (
    <div className="startup-screen" role="status" aria-label="Loading Parity">
      <div className="startup-glow" aria-hidden="true" />
      <div className="startup-content">
        <div className="startup-mark" aria-hidden="true"><span /><span /><span /></div>
        <h1>PARITY</h1>
        <p>UNDERSTAND LEGACY CODE. VERIFY EVERY CHANGE.</p>
        <div className="startup-progress" aria-hidden="true"><span /></div>
      </div>
    </div>
  );
}

function isAuthDeepLink() {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  return (
    path === '/verify-email' ||
    path === '/reset-password' ||
    params.has('verify') ||
    params.has('reset')
  );
}

function Gate() {
  const { ready, user } = useAuth();
  const [splash, setSplash] = useState(() => !isAuthDeepLink());

  useEffect(() => {
    if (!splash) return;
    const timeout = window.setTimeout(() => setSplash(false), 1400);
    return () => window.clearTimeout(timeout);
  }, [splash]);

  if (!ready) return <StartupScreen />;
  if (!user || !user.emailVerified) {
    if (splash) return <StartupScreen />;
    return <AuthScreens />;
  }
  // A per-account key discards all in-memory application state on account switch.
  return (
    <PgProvider key={user.id}>
      <Desktop />
    </PgProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary fallbackTitle="ParityGate encountered an unexpected error">
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </ErrorBoundary>
  );
}
