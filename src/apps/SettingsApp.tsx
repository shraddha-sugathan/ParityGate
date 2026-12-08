import { useState } from 'react';
import { COSTINGS } from '../data/demo';
import { WALLPAPERS, usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, Field, MetaRow, Panel, Toggle } from '../components/ui';

const MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'];

export default function SettingsApp() {
  const {
    state,
    updateSettings,
    checkGemini,
    toast,
    resetRun,
    setTheme,
    setWallpaper,
    setCustomWallpaper,
    setWallpaperDim,
  } = usePg();
  const [keyVisible, setKeyVisible] = useState(false);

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
          <Eyebrow red>CONFIGURATION · SERVER-SIDE KEYS</Eyebrow>
          <h1>Model, limits and credentials.</h1>
          <p className="surface-lede">
            Gemini access is proxied by the ParityGate server. The browser never holds an API key, never sees
            one, and cannot call the provider directly. Changes here are saved locally and applied to new
            requests.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone={state.gemini.mode === 'live' ? 'ok' : 'warn'}>
            {state.gemini.mode === 'live' ? 'GEMINI LIVE' : 'DEMONSTRATION MODE'}
          </Chip>
          <MetaRow
            items={[
              ['MODEL', state.settings.model],
              ['RETRIES', '3 bounded'],
              ['REPAIR CEILING', String(state.settings.maxRepairs)],
              ['KEY', 'server-side only'],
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

          <Panel
            title="Gemini connection"
            meta="PROXIED · /api/gemini"
            action={
              <button className="btn btn-outline sm" onClick={() => void checkGemini()}>
                <Glyph name="lock" size={12} /> TEST CONNECTION
              </button>
            }
          >
            <div className={`conn-card ${state.gemini.configured ? 'is-live' : 'is-demo'}`}>
              <span className="conn-dot" />
              <div>
                <strong>
                  {state.gemini.configured ? 'Server key detected' : 'No server key configured'}
                </strong>
                <p>
                  {state.gemini.note ??
                    'Checking the server for GEMINI_API_KEY. Without it, the workspace runs on labelled demonstration data.'}
                </p>
              </div>
              <span className="conn-mode">{state.gemini.mode.toUpperCase()}</span>
            </div>

            <div className="config-grid">
              <Field label="Translation model" hint="The model allowlist is enforced server-side.">
                <select
                  value={state.settings.model}
                  onChange={(event) => updateSettings({ model: event.target.value })}
                >
                  {MODELS.map((model) => (
                    <option key={model}>{model}</option>
                  ))}
                </select>
              </Field>
              <Field label="Temperature" hint="Applied to translation and repair requests.">
                <div className="range-row">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={state.settings.temperature}
                    onChange={(event) => updateSettings({ temperature: Number(event.target.value) })}
                  />
                  <span className="range-value">{state.settings.temperature.toFixed(2)}</span>
                </div>
              </Field>
              <Field label="Repair ceiling" hint="Hard ceiling of three attempts across the platform.">
                <select
                  value={state.settings.maxRepairs}
                  onChange={(event) => updateSettings({ maxRepairs: Number(event.target.value) })}
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n} attempt{n > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Request timeout" hint="Bounded retry is applied to 429 and 5xx responses.">
                <input value="30 s · 3 attempts · backoff" readOnly />
              </Field>
            </div>

            <div className="config-toggles">
              <Toggle
                checked={state.settings.autoRepair}
                onChange={(next) => updateSettings({ autoRepair: next })}
                label="Automatic repair after a mismatch"
                hint="Repair proposals are automatic. Approval never is."
              />
              <Toggle
                checked={state.settings.strictBytes}
                onChange={(next) => updateSettings({ strictBytes: next })}
                label="Strict byte comparison"
                hint="Disable only for exploratory runs; strict parity remains the default."
              />
            </div>
          </Panel>

          <Panel title="Credentials" meta="NEVER STORED IN THE BROWSER">
            <div className="cred-row">
              <div>
                <span className="field-label">GEMINI_API_KEY</span>
                <div className="secret-field">
                  <code>{keyVisible ? 'stored in server environment — value never returned' : '••••••••••••••••••••••••'}</code>
                  <button className="icon-btn" onClick={() => setKeyVisible(!keyVisible)}>
                    {keyVisible ? 'HIDE NOTE' : 'REVEAL NOTE'}
                  </button>
                </div>
                <p className="field-hint">
                  Set this in the server environment (for example a local <code>.env</code> read by the API
                  process) and restart. The key is used only for outbound Gemini calls and is redacted from
                  logs and responses.
                </p>
              </div>
              <div className="cred-badges">
                <Chip tone="neutral">SERVER-SIDE</Chip>
                <Chip tone="neutral">NO CLIENT BUNDLE</Chip>
                <Chip tone="neutral">NOT LOGGED</Chip>
              </div>
            </div>
            <MetaRow
              items={[
                ['PROXY ROUTES', 'POST /api/gemini/translate · /repair'],
                ['STATUS ROUTE', 'GET /api/gemini/status'],
                ['RETRY POLICY', '3 attempts, 429 + 5xx only'],
                ['FAILURE MODE', 'explicit error, no fabricated output'],
              ]}
            />
            <p className="panel-note">
              Gemini API failures are surfaced as errors. A 429 is retried with backoff, then reported. The
              platform never substitutes synthetic output for a failed live call without labelling it.
            </p>
          </Panel>

          <Panel title="Reviewer and workspace" meta="DEFAULTS">
            <div className="config-grid">
              <Field label="Default reviewer identity" hint="Recorded with every approval decision.">
                <input
                  value={state.settings.reviewer}
                  onChange={(event) => updateSettings({ reviewer: event.target.value })}
                  placeholder="name@bank.example"
                />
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
                    model: 'gemini-2.5-flash',
                    temperature: 0.2,
                    maxRepairs: 3,
                    autoRepair: true,
                    strictBytes: true,
                  });
                  toast('Settings restored to the platform defaults.');
                }}
              >
                Restore defaults
              </button>
            </div>
          </Panel>
        </div>

        <aside className="stack">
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
            <span className="rail-kicker">USAGE THIS RUN</span>
            <MetaRow
              items={[
                ['TOKENS', COSTINGS.runTokens.toLocaleString()],
                ['PROMPT', COSTINGS.promptTokens.toLocaleString()],
                ['COMPLETION', COSTINGS.completionTokens.toLocaleString()],
                ['EST. COST', COSTINGS.runCost],
                ['DURATION', COSTINGS.duration],
              ]}
            />
            <p className="rail-note">
              Figures are illustrative for the recorded demonstration. Live calls report actual usage.
            </p>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">ENVIRONMENT</span>
            <MetaRow
              items={[
                ['API', '/api (same origin)'],
                ['RUNTIME', 'browser demo · server proxy'],
                ['GEMINI', state.gemini.mode],
                ['VERSION', 'ParityGate 0.9.4 (demo)'],
              ]}
            />
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="warn" size={12} /> HONESTY CONTRACT
            </span>
            <ul className="rail-list">
              <li>No key is ever rendered into the page.</li>
              <li>Demonstration figures are labelled wherever shown.</li>
              <li>Errors are reported, never silently replaced.</li>
              <li>Approval stays human, even in live mode.</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
