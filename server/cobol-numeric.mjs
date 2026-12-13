/**
 * Lightweight COBOL data-description analyser used to ground Gemini prompts.
 * It describes DISPLAY-style PIC layouts; it does not rewrite COBOL or Python.
 */
const COMMENT_INDICATORS = new Set(['*', '/', 'D', 'd']);

function dataDescriptionRecords(source = '') {
  const records = [];
  let current = null;
  for (const rawLine of String(source).split(/\r?\n/)) {
    // Strip the six-column sequence area and honour the fixed-format indicator column.
    const hasSequenceArea = rawLine.length >= 7 && /^[ 0-9]{6}$/.test(rawLine.slice(0, 6));
    if (hasSequenceArea && COMMENT_INDICATORS.has(rawLine[6])) continue;
    const line = (hasSequenceArea ? rawLine.slice(7) : rawLine).replace(/\*>.*$/, '');
    const start = /^\s*(\d{1,2})\s+([A-Z0-9-]+)\b(.*)$/i.exec(line);
    if (start) {
      if (current) records.push(current);
      current = { level: Number(start[1]), name: start[2], text: start[3] || '' };
    } else if (current && line.trim()) {
      current.text += ` ${line.trim()}`;
    }
  }
  if (current) records.push(current);
  return records;
}

function expandPicture(picture) {
  return picture.replace(/([A-Z0-9*+$,./-])\((\d+)\)/gi, (_, symbol, count) => symbol.repeat(Math.min(Number(count), 1000)));
}

function describePicture(rawPicture, name, level, declaration) {
  let picture = rawPicture.toUpperCase().replace(/\.$/, '');
  const expanded = expandPicture(picture);
  const vIndex = expanded.indexOf('V');
  const decimalIndex = expanded.indexOf('.');
  const scaleIndex = vIndex >= 0 ? vIndex : decimalIndex;
  const integerPart = scaleIndex >= 0 ? expanded.slice(0, scaleIndex) : expanded;
  const fractionalPart = scaleIndex >= 0 ? expanded.slice(scaleIndex + 1) : '';
  const integerDigits = (integerPart.match(/[9Z*]/g) || []).length;
  const decimalDigits = (fractionalPart.match(/[9Z*]/g) || []).length;
  const edited = /[Z*$,+/\-]|\./.test(expanded);
  const signed = expanded.includes('S') || /\bSIGN\s+IS\s+(?:LEADING|TRAILING)/i.test(declaration);
  const usageMatch = /\b(?:USAGE\s+IS\s+)?(DISPLAY|COMP-?\d*|COMPUTATIONAL-?\d*|PACKED-DECIMAL|COMP-3|BINARY)\b/i.exec(declaration);
  const usage = usageMatch ? usageMatch[1].toUpperCase() : 'DISPLAY (implicit)';
  const displayWidth = expanded.replace(/V/g, '').length;
  const supportedDisplayInput = !edited && !signed && !/[P]/.test(expanded) && !/COMP|BINARY|PACKED/i.test(usage);
  return {
    name,
    level,
    picture,
    expanded_picture: expanded,
    integer_digits: integerDigits,
    decimal_digits: decimalDigits,
    decimal_scale: decimalDigits,
    // decimal_scale describes the PIC's stored fractional positions only.
    // It is NOT an instruction to scale console text supplied to ACCEPT.
    input_divisor: null,
    storage_scale: decimalDigits,
    raw_display_digits: supportedDisplayInput ? (expanded.match(/9/g) || []).length : null,
    display_width: displayWidth,
    edited,
    signed,
    usage,
    input_scaling_supported: false,
    notes: [
      ...(vIndex >= 0 ? ['V is an implied decimal point in the COBOL data item: it occupies no storage character and defines the field scale. This does not, by itself, prove how ACCEPT converts console text.'] : []),
      ...(signed ? ['Signed DISPLAY input encoding is not inferred; inspect sign clauses and runtime input representation.'] : []),
      ...(decimalIndex >= 0 ? ['The picture contains an explicit edited decimal point; preserve its output position and field width.'] : []),
      ...(/[P]/.test(expanded) ? ['P scaling positions require separate COBOL scaling semantics; do not infer ordinary V scaling.'] : []),
      ...(/COMP|BINARY|PACKED/i.test(usage) ? ['Non-DISPLAY storage representation is not inferred from stdin bytes by this analyser.'] : []),
    ],
  };
}

