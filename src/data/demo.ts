/**
 * ParityGate demonstration dataset.
 *
 * Every record below is synthetic. Execution figures, checksums and token
 * counts are illustrative demonstration data, not measurements of a live
 * Gemini call or a production GnuCOBOL run. The interface labels them as such.
 */

export type Verdict = 'pending' | 'mismatch' | 'achieved' | 'failed' | 'review';
export type StepKey =
  | 'upload'
  | 'analyse'
  | 'translate'
  | 'tests'
  | 'execute'
  | 'compare'
  | 'repair'
  | 'review'
  | 'approve'
  | 'evaluate';

export type StepState = 'pending' | 'active' | 'done' | 'flagged' | 'failed';

export const MODULE = {
  name: 'PAYROLL-CALC',
  file: 'PAYROLL-CALC.cbl',
  copybook: 'PAYROLL.cpy',
  dataset: 'EMPLOYEE.DAT',
  plan: 'Legacy payroll batch → typed Python',
  system: 'Payroll / HR · Mainframe batch',
  language: 'COBOL (IBM Enterprise COBOL, fixed format)',
  target: 'Python 3.11 (typed)',
  lines: 96,
  paragraphs: 4,
  records: 8,
  width: 41,
  reportWidth: 80,
  owner: 'Modernization guild · Synthetic sample',
  businessRule:
    'For each active employee, gross pay is hours × rate, a 5.00% payroll levy is applied with COBOL ROUNDED semantics, and net pay is the difference. Terminated employees (EMP-STATUS = T) settle to zero.',
};

