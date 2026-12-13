import type { AppId } from '../state/store';

export type AppMeta = {
  id: AppId;
  name: string;
  short: string;
  icon: string;
  dock: boolean;
  title: string;
  eyebrow: string;
  blurb: string;
};

export const APPS: AppMeta[] = [
  {
    id: 'overview',
    name: 'Overview',
    short: 'Home',
    icon: 'home',
    dock: false,
    title: 'ParityGate — understand legacy code. Verify every change.',
    eyebrow: 'Product',
    blurb: 'The premise, the gates and the demonstration.',
  },
  {
    id: 'workspace',
    name: 'Workspace',
    short: 'Workspace',
    icon: 'workspace',
    dock: true,
    title: 'Modernization workspace',
    eyebrow: 'Run / 2481',
    blurb: 'Upload, configure and drive the pipeline.',
  },
  {
    id: 'source',
    name: 'COBOL Source',
    short: 'COBOL',
    icon: 'code',
    dock: true,
    title: 'COBOL source viewer',
    eyebrow: 'Original / immutable',
    blurb: 'Source lines, copybook offsets, business rules.',
  },
  {
    id: 'python',
    name: 'Generated Python',
    short: 'Python',
    icon: 'python',
    dock: true,
    title: 'Generated Python candidate',
    eyebrow: 'Candidate / untrusted',
    blurb: 'Typed Python with line-level provenance.',
  },
  {
    id: 'tests',
    name: 'Test Suite',
    short: 'Tests',
    icon: 'tests',
    dock: false,
    title: 'Generated test cases',
    eyebrow: 'Evidence / inputs',
    blurb: 'Normal, boundary and edge datasets.',
  },
  {
    id: 'execute',
    name: 'Dual Execution',
    short: 'Execute',
    icon: 'terminal',
    dock: true,
    title: 'Dual execution monitor',
    eyebrow: 'Runners / isolated',
    blurb: 'GnuCOBOL and CPython on identical input.',
  },
  {
    id: 'parity',
    name: 'Parity Gate',
    short: 'Parity',
    icon: 'gate',
    dock: true,
    title: 'Parity verification and byte diff',
    eyebrow: 'Evidence / byte-level',
    blurb: 'Checksums, records and field-level mismatches.',
  },
  {
    id: 'repair',
    name: 'Repair Loop',
    short: 'Repair',
    icon: 'repair',
    dock: true,
    title: 'Bounded Gemini repair loop',
    eyebrow: 'Attempts / max 3',
    blurb: 'Evidence in, revision out, full suite re-run.',
  },
  {
    id: 'review',
    name: 'Human Review',
    short: 'Review',
    icon: 'review',
    dock: true,
    title: 'Human review and approval',
    eyebrow: 'Decision / recorded',
    blurb: 'Inspect, accept, edit or reject. Nothing auto-ships.',
  },
  {
    id: 'logs',
    name: 'Evidence Vault',
    short: 'Audit',
    icon: 'logs',
    dock: false,
    title: 'Execution logs and audit trail',
    eyebrow: 'Immutable / exportable',
    blurb: 'Prompts, runs, checksums, cost and approvals.',
  },
  {
    id: 'benchmarks',
    name: 'Benchmarks',
    short: 'Benchmarks',
    icon: 'chart',
    dock: false,
    title: 'Evaluation and benchmarking',
    eyebrow: 'Baseline / measured',
    blurb: 'Parity, pass rate, cost and time versus baseline.',
  },
  {
    id: 'history',
    name: 'Run History',
    short: 'History',
    icon: 'history',
    dock: false,
    title: 'Module history',
    eyebrow: 'Archive / 6 runs',
    blurb: 'Previous modernization runs and their verdicts.',
  },
  {
    id: 'settings',
    name: 'Settings',
    short: 'Settings',
    icon: 'settings',
    dock: true,
    title: 'Settings, appearance and Gemini configuration',
    eyebrow: 'Model / theme / keys',
    blurb: 'Theme, wallpaper, model, limits and credentials.',
  },
  {
    id: 'account',
    name: 'Account',
    short: 'Account',
    icon: 'review',
    dock: false,
    title: 'Account, sessions and privacy',
    eyebrow: 'Identity / private',
    blurb: 'Profile, password, storage, sessions and data deletion.',
  },
  {
    id: 'about',
    name: 'Problem Statement',
    short: 'Problem',
    icon: 'about',
    dock: false,
    title: 'Problem Statement · ParityGate',
    eyebrow: 'Problem / CODERED’26',
    blurb: 'Why legacy modernization needs behaviour-preserving verification.',
  },
  {
    id: 'comingup',
    name: 'Coming Up',
    short: 'Roadmap',
    icon: 'roadmap',
    dock: false,
    title: 'Roadmap — from MVP to enterprise scale',
    eyebrow: 'Roadmap / 3 phases',
    blurb: 'Live MVP, near-term emulation, enterprise scale.',
  },
  {
    id: 'copybook',
    name: 'Copybook Inspector',
    short: 'Copybook',
    icon: 'layers',
    dock: false,
    title: 'Copybook inspector — byte layout',
    eyebrow: 'Layout / byte exact',
    blurb: 'PIC clauses, offsets and packed-decimal fields.',
  },
];

export const appById = (id: AppId | null): AppMeta =>
  APPS.find((a) => a.id === id) ?? APPS[0];

/** Chronological 6-stage pipeline plus start, settings and run controls. */
export const dockApps = APPS.filter((a) => a.dock);

export type DesktopEntry = {
  id: string;
  label: string;
  icon: string;
  app: AppId;
  kind: 'folder' | 'app';
};

/** Desktop destinations — files and places, deliberately not the dock pipeline. */
export const DESKTOP_ENTRIES: DesktopEntry[] = [
  { id: 'modules', label: 'Upload Modules', icon: 'folder', app: 'workspace', kind: 'folder' },
  { id: 'workspace', label: 'Workspace', icon: 'workspace', app: 'workspace', kind: 'app' },
  { id: 'vault', label: 'Evidence Vault', icon: 'logs', app: 'logs', kind: 'folder' },
  { id: 'about', label: 'Problem Statement', icon: 'about', app: 'about', kind: 'app' },
  { id: 'comingup', label: 'Coming Up', icon: 'roadmap', app: 'comingup', kind: 'app' },
  { id: 'quarantine', label: 'Review', icon: 'quarantine', app: 'review', kind: 'folder' },
];
