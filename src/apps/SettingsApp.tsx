import { WALLPAPERS, usePg } from '../state/store';
import { useAuth } from '../auth/AuthContext';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, Field, MetaRow, Panel, Toggle } from '../components/ui';

const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

export default function SettingsApp() {
  const {
    state,
    updateSettings,
    toast,
    resetRun,
    setTheme,
    setWallpaper,
    setCustomWallpaper,
    setWallpaperDim,
  } = usePg();
  const { user, logout } = useAuth();

  const onWallpaperFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast('Choose an image file (PNG, JPG, WebP).', 'warn');
      return;
    }
    if (file.size > 3.5 * 1024 * 1024) {
      toast('Image is too large to persist locally — use one under 3.5 MB.', 'warn');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomWallpaper(reader.result);
        toast('Custom wallpaper saved to this browser.', 'ok');
      }
    };
    reader.onerror = () => toast('That image could not be read.', 'err');
    reader.readAsDataURL(file);
  };

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>TEAM IGNITE · WORKSPACE SETTINGS</Eyebrow>
          <h1>Workspace and appearance settings.</h1>
          <p className="surface-lede">
            Adjust the workspace appearance, default reviewer and translation preferences. Changes are saved locally and applied to new requests.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone={state.gemini.mode === 'live' ? 'ok' : 'warn'}>
            {state.gemini.mode === 'live' ? 'LIVE MODEL' : 'MODEL NOT CONNECTED'}
          </Chip>
          <MetaRow
            items={[
              ['MODEL', state.settings.model],
              ['RETRIES', '3 bounded'],
              ['REPAIR CEILING', String(state.settings.maxRepairs)],
            ]}
          />
        </div>
      </header>

      <div className="settings-grid">
        <div className="stack">
          <Panel
            title="Appearance"
            meta="THEME · WALLPAPER · CONTRAST"
            action={<Chip tone="neutral">{state.theme.toUpperCase()} MODE</Chip>}
          >
            <div className="appearance-block">
              <span className="field-label">MODE</span>
              <div className="seg-control">
                <button
                  className={state.theme === 'dark' ? 'is-active' : ''}
                  onClick={() => setTheme('dark')}
                >
                  <Glyph name="moon" size={12} /> Dark
                </button>
                <button
                  className={state.theme === 'light' ? 'is-active' : ''}
                  onClick={() => setTheme('light')}
                >
                  <Glyph name="sun" size={12} /> Light
                </button>
              </div>
            </div>

            <div className="wallpaper-grid">
              {WALLPAPERS.map((paper) => (
                <button
                  key={paper.id}
                  className={`wp-card${state.wallpaper === paper.id ? ' is-active' : ''}`}
                  onClick={() => setWallpaper(paper.id)}
                >
                  <span className="wp-thumb" style={{ backgroundImage: paper.css }} />
                  <span className="wp-name">{paper.label}</span>
                  <em>{paper.note}</em>
                </button>
              ))}
              <label className={`wp-card${state.wallpaper === 'custom' ? ' is-active' : ''}`}>
                <span
                  className="wp-thumb is-upload"
                  style={state.customWallpaper ? { backgroundImage: `url(${state.customWallpaper})` } : undefined}
                >
                  {state.customWallpaper ? null : <Glyph name="upload" size={16} />}
                </span>
                <span className="wp-name">Upload Custom</span>
                <em>image/* · stored locally</em>
                <input type="file" accept="image/*" className="sr-only" onChange={onWallpaperFile} />
              </label>
            </div>

            <div className="appearance-block is-dim">
              <span className="field-label">WALLPAPER DIMMER</span>
              <div className="range-row">
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={1}
                  value={state.wallpaperDim}
                  onChange={(event) => setWallpaperDim(Number(event.target.value))}
                />
                <span className="range-value">{state.wallpaperDim}%</span>
              </div>
              <p className="field-hint">Darkens the desktop behind the windows. Saved to localStorage.</p>
            </div>
          </Panel>

          <Panel title="Reviewer and workspace" meta="DEFAULTS">
            <div className="config-grid">
              <Field label="Reviewer identity" hint="Taken from the signed-in account on the server. It cannot be typed in.">
                <input value={user?.email || ''} disabled readOnly />
              </Field>
              <Field label="Default target language" hint="Only one target is enabled in this build.">
                <select disabled>
                  <option>Python 3.11 (typed)</option>
                </select>
              </Field>
            </div>
            <div className="settings-actions">
              <button className="btn btn-outline sm" onClick={() => resetRun()}>
                Reset current run
              </button>
              <button
                className="btn btn-ghost sm"
                onClick={() => {
                  updateSettings({
                    model: 'gemini-3.5-flash-lite',
                    temperature: 0.2,
                    maxRepairs: 3,
                    autoRepair: true,
                    strictBytes: true,
                  });
                  toast('Platform defaults applied.');
                }}
              >
                Restore defaults
              </button>
            </div>
          </Panel>
        </div>

        <aside className="stack">
          <div className="rail-card">
            <span className="rail-kicker">SIGNED IN</span>
            <MetaRow
              items={[
                ['ACCOUNT', user?.email || '—'],
                ['ROLE', user?.role || '—'],
                ['EMAIL VERIFIED', user?.emailVerified ? 'yes' : 'no'],
              ]}
            />
            <div className="settings-actions">
              <button className="btn btn-outline sm" onClick={() => void logout()}>
                Sign out
              </button>
            </div>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">RUN CONFIGURATION</span>
            <MetaRow
              items={[
                ['MODEL', state.settings.model],
                ['TEMPERATURE', state.settings.temperature.toFixed(2)],
                ['REPAIR CEILING', `${state.settings.maxRepairs} attempts`],
                ['STRICT BYTES', state.settings.strictBytes ? 'on' : 'off'],
                ['AUTO REPAIR', state.settings.autoRepair ? 'on' : 'off'],
                ['REVIEWER', state.settings.reviewer || 'unassigned'],
              ]}
            />
          </div>

          <div className="rail-card">
            <span className="rail-kicker">ENVIRONMENT</span>
            <MetaRow
              items={[
                ['API', '/api (same origin)'],
                ['RUNTIME', 'local application · server API'],
                ['GEMINI', state.gemini.mode],
                ['VERSION', 'ParityGate'],
              ]}
            />
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="warn" size={12} /> HONESTY CONTRACT
            </span>
            <ul className="rail-list">
              <li>No key is ever rendered into the page.</li>
              <li>Only uploaded workspace files are used for verification.</li>
              <li>Errors are reported, never silently replaced.</li>
              <li>Approval stays human, even in live mode.</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