export function analyzeCobolNumericFields(cobol = '', copybook = '', inputData = '') {
  const declarations = [...dataDescriptionRecords(cobol), ...dataDescriptionRecords(copybook)];
  const acceptedOrder = [...String(cobol).matchAll(/\bACCEPT\s+([A-Z0-9-]+)/gi)].map((match) => match[1].toUpperCase());
  const acceptedNames = new Set(acceptedOrder);
  const inputLines = String(inputData).split(/\r?\n/);
  const roundedNames = new Set([...String(cobol).matchAll(/\bCOMPUTE\s+([A-Z0-9-]+)\s+ROUNDED\s*=/gi)].map((match) => match[1].toUpperCase()));
  const fields = [];
  for (const item of declarations) {
    const match = /\b(?:PIC|PICTURE)\s+(?:IS\s+)?([A-Z0-9()VSPZ*$,+/.-]+)/i.exec(item.text);
    if (!match) continue;
    const picture = match[1].replace(/\.$/, (value, offset, whole) => whole.length > 1 && /\d$/.test(whole.slice(0, -1)) ? '' : value);
    if (!/[9Z*]/i.test(picture)) continue;
    const field = describePicture(picture, item.name, item.level, item.text);
    field.accepted_from_stdin = acceptedNames.has(item.name.toUpperCase());
    field.accepted_input_order = acceptedOrder.indexOf(item.name.toUpperCase());
    field.computed_rounded = roundedNames.has(item.name.toUpperCase());
    if (field.accepted_input_order >= 0) {
      const raw = (inputLines[field.accepted_input_order] || '').trim();
      if (/^[+-]?\d+(?:\.\d+)?$/.test(raw)) {
        // Keep the console token as a numeric literal candidate. The V in PIC
        // defines the receiving item's scale; it must not automatically cause
        // stdin text to be divided by 10^scale. Captured compiler/runtime output
        // remains authoritative for the actual ACCEPT conversion.
        field.test_input_raw = raw;
        field.accept_input_numeric_literal = raw;
        field.test_input_scaled_storage_candidate = field.decimal_scale
          ? (() => {
              const digits = raw.replace(/^[+-]/, '').replace('.', '');
              const padded = digits.padStart(field.decimal_scale + 1, '0');
              const integer = padded.slice(0, -field.decimal_scale).replace(/^0+(?=\d)/, '') || '0';
              const fraction = padded.slice(-field.decimal_scale);
              return `${raw.startsWith('-') ? '-' : ''}${integer}.${fraction}`;
            })()
          : raw;
        field.accept_input_interpretation = 'numeric-literal candidate; confirm against actual GnuCOBOL execution';
      }
    }
    fields.push(field);
  }
  return {
    version: 2,
    fields,
    rules: [
      'decimal_scale/storage_scale describes the fractional positions in the COBOL data item. It is NOT an automatic divisor for console input accepted by ACCEPT.',
      'Never divide raw ACCEPT text by 10^decimal_scale solely because the receiving PIC contains V. Preserve the literal console token as a candidate numeric value unless actual GnuCOBOL execution evidence establishes a different conversion for this program/compiler.',
      'When runtime evidence is supplied, reproduce the captured COBOL stdout exactly, even when the result looks surprising or conflicts with the intended business calculation. Do not invent or assume ACCEPT conversion, overflow, or truncation behavior.',
      'Keep calculations in decimal.Decimal. Never convert monetary or PIC numeric values through float.',
      'For COMPUTE target ... ROUNDED, apply rounding at the receiving field scale, but verify the exact result against GnuCOBOL output. Model receiving PIC capacity and size-error/truncation behavior only when supported by the source and runtime evidence.',
      'For MOVE to an edited PIC, render the receiving field according to its full picture: apply Z zero suppression to leading zero positions, retain the mandatory 9 position, retain the explicit decimal point, and preserve the complete field width including leading spaces.',
      'The analyser metadata describes declarations, not all runtime conversion rules. Do not patch generated Python with regex substitutions; regenerate or repair the complete source using source, metadata, and captured runtime evidence.',
    ],
  };
}

