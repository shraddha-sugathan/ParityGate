import { useCallback, useEffect, useState } from 'react';
import {
  analyzeProject,
  listProjectFiles,
  type CobolAnalysisResponse,
  type CobolFieldLayout,
} from '../services/paritygate';
import { usePg } from '../state/store';
import CodeBlock from '../components/CodeBlock';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, MetaRow, Panel, SectionHead } from '../components/ui';

export default function CopybookApp() {
  const { state, openApp } = usePg();
  const [analysis, setAnalysis] = useState<CobolAnalysisResponse | null>(null);
  const [copybookText, setCopybookText] = useState('');
  const [selectedName, setSelectedName] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [analyzed, filesRes] = await Promise.all([
        analyzeProject(state.activeProjectId || undefined),
        listProjectFiles(state.activeProjectId || undefined),
      ]);
      setAnalysis(analyzed);
      const cbFiles = (filesRes.files || []).filter((f) => f.kind === 'COPYBOOK' && f.content);
      setCopybookText(
        cbFiles.map((f) => `* --- ${f.original_filename} ---\n${f.content}`).join('\n\n'),
      );
      if (analyzed.analysis.fields.length) {
        setSelectedName((prev) =>
          analyzed.analysis.fields.some((f) => f.name === prev) ? prev : analyzed.analysis.fields[0].name,
        );
      } else {
        setSelectedName('');
      }
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to analyze copybook fields.');
    } finally {
      setLoading(false);
    }
  }, [state.activeProjectId]);

  useEffect(() => {
    void refresh();
  }, [refresh, state.uploads.length]);

  const fields: CobolFieldLayout[] = analysis?.analysis.fields || [];
  const selected = fields.find((f) => f.name === selectedName) || fields[0];

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>COPYBOOK INSPECTOR · MACHINE PARSED</Eyebrow>
          <h1>Every field has an address.</h1>
          <p className="surface-lede">
            Field offsets, PIC clauses, implied decimals, and construct diagnostics parsed directly from your uploaded
            COBOL and `.cpy` copybooks.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone="neutral">{analysis ? `${analysis.analysis.recordWidth}-BYTE LAYOUT` : 'NO LAYOUT'}</Chip>
          <MetaRow
            items={[
              ['COBOL', analysis?.cobolFile || '—'],
              ['COPYBOOKS', analysis?.copybooks?.length ? analysis.copybooks.join(', ') : 'none'],
              ['FIELDS', String(fields.length)],
            ]}
          />
        </div>
      </header>

      {error ? (
        <div className="banner banner-warn" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <Panel title="Inspecting COBOL & copybooks" meta="BACKEND PARSER">
          <p className="panel-note">Analyzing PIC clauses and record layout…</p>
        </Panel>
      ) : !fields.length ? (
        <Panel title="No copybook or DATA DIVISION fields found" meta="UPLOAD FILES TO INSPECT">
          <div className="live-empty-state">
            <strong>Upload a `.cpy` copybook or COBOL source file in Workspace.</strong>
            <p>
              ParityGate computes byte offsets, PIC scales, and construct support diagnostics directly from your
              uploaded project files.
            </p>
            <button type="button" className="btn btn-red sm" onClick={() => openApp('workspace')}>
              Open Workspace
            </button>
          </div>
        </Panel>
      ) : (
        <>
          <Panel title="Field map" meta="CLICK A FIELD TO INSPECT ITS LAYOUT">
            <div className="cb-ruler" role="group" aria-label="Copybook field byte ruler">
              {fields.map((item) => (
                <button
                  type="button"
                  key={`${item.name}-${item.offset}`}
                  className={`cb-seg${item.name === selected?.name ? ' is-active' : ''} kind-${item.kind}`}
                  style={{ flexGrow: Math.max(1, item.length) }}
                  onClick={() => setSelectedName(item.name)}
                  title={`${item.name} · offset ${item.offset} · ${item.length} bytes`}
                >
                  <span>{item.name}</span>
                  <em>{item.length}B</em>
                </button>
              ))}
            </div>

            {selected ? (
              <div className="cb-detail">
                <div>
                  <span className="mono-label">FIELD</span>
                  <h3>{selected.name}</h3>
                  <Chip tone={selected.kind === 'decimal' ? 'warn' : selected.kind === 'flag' ? 'err' : 'neutral'}>
                    PIC {selected.pic}
                  </Chip>
                  <p className="rail-note">
                    Usage: {selected.usage} · {selected.signed ? 'Signed' : 'Unsigned'}
                    {selected.occurs > 1 ? ` · OCCURS ${selected.occurs}` : ''}
                  </p>
                </div>
                <div>
                  <span className="mono-label">OFFSET / LENGTH</span>
                  <strong className="cb-big">
                    {selected.offset}–{selected.offset + selected.length - 1}
                  </strong>
                  <span className="mono-label">DECIMAL SCALE</span>
                  <code className="cb-code">{selected.decimalScale} fractional digit(s)</code>
                </div>
                <div>
                  <span className="mono-label">SUPPORTED CONSTRUCTS</span>
                  <p className="rail-note">
                    {analysis?.analysis.supportedConstructs.length
                      ? analysis.analysis.supportedConstructs.join(', ')
                      : 'Basic declarations'}
                  </p>
                </div>
              </div>
            ) : null}
          </Panel>

          {analysis?.analysis.unsupportedDiagnostics.length ? (
            <Panel title="Construct & semantic diagnostics" meta="EXPLICIT SCOPE CHECKS">
              <ul className="rail-list roomy">
                {analysis.analysis.unsupportedDiagnostics.map((d) => (
                  <li key={d.code}>
                    <Chip tone={d.severity === 'unsupported' ? 'err' : 'warn'}>{d.code}</Chip> {d.message}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {copybookText ? (
            <Panel title="Uploaded copybook source" meta={`${analysis?.copybooks.join(', ')}`}>
              <CodeBlock code={copybookText} language="cobol" maxHeight={280} />
            </Panel>
          ) : null}

          <section className="block">
            <SectionHead
              title="Field layout"
              right={
                <span className="showing">
                  {fields.length} FIELDS · {analysis?.analysis.recordWidth ?? 0} BYTES
                </span>
              }
            />
            <div className="table-wrap">
              <div className="data-table">
                <div className="dt-head">
                  <span>FIELD</span>
                  <span>PICTURE</span>
                  <span>OFFSET</span>
                  <span>LEN</span>
                  <span>KIND</span>
                  <span>USAGE</span>
                </div>
                {fields.map((item) => (
                  <button
                    type="button"
                    key={`${item.name}-${item.offset}-row`}
                    className={`dt-row is-button${item.name === selected?.name ? ' is-selected' : ''}`}
                    onClick={() => setSelectedName(item.name)}
                  >
                    <span className="mono">{item.name}</span>
                    <span className="mono">{item.pic}</span>
                    <span className="mono">{String(item.offset).padStart(2, '0')}</span>
                    <span className="mono">{item.length}</span>
                    <span className={`dt-${item.kind === 'decimal' ? 'warn' : item.kind === 'flag' ? 'fail' : 'dim'}`}>
                      {item.kind}
                    </span>
                    <span className="dt-dim">{item.usage}</span>
                  </button>
                ))}
              </div>
            </div>
            <button type="button" className="link-arrow" onClick={() => openApp('parity')}>
              Inspect byte-level parity <Glyph name="arrow" size={13} />
            </button>
          </section>
        </>
      )}
    </div>
  );
}
