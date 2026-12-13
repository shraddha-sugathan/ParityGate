import { useEffect, useRef, useState } from 'react';
import Glyph, { Logo } from './Glyph';
import { usePg, gateStatus } from '../state/store';
import { useClock, osStamp } from './ui';
import { useAuth } from '../auth/AuthContext';
import type { AppId } from '../state/store';

type MenuItem = {
  label: string;
  app?: AppId;
  action?: 'run' | 'reset' | 'approve' | 'close-all' | 'tile' | 'theme';
  hint?: string;
};
type Menu = { label: string; items: MenuItem[] };

export default function MenuBar() {
  const {
    state,
    openApp,
    runDemo,
    resetRun,
    approve,
    toggleNotifications,
    openNotice,
    markAllRead,
    closeAll,
    tileWindows,
    toggleTheme,
  } = usePg();
  const { user } = useAuth();
  const [open, setOpen] = useState<string | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const now = useClock();
  const time = osStamp(now);
  const gate = gateStatus(state);
  const unread = state.notifications.filter((n) => !n.read).length;
  const openCount = state.windows.length;

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(event.target as Node)) {
        setOpen(null);
        setModelOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(null);
        setModelOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const menus: Menu[] = [
    {
      label: 'Run',
      items: [
        { label: 'Start demonstration pipeline', action: 'run', hint: '⌘R' },
        { label: 'Reset current run', action: 'reset' },
        { label: 'Open workspace', app: 'workspace' },
      ],
    },
    {
      label: 'Evidence',
      items: [
        { label: 'Parity and byte diff', app: 'parity' },
        { label: 'Dual execution', app: 'execute' },
        { label: 'Repair history', app: 'repair' },
        { label: 'Evidence vault', app: 'logs' },
      ],
    },
    {
      label: 'Review',
      items: [
        { label: 'Human review workspace', app: 'review' },
        { label: 'Record approval', action: 'approve' },
        { label: 'Benchmarks', app: 'benchmarks' },
      ],
    },
    {
      label: 'Desktop',
      items: [
        { label: 'Tile windows side by side', action: 'tile', hint: '⌘T' },
        { label: 'Close all windows', action: 'close-all', hint: '⌘W' },
        { label: 'Change wallpaper', app: 'settings' },
        { label: 'Toggle dark / light mode', action: 'theme' },
      ],
    },
    {
      label: 'Model',
      items: [
        { label: 'Gemini configuration', app: 'settings' },
        { label: 'Run history', app: 'history' },
        { label: 'Test suite', app: 'tests' },
      ],
    },
  ];

  const handleItem = (item: MenuItem) => {
    setOpen(null);
    if (item.app) openApp(item.app);
    if (item.action === 'run') runDemo();
    if (item.action === 'reset') resetRun();
    if (item.action === 'approve') approve();
    if (item.action === 'close-all') closeAll();
    if (item.action === 'tile') tileWindows();
    if (item.action === 'theme') toggleTheme();
  };

  return (
    <div className="menubar" ref={barRef}>
      <div className="menubar-left">
        <button className="mb-brand" onClick={() => openApp('overview')} aria-label="ParityGate overview">
          <Logo size={15} />
          <span>ParityGate</span>
        </button>
        {menus.map((menu) => (
          <div className="mb-menu" key={menu.label}>
            <button
              className={`mb-item${open === menu.label ? ' is-open' : ''}`}
              onClick={() => {
                setOpen(open === menu.label ? null : menu.label);
                setModelOpen(false);
              }}
              aria-expanded={open === menu.label}
            >
              {menu.label}
            </button>
            {open === menu.label ? (
              <div className="mb-dropdown" role="menu">
                {menu.items.map((item) => (
                  <button key={item.label} role="menuitem" onClick={() => handleItem(item)}>
                    <span>{item.label}</span>
                    {item.hint ? <em>{item.hint}</em> : <Glyph name="arrow" size={12} />}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ))}

        <button className="mb-tile" onClick={tileWindows} title="Tile COBOL Source and Generated Python">
          <Glyph name="tile" size={12} />
          <span>Tile</span>
        </button>
        {openCount > 0 ? (
          <button className="mb-close-all" onClick={closeAll} title="Close every open window">
            Close All ({openCount})
          </button>
        ) : null}
      </div>

      <div className="menubar-right">
        <div className="mb-pop-wrap">
          <button
            className={`mb-status${state.gemini.mode === 'live' ? ' is-live' : ''}`}
            onClick={() => {
              setModelOpen(!modelOpen);
              setOpen(null);
            }}
            aria-expanded={modelOpen}
            title={state.gemini.note}
          >
            <span className="mb-status-dot" />
            MODEL : {state.settings.model.replace('gemini-', 'G-')}
          </button>
          {modelOpen ? (
            <div className="mb-pop" role="dialog" aria-label="Active model configuration">
              <span className="mb-pop-kicker">ACTIVE INFERENCE</span>
              <strong>{state.gemini.mode === 'live' ? state.gemini.model : state.settings.model}</strong>
              <dl>
                <div>
                  <dt>PROVIDER</dt>
                  <dd>Gemini / Vertex AI</dd>
                </div>
                <div>
                  <dt>MODE</dt>
                  <dd>{state.gemini.mode === 'live' ? 'LIVE · SERVER PROXY' : 'DEMONSTRATION'}</dd>
                </div>
                <div>
                  <dt>TEMPERATURE</dt>
                  <dd>{state.settings.temperature.toFixed(2)}</dd>
                </div>
                <div>
                  <dt>MAX REPAIRS</dt>
                  <dd>{state.settings.maxRepairs} attempts</dd>
                </div>
                <div>
                  <dt>AI CALLS</dt>
                  <dd>{state.gemini.usage.calls} recorded</dd>
                </div>
                <div>
                  <dt>TOKENS</dt>
                  <dd>{state.gemini.usage.totalTokens.toLocaleString()} total</dd>
                </div>
              </dl>
              <button className="mb-pop-link" onClick={() => openApp('settings')}>
                Model settings <Glyph name="arrow" size={11} />
              </button>
            </div>
          ) : null}
        </div>

        <button className={`mb-status gate-${gate.tone}`} onClick={() => openApp('parity')}>
          GATE : {gate.label.toUpperCase()}
        </button>
        <button
          className={`mb-status approval-${state.approvedBy ? 'ok' : 'pending'}`}
          onClick={() => openApp('review')}
        >
          APPROVAL · {state.approvedBy ? 'RECORDED' : 'PENDING'}
        </button>

        <button
          className="mb-theme"
          onClick={toggleTheme}
          aria-label={`Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode`}
          title={`Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode`}
        >
          <Glyph name={state.theme === 'dark' ? 'sun' : 'moon'} size={13} />
        </button>

        <button
          className="mb-status"
          onClick={() => openApp('account')}
          title={user?.email ? `Signed in as ${user.email}` : 'Account'}
        >
          ACCOUNT · {user?.role || 'GUEST'}
        </button>

        <span className="mb-time">{time}</span>

        <button
          className={`mb-bell${state.ncOpen ? ' is-open' : ''}`}
          onClick={toggleNotifications}
          aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        >
          <Glyph name="bell" size={14} />
          {unread ? <span className="mb-badge">{unread}</span> : null}
        </button>
      </div>

      {state.ncOpen ? (
        <div className="nc" role="dialog" aria-label="Notification center">
          <header className="nc-head">
            <div>
              <span className="nc-kicker">PARITYGATE · SIGNAL FEED</span>
              <strong>Notification Center</strong>
            </div>
            <button onClick={toggleNotifications} aria-label="Close notifications">
              <Glyph name="close" size={14} />
            </button>
          </header>
          <div className="nc-list">
            {state.notifications.map((notice) => (
              <button
                key={notice.id}
                className={`nc-card${notice.read ? ' is-read' : ''}`}
                onClick={() => openNotice(notice)}
              >
                <span className="nc-meta">{notice.meta}</span>
                <strong>{notice.title}</strong>
                <p>{notice.body}</p>
              </button>
            ))}
          </div>
          <footer className="nc-foot">
            <button className="link-btn" onClick={markAllRead}>
              Mark all read
            </button>
            <span>{state.notifications.length} transmissions</span>
          </footer>
        </div>
      ) : null}
    </div>
  );
}