export function formatNumericSemanticsForPrompt(analysis) {
  return JSON.stringify(analysis, null, 2);
}

function stripCobolComments(source = '') {
  return String(source)
    .split(/\r?\n/)
    .map((rawLine) => {
      const hasSeq = rawLine.length >= 7 && /^[ 0-9]{6}$/.test(rawLine.slice(0, 6));
      if (hasSeq && COMMENT_INDICATORS.has(rawLine[6])) return '';
      return (hasSeq ? rawLine.slice(7) : rawLine).replace(/\*>.*$/, '');
    })
    .join('\n');
}

function classifyFieldKind(expanded, usage) {
  if (/COMP|BINARY|PACKED/i.test(usage)) return 'packed';
  if (expanded.includes('V') || expanded.includes('.')) return 'decimal';
  if (/^[AX]+$/i.test(expanded) && expanded.length === 1) return 'flag';
  if (/[9Z*]/.test(expanded)) return 'integer';
  return 'text';
}

function byteLengthForPicture(expanded, usage) {
  if (/COMP-?3|PACKED-DECIMAL/i.test(usage)) {
    const digits = (expanded.match(/[9S]/g) || []).length;
    return Math.max(1, Math.ceil((digits + 1) / 2));
  }
  if (/COMP|BINARY/i.test(usage)) {
    const digits = (expanded.match(/9/g) || []).length;
    if (digits <= 4) return 2;
    if (digits <= 9) return 4;
    return 8;
  }
  return Math.max(1, expanded.replace(/[VS]/g, '').length);
}

/**
 * Inspect COBOL source and copybooks for field layout (offsets/lengths) and
 * explicitly supported vs unsupported constructs. Never fabricates runtime proof.
 */
