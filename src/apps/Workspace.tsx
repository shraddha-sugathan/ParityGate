import {
  analyzeProject,
  cacheTranslation,
  deleteProjectFile,
  downloadProjectFile,
  getCachedTranslation,
  getProjectContext,
  getStorageUsage,
  listOrganizations,
  listProjectFiles,
  uploadCobol,
  type CobolAnalysisResponse,
  type Organization,
} from '../services/paritygate';
import { apiFetch, readJson } from '../services/http';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PY_VERSION_LABEL } from '../data/demo';
import { usePg, gateStatus } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, Field, MetaRow, Panel, Stat, Terminal, Toggle, Eyebrow } from '../components/ui';

const TARGETS = ['Python 3.11 (typed)'];
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

export default function Workspace() {
  const {
    state,
    resetRun,
    addUpload,
    setSource,
    updateSettings,
    translateWithGemini,
    openApp,
    restoreCandidate,
    removeUpload,
    switchProject,
    createNewProject,
    removeProject,
    toast,
  } = usePg();
  const [tab, setTab] = useState<'upload' | 'editor'>('upload');
  const [drag, setDrag] = useState(false);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translationMessage, setTranslationMessage] = useState('');
  const [project, setProject] = useState<{ id: string; name: string; owner_id: string } | null>(null);
  const [usage, setUsage] = useState<{ usedBytes: number; quotaBytes: number } | null>(null);
  const [analysis, setAnalysis] = useState<CobolAnalysisResponse | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectOrgId, setNewProjectOrgId] = useState('');
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [creatingProject, setCreatingProject] = useState(false);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<{ id: string; name: string } | null>(null);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const gate = gateStatus(state);
  const edited = state.source.trim() !== '';

  const refreshContext = useCallback(async () => {
    try {
      const [context, storage, analysisData, orgList] = await Promise.all([
        getProjectContext(state.activeProjectId || undefined),
        getStorageUsage(state.activeProjectId || undefined),
        analyzeProject(state.activeProjectId || undefined).catch(() => null),
        listOrganizations().catch(() => [] as Organization[]),
      ]);
      setProject({ id: context.project.id, name: context.project.name, owner_id: context.project.owner_id });
      setUsage(storage);
      setAnalysis(analysisData);
      setOrgs(orgList);
    } catch {
      /* keep current UI responsive */
    }
  }, [state.activeProjectId]);

  useEffect(() => {
    void refreshContext();
  }, [refreshContext, state.uploads.length]);

  const removeFile = async (fileId: string, name: string) => {
    try {
      await deleteProjectFile(fileId, state.activeProjectId || undefined);
      removeUpload(fileId);
      setConfirmDeleteFile(null);
      setUsage(await getStorageUsage(state.activeProjectId || undefined));
      toast(`${name} deleted from your private storage.`, 'ok');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The file could not be deleted.', 'err');
    }
  };

  const handleCreateProject = async () => {
    const trimmed = newProjectName.trim();
    if (!trimmed) return;
    setCreatingProject(true);
    try {
      await createNewProject(trimmed, '', newProjectOrgId || undefined);
      setNewProjectName('');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not create project.', 'err');
    } finally {
      setCreatingProject(false);
    }
  };

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;

    const selectedFiles = Array.from(files);
    const allowed = ['cob', 'cbl', 'py', 'cpy', 'dat', 'txt'];
    const unsupported = selectedFiles.find((file) => {
      const extension = file.name.split('.').pop()?.toLowerCase() || '';
      return !allowed.includes(extension);
    });

    if (unsupported) {
      toast(`${unsupported.name}: Supported files are .cob, .cbl, .py, .cpy, .dat and .txt.`, 'err');
      return;
    }

    const cobolFiles = selectedFiles.filter((file) =>
      ['cob', 'cbl'].includes(file.name.split('.').pop()?.toLowerCase() || ''),
    );
    if (cobolFiles.length > 1) {
      toast('Upload one COBOL module at a time so its generated Python stays linked to the correct source.', 'warn');
      return;
    }

    try {
      const projectId = state.activeProjectId || undefined;
      const uploaded = new Map<string, string>();
      for (const file of selectedFiles) {
        const result = await uploadCobol(file, projectId);
        uploaded.set(file.name, result.saved_filename);
        addUpload(file.name, file.size, result.saved_filename);
      }

      const cobolFile = cobolFiles[0];
      if (!cobolFile) {
        await refreshContext();
        return;
      }

      setTranslationBusy(true);
      const cobolSource = await cobolFile.text();
      setSource(cobolSource);

      const copybookFiles = selectedFiles.filter((file) => file.name.toLowerCase().endsWith('.cpy'));
      let copybook = (
        await Promise.all(copybookFiles.map(async (file) => `--- ${file.name} ---\n${await file.text()}`))
      ).join('\n\n');
      if (!copybook) {
        const allFiles = await listProjectFiles(projectId).catch(() => ({ files: [] }));
        copybook = allFiles.files
          .filter((f) => f.kind === 'COPYBOOK' && f.content)
          .map((f) => `--- ${f.original_filename} ---\n${f.content}`)
          .join('\n\n');
      }

      const sourceSavedFilename = uploaded.get(cobolFile.name)!;
      const model = state.settings.model;
      const target = TARGETS[0];

      const cached = await getCachedTranslation(
        sourceSavedFilename,
        copybook,
        model,
        target,
        state.settings.temperature,
        projectId,
      );
      if (cached.cached && cached.python_code && cached.generated_filename) {
        addUpload(
          cached.original_filename || cached.generated_filename,
          new Blob([cached.python_code]).size,
          cached.generated_filename,
        );
        restoreCandidate(cached.python_code);
        setTranslationMessage('Reused cached Python candidate for this exact COBOL + copybook + model hash.');
        await refreshContext();
        return;
      }

      setTranslationMessage('COBOL uploaded. Requesting server-side Gemini translation…');
      // Uses apiFetch so x-csrf-token and same-origin credentials are always included.
      const response = await apiFetch('/api/gemini/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          project_id: projectId,
          cobol: cobolSource,
          copybook,
          module: cobolFile.name.replace(/\.[^.]+$/, ''),
          target: TARGETS[0],
          model: state.settings.model,
          temperature: state.settings.temperature,
        }),
      });
      const data = await readJson<{ ok: boolean; text: string; model: string }>(response);
      if (!data.text || !data.text.trim()) {
        throw new Error('Gemini returned an empty translation.');
      }

      const baseName = cobolFile.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
      const pythonFile = new File([data.text], `${baseName}.translated.py`, { type: 'text/x-python' });
      const uploadedCandidate = await uploadCobol(pythonFile, projectId);
      addUpload(pythonFile.name, pythonFile.size, uploadedCandidate.saved_filename);
      await cacheTranslation(
        sourceSavedFilename,
        uploadedCandidate.saved_filename,
        copybook,
        model,
        target,
        state.settings.temperature,
        projectId,
      );
      restoreCandidate(data.text);
      setTranslationMessage(
        `Gemini generated ${pythonFile.name}. It remains an UNTRUSTED candidate until executed and compared in Dual Execution.`,
      );
      toast(`Gemini translated ${cobolFile.name}. Run Dual Execution to verify.`, 'ok');
      await refreshContext();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Upload or Gemini translation failed.';
      setTranslationMessage(message);
      toast(message, 'err');
    } finally {
      setTranslationBusy(false);
    }
  };

  return (
    <div className="surface-pad workspace">
      <header className="surface-head">
        <div>
          <Eyebrow red>PARITYGATE · MODERNIZATION WORKSPACE</Eyebrow>
          <h1>
            Upload your COBOL module.
            <br />
            Translate it and verify the output.
          </h1>
          <ul className="brief-list">
            <li>Register COBOL, copybooks and test datasets in a private project.</li>
            <li>Translate with Gemini or upload your own Python candidate.</li>
            <li>Output stays untrusted until exact stdout bytes match.</li>
          </ul>
        </div>
        <div className="surface-head-side">
          <span className={`big-gate gate-${gate.tone}`}>
            <i />
            <span>PARITY GATE</span>
            <strong>{gate.label}</strong>
          </span>
          <div className="head-actions">
            <button type="button" className="btn btn-outline" onClick={resetRun} disabled={state.running}>
              Reset run
            </button>
          </div>
        </div>
      </header>

      <Panel title="Active project" meta={`${state.projects.length} PROJECT${state.projects.length === 1 ? '' : 'S'}`}>
        <div className="project-bar">
          <label className="field" style={{ minWidth: 220, flex: 1 }}>
            <span className="field-label">SELECT PROJECT</span>
            <select
              value={state.activeProjectId || ''}
              onChange={(e) => void switchProject(e.target.value)}
              aria-label="Select active project"
            >
              {state.projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name} ({proj.file_count ?? 0} files)
                </option>
              ))}
            </select>
          </label>
          <div className="field" style={{ minWidth: 200, flex: 1 }}>
            <span className="field-label">NEW PROJECT</span>
            <div className="button-row" style={{ marginTop: 0 }}>
              <input
                type="text"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="e.g. Claims Batch Q4"
                aria-label="New project name"
              />
              {orgs.length > 0 ? (
                <select
                  value={newProjectOrgId}
                  onChange={(e) => setNewProjectOrgId(e.target.value)}
                  aria-label="Organization scope for new project"
                >
                  <option value="">Personal</option>
                  {orgs.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </select>
              ) : null}
              <button
                type="button"
                className="btn btn-outline sm"
                disabled={!newProjectName.trim() || creatingProject}
                onClick={() => void handleCreateProject()}
              >
                {creatingProject ? 'Creating…' : 'Create'}
              </button>
            </div>
          </div>
          {project && state.projects.length > 1 ? (
            <div className="field" style={{ alignSelf: 'end' }}>
              {!confirmDeleteProject ? (
                <button type="button" className="btn btn-ghost sm" onClick={() => setConfirmDeleteProject(true)}>
                  Delete project
                </button>
              ) : (
                <div className="button-row" style={{ marginTop: 0 }}>
                  <button
                    type="button"
                    className="btn btn-red sm"
                    onClick={() => {
                      setConfirmDeleteProject(false);
                      void removeProject(project.id);
                    }}
                  >
                    Confirm delete
                  </button>
                  <button type="button" className="btn btn-outline sm" onClick={() => setConfirmDeleteProject(false)}>
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </Panel>

      {translationMessage ? (
        <div className="banner" role="status" aria-live="polite">
          {translationBusy ? 'GEMINI TRANSLATION IN PROGRESS · ' : 'TRANSLATION STATUS · '}
          {translationMessage}
        </div>
      ) : null}

      {confirmDeleteFile ? (
        <div className="banner banner-warn" role="alertdialog" aria-label="Confirm file deletion">
          <span>
            Delete <strong>{confirmDeleteFile.name}</strong>? Evidence referencing this file will be invalidated.
          </span>
          <div className="button-row" style={{ marginTop: 0 }}>
            <button
              type="button"
              className="btn btn-red sm"
              onClick={() => void removeFile(confirmDeleteFile.id, confirmDeleteFile.name)}
            >
              Confirm delete
            </button>
            <button type="button" className="btn btn-outline sm" onClick={() => setConfirmDeleteFile(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {analysis?.analysis.unsupportedDiagnostics?.length ? (
        <div className="banner banner-warn" role="status">
          <Glyph name="warn" size={14} />
          <div>
            <strong>COBOL static diagnostics ({analysis.cobolFile}):</strong>{' '}
            {analysis.analysis.unsupportedDiagnostics.map((d) => d.message).join(' ')}
          </div>
        </div>
      ) : null}

      <div className="workspace-grid">
        <div className="ws-main">
          <Panel
            title="Artefacts"
            meta={`${state.uploads.length} REGISTERED`}
            action={
              <div className="seg-control">
                <button type="button" className={tab === 'upload' ? 'is-active' : ''} onClick={() => setTab('upload')}>
                  Upload
                </button>
                <button type="button" className={tab === 'editor' ? 'is-active' : ''} onClick={() => setTab('editor')}>
                  Paste source
                </button>
              </div>
            }
          >
            {tab === 'upload' ? (
              <>
                <div
                  className={`dropzone${drag ? ' is-drag' : ''}`}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDrag(true);
                  }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDrag(false);
                    void onFiles(event.dataTransfer.files);
                  }}
                  onClick={() => fileRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      fileRef.current?.click();
                    }
                  }}
                >
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="sr-only"
                    onChange={(event) => void onFiles(event.target.files)}
                  />
                  <span className="dz-icon">
                    <Glyph name="upload" size={20} />
                  </span>
                  <span className="dz-copy">
                    <strong>Drop COBOL, Python, copybooks or test data</strong>
                    <em>.cbl · .cob · .py · .cpy · .dat — or click to browse</em>
                  </span>
                  <span className="dz-cta">SELECT FILES</span>
                </div>

                <div className="table-wrap">
                  <div className="file-table">
                    <div className="ft-head">
                      <span>FILE</span>
                      <span>KIND</span>
                      <span>FORMAT</span>
                      <span>SIZE</span>
                      <span>STATUS</span>
                    </div>
                    {!state.uploads.length ? (
                      <div className="rail-note" style={{ padding: 18 }}>
                        No files registered in this project yet. Upload a COBOL file above or paste source to begin.
                      </div>
                    ) : (
                      state.uploads.map((file) => (
                        <div className="ft-row" key={file.savedFilename || `${file.name}-${file.size}`}>
                          <span className="ft-name">
                            <Glyph name="code" size={13} /> {file.name}
                          </span>
                          <span>{file.kind}</span>
                          <span className="ft-dim">{file.format}</span>
                          <span className="ft-dim">{file.size}</span>
                          <span className="ft-status">
                            <i /> {file.status}
                            {file.savedFilename && (
                              <>
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() =>
                                    void downloadProjectFile(
                                      file.savedFilename!,
                                      file.name,
                                      state.activeProjectId || undefined,
                                    ).catch(() => toast('The download link expired. Try again.', 'warn'))
                                  }
                                >
                                  Download
                                </button>
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() => setConfirmDeleteFile({ id: file.savedFilename!, name: file.name })}
                                >
                                  Delete
                                </button>
                              </>
                            )}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                <p className="panel-note">
                  <Glyph name="lock" size={12} /> Files are private to your account and to project{' '}
                  <strong>{project?.name || 'this workspace'}</strong>. Live verification compiles COBOL with GnuCOBOL
                  (including uploaded `.cpy` copybooks) and runs Python in an isolated sandbox.
                </p>
              </>
            ) : (
              <div className="editor-pane">
                <div className="editor-bar">
                  <span className="editor-file">
                    {[...state.uploads].reverse().find((file) => file.kind === 'COBOL')?.name || 'No COBOL file selected'}
                  </span>
                  <span className="editor-state">{edited ? 'SOURCE LOADED' : 'NO SOURCE LOADED'}</span>
                  <button type="button" className="link-btn" onClick={() => setSource('')}>
                    Clear
                  </button>
                </div>
                <textarea
                  className="source-editor"
                  spellCheck={false}
                  value={state.source}
                  onChange={(event) => setSource(event.target.value)}
                  aria-label="COBOL source editor"
                />
                <div className="editor-foot">
                  <span>{state.source.split('\n').length} lines · UTF-8</span>
                  <div className="button-row" style={{ marginTop: 0 }}>
                    <button type="button" className="btn btn-outline sm" onClick={() => openApp('source')}>
                      Open viewer
                    </button>
                    <button
                      type="button"
                      className="btn btn-red sm"
                      disabled={!state.source.trim()}
                      onClick={async () => {
                        try {
                          const pasted = new File([state.source], 'PASTED-SOURCE.cbl', { type: 'text/plain' });
                          const result = await uploadCobol(pasted, state.activeProjectId || undefined);
                          addUpload(pasted.name, pasted.size, result.saved_filename);
                          await refreshContext();
                          openApp('source');
                        } catch (error) {
                          toast(
                            error instanceof Error ? error.message : 'Could not register pasted COBOL source.',
                            'err',
                          );
                        }
                      }}
                    >
                      Register source
                    </button>
                  </div>
                </div>
              </div>
            )}
          </Panel>

          <Panel
            title="Modernization configuration"
            meta="TARGET · MODEL · GUARDRAILS"
            action={<span className="panel-tag">UNTRUSTED UNTIL VERIFIED</span>}
          >
            <div className="config-grid">
              <Field label="Target language" hint="Additional targets are not enabled in this build.">
                <select value={TARGETS[0]} disabled>
                  {TARGETS.map((target) => (
                    <option key={target}>{target}</option>
                  ))}
                </select>
              </Field>
              <Field
                label="Translation model"
                hint={state.gemini.mode === 'live' ? 'Live model connection available.' : 'Live model connection is not configured.'}
              >
                <select
                  value={state.settings.model}
                  onChange={(event) => updateSettings({ model: event.target.value })}
                >
                  {MODELS.map((model) => (
                    <option key={model}>{model}</option>
                  ))}
                </select>
              </Field>
              <Field label="Temperature" hint="Lower values keep translations closer to the source.">
                <div className="range-row">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={state.settings.temperature}
                    onChange={(event) => updateSettings({ temperature: Number(event.target.value) })}
                    aria-label="Model temperature"
                  />
                  <span className="range-value">{state.settings.temperature.toFixed(2)}</span>
                </div>
              </Field>
              <Field label="Repair attempt ceiling" hint="Hard bound. The loop never exceeds three attempts.">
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
            </div>
            <div className="config-toggles">
              <Toggle
                checked={state.settings.strictBytes}
                onChange={(next) => updateSettings({ strictBytes: next })}
                label="Require byte-identical output"
                hint="Parity requires matching checksums, record counts and return codes."
              />
              <Toggle
                checked={state.settings.autoRepair}
                onChange={(next) => updateSettings({ autoRepair: next })}
                label="Automatic repair within the ceiling"
                hint="Repairs are proposed automatically. Approval is never automatic."
              />
            </div>
            <div className="config-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => void translateWithGemini()}
                disabled={state.gemini.busy || state.running || !state.source.trim()}
              >
                {state.gemini.busy ? <span className="spin dark" /> : <Glyph name="spark" size={13} />}
                {state.gemini.busy ? 'CALLING GEMINI…' : 'Translate with Gemini'}
              </button>
              <span className="config-note">
                {state.gemini.mode === 'live'
                  ? 'Requests are proxied server-side. The key never reaches this browser.'
                  : 'Live translation is unavailable until GEMINI_API_KEY is configured on the server.'}
              </span>
            </div>
          </Panel>

          <Panel
            title="Live runner output"
            meta="ACTUAL RUN LOGS"
            action={<Chip tone={state.running ? 'live' : 'neutral'}>{state.running ? 'RUNNING' : 'IDLE'}</Chip>}
          >
            {state.logs.length ? (
              <Terminal lines={state.logs.slice(-14)} height={230} title="paritygate / runner" />
            ) : (
              <p className="panel-note">
                No execution logs yet. Upload a COBOL source and Python candidate, then open Dual Execution to run real
                GnuCOBOL + Python verification.
              </p>
            )}
          </Panel>
        </div>

        <aside className="ws-rail">
          <div className="rail-card">
            <span className="rail-kicker">PRIVATE PROJECT</span>
            <MetaRow
              items={[
                ['PROJECT', project?.name || 'loading…'],
                ['OWNERSHIP', project ? 'your account' : '—'],
                ['STORAGE', usage ? `${(usage.usedBytes / 1024).toFixed(0)} KB of ${(usage.quotaBytes / 1024 / 1024).toFixed(0)} MB` : '—'],
              ]}
            />
          </div>

          <div className="rail-card">
            <span className="rail-kicker">MODULE</span>
            <h3>{[...state.uploads].reverse().find((file) => file.kind === 'COBOL')?.name || 'No module uploaded'}</h3>
            <p className="rail-sub">
              {state.uploads.length ? 'Files registered in this project' : 'Upload your own source files to begin.'}
            </p>
            <MetaRow items={state.uploads.map((file) => [file.kind, `${file.name} · ${file.size}`])} />
          </div>

          <div className="rail-card">
            <span className="rail-kicker">GATE STATUS</span>
            <div className={`rail-gate gate-${gate.tone}`}>
              <i />
              <strong>{gate.label}</strong>
              <span>
                {state.parityAchieved
                  ? 'Output bytes matched in latest verified run.'
                  : state.verdict === 'mismatch'
                    ? 'The latest live verification contains an output mismatch.'
                    : 'No verification evidence yet for this project.'}
              </span>
            </div>
            <div className="rail-mini">
              <Stat label="VERSION" value={PY_VERSION_LABEL[state.pythonVersion].split(' · ')[0]} note="candidate" />
              <Stat label="ATTEMPTS" value={`${state.attempts} / ${state.settings.maxRepairs}`} note="repair budget" />
              <Stat label="FILES" value={String(state.uploads.length)} note="registered" />
            </div>
            <button type="button" className="link-arrow" onClick={() => openApp('parity')}>
              Inspect parity evidence <Glyph name="arrow" size={13} />
            </button>
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="warn" size={12} /> LIMITS
            </span>
            <ul className="rail-list">
              <li>Translation is a candidate, not a proof.</li>
              <li>Compilation alone is never reported as parity.</li>
              <li>Only sequential fixed-width batch logic is in scope.</li>
              <li>No universal equivalence guarantee is made.</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