export const COBOL_SOURCE = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYROLL-CALC.
      *================================================================
      * PAYROLL BATCH CALCULATION
      * SAMPLE MODULE - SYNTHETIC DATA, PUBLIC DEMONSTRATION ONLY
      * INPUT : EMPLOYEE.DAT  (COPY PAYROLL.cpy, 41-BYTE RECORDS)
      * OUTPUT: PAYROLL.OUT   (80-BYTE LINE SEQUENTIAL REPORT)
      *================================================================
       ENVIRONMENT DIVISION.
       CONFIGURATION SECTION.
       SOURCE-COMPUTER. IBM-390.
       OBJECT-COMPUTER. IBM-390.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT EMPLOYEE-FILE ASSIGN TO "EMPLOYEE.DAT"
               ORGANIZATION IS LINE SEQUENTIAL
               FILE STATUS IS WS-EMP-STATUS.
           SELECT PAYROLL-REPORT ASSIGN TO "PAYROLL.OUT"
               ORGANIZATION IS LINE SEQUENTIAL
               FILE STATUS IS WS-RPT-STATUS.
       DATA DIVISION.
       FILE SECTION.
       FD  EMPLOYEE-FILE
           RECORD CONTAINS 41 CHARACTERS.
       01  EMPLOYEE-RECORD.
           COPY "PAYROLL.cpy".
       FD  PAYROLL-REPORT
           RECORD CONTAINS 80 CHARACTERS.
       01  REPORT-RECORD          PIC X(80).
       WORKING-STORAGE SECTION.
       01  WS-STATUS-FLAGS.
           05  WS-EMP-STATUS      PIC XX  VALUE SPACES.
           05  WS-RPT-STATUS      PIC XX  VALUE SPACES.
           05  WS-EOF             PIC X   VALUE "N".
           05  WS-COUNT           PIC 9(5) VALUE ZERO.
       01  WS-CALCULATION.
           05  WS-GROSS           PIC 9(7)V99 VALUE ZERO.
           05  WS-TAX             PIC 9(7)V99 VALUE ZERO.
           05  WS-NET             PIC 9(5)V99 VALUE ZERO.
       01  WS-RATES.
           05  WS-TAX-RATE        PIC 9V99 VALUE 0.05.
       01  WS-REPORT-LINE         PIC X(80).
       PROCEDURE DIVISION.
       0000-MAIN.
           OPEN INPUT  EMPLOYEE-FILE
                OUTPUT PAYROLL-REPORT
           PERFORM UNTIL WS-EOF = "Y"
               READ EMPLOYEE-FILE
                   AT END MOVE "Y" TO WS-EOF
               END-READ
               IF WS-EOF = "N"
                   PERFORM 2000-CALCULATE
                   PERFORM 3000-WRITE-RECORD
               END-IF
           END-PERFORM
           CLOSE EMPLOYEE-FILE
                 PAYROLL-REPORT
           DISPLAY "RECORDS PROCESSED=" WS-COUNT
           GOBACK.
       2000-CALCULATE.
           IF EMP-STATUS = "T"
               MOVE ZERO TO WS-GROSS
                            WS-TAX
                            WS-NET
               EXIT PARAGRAPH
           END-IF
           COMPUTE WS-GROSS ROUNDED = EMP-HOURS * EMP-RATE
           COMPUTE WS-TAX   ROUNDED = WS-GROSS * WS-TAX-RATE
           COMPUTE WS-NET   ROUNDED = WS-GROSS - WS-TAX
           ADD 1 TO WS-COUNT.
       3000-WRITE-RECORD.
           MOVE SPACES TO WS-REPORT-LINE
           STRING EMP-ID        DELIMITED BY SIZE
                  " "           DELIMITED BY SIZE
                  EMP-NAME      DELIMITED BY SIZE
                  WS-GROSS      DELIMITED BY SIZE
                  WS-TAX        DELIMITED BY SIZE
                  WS-NET        DELIMITED BY SIZE
                  INTO WS-REPORT-LINE
           END-STRING
           MOVE WS-REPORT-LINE TO REPORT-RECORD
           WRITE REPORT-RECORD
           DISPLAY EMP-ID " GROSS=" WS-GROSS
                   " TAX=" WS-TAX " NET=" WS-NET.`;

export const COPYBOOK = `      * PAYROLL.cpy  -  EMPLOYEE MASTER RECORD
      * 41 BYTES, FIXED WIDTH, LINE SEQUENTIAL
       01  PAYROLL-RECORD.
           05  EMP-ID             PIC X(06).
           05  EMP-NAME           PIC X(20).
           05  EMP-HOURS          PIC 9(03)V99.
           05  EMP-RATE           PIC 9(03)V99.
           05  EMP-DEPT           PIC X(04).
           05  EMP-STATUS         PIC X.`;

export type CopybookField = {
  name: string;
  pic: string;
  offset: number;
  length: number;
  kind: 'text' | 'decimal' | 'flag';
  note: string;
};

export const COPYBOOK_FIELDS: CopybookField[] = [
  { name: 'EMP-ID', pic: 'X(06)', offset: 0, length: 6, kind: 'text', note: 'Primary key, zero-padded' },
  { name: 'EMP-NAME', pic: 'X(20)', offset: 6, length: 20, kind: 'text', note: 'Space padded, uppercase' },
  {
    name: 'EMP-HOURS',
    pic: '9(03)V99',
    offset: 26,
    length: 5,
    kind: 'decimal',
    note: 'Implied decimal, 2 places',
  },
  {
    name: 'EMP-RATE',
    pic: '9(03)V99',
    offset: 31,
    length: 5,
    kind: 'decimal',
    note: 'Implied decimal, hourly rate',
  },
  { name: 'EMP-DEPT', pic: 'X(04)', offset: 36, length: 4, kind: 'text', note: 'Cost centre' },
  { name: 'EMP-STATUS', pic: 'X', offset: 40, length: 1, kind: 'flag', note: 'A = active, T = terminated' },
];

const cobolLines = COBOL_SOURCE.split('\n');

/** Locate the 1-based line number of a COBOL statement so generated code can
 * cite the real source line rather than a decorative one. */
export function cobolLine(needle: string): number {
  const index = cobolLines.findIndex((line) => line.includes(needle));
  return index + 1;
}

const pin = (needle: string) => String(cobolLine(needle)).padStart(4, '0');

export const COBOL_LINE_COUNT = cobolLines.length;

export const PYTHON_V1 = `"""payroll_calc.py - ParityGate translation of PAYROLL-CALC.

Source module : PAYROLL-CALC.cbl
Copybook      : PAYROLL.cpy (41-byte fixed-width records)
Target        : Python 3.11, typed
Model         : gemini-3.5-flash-lite / temperature 0.2
Status        : UNTRUSTED CANDIDATE - not yet verified
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path

RECORD_WIDTH = 41
REPORT_WIDTH = 80
TAX_RATE = 0.05                      # WS-TAX-RATE PIC 9V99 VALUE 0.05
CENTS = Decimal("0.01")


@dataclass(frozen=True, slots=True)
class Employee:
    emp_id: str
    emp_name: str
    emp_hours: Decimal
    emp_rate: Decimal
    emp_dept: str
    emp_status: str

    @classmethod
    def parse(cls, raw: str) -> "Employee":
        # COBOL ${pin('01  EMPLOYEE-RECORD')} - copybook offsets preserved
        line = raw.ljust(RECORD_WIDTH)
        return cls(
            emp_id=line[0:6].strip(),
            emp_name=line[6:26].rstrip(),
            emp_hours=Decimal(line[26:31]) / 100,
            emp_rate=Decimal(line[31:36]) / 100,
            emp_dept=line[36:40].strip(),
            emp_status=line[40:41].strip(),
        )


def calculate(emp: Employee) -> tuple[Decimal, Decimal, Decimal]:
    if emp.emp_status == "T":
        # COBOL ${pin('IF EMP-STATUS = "T"')} - terminated employees settle to zero
        zero = Decimal("0.00")
        return zero, zero, zero

    gross = (emp.emp_hours * emp.emp_rate).quantize(CENTS)       # COBOL ${pin('COMPUTE WS-GROSS')}
    tax = round(float(gross * Decimal(str(TAX_RATE))), 2)        # COBOL ${pin('COMPUTE WS-TAX')}
    net = gross - Decimal(str(tax))                              # COBOL ${pin('COMPUTE WS-NET')}
    return gross, tax, net


def format_report_line(emp: Employee, gross: Decimal, tax: Decimal, net: Decimal) -> str:
    # COBOL ${pin('STRING EMP-ID')} - 80-byte report record
    line = f"{emp.emp_id:>6} {emp.emp_name:<20}{gross:>10}{tax:>10}{net:>10}"
    return line.ljust(REPORT_WIDTH)


def main(src: Path, dst: Path) -> int:
    # COBOL ${pin('PERFORM UNTIL WS-EOF')} - sequential read until EOF
    count = 0
    with src.open("r", encoding="ascii") as source, dst.open("w", encoding="ascii", newline="\\n") as report:
        for raw in source:
            if not raw.strip():
                continue
            emp = Employee.parse(raw.rstrip("\\n"))
            gross, tax, net = calculate(emp)
            report.write(format_report_line(emp, gross, tax, net) + "\\n")
            count += 1
    print(f"RECORDS PROCESSED={count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(Path("EMPLOYEE.DAT"), Path("PAYROLL.PY.OUT")))
`;

export const PYTHON_V2 = `"""payroll_calc.py - ParityGate translation of PAYROLL-CALC (candidate v2).