export function inspectCobolProgram(cobol = '', copybooks = []) {
  const copybookText = Array.isArray(copybooks)
    ? copybooks.map((c) => (typeof c === 'string' ? c : c?.content || '')).join('\n')
    : String(copybooks || '');
  const combinedText = `${stripCobolComments(cobol)}\n${stripCobolComments(copybookText)}`.toUpperCase();

  const layoutSource = copybookText.trim() ? copybookText : cobol;
  const records = dataDescriptionRecords(layoutSource);
  const layoutFields = [];
  let offset = 0;

  for (const item of records) {
    if (/\bREDEFINES\b/i.test(item.text)) {
      continue;
    }
    const picMatch = /\b(?:PIC|PICTURE)\s+(?:IS\s+)?([A-Z0-9()VSPZ*$,+/.-]+)/i.exec(item.text);
    if (!picMatch) continue;
    const rawPic = picMatch[1].replace(/\.+$/, '');
    const expanded = expandPicture(rawPic.toUpperCase());
    const usageMatch = /\b(?:USAGE\s+IS\s+)?(DISPLAY|COMP-?\d*|COMPUTATIONAL-?\d*|PACKED-DECIMAL|COMP-3|BINARY)\b/i.exec(item.text);
    const usage = usageMatch ? usageMatch[1].toUpperCase() : 'DISPLAY';
    const occursMatch = /\bOCCURS\s+(\d+)\s+TIMES\b/i.exec(item.text);
    const occurs = occursMatch ? Math.min(1000, Number(occursMatch[1])) : 1;
    const unitLen = byteLengthForPicture(expanded, usage);
    const totalLen = unitLen * occurs;
    const kind = classifyFieldKind(expanded, usage);
    const signed = expanded.includes('S') || /\bSIGN\s+IS\s+(?:LEADING|TRAILING)/i.test(item.text);
    const vIndex = expanded.indexOf('V');
    const decIndex = expanded.indexOf('.');
    const fracIdx = vIndex >= 0 ? vIndex : decIndex;
    const decimalScale = fracIdx >= 0 ? (expanded.slice(fracIdx + 1).match(/[9Z*]/g) || []).length : 0;

    layoutFields.push({
      level: item.level,
      name: item.name,
      pic: rawPic.toUpperCase(),
      usage,
      offset,
      length: totalLen,
      occurs,
      kind,
      signed,
      decimalScale,
    });
    offset += totalLen;
  }

  const supportedConstructs = [];
  const checks = [
    ['DISPLAY', /\bDISPLAY\b/],
    ['ACCEPT', /\bACCEPT\b/],
    ['COMPUTE ROUNDED', /\bCOMPUTE\b[\s\S]*?\bROUNDED\b/],
    ['COMPUTE / Arithmetic', /\b(?:COMPUTE|ADD|SUBTRACT|MULTIPLY|DIVIDE)\b/],
    ['MOVE / Conditional IF', /\b(?:MOVE|IF)\b/],
    ['PERFORM loops', /\bPERFORM\b/],
    ['COPY statements', /\bCOPY\b/],
    ['Line-sequential File I/O', /\b(?:OPEN|READ|WRITE|CLOSE)\b/],
    ['STRING formatting', /\bSTRING\b/],
  ];
  for (const [label, re] of checks) {
    if (re.test(combinedText)) supportedConstructs.push(label);
  }

  const unsupportedDiagnostics = [];
  const unsupportedChecks = [
    ['EXEC_SQL', /\bEXEC\s+SQL\b/, 'Embedded SQL (EXEC SQL) is outside sequential batch verification scope; database calls cannot execute in the isolated runner.'],
    ['EXEC_CICS', /\bEXEC\s+CICS\b/, 'CICS transaction commands (EXEC CICS) are not supported in the sequential batch runner.'],
    ['REDEFINES', /\bREDEFINES\b/, 'REDEFINES overlays memory at the same offset; verify overlapping field interpretations carefully against GnuCOBOL output.'],
    ['OCCURS_DEPENDING', /\bOCCURS\b[\s\S]{0,40}\bDEPENDING\s+ON\b/, 'Variable-length OCCURS DEPENDING ON tables require manual record-length verification.'],
    ['EXTERNAL_CALL', /\bCALL\s+["']?[A-Z0-9-]+/, 'External subprogram CALL statements require linked objects not provided as single-module COBOL source.'],
    ['SORT_MERGE', /\b(?:SORT|MERGE)\s+[A-Z0-9-]+/, 'COBOL SORT/MERGE statements require work-file semantics that must be validated explicitly against GnuCOBOL.'],
    ['COMP3_BINARY', /\b(?:COMP-?3|PACKED-DECIMAL|BINARY)\b/, 'Packed/binary fields (COMP-3 / BINARY) cannot be interpreted as plain ASCII text; verify with raw test datasets.'],
  ];
  for (const [code, re, message] of unsupportedChecks) {
    if (re.test(combinedText)) {
      unsupportedDiagnostics.push({ code, severity: code.startsWith('EXEC_') || code === 'EXTERNAL_CALL' ? 'unsupported' : 'caution', message });
    }
  }

  return {
    recordWidth: offset,
    fieldCount: layoutFields.length,
    fields: layoutFields,
    supportedConstructs,
    unsupportedDiagnostics,
    numericAnalysis: analyzeCobolNumericFields(cobol, copybookText, ''),
  };
}
