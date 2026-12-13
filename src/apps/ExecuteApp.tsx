
import { useState } from 'react';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import {
  Chip,
  Eyebrow,
  MetaRow,
  Panel,
  Stat,
} from '../components/ui';
import {
  verifyPrograms,
  repairPrograms,
  type VerificationResult,
} from '../services/paritygate';

export default function ExecuteApp() {
  const { state, toast, addUpload, restoreCandidate, recordLiveVerification } = usePg();

  const [busy, setBusy] = useState(false);
  const [repairBusy, setRepairBusy] = useState(false);
  const [ranAt, setRanAt] = useState('');

  const [generatedFilename, setGeneratedFilename] =
    useState('');

  const [inputData, setInputData] = useState('');

  const [verification, setVerification] =
    useState<VerificationResult | null>(null);

  const [verificationError, setVerificationError] =
    useState('');

  const uploadedPython = [...state.uploads].reverse().find((file) => file.kind === 'PYTHON' && file.savedFilename);
  const selectedPythonFilename = generatedFilename.trim() || uploadedPython?.savedFilename || '';
  const uploadedCobol = [...state.uploads].reverse().find((file) => file.kind === 'COBOL' && file.savedFilename);

  // Execute both programs through the real backend.
  const rerun = async () => {
    if (!uploadedCobol?.savedFilename) {
      setVerificationError(
        'Please upload a COBOL file through Workspace first.'
      );
      return;
    }

    if (!selectedPythonFilename) {
      setVerificationError('Please upload a Python (.py) candidate through Workspace first.');
      return;
    }

    setBusy(true);
    setVerificationError('');
    setVerification(null);

    try {
      const result = await verifyPrograms(
        uploadedCobol.savedFilename,
        selectedPythonFilename,
        inputData
      );

      setVerification(result);
      recordLiveVerification({
        parity: result.verification.parity,
        status: result.verification.status,
        sourceFile: uploadedCobol.name,
        generatedFile: uploadedPython?.name || selectedPythonFilename,
        evidenceId: result.evidence.evidence_id,
      });

      setRanAt(
        new Date().toLocaleTimeString('en-GB', {
          hour12: false,
        })
      );

      toast(
        `Live verification completed: ${result.verification.status}`,
        result.verification.parity ? 'ok' : 'warn'
      );

    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Verification failed.';

      setVerificationError(message);
      toast(message, 'err');

    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="surface-pad">

      <header className="surface-head compact">
        <div>
          <Eyebrow red>
            TEAM IGNITE · LIVE EXECUTION · IDENTICAL INPUTS
          </Eyebrow>

          <h1>Verify your uploaded files.</h1>

          <p className="surface-lede">
            The original COBOL is compiled with GnuCOBOL
            and run beside the generated Python. Both receive
            identical input. Their outputs are captured and
            compared before a parity decision is made.
          </p>
        </div>

        <div className="surface-head-side">
          <div className="head-actions">
            <button
              className="btn btn-red"
              onClick={rerun}
              disabled={busy}
            >
              <Glyph name="play" size={12} />
              {busy ? 'EXECUTING…' : 'VERIFY LIVE FILES'}
            </button>

          </div>

          <Chip tone="live">LIVE BACKEND · GNUCOBOL + PYTHON</Chip>
        </div>
      </header>

      <Panel
        title="Live backend verification"
        meta="NODE API · GNUCOBOL · CPYTHON"
      >
        <div style={{ display: 'grid', gap: 14 }}>

          <div className="config-grid">
            <div>
              <label>COBOL source file</label>
              <p className="panel-note">{uploadedCobol?.name || 'Upload a .cob or .cbl file in Workspace.'}</p>
            </div>
            <div>
            <label>
              Generated Python filename
            </label>

            <input
              type="text"
              value={generatedFilename}
              onChange={(event) =>
                setGeneratedFilename(event.target.value)
              }
              placeholder={uploadedPython?.name || "Upload a .py file in Workspace"}
            />
            <p className="panel-note">
              {uploadedPython ? `Latest uploaded Python candidate: ${uploadedPython.name} (${uploadedPython.savedFilename})` : 'Upload your translated .py file in Workspace. You can also enter its saved filename here.'}
            </p>
            </div>
          </div>

          <div>
            <label>
              Identical input for both programs
            </label>

            <textarea
              value={inputData}
              onChange={(event) =>
                setInputData(event.target.value)
              }
              rows={4}
              style={{
                width: '100%',
                resize: 'vertical',
              }}
            />
          </div>

          <button
            className="btn btn-red"
            onClick={rerun}
            disabled={busy}
          >
            <Glyph name="play" size={12} />
            {busy ? 'VERIFYING…' : 'RUN REAL VERIFICATION'}
          </button>

          {verificationError && (
            <div className="dt-fail">
              {verificationError}
            </div>
          )}

          {verification && (
            <div style={{ display: 'grid', gap: 14 }}>

              <div className="exec-verdict">
                <span className="exec-verdict-icon">
                  <Glyph
                    name={
                      verification.verification.parity
                        ? 'check'
                        : 'warn'
                    }
                    size={18}
                  />
                </span>

                <div>
                  <strong>
                    {verification.verification.status}
                  </strong>

                  <span>
                    {verification.verification.message}
                  </span>
                </div>
              </div>

              {!verification.verification.parity && uploadedCobol?.savedFilename && (
                <button
                  className="btn btn-red"
                  disabled={repairBusy}
                  onClick={async () => {
                    setRepairBusy(true);
                    setVerificationError('');
                    try {
                      let currentFilename = selectedPythonFilename;
                      let latestResult: Awaited<ReturnType<typeof repairPrograms>> | null = null;
                      let attempts = 0;

                      // Bounded repair loop: every candidate is executed against COBOL before another repair is requested.
                      for (let attempt = 1; attempt <= 3; attempt += 1) {
                        attempts = attempt;
                        const repaired = await repairPrograms(
                          uploadedCobol.savedFilename!,
                          currentFilename,
                          inputData,
                          {
                            verification: latestResult?.verification || verification.verification,
                            execution: latestResult?.execution || verification.execution,
                          },
                          state.settings.model,
                          {
                            run_id: verification.evidence.evidence_id,
                            parent_evidence_id: latestResult?.evidence.evidence_id || verification.evidence.evidence_id,
                            repair_attempt: attempt,
                          }
                        );
                        latestResult = repaired;
                        setVerification(repaired);
                        currentFilename = repaired.generated_filename;
                        setGeneratedFilename(currentFilename);
                        addUpload(
                          `repaired-attempt-${attempt}.py`,
                          new Blob([repaired.python_code]).size,
                          currentFilename
                        );
                        restoreCandidate(repaired.python_code);

                        if (repaired.verification.parity) break;
                      }

                      if (latestResult) {
                        setVerification(latestResult);
                        recordLiveVerification({
                          parity: latestResult.verification.parity,
                          status: latestResult.verification.status,
                          sourceFile: uploadedCobol.name,
                          generatedFile: latestResult.generated_filename,
                          evidenceId: latestResult.evidence.evidence_id,
                        });
                        toast(
                          latestResult.verification.parity
                            ? `Gemini achieved executable parity after ${attempts} repair attempt(s). Human review is still required.`
                            : `Parity was not achieved after ${attempts} repair attempt(s). Review the remaining mismatch evidence.`,
                          latestResult.verification.parity ? 'ok' : 'warn'
                        );
                      }
                    } catch (error) {
                      const message = error instanceof Error ? error.message : 'Gemini repair failed.';
                      setVerificationError(message);
                      toast(message, 'err');
                    } finally {
                      setRepairBusy(false);
                    }
                  }}
                >
                  <Glyph name="repair" size={12} />
                  {repairBusy ? 'REPAIRING AND RE-TESTING…' : 'AUTO-REPAIR · UP TO 3 ATTEMPTS'}
                </button>
              )}

              <div className="grid-3">
                <Stat
                  label="COBOL RUNTIME"
                  value={`${verification.execution.cobol.execution_time ?? 0}s`}
                  note="seconds"
                />

                <Stat
                  label="PYTHON RUNTIME"
                  value={`${verification.execution.python.execution_time ?? 0}s`}
                  note="seconds"
                />

                <Stat
                  label="DIFFERING LINES"
                  value={String(
                    verification.verification.total_differences ?? 0
                  )}
                  note="detected"
                />
              </div>

              <Panel title="Original COBOL output">
                <pre style={{ whiteSpace: 'pre-wrap', overflowX: 'auto' }}>
                  {verification.execution.cobol.stdout || 'No output'}
                </pre>
              </Panel>

              <Panel title="Generated Python output">
                <pre style={{ whiteSpace: 'pre-wrap', overflowX: 'auto' }}>
                  {verification.execution.python.stdout || 'No output'}
                </pre>
              </Panel>

              <Panel title="Line-by-line differences">
                {verification.verification.line_differences?.length ? (
                  verification.verification.line_differences.map(
                    (difference, index) => (
                      <div
                        key={`${difference.line}-${index}`}
                        style={{
                          padding: 10,
                          borderBottom: '1px solid var(--line)',
                        }}
                      >
                        <strong>
                          Output line {difference.line}
                        </strong>

                        <p className="dt-fail">
                          COBOL: {difference.cobol ?? '(missing)'}
                        </p>

                        <p className="dt-pass">
                          Python: {difference.python ?? '(missing)'}
                        </p>
                      </div>
                    )
                  )
                ) : (
                  <p>
                    No differing output lines were detected.
                  </p>
                )}
              </Panel>

              <Panel title="Likely cause analysis">
                <p>{verification.verification.likely_cause || 'Review the first differing record, field formatting, numeric precision and business logic.'}</p>
              </Panel>

              <Panel title="Verification evidence">
                <MetaRow
                  items={[
                    ['EVIDENCE ID', verification.evidence.evidence_id],
                    ['EVIDENCE FILE', verification.evidence.evidence_file],
                    ['STATUS', verification.verification.status],
                    ['COMPLETED', ranAt],
                  ]}
                />
              </Panel>

            </div>
          )}
        </div>
      </Panel>

    </div>
  );
}
