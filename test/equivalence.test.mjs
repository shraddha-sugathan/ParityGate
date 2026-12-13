/**
 * COBOL-to-Python behavioral equivalence regression suite.
 *
 * Exercises real GnuCOBOL (cobc) compilation (including COPY copybooks),
 * isolated Python execution, byte-exact comparison diagnostics, numeric edge
 * cases, batch verification, and COBOL static construct analysis.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootTestEnvironment, makeClient } from './helpers.mjs';

const COPYBOOK = `       01  PAY-REC.
           05  PAY-ID      PIC X(4).
           05  PAY-HOURS   PIC S9(3)V99.
           05  PAY-RATE    PIC 9(3)V99.
`;

const COBOL_WITH_COPYBOOK = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYCOPY.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       COPY "PAY.cpy".
       01  WS-GROSS        PIC S9(6)V99.
       01  WS-TAX          PIC S9(5)V99.
       01  WS-DISP         PIC -(6)9.99.
       PROCEDURE DIVISION.
           ACCEPT PAY-ID
           ACCEPT PAY-HOURS
           ACCEPT PAY-RATE
           COMPUTE WS-GROSS ROUNDED = PAY-HOURS * PAY-RATE
           COMPUTE WS-TAX ROUNDED = WS-GROSS * 0.05
           MOVE WS-TAX TO WS-DISP
           DISPLAY PAY-ID "|" WS-GROSS "|" WS-DISP
           STOP RUN.
`;

const PYTHON_MATCHING = `import sys
from decimal import Decimal, ROUND_HALF_UP

lines = sys.stdin.read().splitlines()
pay_id = (lines[0] if len(lines) > 0 else "").ljust(4)[:4]
hours = Decimal(lines[1].strip()) if len(lines) > 1 and lines[1].strip() else Decimal("0")
rate = Decimal(lines[2].strip()) if len(lines) > 2 and lines[2].strip() else Decimal("0")

gross = (hours * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
tax = (gross * Decimal("0.05")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

def fmt_signed_6_2(val: Decimal) -> str:
    sign = "-" if val < 0 else "+"
    aval = abs(val)
    whole = int(aval)
    cents = int((aval - whole) * 100)
    return f"{sign}{whole:06d}.{cents:02d}"

def fmt_edited(val: Decimal) -> str:
    s = f"{val:.2f}"
    return s.rjust(10)

print(f"{pay_id}|{fmt_signed_6_2(gross)}|{fmt_edited(tax)}")
`;

const COBOL_FILE_READER = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. FILEREAD.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT IN-FILE ASSIGN TO "BATCH.DAT"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  IN-FILE.
       01  IN-LINE PIC X(20).
       WORKING-STORAGE SECTION.
       01  WS-EOF PIC X VALUE "N".
       PROCEDURE DIVISION.
           OPEN INPUT IN-FILE
           PERFORM UNTIL WS-EOF = "Y"
               READ IN-FILE
                   AT END MOVE "Y" TO WS-EOF
                   NOT AT END DISPLAY IN-LINE
               END-READ
           END-PERFORM
           CLOSE IN-FILE
           STOP RUN.
`;

const PYTHON_FILE_READER = `with open("BATCH.DAT", "r", encoding="utf-8") as f:
    for line in f:
        rec = line.rstrip("\\r\\n").ljust(20)[:20]
        print(rec)
`;

test('COBOL-Python behavioral equivalence suite', async (t) => {
  const env = await bootTestEnvironment('parity_equiv');
  const user = makeClient(() => env.base, env.smtp);
  let projectId;
  let cobolId;
  let pyId;

  await t.test('setup account and project', async () => {
    await user.signUpAndLogin('equiv@example.com');
    const created = await user.req('/api/projects', { method: 'POST', body: { name: 'Equivalence Suite' } });
    assert.equal(created.status, 201);
    projectId = created.data.project.id;
  });

  await t.test('upload copybook + COBOL + Python and verify static analysis', async () => {
    const cb = await user.upload(projectId, 'PAY.cpy', COPYBOOK);
    assert.equal(cb.status, 201);
    const cbl = await user.upload(projectId, 'PAYCOPY.cbl', COBOL_WITH_COPYBOOK);
    assert.equal(cbl.status, 201);
    cobolId = cbl.data.id;
    const py = await user.upload(projectId, 'paycopy.py', PYTHON_MATCHING);
    assert.equal(py.status, 201);
    pyId = py.data.id;

    const analyzed = await user.req(`/api/projects/${projectId}/analyze`);
    assert.equal(analyzed.status, 200);
    assert.equal(analyzed.data.analysis.recordWidth, 14);
    assert.equal(analyzed.data.analysis.fields.length, 3);
    assert.ok(analyzed.data.analysis.supportedConstructs.includes('COPY statements'));
    assert.ok(analyzed.data.analysis.supportedConstructs.includes('COMPUTE ROUNDED'));
  });

  await t.test('COBOL with COPY copybook compiles and matches Python on batch cases (positive, negative, zero, rounding, trailing spaces)', async () => {
    const cases = [
      { name: 'Positive + rounding tie', input_data: 'E001\n10.70\n5.05\n' },
      { name: 'Zero input', input_data: 'Z000\n0.00\n0.00\n' },
      { name: 'Negative signed hours', input_data: 'NEG1\n-12.50\n10.00\n' },
      { name: 'Short ID trailing space padding', input_data: 'A\n1.00\n2.00\n' },
      { name: 'Large precision boundary', input_data: 'BIG1\n99.99\n99.99\n' },
    ];
    const batch = await user.req(`/api/projects/${projectId}/verify-batch`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: pyId, cases },
    });
    assert.equal(batch.status, 200, JSON.stringify(batch.data));
    assert.equal(batch.data.total, 5);
    for (const r of batch.data.results) {
      assert.equal(r.verification.parity, true, `${r.name}: cobol=${JSON.stringify(r.execution.cobol.stdout)} python=${JSON.stringify(r.execution.python.stdout)}`);
      assert.equal(r.verification.status, 'PASS');
    }
  });

  await t.test('file-based input (BATCH.DAT) parity across blank and padded lines', async () => {
    const dat = await user.upload(projectId, 'BATCH.DAT', 'ROW1\n\nROW3-LONGER\n');
    assert.equal(dat.status, 201);
    const fcbl = await user.upload(projectId, 'FILEREAD.cbl', COBOL_FILE_READER);
    const fpy = await user.upload(projectId, 'fileread.py', PYTHON_FILE_READER);
    const res = await user.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: fcbl.data.id, generated_file_id: fpy.data.id, input_data: '' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.verification.parity, true, `file I/O mismatch: ${res.data.verification.message}`);
  });

  await t.test('missing final newline and CRLF vs LF diagnostics are distinctly identified', async () => {
    const noNl = await user.upload(projectId, 'no-nl.py', `${PYTHON_MATCHING}\n# no nl\n`.replace('print(f"{pay_id}|', 'sys.stdout.write(f"{pay_id}|'));
    const r1 = await user.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: noNl.data.id, input_data: 'E001\n10.00\n5.00\n' },
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.data.verification.status, 'MISMATCH');
    assert.equal(r1.data.verification.trailing_newline_mismatch, true);

    const crlf = await user.upload(projectId, 'crlf.py', PYTHON_MATCHING.replace('print(f"{pay_id}|', 'sys.stdout.write(f"{pay_id}|') .replace('}")', '}\\r\\n")'));
    const r2 = await user.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: crlf.data.id, input_data: 'E001\n10.00\n5.00\n' },
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.data.verification.status, 'MISMATCH');
    assert.equal(r2.data.verification.line_ending_mismatch, true);
  });

  await t.test('compile failure, python runtime exception, and unsupported constructs diagnostics', async () => {
    const badCobol = await user.upload(projectId, 'BAD.cbl', '       IDENTIFICATION DIVISION.\n       BROKEN SYNTAX HERE.\n');
    const compileFail = await user.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: badCobol.data.id, generated_file_id: pyId, input_data: '' },
    });
    assert.equal(compileFail.status, 200);
    assert.equal(compileFail.data.verification.status, 'COBOL_COMPILE_FAILED');

    const crashPy = await user.upload(projectId, 'crash.py', 'raise RuntimeError("boom")\n');
    const pyFail = await user.req(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      body: { source_file_id: cobolId, generated_file_id: crashPy.data.id, input_data: 'E001\n1.00\n1.00\n' },
    });
    assert.equal(pyFail.status, 200);
    assert.equal(pyFail.data.verification.status, 'PYTHON_EXECUTION_FAILED');

    const cicsCobol = await user.upload(
      projectId,
      'CICS.cbl',
      '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. CICSDEMO.\n       PROCEDURE DIVISION.\n           EXEC CICS RETURN END-EXEC.\n           STOP RUN.\n',
    );
    assert.equal(cicsCobol.status, 201);
    const analyzed = await user.req(`/api/projects/${projectId}/analyze`);
    assert.ok(analyzed.data.analysis.unsupportedDiagnostics.some((d) => d.code === 'EXEC_CICS'));
  });

  await t.test('cleanup', async () => {
    await env.teardown();
  });
});