Source module : PAYROLL-CALC.cbl
Copybook      : PAYROLL.cpy (41-byte fixed-width records)
Target        : Python 3.11, typed
Model         : gemini-3.5-flash-lite / temperature 0.2
Repair 01     : WS-TAX was rounded through a binary float, so the half-cent
                case 53.50 x 0.05 produced 2.67 instead of COBOL's 2.68.
                Monetary rounding is now decimal.Decimal + ROUND_HALF_UP.
Status        : VERIFIED CANDIDATE - executable parity, awaiting human approval
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

RECORD_WIDTH = 41
REPORT_WIDTH = 80
TAX_RATE = Decimal("0.05")           # WS-TAX-RATE PIC 9V99 VALUE 0.05
CENTS = Decimal("0.01")


@dataclass(frozen=True, slots=True)
class Employee:
    emp_id: str
    emp_name: str
    emp_hours: Decimal
    emp_rate: Decimal
    emp_dept: str
    emp_status: str

    @classmethod
    def parse(cls, raw: str) -> "Employee":
        # COBOL ${pin('01  EMPLOYEE-RECORD')} - copybook offsets preserved
        line = raw.ljust(RECORD_WIDTH)
        return cls(
            emp_id=line[0:6].strip(),
            emp_name=line[6:26].rstrip(),
            emp_hours=Decimal(line[26:31]) / 100,
            emp_rate=Decimal(line[31:36]) / 100,
            emp_dept=line[36:40].strip(),
            emp_status=line[40:41].strip(),
        )


def calculate(emp: Employee) -> tuple[Decimal, Decimal, Decimal]:
    if emp.emp_status == "T":
        # COBOL ${pin('IF EMP-STATUS = "T"')} - terminated employees settle to zero
        zero = Decimal("0.00")
        return zero, zero, zero

    # COBOL ${pin('COMPUTE WS-GROSS')} - ROUNDED on implied decimal fields
    gross = (emp.emp_hours * emp.emp_rate).quantize(CENTS, rounding=ROUND_HALF_UP)
    # COBOL ${pin('COMPUTE WS-TAX')} - half-up, never binary float
    tax = (gross * TAX_RATE).quantize(CENTS, rounding=ROUND_HALF_UP)
    # COBOL ${pin('COMPUTE WS-NET')} - subtract the rounded tax
    net = (gross - tax).quantize(CENTS, rounding=ROUND_HALF_UP)
    return gross, tax, net


def format_report_line(emp: Employee, gross: Decimal, tax: Decimal, net: Decimal) -> str:
    # COBOL ${pin('STRING EMP-ID')} - 80-byte report record
    line = f"{emp.emp_id:>6} {emp.emp_name:<20}{gross:>10}{tax:>10}{net:>10}"
    return line.ljust(REPORT_WIDTH)


