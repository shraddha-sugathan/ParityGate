import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCobolNumericFields } from '../server/cobol-numeric.mjs';
import { readFile } from 'node:fs/promises';
import { buildTranslationPrompt, SYSTEM_INSTRUCTION, REPAIR_INSTRUCTION } from '../server/gemini.mjs';

const SIMPLE_INTEREST = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. SIMPLEINT.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  WS-PRINCIPAL       PIC 9(7)V99.
       01  WS-RATE            PIC 99V99.
       01  WS-YEARS           PIC 99.
       01  WS-INTEREST        PIC 9(7)V99.
       01  WS-TOTAL           PIC 9(7)V99.
       01  WS-INTEREST-OUT    PIC Z(6)9.99.
       01  WS-TOTAL-OUT       PIC Z(6)9.99.
       PROCEDURE DIVISION.
           ACCEPT WS-PRINCIPAL
           ACCEPT WS-RATE
           ACCEPT WS-YEARS
           COMPUTE WS-INTEREST ROUNDED = WS-PRINCIPAL / 3.`;

test('analyser separates PIC storage scale from ACCEPT console conversion', () => {
  const { fields, version } = analyzeCobolNumericFields(SIMPLE_INTEREST, '', '001000000\n0500\n02');
  const byName = Object.fromEntries(fields.map((field) => [field.name, field]));
  assert.equal(version, 2);
  assert.equal(byName['WS-PRINCIPAL'].decimal_scale, 2);
  assert.equal(byName['WS-PRINCIPAL'].storage_scale, 2);
  assert.equal(byName['WS-PRINCIPAL'].test_input_raw, '001000000');
  assert.equal(byName['WS-PRINCIPAL'].accept_input_numeric_literal, '001000000');
  assert.equal(byName['WS-PRINCIPAL'].test_input_scaled_storage_candidate, '10000.00');
  assert.equal(byName['WS-RATE'].accept_input_numeric_literal, '0500');
  assert.equal(byName['WS-RATE'].test_input_scaled_storage_candidate, '5.00');
  assert.equal(byName['WS-YEARS'].accept_input_numeric_literal, '02');
  assert.equal(byName['WS-PRINCIPAL'].input_divisor, null);
  assert.equal(byName['WS-PRINCIPAL'].input_scaling_supported, false);
  assert.equal(byName['WS-PRINCIPAL'].accepted_from_stdin, true);
  assert.equal(byName['WS-INTEREST'].computed_rounded, true);
  assert.equal(byName['WS-TOTAL'].accepted_from_stdin, false);
  assert.equal(byName['WS-INTEREST-OUT'].edited, true);
  assert.equal(byName['WS-INTEREST-OUT'].display_width, 10);
});

test('analyser includes copybook declarations and fixed-format sequence columns', () => {
  const copybook = `000100 05 CPY-AMOUNT PIC 9(5)V99.\n000200 05 CPY-TOTAL PIC Z(6)9.99.`;
  const { fields } = analyzeCobolNumericFields('       DATA DIVISION.', copybook);
  assert.deepEqual(fields.map((field) => field.name), ['CPY-AMOUNT', 'CPY-TOTAL']);
  assert.equal(fields[0].decimal_scale, 2);
  assert.equal(fields[1].display_width, 10);
});

test('initial and repair prompts do not force ACCEPT scaling', async () => {
  const prompt = buildTranslationPrompt({ cobol: SIMPLE_INTEREST, copybook: '', module: 'SIMPLEINT' });
  assert.match(prompt, /MACHINE-ANALYSED COBOL PIC \/ NUMERIC SEMANTICS/);
  assert.match(prompt, /WS-PRINCIPAL/);
  assert.match(prompt, /"decimal_scale": 2/);
  assert.match(prompt, /does not, by itself, prove how ACCEPT converts console text/);
  assert.doesNotMatch(prompt, /scale by 10 \*\* \(-decimal_scale\)/);
  assert.match(prompt, /Z zero suppression/);
  assert.doesNotMatch(SYSTEM_INSTRUCTION, /scale by 10 \*\* \(-decimal_scale\)/);
  assert.match(SYSTEM_INSTRUCTION, /PIC V defines the stored fractional positions/);
  assert.doesNotMatch(REPAIR_INSTRUCTION, /ACCEPT-target scaling metadata/);
  const projectBackend = await readFile(new URL('../server/gemini.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(projectBackend, /DISPLAY fields with V scale raw input digits/);
  assert.match(projectBackend, /does not prove that console text accepted by ACCEPT must be divided/);
});

test('plain integer PIC fields retain zero scale', () => {
  const { fields } = analyzeCobolNumericFields('       01 WS-YEARS PIC 99.');
  assert.equal(fields[0].decimal_scale, 0);
  assert.equal(fields[0].storage_scale, 0);
  assert.equal(fields[0].input_divisor, null);
});