def main(src: Path, dst: Path) -> int:
    # COBOL ${pin('PERFORM UNTIL WS-EOF')} - sequential read until EOF
    count = 0
    with src.open("r", encoding="ascii") as source, dst.open("w", encoding="ascii", newline="\\n") as report:
        for raw in source:
            if not raw.strip():
                continue
            emp = Employee.parse(raw.rstrip("\\n"))
            gross, tax, net = calculate(emp)
            report.write(format_report_line(emp, gross, tax, net) + "\\n")
            count += 1
    print(f"RECORDS PROCESSED={count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(Path("EMPLOYEE.DAT"), Path("PAYROLL.PY.OUT")))
`;

export const PY_VERSION_LABEL: Record<1 | 2, string> = {
  1: 'v1 · initial translation',
  2: 'v2 · repaired (Repair 01)',
};

/** The single behavioural defect the demonstration resolves. */
export const DEFECT = {
  record: '000003',
  employee: 'P. RAGHAVAN',
  field: 'WS-TAX',
  input: 'EMP-HOURS 10.70 × EMP-RATE 5.00 = WS-GROSS 53.50',
  cobol: '2.68',
  python: '2.67',
  corrected: '2.68',
  rule: 'COBOL COMPUTE ... ROUNDED is half-up on the implied decimal field.',
  cause: 'Python round(float(2.675), 2) lands on the binary representation below the tie and rounds down.',
  fix: 'decimal.Decimal arithmetic with ROUND_HALF_UP, applied before any float conversion.',
  cobolLine: cobolLine('COMPUTE WS-TAX'),
  byteOffset: 37,
  byteLength: 10,
  netCobol: '50.82',
  netPython: '50.83',
};

export type TestCase = {
  id: string;
  name: string;
  kind: 'normal' | 'boundary' | 'edge';
  hours: string;
  rate: string;
  dept: string;
  status: 'A' | 'T';
  expected: string;
  expectation: string;
  origin: 'generated' | 'uploaded' | 'manual';
};

export const INITIAL_TESTS: TestCase[] = [
  {
    id: 'T-01',
    name: 'Standard hourly employee',
    kind: 'normal',
    hours: '40.00',
    rate: '31.00',
    dept: 'FIN1',
    status: 'A',
    expected: '1240.00 / 62.00 / 1178.00',
    expectation: 'Gross, levy, net all exact',
    origin: 'generated',
  },
  {
    id: 'T-02',
    name: 'Insurance cost centre',
    kind: 'normal',
    hours: '35.00',
    rate: '28.00',
    dept: 'INS2',
    status: 'A',
    expected: '980.00 / 49.00 / 931.00',
    expectation: 'Exact decimal arithmetic',
    origin: 'generated',
  },
  {
    id: 'T-03',
    name: 'Half-cent levy (rounding trap)',
    kind: 'boundary',
    hours: '10.70',
    rate: '5.00',
    dept: 'FIN1',
    status: 'A',
    expected: '53.50 / 2.68 / 50.82',
    expectation: 'COBOL half-up must not degrade to 2.67',
    origin: 'generated',
  },
  {
    id: 'T-04',
    name: 'Zero hours',
    kind: 'boundary',
    hours: '0.00',
    rate: '42.50',
    dept: 'OPS3',
    status: 'A',
    expected: '0.00 / 0.00 / 0.00',
    expectation: 'No negative zero, no divide by zero',
    origin: 'generated',
  },
  {
    id: 'T-05',
    name: 'Terminated employee settles to zero',
    kind: 'edge',
    hours: '52.50',
    rate: '44.00',
    dept: 'INS2',
    status: 'T',
    expected: '0.00 / 0.00 / 0.00',
    expectation: 'EMP-STATUS = T short circuit',
    origin: 'generated',
  },
  {
    id: 'T-06',
    name: 'Maximum batch hours',
    kind: 'boundary',
    hours: '168.00',
    rate: '19.25',
    dept: 'FIN1',
    status: 'A',
    expected: '3234.00 / 161.70 / 3072.30',
    expectation: 'PIC 9(7)V99 headroom',
    origin: 'uploaded',
  },
  {
    id: 'T-07',
    name: 'Trailing-space department code',
    kind: 'edge',
    hours: '37.50',
    rate: '26.40',
    dept: 'OPS3',
    status: 'A',
    expected: '990.00 / 49.50 / 940.50',
    expectation: 'Fixed-width trim without shifting offsets',
    origin: 'uploaded',
  },
  {
    id: 'T-08',
    name: 'Small gross, two-decimal rate',
    kind: 'normal',
    hours: '12.00',
    rate: '26.75',
    dept: 'INS2',
    status: 'A',
    expected: '321.00 / 16.05 / 304.95',
    expectation: 'Implied decimals parsed at byte 26-35',
    origin: 'generated',
  },
];

export type OutputRow = {
  id: string;
  name: string;
  gross: string;
  tax: string;
  net: string;
  match: boolean;
  note?: string;
};

export const COBOL_OUTPUT: OutputRow[] = [
  { id: '000001', name: 'A. OKONKWO', gross: '1240.00', tax: '62.00', net: '1178.00', match: true },
  { id: '000002', name: 'L. FISCHER', gross: '980.00', tax: '49.00', net: '931.00', match: true },
  { id: '000003', name: 'P. RAGHAVAN', gross: '53.50', tax: '2.68', net: '50.82', match: true, note: 'half-cent case' },
  { id: '000004', name: 'M. DUBOIS', gross: '0.00', tax: '0.00', net: '0.00', match: true, note: 'zero hours' },
  { id: '000005', name: 'S. HAYASHI', gross: '0.00', tax: '0.00', net: '0.00', match: true, note: 'terminated' },
  { id: '000006', name: 'K. MENDES', gross: '3234.00', tax: '161.70', net: '3072.30', match: true },
  { id: '000007', name: 'R. ABARA', gross: '990.00', tax: '49.50', net: '940.50', match: true },
  { id: '000008', name: 'T. NOVAK', gross: '321.00', tax: '16.05', net: '304.95', match: true },
];

export const PYTHON_OUTPUT_V1: OutputRow[] = COBOL_OUTPUT.map((row) =>
  row.id === '000003'
    ? { ...row, tax: '2.67', net: '50.83', match: false, note: 'field mismatch: WS-TAX, WS-NET' }
    : { ...row },
);

export const PYTHON_OUTPUT_V2: OutputRow[] = COBOL_OUTPUT.map((row) => ({ ...row }));

export type ExecutionRun = {
  label: string;
  runtime: string;
  compiler: string;
  command: string;
  exitCode: number;
  records: number;
  bytes: number;
  checksum: string;
  errors: number;
  warnings: number;
  logs: string[];
};

export const COBOL_EXECUTION: ExecutionRun = {
  label: 'GnuCOBOL 3.2.0',
  runtime: '0.018 s',
  compiler: 'cobc (GnuCOBOL) 3.2.0',
  command: 'cobc -x -std=default -Wall -o payroll-calc PAYROLL-CALC.cbl && ./payroll-calc',
  exitCode: 0,
  records: 8,
  bytes: 640,
  checksum: '9f2c41d8b7a0e3561cc09e7f4d2a88b5e4173ac6d0f99b2e',
  errors: 0,
  warnings: 2,
  logs: [
    '$ cobc -x -std=default -Wall -o payroll-calc PAYROLL-CALC.cbl',
    'PAYROLL-CALC.cbl:31: warning: implicit CLOSE of file EMPLOYEE-FILE',
    'PAYROLL-CALC.cbl:31: warning: implicit CLOSE of file PAYROLL-REPORT',
    'compilation finished, 2 warnings, 0 errors',
    '$ ./payroll-calc',
    'OPEN INPUT EMPLOYEE-FILE  STATUS=00  PATH=EMPLOYEE.DAT',
    '000001 GROSS=0001240.50 TAX=0000062.00 NET=0001178.00',
    '000002 GROSS=0000980.00 TAX=0000049.00 NET=0000931.00',
    '000003 GROSS=0000053.50 TAX=0000002.68 NET=0000050.82',
    '000004 GROSS=0000000.00 TAX=0000000.00 NET=0000000.00',
    '000005 GROSS=0000000.00 TAX=0000000.00 NET=0000000.00',
    '000006 GROSS=0003234.00 TAX=0000161.70 NET=0003072.30',
    '000007 GROSS=0000990.00 TAX=0000049.50 NET=0000940.50',
    '000008 GROSS=0000321.00 TAX=0000016.05 NET=0000304.95',
    'RECORDS PROCESSED=8',
    'CLOSE EMPLOYEE-FILE  STATUS=00',
    'exit status 0',
  ],
};

export const PYTHON_EXECUTION_V1: ExecutionRun = {
  label: 'CPython 3.11.9',
  runtime: '0.061 s',
  compiler: 'CPython 3.11.9 (venv: paritygate-runner)',
  command: 'python -m payroll_calc',
  exitCode: 0,
  records: 8,
  bytes: 640,
  checksum: 'b41d0c77a2e91f5840bb3de6c5129fa0d7e4c8821a6f035d',
  errors: 0,
  warnings: 0,
  logs: [
    '$ python -m payroll_calc',
    'module loaded: payroll_calc (v1, unverified candidate)',
    'record 000001 gross=1240.00 tax=62.00 net=1178.00',
    'record 000002 gross=980.00 tax=49.00 net=931.00',
    'record 000003 gross=53.50 tax=2.67 net=50.83   <- diverges from COBOL',
    'record 000004 gross=0.00 tax=0.00 net=0.00',
    'record 000005 gross=0.00 tax=0.00 net=0.00',
    'record 000006 gross=3234.00 tax=161.70 net=3072.30',
    'record 000007 gross=990.00 tax=49.50 net=940.50',
    'record 000008 gross=321.00 tax=16.05 net=304.95',
    'RECORDS PROCESSED=8',
    'exit status 0',
  ],
};

export const PYTHON_EXECUTION_V2: ExecutionRun = {
  ...PYTHON_EXECUTION_V1,
  runtime: '0.058 s',
  checksum: '9f2c41d8b7a0e3561cc09e7f4d2a88b5e4173ac6d0f99b2e',
  logs: [
    '$ python -m payroll_calc --candidate v2',
    'module loaded: payroll_calc (v2, repaired candidate)',
    'decimal context: prec=28 rounding=ROUND_HALF_UP',
    'record 000001 gross=1240.00 tax=62.00 net=1178.00',
    'record 000002 gross=980.00 tax=49.00 net=931.00',
    'record 000003 gross=53.50 tax=2.68 net=50.82',
    'record 000004 gross=0.00 tax=0.00 net=0.00',
    'record 000005 gross=0.00 tax=0.00 net=0.00',
    'record 000006 gross=3234.00 tax=161.70 net=3072.30',
    'record 000007 gross=990.00 tax=49.50 net=940.50',
    'record 000008 gross=321.00 tax=16.05 net=304.95',
    'RECORDS PROCESSED=8',
    'checksum matches COBOL baseline sha256:9f2c41d8…',
    'exit status 0',
  ],
};

export const REPAIR_DIFF = [
  { kind: 'context', n1: 18, n2: 18, text: 'from decimal import Decimal' },
  { kind: 'removed', n1: 19, n2: null, text: 'TAX_RATE = 0.05' },
  { kind: 'added', n1: null, n2: 19, text: 'TAX_RATE = Decimal("0.05")' },
  { kind: 'context', n1: 20, n2: 20, text: 'CENTS = Decimal("0.01")' },
  { kind: 'context', n1: 39, n2: 39, text: 'def calculate(emp: Employee) -> tuple[Decimal, Decimal, Decimal]:' },
  { kind: 'context', n1: 40, n2: 40, text: '    if emp.emp_status == "T":' },
  { kind: 'context', n1: 41, n2: 41, text: '        zero = Decimal("0.00")' },
  { kind: 'context', n1: 42, n2: 42, text: '        return zero, zero, zero' },
  { kind: 'removed', n1: 44, n2: null, text: '    gross = (emp.emp_hours * emp.emp_rate).quantize(CENTS)' },
  {
    kind: 'added',
    n1: null,
    n2: 44,
    text: '    gross = (emp.emp_hours * emp.emp_rate).quantize(CENTS, rounding=ROUND_HALF_UP)',
  },
  { kind: 'removed', n1: 45, n2: null, text: '    tax = round(float(gross * Decimal(str(TAX_RATE))), 2)' },
  {
    kind: 'added',
    n1: null,
    n2: 45,
    text: '    tax = (gross * TAX_RATE).quantize(CENTS, rounding=ROUND_HALF_UP)',
  },
  { kind: 'removed', n1: 46, n2: null, text: '    net = gross - Decimal(str(tax))' },
  {
    kind: 'added',
    n1: null,
    n2: 46,
    text: '    net = (gross - tax).quantize(CENTS, rounding=ROUND_HALF_UP)',
  },
];

export const REPAIR_ATTEMPTS = [
  {
    id: 'R-01',
    status: 'verified' as const,
    model: 'gemini-3.5-flash-lite',
    at: '08:41:17 EST',
    hypothesis:
      'WS-TAX is rounded through a binary float. 53.50 × 0.05 = 2.675; the float below the tie rounds to 2.67 while COBOL ROUNDED gives 2.68. Net then inherits the error.',
    evidence: 'record 000003 · WS-TAX bytes 37-46 · expected "      2.68" · actual "      2.67"',
    change: 'Decimal arithmetic with ROUND_HALF_UP on gross, tax and net; TAX_RATE promoted to Decimal.',
    result: '8/8 records, 640 bytes, checksum matched',
    tokens: 6120,
    cost: '$0.0041',
    duration: '11.4 s',
  },
];

export const REVIEW_ITEMS = [
  {
    id: 'C-01',
    title: 'Monetary rounding replaced with Decimal + ROUND_HALF_UP',
    area: 'Repair 01 · WS-TAX',
    cobolLines: `${DEFECT.cobolLine}`,
    pythonLines: '44-46',
    risk: 'high' as const,
    note: 'Regulatory rounding. The half-cent case now matches GnuCOBOL byte for byte.',
    requiresHuman: true,
  },
  {
    id: 'C-02',
    title: 'Fixed-width report formatter preserves 80-byte records',
    area: 'Copybook · PAYROLL.cpy',
    cobolLines: `${cobolLine('STRING EMP-ID')}-${cobolLine('END-STRING')}`,
    pythonLines: '52-56',
    risk: 'medium' as const,
    note: 'Field alignment verified by raw-byte comparison across all 8 records.',
    requiresHuman: false,
  },
  {
    id: 'C-03',
    title: 'Terminated employees short-circuit to zero settlement',
    area: 'Business rule · EMP-STATUS = T',
    cobolLines: `${cobolLine('IF EMP-STATUS = "T"')}-${cobolLine('END-IF')}`,
    pythonLines: '40-42',
    risk: 'medium' as const,
    note: 'Covered by test T-05, but only one terminated record exists in the sample.',
    requiresHuman: false,
  },
  {
    id: 'C-04',
    title: 'Line-sequential read loop and EOF handling',
    area: 'File control · EMPLOYEE-FILE',
    cobolLines: '45-55',
    pythonLines: '62-72',
    risk: 'low' as const,
    note: 'Sequential read preserved. Blank lines are skipped, which COBOL would treat as a record.',
    requiresHuman: true,
  },
];

export type AuditEvent = {
  at: string;
  kind: string;
  actor: string;
  detail: string;
};

export const AUDIT_EVENTS: AuditEvent[] = [
  { at: '08:38:02', kind: 'UPLOAD', actor: 'm.iyer@bank.example', detail: 'PAYROLL-CALC.cbl · 3.1 KB · sha256 6b91…' },
  { at: '08:38:02', kind: 'UPLOAD', actor: 'm.iyer@bank.example', detail: 'PAYROLL.cpy · 412 B · 41-byte record' },
  { at: '08:38:03', kind: 'UPLOAD', actor: 'm.iyer@bank.example', detail: 'EMPLOYEE.DAT · 344 B · 8 records' },
  { at: '08:38:06', kind: 'ANALYSE', actor: 'paritygate', detail: '6 fields extracted · 4 paragraphs · 2 business rules' },
  { at: '08:38:19', kind: 'TRANSLATE', actor: 'gemini-3.5-flash-lite', detail: 'v1 · 3,940 prompt tokens · 2,180 completion tokens · $0.0021' },
  { at: '08:38:22', kind: 'TEST_GEN', actor: 'gemini-3.5-flash-lite', detail: '8 cases · 3 boundary · 2 edge · 1 detected from copybook' },
  { at: '08:38:31', kind: 'COMPILE', actor: 'gnucobol 3.2.0', detail: '0 errors · 2 warnings · 1.42 s' },
  { at: '08:38:33', kind: 'EXECUTE', actor: 'runner/cobol', detail: 'exit 0 · 8 records · 640 bytes · 0.018 s' },
  { at: '08:38:34', kind: 'EXECUTE', actor: 'runner/python', detail: 'exit 0 · 8 records · 640 bytes · 0.061 s' },
  { at: '08:38:35', kind: 'VERIFY', actor: 'paritygate', detail: 'MISMATCH · 1 record · 2 fields · checksum b41d… ≠ 9f2c…' },
  { at: '08:41:28', kind: 'REPAIR', actor: 'gemini-3.5-flash-lite', detail: 'attempt 1/3 · hypothesis accepted · v2 generated' },
  { at: '08:41:31', kind: 'VERIFY', actor: 'paritygate', detail: 'PARITY ACHIEVED · 8/8 records · byte-identical output' },
  { at: '08:41:31', kind: 'COST', actor: 'paritygate', detail: '9,480 total tokens · estimated $0.0062 this run' },
];

export const HISTORY = [
  { id: 'RUN-2481', module: 'PAYROLL-CALC', verdict: 'review' as const, date: '08 Dec 2026', parity: '100%', attempts: 1, cost: '$0.0062', reviewer: 'pending' },
  { id: 'RUN-2479', module: 'INTEREST-ACCRUAL', verdict: 'achieved' as const, date: '05 Dec 2026', parity: '100%', attempts: 2, cost: '$0.0118', reviewer: 'a.okafor' },
  { id: 'RUN-2474', module: 'PREMIUM-RENEWAL', verdict: 'review' as const, date: '04 Dec 2026', parity: '99.4%', attempts: 3, cost: '$0.0204', reviewer: 'pending' },
  { id: 'RUN-2468', module: 'CLAIM-SETTLEMENT', verdict: 'mismatch' as const, date: '02 Dec 2026', parity: '87.5%', attempts: 3, cost: '$0.0221', reviewer: 'escalated' },
  { id: 'RUN-2461', module: 'STATEMENT-GEN', verdict: 'achieved' as const, date: '28 Nov 2026', parity: '100%', attempts: 1, cost: '$0.0049', reviewer: 'j.nwosu' },
  { id: 'RUN-2455', module: 'LOAN-AMORT', verdict: 'failed' as const, date: '26 Nov 2026', parity: '—', attempts: 0, cost: '$0.0014', reviewer: 'compile error' },
];

export const BENCHMARK_ROWS = [
  { metric: 'Output parity (byte-identical)', baseline: '68.2%', paritygate: '100%', delta: '+31.8 pts', better: true },
  { metric: 'Test pass rate', baseline: '74.5%', paritygate: '96.4%', delta: '+21.9 pts', better: true },
  { metric: 'Unresolved mismatches per module', baseline: '2.8', paritygate: '0.1', delta: '−96%', better: true },
  { metric: 'Repair attempts per module', baseline: '—', paritygate: '1.3 avg', delta: 'bounded at 3', better: true },
  { metric: 'Manual fixes per module', baseline: '4.6', paritygate: '0.4', delta: '−91%', better: true },
  { metric: 'Time per modernization', baseline: '38 min', paritygate: '11 min', delta: '−71%', better: true },
  { metric: 'Tokens per module', baseline: '18,400', paritygate: '61,900', delta: '+236%', better: false },
  { metric: 'Estimated cost per module', baseline: '$0.014', paritygate: '$0.046', delta: '+229%', better: false },
];

export const BENCHMARK_CHART = [
  { module: 'PAYROLL', baseline: 61, paritygate: 100 },
  { module: 'INTEREST', baseline: 74, paritygate: 100 },
  { module: 'PREMIUM', baseline: 58, paritygate: 99 },
  { module: 'CLAIMS', baseline: 66, paritygate: 98 },
  { module: 'STATEMENT', baseline: 72, paritygate: 100 },
  { module: 'AMORT', baseline: 79, paritygate: 100 },
];

export const COST_CHART = [
  { module: 'PAYROLL', baseline: 0.014, paritygate: 0.046 },
  { module: 'INTEREST', baseline: 0.016, paritygate: 0.052 },
  { module: 'PREMIUM', baseline: 0.013, paritygate: 0.061 },
  { module: 'CLAIMS', baseline: 0.019, paritygate: 0.058 },
  { module: 'STATEMENT', baseline: 0.011, paritygate: 0.039 },
  { module: 'AMORT', baseline: 0.015, paritygate: 0.044 },
];

export const WORKFLOW = [
  {
    n: '01',
    key: 'upload' as StepKey,
    title: 'Upload the module',
    meta: 'COBOL · copybook · test inputs',
    body: 'Fixed-width records, copybooks and existing batch inputs are registered with checksums so the evidence trail starts before a single token is spent.',
    app: 'workspace',
  },
  {
    n: '02',
    key: 'analyse' as StepKey,
    title: 'Analyse structure',
    meta: 'copybook fields · business rules',
    body: 'Field definitions, implied decimals, file control and paragraph reachability are extracted and pinned to source offsets.',
    app: 'source',
  },
  {
    n: '03',
    key: 'translate' as StepKey,
    title: 'Translate with Gemini',
    meta: 'typed Python · line-linked',
    body: 'Gemini produces a typed candidate. Every generated block cites the COBOL line it came from, and the candidate is explicitly untrusted.',
    app: 'python',
  },
  {
    n: '04',
    key: 'tests' as StepKey,
    title: 'Generate test cases',
    meta: 'normal · boundary · edge',
    body: 'Representative inputs are derived from the copybook, including the half-cent cases that break naive float translations.',
    app: 'tests',
  },
  {
    n: '05',
    key: 'execute' as StepKey,
    title: 'Execute both sides',
    meta: 'GnuCOBOL · CPython',
    body: 'The original and the candidate run against identical datasets in isolated runners. Return codes, record counts and runtimes are captured.',
    app: 'execute',
  },
  {
    n: '06',
    key: 'compare' as StepKey,
    title: 'Compare raw bytes',
    meta: 'checksums · field offsets',
    body: 'Outputs are compared byte for byte, then record by record and field by field. A compile success is never treated as proof of equivalence.',
    app: 'parity',
  },
  {
    n: '07',
    key: 'repair' as StepKey,
    title: 'Investigate and repair',
    meta: 'bounded at 3 attempts',
    body: 'Mismatch evidence goes back to Gemini. Each revision reruns the full suite, and the loop stops at parity or at the third attempt.',
    app: 'repair',
  },
  {
    n: '08',
    key: 'review' as StepKey,
    title: 'Review with evidence',
    meta: 'diffs · risks · confidence',
    body: 'Humans inspect the diff, the evidence and the unresolved risks. Sensitive logic is flagged rather than auto-accepted.',
    app: 'review',
  },
  {
    n: '09',
    key: 'approve' as StepKey,
    title: 'Approve explicitly',
    meta: 'human decision · recorded',
    body: 'Nothing is marked production-ready by the machine. Approval requires a named reviewer and is written into the audit trail.',
    app: 'review',
  },
  {
    n: '10',
    key: 'evaluate' as StepKey,
    title: 'Evaluate and benchmark',
    meta: 'tokens · cost · time',
    body: 'Cost, duration and parity outcomes are recorded per module and compared honestly against a single-shot baseline, including where it is more expensive.',
    app: 'benchmarks',
  },
];

export const GATES = [
  {
    id: 'translate',
    tag: 'TRANSLATE',
    title: 'Line-linked translation',
    meta: 'Gemini 2.5 · typed Python',
    body: 'A candidate, not a conclusion. Every emitted statement carries the COBOL line it replaces.',
    app: 'python',
    tone: 'red',
  },
  {
    id: 'execute',
    tag: 'EXECUTE',
    title: 'Dual execution',
    meta: 'GnuCOBOL 3.2 · CPython 3.11',
    body: 'Two runtimes, one dataset, isolated runners, full stdout and return codes.',
    app: 'execute',
    tone: 'cyan',
  },
  {
    id: 'parity',
    tag: 'COMPARE',
    title: 'Raw-byte parity',
    meta: '8 records · 640 bytes',
    body: 'Checksums first, then records, then fields at copybook offsets. No partial credit.',
    app: 'parity',
    tone: 'red',
  },
  {
    id: 'repair',
    tag: 'REPAIR',
    title: 'Bounded repair loop',
    meta: 'evidence in · revision out',
    body: 'Mismatches are fed back as evidence. The suite reruns after every attempt, capped at three.',
    app: 'repair',
    tone: 'cyan',
  },
  {
    id: 'review',
    tag: 'REVIEW',
    title: 'Human approval gate',
    meta: 'named reviewer · recorded',
    body: 'Accept, edit or reject. The platform never promotes its own output to production.',
    app: 'review',
    tone: 'red',
  },
  {
    id: 'benchmarks',
    tag: 'EVALUATE',
    title: 'Honest benchmarking',
    meta: 'baseline vs verified',
    body: 'Parity, pass rate, manual fixes, latency and cost — including the metrics where ParityGate costs more.',
    app: 'benchmarks',
    tone: 'cyan',
  },
];

export const DIFFERENTIATORS = [
  {
    n: '01',
    title: 'Executable evidence',
    body: 'Claims are produced by running both implementations, not by reading generated code and hoping.',
  },
  {
    n: '02',
    title: 'Raw-byte comparison',
    body: 'Outputs are hashed and compared at byte level before any human-friendly diff is drawn.',
  },
  {
    n: '03',
    title: 'Source-linked provenance',
    body: 'Generated lines cite COBOL lines. Mismatched fields cite copybook offsets.',
  },
  {
    n: '04',
    title: 'Bounded repair',
    body: 'Maximum three attempts, full history, no silent loops, no unbounded spend.',
  },
  {
    n: '05',
    title: 'Human control',
    body: 'Approval is a recorded act by a named engineer. The machine cannot self-approve.',
  },
  {
    n: '06',
    title: 'Swappable models',
    body: 'Gemini is the reference model. The translation layer is not welded to one vendor.',
  },
];

export const COSTINGS = {
  runTokens: 9480,
  runCost: '$0.0062',
  promptTokens: 6120,
  completionTokens: 3360,
  verificationTokens: 0,
  duration: '3 m 29 s',
};
