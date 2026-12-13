import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiFetch } from '../services/http';
import {
  createProject as apiCreateProject,
  deleteProject as apiDeleteProject,
  getEvidence as apiGetEvidence,
  listProjectFiles as apiListProjectFiles,
  listProjects as apiListProjects,
  setActiveProject as setClientActiveProject,
  type Project,
} from '../services/paritygate';
import {
  COBOL_EXECUTION,
  COSTINGS,
  DEFECT,
  INITIAL_TESTS,
  MODULE,
  PYTHON_EXECUTION_V2,
  PYTHON_V1,
  PYTHON_V2,
  REPAIR_ATTEMPTS,
  type StepKey,
  type StepState,
  type TestCase,
  type Verdict,
  type AuditEvent,
} from '../data/demo';

export type AppId =
  | 'overview'
  | 'workspace'
  | 'source'
  | 'python'
  | 'tests'
  | 'execute'
  | 'parity'
  | 'repair'
  | 'review'
  | 'logs'
  | 'benchmarks'
  | 'history'
  | 'settings'
  | 'account'
  | 'about'
  | 'comingup'
  | 'copybook';

export type Decision = 'pending' | 'accepted' | 'rejected';

export type LogEntry = { at: string; text: string; tone?: 'ok' | 'warn' | 'err' | 'dim' };

export type Notice = {
  id: string;
  title: string;
  body: string;
  meta: string;
  app: AppId;
  read: boolean;
};

export type UploadedFile = {
  name: string;
  savedFilename?: string;
  kind: 'COBOL' | 'PYTHON' | 'COPYBOOK' | 'DATA' | 'SOURCE';
  size: string;
  format: string;
  status: 'validated' | 'parsed' | 'edited';
};

export type WindowState = {
  id: AppId;
  minimized: boolean;
  maximized: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
};

export type Theme = 'dark' | 'light';
export type WallpaperId = 'dusk' | 'cobalt' | 'obsidian' | 'daylight' | 'nordic' | 'custom';

export const WALLPAPERS: Array<{ id: WallpaperId; label: string; note: string; css: string }> = [
  {
    id: 'dusk',
    label: 'Dusk Valley',
    note: 'Preset 1 · photographic',
    css: "url('/images/wallpaper.jpg')",
  },
  {
    id: 'cobalt',
    label: 'Niveus Cobalt',
    note: 'Deep navy · cobalt signal',
    css: 'radial-gradient(120% 95% at 18% 8%, #1d3f96 0%, #0b1430 52%, #05070f 100%)',
  },
  {
    id: 'obsidian',
    label: 'Obsidian Mainframe',
    note: 'Graphite terminal · low glare',
    css: 'radial-gradient(90% 80% at 72% 18%, #2c2c31 0%, #131316 46%, #060607 100%)',
  },
  {
    id: 'daylight',
    label: 'Daylight Slate',
    note: 'Bright studio · cool slate',
    css: 'linear-gradient(155deg, #e8eef7 0%, #f8fafd 44%, #c9d5e4 100%)',
  },
  {
    id: 'nordic',
    label: 'Nordic Mist',
    note: 'Glacier haze · muted teal',
    css: 'radial-gradient(110% 85% at 62% 0%, #d7e8ec 0%, #8ba7b1 42%, #2c3f48 100%)',
  },
];

type Settings = {
  model: string;
  temperature: number;
  maxRepairs: number;
  autoRepair: boolean;
  reviewer: string;
  reviewerRole: string;
  strictBytes: boolean;
};

type GeminiState = {
  checked: boolean;
  configured: boolean;
  mode: 'live' | 'demonstration';
  model: string;
  note?: string;
  error?: string;
  busy: boolean;
  usage: { calls: number; totalTokens: number };
};

type Appearance = {
  theme: Theme;
  wallpaper: WallpaperId;
  custom: string | null;
  dim: number;
};

type State = {
  windows: WindowState[];
  app: AppId | null;
  zTop: number;
  projects: Project[];
  activeProjectId: string | null;
  theme: Theme;
  wallpaper: WallpaperId;
  customWallpaper: string | null;
  wallpaperDim: number;
  contextMenu: { x: number; y: number } | null;
  steps: Record<StepKey, StepState>;
  activity: string;
  progress: number;
  running: boolean;
  verdict: Verdict;
  parityAchieved: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  pythonVersion: 1 | 2;
  attempts: number;
  logs: LogEntry[];
  tests: TestCase[];
  decisions: Record<string, Decision>;
  rejectionNote: string;
  source: string;
  livePython: string | null;
  candidateEdited: boolean;
  uploads: UploadedFile[];
  settings: Settings;
  gemini: GeminiState;
  notifications: Notice[];
  ncOpen: boolean;
  launchpadOpen: boolean;
  toast: { text: string; tone: 'ok' | 'warn' | 'err' } | null;
  audit: AuditEvent[];
  selectedRecord: string;
  sourceLine: number | null;
  pyView: 'source' | 'diff';
};

const ALL_STEPS: StepKey[] = [
  'upload',
  'analyse',
  'translate',
  'tests',
  'execute',
  'compare',
  'repair',
  'review',
  'approve',
  'evaluate',
];

const emptySteps = (): Record<StepKey, StepState> =>
  ALL_STEPS.reduce(
    (acc, step) => ({ ...acc, [step]: 'pending' }),
    {} as Record<StepKey, StepState>,
  );

const clock = () =>
  new Date().toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

const DEFAULT_SETTINGS: Settings = {
  model: 'gemini-3.5-flash-lite',
  temperature: 0.2,
  maxRepairs: 3,
  autoRepair: true,
  reviewer: '',
  reviewerRole: 'Senior engineer',
  strictBytes: true,
};

const loadSettings = (): Settings => {
  try {
    const raw = localStorage.getItem('paritygate.settings');
    if (!raw) return DEFAULT_SETTINGS;
    const saved = JSON.parse(raw) as Partial<Settings>;
    // Migrate saved settings from the retired Gemini 2.5 model.
    if (saved.model === 'gemini-2.5-flash' || saved.model === 'gemini-2.5-pro' || saved.model === 'gemini-2.0-flash') {
      saved.model = 'gemini-3.5-flash-lite';
    }
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return DEFAULT_SETTINGS;
  }
};

const DEFAULT_APPEARANCE: Appearance = {
  theme: 'dark',
  wallpaper: 'dusk',
  custom: null,
  dim: 18,
};

const loadAppearance = (): Appearance => {
  try {
    const raw = localStorage.getItem('paritygate.appearance');
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<Appearance>;
    return { ...DEFAULT_APPEARANCE, ...parsed };
  } catch {
    return DEFAULT_APPEARANCE;
  }
};

const INITIAL_NOTICES: Notice[] = [];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Default geometry for a newly spawned window, kept inside the desktop safe zone. */
const spawnGeometry = (index: number) => {
  if (typeof window === 'undefined') return { x: 60, y: 60, w: 1100, h: 720 };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw < 760) return { x: 8, y: 44, w: vw - 16, h: vh - 140 };
  // Keep the desktop's left-side shortcuts visible; place app windows on the right.
  const w = Math.min(1180, vw - 280);
  const h = Math.max(420, Math.min(vh - 148, 820));
  const x = Math.max(190, vw - w - 36) + (index % 3) * 14;
  const y = 48 + (index % 3) * 14;
  return { x: Math.min(x, vw - w - 12), y, w, h };
};

const initialAppearance = loadAppearance();
const initialGeometry = spawnGeometry(0);

const INITIAL_STATE: State = {
  windows: [
    {
      id: 'workspace',
      minimized: false,
      maximized: false,
      z: 1,
      ...initialGeometry,
    },
  ],
  app: 'workspace',
  zTop: 1,
  projects: [],
  activeProjectId: null,
  theme: initialAppearance.theme,
  wallpaper: initialAppearance.wallpaper,
  customWallpaper: initialAppearance.custom,
  wallpaperDim: initialAppearance.dim,
  contextMenu: null,
  steps: emptySteps(),
  activity: 'Awaiting pipeline start',
  progress: 0,
  running: false,
  verdict: 'pending',
  parityAchieved: false,
  approvedBy: null,
  approvedAt: null,
  pythonVersion: 1,
  attempts: 0,
  logs: [],
  tests: INITIAL_TESTS,
  decisions: { 'C-01': 'pending', 'C-02': 'pending', 'C-03': 'pending', 'C-04': 'pending' },
  rejectionNote: '',
  source: '',
  livePython: null,
  candidateEdited: false,
  uploads: [],
  settings: loadSettings(),
  gemini: {
    checked: false,
    configured: false,
    mode: 'demonstration',
    model: 'gemini-3.5-flash-lite',
    note: 'Checking server configuration…',
    busy: false,
    usage: { calls: 0, totalTokens: 0 },
  },
  notifications: INITIAL_NOTICES,
  ncOpen: false,
  launchpadOpen: false,
  toast: null,
  audit: [],
  selectedRecord: '000003',
  sourceLine: null,
  pyView: 'source',
};

type Stage = {
  step: StepKey;
  label: string;
  ms: number;
  logs: Array<{ text: string; tone?: LogEntry['tone'] }>;
  flag?: boolean;
};

const STAGES: Stage[] = [
  {
    step: 'upload',
    label: 'Registering artefacts',
    ms: 520,
    logs: [
      { text: 'upload accepted: PAYROLL-CALC.cbl · 3.1 KB · sha256 6b91a4…' },
      { text: 'upload accepted: PAYROLL.cpy · 412 B · record width 41 bytes' },
      { text: 'dataset accepted: EMPLOYEE.DAT · 8 records · 344 bytes', tone: 'ok' },
    ],
  },
  {
    step: 'analyse',
    label: 'Extracting copybook and business rules',
    ms: 700,
    logs: [
      { text: 'copybook parse: 6 fields · EMP-HOURS and EMP-RATE are implied-decimal PIC 9(03)V99' },
      { text: 'file control: EMPLOYEE-FILE line-sequential · PAYROLL-REPORT 80-byte fixed' },
      { text: 'paragraph graph: 0000-MAIN → 2000-CALCULATE → 3000-WRITE-RECORD', tone: 'ok' },
    ],
  },
  {
    step: 'translate',
    label: 'Translating with Gemini',
    ms: 1400,
    logs: [
      { text: 'model gemini-3.5-flash-lite · temperature 0.20 · target Python 3.11 typed' },
      { text: 'candidate v1 received · 4,112 bytes · 96 COBOL lines traced to 74 Python statements' },
      { text: 'candidate marked UNTRUSTED — compilation is not verification', tone: 'warn' },
    ],
  },
  {
    step: 'tests',
    label: 'Generating test cases',
    ms: 850,
    logs: [
      { text: 'test generation: 8 cases · 3 boundary · 2 edge · 3 normal' },
      { text: 'boundary case T-03 derived from PIC 9(03)V99 half-cent behaviour', tone: 'ok' },
      { text: 'custom dataset EMPLOYEE.DAT merged with generated cases', tone: 'dim' },
    ],
  },
  {
    step: 'execute',
    label: 'Executing both implementations',
    ms: 1300,
    logs: [
      { text: 'cobc -x -std=default -Wall PAYROLL-CALC.cbl · 0 errors · 2 warnings' },
      { text: 'runner/cobol: exit 0 · 8 records · 640 bytes · 0.018 s', tone: 'ok' },
      { text: 'runner/python: exit 0 · 8 records · 640 bytes · 0.061 s', tone: 'ok' },
    ],
  },
  {
    step: 'compare',
    label: 'Comparing raw output bytes',
    ms: 900,
    flag: true,
    logs: [
      { text: 'ATTEMPT 1 / 3 · parity gate evaluation', tone: 'dim' },
      { text: 'sha256 cobol  9f2c41d8b7a0e3561cc09e7f4d2a88b5e4173ac6d0f99b2e' },
      { text: 'sha256 python b41d0c77a2e91f5840bb3de6c5129fa0d7e4c8821a6f035d' },
      { text: 'MISMATCH record 000003 · WS-TAX expected 2.68 actual 2.67', tone: 'err' },
      { text: 'field evidence: offset 37 · length 10 · copybook WS-TAX (computed)', tone: 'dim' },
    ],
  },
  {
    step: 'repair',
    label: 'Repairing with Gemini (attempt 2 of 3)',
    ms: 1800,
    logs: [
      { text: 'mismatch evidence submitted to gemini-3.5-flash-lite · attempt 2 of 3', tone: 'warn' },
      { text: 'hypothesis: binary-float rounding of the half-cent levy; COBOL ROUNDED is half-up' },
      { text: 'candidate v2 generated · Decimal + ROUND_HALF_UP · 4,286 bytes', tone: 'ok' },
      { text: 're-running full suite: 8 records · 640 bytes', tone: 'dim' },
      { text: 'PARITY ACHIEVED · 8/8 records · 0 byte diff', tone: 'ok' },
    ],
  },
];

export type PgApi = {
  state: State;
  openApp: (app: AppId) => void;
  clickDock: (app: AppId) => void;
  closeWindow: (id?: AppId) => void;
  closeAll: () => void;
  minimizeWindow: (id: AppId) => void;
  toggleMaximize: (id: AppId) => void;
  focusWindow: (id: AppId) => void;
  moveWindow: (id: AppId, x: number, y: number) => void;
  resizeWindow: (id: AppId, w: number, h: number) => void;
  tileWindows: () => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setWallpaper: (id: WallpaperId) => void;
  setCustomWallpaper: (dataUrl: string) => void;
  setWallpaperDim: (value: number) => void;
  openContextMenu: (x: number, y: number) => void;
  closeContextMenu: () => void;
  runDemo: () => void;
  resetRun: () => void;
  setVersion: (v: 1 | 2) => void;
  setDecision: (id: string, decision: Decision) => void;
  acceptAll: () => void;
  approve: () => void;
  reject: (note: string) => void;
  addTest: (test: Omit<TestCase, 'id' | 'origin'>) => void;
  updateTest: (id: string, patch: Partial<TestCase>) => void;
  removeTest: (id: string) => void;
  generateBoundaryCases: () => void;
  setSource: (source: string) => void;
  saveCandidate: (code: string) => void;
  restoreCandidate: (code: string) => void;
  addUpload: (name: string, size: number, savedFilename?: string, notify?: boolean) => void;
  removeUpload: (savedFilename?: string) => void;
  clearUploads: () => void;
  refreshProjects: () => Promise<void>;
  switchProject: (projectId: string) => Promise<void>;
  createNewProject: (name: string, description?: string, orgId?: string) => Promise<void>;
  removeProject: (projectId: string) => Promise<void>;
  recordLiveVerification: (result: { parity: boolean; status: string; sourceFile?: string; generatedFile?: string; evidenceId?: string }) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  toggleNotifications: () => void;
  markAllRead: () => void;
  openNotice: (notice: Notice) => void;
  toggleLaunchpad: () => void;
  checkGemini: () => Promise<void>;
  translateWithGemini: () => Promise<void>;
  requestGeminiRepair: () => Promise<void>;
  exportCertificate: (role: string) => void;
  setSelectedRecord: (id: string) => void;
  setSourceLine: (line: number | null) => void;
  setPyView: (view: 'source' | 'diff') => void;
  setRejectionNote: (note: string) => void;
  toast: (text: string, tone?: 'ok' | 'warn' | 'err') => void;
  dismissToast: () => void;
};

const PgContext = createContext<PgApi | null>(null);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const download = (filename: string, body: string, type = 'application/json') => {
  const blob = new Blob([body], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

const BOUNDARY_CASES: Array<Omit<TestCase, 'id' | 'origin'>> = [
  {
    name: 'Rounding tie .xx5 · half-up',
    kind: 'boundary',
    hours: '10.70',
    rate: '5.00',
    dept: 'FIN1',
    status: 'A',
    expected: '53.50 / 2.68 / 50.82',
    expectation: 'ROUND_HALF_UP must beat binary float round()',
  },
  {
    name: 'Negative hours (signed input)',
    kind: 'edge',
    hours: '-8.00',
    rate: '42.50',
    dept: 'OPS3',
    status: 'A',
    expected: 'REJECTED · PIC 9 unsigned',
    expectation: 'Signed value violates PIC 9(03)V99 — must trap',
  },
  {
    name: 'Zero balance · zero rate',
    kind: 'edge',
    hours: '0.00',
    rate: '0.00',
    dept: 'FIN1',
    status: 'A',
    expected: '0.00 / 0.00 / 0.00',
    expectation: 'No negative zero, no divide-by-zero',
  },
  {
    name: 'Maximum field overflow',
    kind: 'boundary',
    hours: '999.99',
    rate: '999.99',
    dept: 'INS2',
    status: 'A',
    expected: 'OVERFLOW · WS-GROSS PIC 9(7)V99',
    expectation: 'Overflow must trap, never silently truncate',
  },
];

export function PgProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(INITIAL_STATE);
  const runId = useRef(0);
  const toastTimer = useRef<number | null>(null);

  const patch = useCallback((partial: Partial<State>) => {
    setState((prev) => ({ ...prev, ...partial }));
  }, []);

  const appendLogs = useCallback((entries: Omit<LogEntry, 'at'>[]) => {
    setState((prev) => ({
      ...prev,
      logs: [
        ...prev.logs,
        ...entries.map((entry) => ({ ...entry, at: clock() })),
      ].slice(-140),
    }));
  }, []);

  const toast = useCallback((text: string, tone: 'ok' | 'warn' | 'err' = 'ok') => {
    setState((prev) => ({ ...prev, toast: { text, tone } }));
  }, []);

  // Every toast — including ones written directly by run actions — expires.
  useEffect(() => {
    if (!state.toast) return;
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setState((prev) => ({ ...prev, toast: null }));
    }, 5600);
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, [state.toast]);

  const dismissToast = useCallback(() => patch({ toast: null }), [patch]);

  /* ---------------------------- window manager ---------------------------- */

  const focusWindow = useCallback((id: AppId) => {
    setState((prev) => {
      if (!prev.windows.some((w) => w.id === id)) return prev;
      const z = prev.zTop + 1;
      return {
        ...prev,
        app: id,
        zTop: z,
        contextMenu: null,
        windows: prev.windows.map((w) =>
          w.id === id ? { ...w, z, minimized: false } : w,
        ),
      };
    });
  }, []);

  const openApp = useCallback((app: AppId) => {
    setState((prev) => {
      const existing = prev.windows.find((w) => w.id === app);
      const z = prev.zTop + 1;
      if (existing) {
        return {
          ...prev,
          app,
          zTop: z,
          launchpadOpen: false,
          ncOpen: false,
          contextMenu: null,
          windows: prev.windows.map((w) =>
            w.id === app ? { ...w, minimized: false, z } : w,
          ),
        };
      }
      const geometry = spawnGeometry(prev.windows.length);
      return {
        ...prev,
        app,
        zTop: z,
        launchpadOpen: false,
        ncOpen: false,
        contextMenu: null,
        windows: [
          ...prev.windows,
          { id: app, minimized: false, maximized: false, z, ...geometry },
        ],
      };
    });
  }, []);

  const clickDock = useCallback((app: AppId) => {
    setState((prev) => {
      const existing = prev.windows.find((w) => w.id === app);
      if (!existing) return prev;
      const isFocused = prev.app === app && !existing.minimized;
      if (isFocused) {
        return {
          ...prev,
          windows: prev.windows.map((w) => (w.id === app ? { ...w, minimized: true } : w)),
        };
      }
      const z = prev.zTop + 1;
      return {
        ...prev,
        app,
        zTop: z,
        windows: prev.windows.map((w) =>
          w.id === app ? { ...w, minimized: false, z } : w,
        ),
      };
    });
    setState((prev) => {
      if (prev.windows.some((w) => w.id === app)) return prev;
      const z = prev.zTop + 1;
      return {
        ...prev,
        app,
        zTop: z,
        windows: [
          ...prev.windows,
          { id: app, minimized: false, maximized: false, z, ...spawnGeometry(prev.windows.length) },
        ],
      };
    });
  }, []);

  const closeWindow = useCallback((id?: AppId) => {
    setState((prev) => {
      const target = id ?? prev.app;
      if (!target) return prev;
      const windows = prev.windows.filter((w) => w.id !== target);
      const nextApp =
        prev.app === target
          ? [...windows].sort((a, b) => b.z - a.z)[0]?.id ?? null
          : prev.app;
      return { ...prev, windows, app: nextApp };
    });
  }, []);

  const closeAll = useCallback(() => {
    setState((prev) => ({
      ...prev,
      windows: [],
      app: null,
      contextMenu: null,
      launchpadOpen: false,
      ncOpen: false,
    }));
  }, []);

  const minimizeWindow = useCallback((id: AppId) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) => (w.id === id ? { ...w, minimized: true } : w)),
    }));
  }, []);

  const toggleMaximize = useCallback((id: AppId) => {
    setState((prev) => {
      const z = prev.zTop + 1;
      return {
        ...prev,
        app: id,
        zTop: z,
        windows: prev.windows.map((w) =>
          w.id === id ? { ...w, maximized: !w.maximized, minimized: false, z } : w,
        ),
      };
    });
  }, []);

  const moveWindow = useCallback((id: AppId, x: number, y: number) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === id
          ? {
              ...w,
              x: clamp(x, -w.w + 180, Math.max(8, window.innerWidth - w.w - 8)),
              y: clamp(y, 36, Math.max(48, window.innerHeight - 120)),
            }
          : w,
      ),
    }));
  }, []);

  const resizeWindow = useCallback((id: AppId, nextW: number, nextH: number) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === id
          ? {
              ...w,
              w: clamp(nextW, 420, Math.max(420, window.innerWidth - Math.max(8, w.x) - 8)),
              h: clamp(nextH, 320, Math.max(320, window.innerHeight - Math.max(36, w.y) - 84)),
            }
          : w,
      ),
    }));
  }, []);

  /** Tile COBOL Source on the left, Generated Python / Parity Gate on the right. */
  const tileWindows = useCallback(() => {
    setState((prev) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const top = 46;
      const bottom = 104;
      const gap = 10;
      const side = 10;
      const width = Math.max(300, Math.floor((vw - side * 2 - gap) / 2));
      const height = Math.max(300, vh - top - bottom);
      let z = prev.zTop;
      const next = [...prev.windows];
      const place = (id: AppId, x: number) => {
        const index = next.findIndex((w) => w.id === id);
        z += 1;
        const rect = { id, x, y: top, w: width, h: height, z, minimized: false, maximized: false };
        if (index >= 0) next[index] = { ...next[index], ...rect };
        else next.push(rect);
      };
      place('source', side);
      place('python', side + width + gap);
      return { ...prev, windows: next, zTop: z, app: 'python', contextMenu: null };
    });
  }, []);

  /* ------------------------------ appearance ------------------------------ */

  const setTheme = useCallback((theme: Theme) => patch({ theme }), [patch]);
  const toggleTheme = useCallback(() => {
    setState((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }));
  }, []);
  const setWallpaper = useCallback((wallpaper: WallpaperId) => patch({ wallpaper }), [patch]);
  const setCustomWallpaper = useCallback(
    (dataUrl: string) => patch({ customWallpaper: dataUrl, wallpaper: 'custom' }),
    [patch],
  );
  const setWallpaperDim = useCallback((dim: number) => patch({ wallpaperDim: clamp(dim, 0, 60) }), [patch]);
  const openContextMenu = useCallback((x: number, y: number) => patch({ contextMenu: { x, y } }), [patch]);
  const closeContextMenu = useCallback(() => patch({ contextMenu: null }), [patch]);

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  // Keep every window inside the viewport when the desktop is resized.
  useEffect(() => {
    const onResize = () => {
      setState((prev) => ({
        ...prev,
        windows: prev.windows.map((win) => {
          const w = Math.min(win.w, window.innerWidth - 16);
          const h = Math.min(win.h, window.innerHeight - 148);
          return {
            ...win,
            w,
            h,
            x: clamp(win.x, -w + 180, Math.max(8, window.innerWidth - w - 8)),
            y: clamp(win.y, 36, Math.max(48, window.innerHeight - 120)),
          };
        }),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        'paritygate.appearance',
        JSON.stringify({
          theme: state.theme,
          wallpaper: state.wallpaper,
          custom: state.customWallpaper,
          dim: state.wallpaperDim,
        }),
      );
    } catch {
      /* storage disabled */
    }
  }, [state.theme, state.wallpaper, state.customWallpaper, state.wallpaperDim]);

  useEffect(() => {
    try {
      localStorage.setItem('paritygate.settings', JSON.stringify(state.settings));
    } catch {
      /* storage disabled */
    }
  }, [state.settings]);

  const checkGemini = useCallback(async () => {
    try {
      const response = await apiFetch('/api/gemini/status');
      if (!response.ok) throw new Error(`status ${response.status}`);
      const data = await response.json();
      setState((prev) => ({
        ...prev,
        gemini: {
          checked: true,
          configured: Boolean(data.configured),
          mode: data.configured ? 'live' : 'demonstration',
          model: data.model || prev.settings.model,
          note: data.note,
          error: undefined,
          busy: false,
          usage: {
            calls: Number(data.usage?.calls || 0),
            totalTokens: Number(data.usage?.totalTokens || 0),
          },
        },
      }));
    } catch {
      setState((prev) => ({
        ...prev,
        gemini: {
          ...prev.gemini,
          checked: true,
          configured: false,
          mode: 'demonstration',
          note: 'API proxy unavailable.',
          error: 'proxy-unreachable',
          busy: false,
        },
      }));
    }
  }, []);

  const syncProjectState = useCallback(async (projectId: string) => {
    setClientActiveProject(projectId);
    try {
      const [{ files }, evidenceRes] = await Promise.all([
        apiListProjectFiles(projectId),
        apiGetEvidence(projectId).catch(() => ({ evidence: [] })),
      ]);
      const mappedUploads: UploadedFile[] = files.map((file) => {
        const formatted = file.size > 1024 * 1024 ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`;
        return {
          name: file.original_filename,
          savedFilename: file.saved_filename,
          kind: file.kind,
          size: formatted,
          format: file.kind === 'COPYBOOK' ? 'copybook' : file.kind === 'DATA' ? 'fixed-width data' : file.kind === 'PYTHON' ? 'Python candidate' : 'COBOL source',
          status: 'validated',
        };
      });
      const latestCobol = [...files].reverse().find((f) => f.kind === 'COBOL' && f.content);
      const latestPython = [...files].reverse().find((f) => f.kind === 'PYTHON' && f.content);
      const latestEv = evidenceRes.evidence?.[0];
      const latestVerdict: Verdict = !latestEv
        ? 'pending'
        : latestEv.verification?.parity
          ? latestEv.review?.decision === 'APPROVED'
            ? 'achieved'
            : 'review'
          : latestEv.verification?.status?.includes('FAILED') || latestEv.verification?.status?.includes('TIMEOUT')
            ? 'failed'
            : 'mismatch';
      const liveNotices: Notice[] = [];
      if (latestEv) {
        liveNotices.push({
          id: `ev-${latestEv.evidence_id}`,
          title: latestEv.verification?.parity
            ? latestEv.review?.decision === 'APPROVED'
              ? `${latestEv.source_file} approved`
              : `${latestEv.source_file} awaiting human review`
            : `Mismatch in ${latestEv.source_file}`,
          body: latestEv.verification?.message || 'Latest backend verification run.',
          meta: `${new Date(latestEv.timestamp).toLocaleTimeString('en-GB', { hour12: false })} · ${latestEv.verification?.status || 'RUN'}`,
          app: latestEv.verification?.parity ? 'review' : 'parity',
          read: Boolean(latestEv.review?.decision === 'APPROVED'),
        });
      }
      setState((prev) => ({
        ...prev,
        activeProjectId: projectId,
        uploads: mappedUploads,
        source: latestCobol?.content || '',
        livePython: latestPython?.content || null,
        verdict: latestVerdict,
        parityAchieved: Boolean(latestEv?.verification?.parity),
        approvedBy: latestEv?.review?.decision === 'APPROVED' ? latestEv.review.reviewer : null,
        approvedAt: latestEv?.review?.decision === 'APPROVED' ? latestEv.review.reviewed_at : null,
        notifications: liveNotices,
      }));
    } catch {
      setState((prev) => ({ ...prev, activeProjectId: projectId }));
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await apiListProjects();
      let projects = list;
      if (!projects.length) {
        const created = await apiCreateProject('My workspace', 'Private modernization workspace');
        projects = [created];
      }
      setState((prev) => {
        const chosen =
          prev.activeProjectId && projects.some((p) => p.id === prev.activeProjectId)
            ? prev.activeProjectId
            : projects[0].id;
        return { ...prev, projects, activeProjectId: chosen };
      });
      const targetId = projects[0]?.id;
      if (targetId) {
        const currentActive = state.activeProjectId && projects.some((p) => p.id === state.activeProjectId)
          ? state.activeProjectId
          : targetId;
        await syncProjectState(currentActive);
      }
    } catch {
      /* ignore transient boot error */
    }
  }, [state.activeProjectId, syncProjectState]);

  const switchProject = useCallback(async (projectId: string) => {
    await syncProjectState(projectId);
    toast('Switched active workspace project.', 'ok');
  }, [syncProjectState, toast]);

  const createNewProject = useCallback(async (name: string, description = '', orgId?: string) => {
    const created = await apiCreateProject(name, description, orgId);
    const list = await apiListProjects();
    setState((prev) => ({ ...prev, projects: list, activeProjectId: created.id }));
    await syncProjectState(created.id);
    toast(`Created project "${created.name}".`, 'ok');
  }, [syncProjectState, toast]);

  const removeProject = useCallback(async (projectId: string) => {
    await apiDeleteProject(projectId);
    const list = await apiListProjects();
    let nextList = list;
    if (!nextList.length) {
      const created = await apiCreateProject('My workspace', 'Private modernization workspace');
      nextList = [created];
    }
    setState((prev) => ({ ...prev, projects: nextList, activeProjectId: nextList[0].id }));
    await syncProjectState(nextList[0].id);
    toast('Project deleted.', 'ok');
  }, [syncProjectState, toast]);

  const clearUploads = useCallback(() => {
    setState((prev) => ({ ...prev, uploads: [], source: '', livePython: null }));
  }, []);

  const recordLiveVerification = useCallback(
    (result: { parity: boolean; status: string; sourceFile?: string; generatedFile?: string; evidenceId?: string }) => {
      setState((prev) => ({
        ...prev,
        verdict: result.parity ? 'review' : result.status.includes('FAILED') || result.status.includes('TIMEOUT') ? 'failed' : 'mismatch',
        parityAchieved: result.parity,
        approvedBy: null,
        approvedAt: null,
        logs: [
          ...prev.logs,
          {
            at: clock(),
            text: `live verification · ${result.sourceFile || 'COBOL'} → ${result.generatedFile || 'Python'} · ${result.status}`,
            tone: result.parity ? 'ok' : 'err',
          },
        ],
        notifications: [
          {
            id: `live-${Date.now()}`,
            title: result.parity ? 'Live parity verified — review ready' : `Live verification: ${result.status}`,
            body: `${result.sourceFile || 'COBOL'} vs ${result.generatedFile || 'Python'} (${result.evidenceId?.slice(0, 8) || 'run'})`,
            meta: `${clock()} · LIVE VERIFY`,
            app: result.parity ? 'review' : 'parity',
            read: false,
          },
          ...prev.notifications.slice(0, 14),
        ],
      }));
    },
    [],
  );

  useEffect(() => {
    void checkGemini();
    void refreshProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openNotice = useCallback((notice: Notice) => {
    setState((prev) => {
      const existing = prev.windows.find((w) => w.id === notice.app);
      const z = prev.zTop + 1;
      return {
        ...prev,
        app: notice.app,
        zTop: z,
        ncOpen: false,
        notifications: prev.notifications.map((n) => (n.id === notice.id ? { ...n, read: true } : n)),
        windows: existing
          ? prev.windows.map((w) => (w.id === notice.app ? { ...w, minimized: false, z } : w))
          : [
              ...prev.windows,
              {
                id: notice.app,
                minimized: false,
                maximized: false,
                z,
                ...spawnGeometry(prev.windows.length),
              },
            ],
      };
    });
  }, []);

  const toggleNotifications = useCallback(
    () => setState((prev) => ({ ...prev, ncOpen: !prev.ncOpen, launchpadOpen: false, contextMenu: null })),
    [],
  );

  const markAllRead = useCallback(
    () =>
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) => ({ ...n, read: true })),
      })),
    [],
  );

  const toggleLaunchpad = useCallback(
    () => setState((prev) => ({ ...prev, launchpadOpen: !prev.launchpadOpen, ncOpen: false, contextMenu: null })),
    [],
  );

  const runDemo = useCallback(async () => {
    if (state.running) return;
    const id = ++runId.current;
    setState((prev) => {
      const existing = prev.windows.find((w) => w.id === 'workspace');
      const z = prev.zTop + 1;
      return {
        ...prev,
        app: 'workspace',
        zTop: z,
        running: true,
        verdict: 'pending',
        parityAchieved: false,
        approvedBy: null,
        approvedAt: null,
        pythonVersion: 1,
        attempts: 0,
        candidateEdited: false,
        livePython: null,
        progress: 2,
        activity: 'Registering artefacts',
        steps: emptySteps(),
        decisions: { 'C-01': 'pending', 'C-02': 'pending', 'C-03': 'pending', 'C-04': 'pending' },
        windows: existing
          ? prev.windows.map((w) => (w.id === 'workspace' ? { ...w, minimized: false, z } : w))
          : [
              ...prev.windows,
              {
                id: 'workspace',
                minimized: false,
                maximized: false,
                z,
                ...spawnGeometry(prev.windows.length),
              },
            ],
        logs: [
          ...prev.logs,
          { at: clock(), text: '── pipeline start · RUN-2481 · demonstration dataset ──', tone: 'dim' as const },
        ],
      };
    });

    for (const [index, stage] of STAGES.entries()) {
      if (runId.current !== id) return;
      setState((prev) => ({
        ...prev,
        activity: stage.label,
        progress: Math.round((index / STAGES.length) * 88) + 4,
        steps: { ...prev.steps, [stage.step]: 'active' },
      }));
      appendLogs(stage.logs.map((l) => ({ text: l.text, tone: l.tone })));
      await wait(stage.ms);
      if (runId.current !== id) return;

      setState((prev) => ({
        ...prev,
        steps: { ...prev.steps, [stage.step]: stage.flag ? 'flagged' : 'done' },
        ...(stage.step === 'compare'
          ? { verdict: 'mismatch' as Verdict, selectedRecord: '000003' }
          : {}),
        ...(stage.step === 'repair'
          ? { pythonVersion: 2 as const, attempts: 1, parityAchieved: true }
          : {}),
        ...(stage.flag ? { activity: 'Mismatch isolated — repair required' } : {}),
      }));
    }

    if (runId.current !== id) return;
    await wait(350);
    if (runId.current !== id) return;

    setState((prev) => ({
      ...prev,
      running: false,
      progress: 90,
      activity: 'Awaiting human review',
      verdict: 'review',
      steps: { ...prev.steps, review: 'active' },
      notifications: [
        {
          id: `n-${Date.now()}`,
          title: 'Parity achieved — approval required',
          body: 'Attempt 2: candidate v2 is byte-identical across 8/8 records. A named reviewer is still required.',
          meta: 'JUST NOW · REVIEW',
          app: 'review',
          read: false,
        },
        ...prev.notifications,
      ],
    }));
  }, [appendLogs, state.running]);

  const resetRun = useCallback(() => {
    runId.current += 1;
    setState((prev) => ({
      ...prev,
      running: false,
      steps: emptySteps(),
      progress: 0,
      verdict: 'pending',
      parityAchieved: false,
      approvedBy: null,
      approvedAt: null,
      attempts: 0,
      pythonVersion: 1,
      candidateEdited: false,
      livePython: null,
      activity: 'Awaiting pipeline start',
      decisions: { 'C-01': 'pending', 'C-02': 'pending', 'C-03': 'pending', 'C-04': 'pending' },
      rejectionNote: '',
      logs: [
        ...prev.logs,
        { at: clock(), text: 'run reset · artefacts retained · previous audit entries preserved', tone: 'dim' },
      ],
    }));
  }, []);

  const setVersion = useCallback((v: 1 | 2) => patch({ pythonVersion: v }), [patch]);

  const setDecision = useCallback((id: string, decision: Decision) => {
    setState((prev) => ({ ...prev, decisions: { ...prev.decisions, [id]: decision } }));
  }, []);

  const acceptAll = useCallback(() => {
    setState((prev) => ({
      ...prev,
      decisions: { 'C-01': 'accepted', 'C-02': 'accepted', 'C-03': 'accepted', 'C-04': 'accepted' },
    }));
  }, []);

  const approve = useCallback(() => {
    setState((prev) => {
      if (!prev.parityAchieved) {
        return { ...prev, toast: { text: 'Approval blocked: no verified parity evidence for this run.', tone: 'err' } };
      }
      if (Object.values(prev.decisions).some((d) => d === 'rejected')) {
        return { ...prev, toast: { text: 'Approval blocked: a rejected change must be revised first.', tone: 'err' } };
      }
      if (Object.values(prev.decisions).some((d) => d === 'pending')) {
        return { ...prev, toast: { text: 'Review every change before approving the candidate.', tone: 'warn' } };
      }
      const reviewer = prev.settings.reviewer.trim() || 'reviewer@local';
      return {
        ...prev,
        approvedBy: reviewer,
        approvedAt: clock(),
        verdict: 'achieved',
        progress: 100,
        activity: 'Approved for deployment review',
        steps: { ...prev.steps, approve: 'done', evaluate: 'done' },
        rejectionNote: '',
        toast: { text: `Candidate v2 approved by ${reviewer}. Decision written to the audit trail.`, tone: 'ok' },
        audit: [
          ...prev.audit,
          { at: clock(), kind: 'APPROVE', actor: reviewer, detail: 'candidate v2 approved · parity 8/8 · checksum 9f2c…' },
        ],
        notifications: [
          {
            id: `n-${Date.now()}`,
            title: 'Modernization approved',
            body: `${reviewer} approved candidate v2 for deployment review. The decision is recorded with the evidence.`,
            meta: 'JUST NOW · AUDIT',
            app: 'logs',
            read: false,
          },
          ...prev.notifications,
        ],
        logs: [
          ...prev.logs,
          { at: clock(), text: `HUMAN APPROVAL recorded by ${reviewer} · candidate v2 · evidence 8/8 records`, tone: 'ok' },
        ],
      };
    });
  }, []);

  const reject = useCallback((note: string) => {
    setState((prev) => {
      if (!prev.parityAchieved) {
        return { ...prev, toast: { text: 'Nothing to reject yet — run verification first.', tone: 'warn' } };
      }
      const reviewer = prev.settings.reviewer.trim() || 'reviewer@local';
      return {
        ...prev,
        verdict: 'review',
        rejectionNote: note,
        steps: { ...prev.steps, approve: 'flagged' },
        toast: { text: 'Candidate rejected. The module is held for revision — not deployable.', tone: 'warn' },
        audit: [
          ...prev.audit,
          { at: clock(), kind: 'REJECT', actor: reviewer, detail: `candidate v2 rejected · ${note || 'no note supplied'}` },
        ],
        logs: [
          ...prev.logs,
          { at: clock(), text: `HUMAN REJECTION by ${reviewer} · ${note || 'no note supplied'}`, tone: 'warn' },
        ],
      };
    });
  }, []);

  const addTest = useCallback((test: Omit<TestCase, 'id' | 'origin'>) => {
    setState((prev) => {
      const max = prev.tests.reduce((acc, t) => {
        const n = Number(t.id.replace(/\D/g, ''));
        return Number.isFinite(n) ? Math.max(acc, n) : acc;
      }, 0);
      return {
        ...prev,
        tests: [...prev.tests, { ...test, id: `T-${String(max + 1).padStart(2, '0')}`, origin: 'manual' }],
        toast: { text: 'Test case added to the run suite. Re-run verification to include it.', tone: 'ok' },
      };
    });
  }, []);

  /** Boundary generator: rounding ties, signed input, zero balances, field overflow. */
  const generateBoundaryCases = useCallback(() => {
    setState((prev) => {
      let max = prev.tests.reduce((acc, t) => {
        const n = Number(t.id.replace(/\D/g, ''));
        return Number.isFinite(n) ? Math.max(acc, n) : acc;
      }, 0);
      const existing = new Set(prev.tests.map((t) => t.name));
      const fresh = BOUNDARY_CASES.filter((test) => !existing.has(test.name)).map((test) => {
        max += 1;
        return { ...test, id: `T-${String(max).padStart(2, '0')}`, origin: 'generated' as const };
      });
      if (!fresh.length) {
        return { ...prev, toast: { text: 'Boundary cases are already in the suite.', tone: 'warn' } };
      }
      return {
        ...prev,
        tests: [...prev.tests, ...fresh],
        toast: { text: `${fresh.length} boundary cases generated from PIC 9(03)V99 and ROUNDED semantics.`, tone: 'ok' },
        logs: [
          ...prev.logs,
          { at: clock(), text: `boundary generator · +${fresh.length} cases · rounding tie, signed input, zero, overflow`, tone: 'dim' },
        ],
      };
    });
  }, []);

  const updateTest = useCallback((id: string, patchTest: Partial<TestCase>) => {
    setState((prev) => ({
      ...prev,
      tests: prev.tests.map((test) => (test.id === id ? { ...test, ...patchTest } : test)),
    }));
  }, []);

  const removeTest = useCallback((id: string) => {
    setState((prev) => ({ ...prev, tests: prev.tests.filter((t) => t.id !== id) }));
  }, []);

  const setSource = useCallback((source: string) => patch({ source }), [patch]);

  const saveCandidate = useCallback((code: string) => {
    setState((prev) => ({
      ...prev,
      livePython: code,
      candidateEdited: true,
      parityAchieved: false,
      verdict: 'pending',
      approvedBy: null,
      approvedAt: null,
      steps: { ...prev.steps, compare: 'pending', repair: 'pending', review: 'pending', approve: 'pending' },
      toast: {
        text: 'Candidate edited locally. Prior verification is invalidated — re-run the suite before approval.',
        tone: 'warn',
      },
      logs: [
        ...prev.logs,
        { at: clock(), text: 'candidate edited by reviewer · verification evidence invalidated · suite must re-run', tone: 'warn' },
      ],
      audit: [
        ...prev.audit,
        { at: clock(), kind: 'EDIT', actor: prev.settings.reviewer.trim() || 'reviewer@local', detail: 'generated candidate edited · parity evidence invalidated' },
      ],
    }));
  }, []);

  const restoreCandidate = useCallback((code: string) => {
    setState((prev) => ({ ...prev, livePython: code, candidateEdited: false }));
  }, []);

  const addUpload = useCallback( (name: string,
  size: number,
  savedFilename?: string,
  notify = true
)  => {
    const formatted = size > 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;
    const extension = name.split('.').pop()?.toLowerCase();
    const kind: UploadedFile['kind'] = extension === 'py'
      ? 'PYTHON'
      : extension === 'cpy'
        ? 'COPYBOOK'
        : extension === 'dat' || extension === 'txt'
          ? 'DATA'
          : 'COBOL';
    setState((prev) => ({
      ...prev,
      uploads: [
        ...prev.uploads.filter((item) => !savedFilename || item.savedFilename !== savedFilename),
       {
  name,
  savedFilename,
  kind,
  size: formatted,
  format: kind === 'COPYBOOK'
    ? 'copybook'
    : kind === 'DATA'
      ? 'fixed-width data'
      : kind === 'PYTHON'
        ? 'Python candidate'
        : 'COBOL source',
  status: 'validated'
},
      ],
      toast: notify ? { text: `${name} uploaded successfully to the server.`, tone: 'warn' } : prev.toast,
      logs: notify ? [
        ...prev.logs,
        { at: clock(), text: `upload registered: ${name} · ${formatted} · server ingestion successful`, tone: 'dim' },
      ] : prev.logs,
    }));
  }, []);

  const removeUpload = useCallback((savedFilename?: string) => {
    if (!savedFilename) return;
    setState((prev) => ({
      ...prev,
      uploads: prev.uploads.filter((item) => item.savedFilename !== savedFilename),
    }));
  }, []);

  const updateSettings = useCallback((partial: Partial<Settings>) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...partial } }));
  }, []);

  const translateWithGemini = useCallback(async () => {
    setState((prev) => ({ ...prev, gemini: { ...prev.gemini, busy: true, error: undefined } }));
    try {
      const response = await apiFetch('/api/gemini/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cobol: state.source,
          copybook: MODULE.copybook,
          module: MODULE.name,
          target: MODULE.target,
          model: state.settings.model,
          temperature: state.settings.temperature,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        const message =
          data.code === 'GEMINI_NOT_CONFIGURED'
            ? 'Gemini is not configured on the server. The demonstration candidate remains labelled as sample data.'
            : data.message || `Gemini request failed (HTTP ${response.status}).`;
        setState((prev) => ({
          ...prev,
          gemini: { ...prev.gemini, busy: false, error: message },
          toast: { text: message, tone: 'err' },
          logs: [...prev.logs, { at: clock(), text: `gemini translate failed: ${data.code || response.status}`, tone: 'err' }],
        }));
        return;
      }
      setState((prev) => ({
        ...prev,
        livePython: data.text,
        gemini: { ...prev.gemini, busy: false, configured: true, mode: 'live', error: undefined },
        toast: {
          text: `Live Gemini output received (${data.model}, ${data.usage?.totalTokens ?? '—'} tokens). It is still an untrusted candidate.`,
          tone: 'ok',
        },
        logs: [
          ...prev.logs,
          {
            at: clock(),
            text: `gemini live translation · ${data.model} · ${data.usage?.totalTokens ?? '—'} tokens · candidate remains UNVERIFIED`,
            tone: 'warn',
          },
        ],
      }));
    } catch {
      const message = 'The Gemini proxy did not respond. No translation was produced.';
      setState((prev) => ({
        ...prev,
        gemini: { ...prev.gemini, busy: false, error: message },
        toast: { text: message, tone: 'err' },
      }));
    }
  }, [state.source, state.settings.model, state.settings.temperature]);

  const requestGeminiRepair = useCallback(async () => {
    const python = state.pythonVersion === 2 ? PYTHON_V2 : PYTHON_V1;
    setState((prev) => ({ ...prev, gemini: { ...prev.gemini, busy: true, error: undefined } }));
    try {
      const response = await apiFetch('/api/gemini/repair', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cobol: state.source,
          python,
          module: MODULE.name,
          copybook: MODULE.copybook,
          attempt: 2,
          maxAttempts: state.settings.maxRepairs,
          model: state.settings.model,
          temperature: state.settings.temperature,
          evidence: {
            record: '000003',
            field: 'WS-TAX',
            expected: '2.68',
            actual: '2.67',
            offset: 37,
            length: 10,
          },
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        const message =
          data.code === 'GEMINI_NOT_CONFIGURED'
            ? 'Repair requests need a server-side Gemini key. The demonstrated repair remains labelled sample data.'
            : data.message || `Gemini repair request failed (HTTP ${response.status}).`;
        setState((prev) => ({
          ...prev,
          gemini: { ...prev.gemini, busy: false, error: message },
          toast: { text: message, tone: 'err' },
        }));
        return;
      }
      setState((prev) => ({
        ...prev,
        livePython: data.text,
        pythonVersion: 2,
        gemini: { ...prev.gemini, busy: false, configured: true, mode: 'live' },
        toast: {
          text: `Live Gemini repair received (${data.usage?.totalTokens ?? '—'} tokens). Re-run the suite before trusting it.`,
          tone: 'warn',
        },
        logs: [
          ...prev.logs,
          { at: clock(), text: `gemini live repair · ${data.model} · candidate unverified until the suite reruns`, tone: 'warn' },
        ],
      }));
    } catch {
      const message = 'The Gemini proxy did not respond. No repair candidate was produced.';
      setState((prev) => ({
        ...prev,
        gemini: { ...prev.gemini, busy: false, error: message },
        toast: { text: message, tone: 'err' },
      }));
    }
  }, [
    state.pythonVersion,
    state.settings.maxRepairs,
    state.settings.model,
    state.settings.temperature,
    state.source,
  ]);

  /** Downloadable parity verification certificate with hashes, repair log and ROI. */
  const exportCertificate = useCallback(
    (role: string) => {
      const reviewer = state.settings.reviewer.trim() || 'unassigned';
      const payload = {
        certificate: 'PARITYGATE PARITY VERIFICATION CERTIFICATE',
        certificateId: `PG-2481-${state.pythonVersion === 2 ? 'V2' : 'V1'}`,
        issuedAt: new Date().toISOString(),
        note:
          'Demonstration certificate. Execution output is replayed sample data, not a live GnuCOBOL run.',
        module: {
          name: MODULE.name,
          file: MODULE.file,
          copybook: MODULE.copybook,
          dataset: MODULE.dataset,
          records: MODULE.records,
          recordWidth: MODULE.width,
        },
        sha256: {
          cobolSource: '6b91a4d2c8f70e15aa3d6b9c0f4e27d8b9156c3a7e0f2d41',
          copybook: 'd3f0c7aa41b9e2680c5d7f13a8b46e2091c7d3f0aa62b814',
          inputData: '0a72bb19d4e6c3805f1a9b27c0d8e4631f95a2bc7d0e6481',
          cobolOutput: COBOL_EXECUTION.checksum,
          pythonOutput: PYTHON_EXECUTION_V2.checksum,
        },
        parity: {
          achieved: state.parityAchieved,
          checksumMatch: state.parityAchieved,
          recordsCompared: MODULE.records,
          outputBytes: COBOL_EXECUTION.bytes,
          mismatches: state.pythonVersion === 1 ? 2 : 0,
          verdict: state.verdict,
        },
        repairLog: REPAIR_ATTEMPTS.map((attempt) => ({
          id: attempt.id,
          status: attempt.status,
          model: attempt.model,
          hypothesis: attempt.hypothesis,
          evidence: attempt.evidence,
          change: attempt.change,
          result: attempt.result,
          tokens: attempt.tokens,
          cost: attempt.cost,
        })),
        signOff: {
          reviewer,
          role: role || state.settings.reviewerRole,
          approvedAt: state.approvedAt,
          approved: Boolean(state.approvedBy),
        },
        roi: {
          engineerDaysSaved: 2.5,
          aiCostUsd: 0.014,
          demoRunTokens: COSTINGS.runTokens,
          demoRunCost: COSTINGS.runCost,
        },
        limitations: [
          'Parity is proven only for the executed dataset.',
          'No universal equivalence guarantee is made.',
          'Human approval does not assert correctness beyond executed inputs.',
        ],
      };
      download(`paritygate-${MODULE.name}-certificate.json`, JSON.stringify(payload, null, 2));
      toast('Parity verification certificate exported with hashes, repair log and ROI.', 'ok');
      setState((prev) => ({
        ...prev,
        audit: [
          ...prev.audit,
          { at: clock(), kind: 'CERTIFICATE', actor: reviewer, detail: `certificate exported · ${MODULE.name} · parity ${state.parityAchieved ? '8/8' : 'unverified'}` },
        ],
      }));
    },
    [state.approvedBy, state.approvedAt, state.parityAchieved, state.pythonVersion, state.settings.reviewer, state.settings.reviewerRole, state.verdict, toast],
  );

  const api = useMemo<PgApi>(
    () => ({
      state,
      openApp,
      clickDock,
      closeWindow,
      closeAll,
      minimizeWindow,
      toggleMaximize,
      focusWindow,
      moveWindow,
      resizeWindow,
      tileWindows,
      setTheme,
      toggleTheme,
      setWallpaper,
      setCustomWallpaper,
      setWallpaperDim,
      openContextMenu,
      closeContextMenu,
      runDemo: () => void runDemo(),
      resetRun,
      setVersion,
      setDecision,
      acceptAll,
      approve,
      reject,
      addTest,
      updateTest,
      removeTest,
      generateBoundaryCases,
      setSource,
      addUpload,
      removeUpload,
      clearUploads,
      refreshProjects,
      switchProject,
      createNewProject,
      removeProject,
      recordLiveVerification,
      updateSettings,
      toggleNotifications,
      markAllRead,
      openNotice,
      toggleLaunchpad,
      checkGemini,
      translateWithGemini,
      requestGeminiRepair,
      saveCandidate,
      restoreCandidate,
      exportCertificate,
      setSelectedRecord: (id) => patch({ selectedRecord: id }),
      setSourceLine: (line) => patch({ sourceLine: line }),
      setPyView: (view) => patch({ pyView: view }),
      setRejectionNote: (note) => patch({ rejectionNote: note }),
      toast,
      dismissToast,
    }),
    [
      state,
      openApp,
      clickDock,
      closeWindow,
      closeAll,
      minimizeWindow,
      toggleMaximize,
      focusWindow,
      moveWindow,
      resizeWindow,
      tileWindows,
      setTheme,
      toggleTheme,
      setWallpaper,
      setCustomWallpaper,
      setWallpaperDim,
      openContextMenu,
      closeContextMenu,
      runDemo,
      resetRun,
      setVersion,
      setDecision,
      acceptAll,
      approve,
      reject,
      addTest,
      updateTest,
      removeTest,
      generateBoundaryCases,
      setSource,
      addUpload,
      removeUpload,
      clearUploads,
      refreshProjects,
      switchProject,
      createNewProject,
      removeProject,
      recordLiveVerification,
      updateSettings,
      toggleNotifications,
      markAllRead,
      openNotice,
      toggleLaunchpad,
      checkGemini,
      translateWithGemini,
      requestGeminiRepair,
      saveCandidate,
      restoreCandidate,
      exportCertificate,
      patch,
      toast,
      dismissToast,
    ],
  );

  return <PgContext.Provider value={api}>{children}</PgContext.Provider>;
}

export function usePg(): PgApi {
  const ctx = useContext(PgContext);
  if (!ctx) throw new Error('usePg must be used inside PgProvider');
  return ctx;
}

export const gateStatus = (state: State): { label: string; tone: 'ok' | 'warn' | 'err' | 'muted' } => {
  if (state.verdict === 'achieved') return { label: 'Parity Achieved', tone: 'ok' };
  if (state.verdict === 'review') return { label: 'Requires Human Review', tone: 'warn' };
  if (state.verdict === 'mismatch') return { label: 'Mismatch Detected', tone: 'err' };
  if (state.verdict === 'failed') return { label: 'Execution Failed', tone: 'err' };
  return { label: 'Verification Pending', tone: 'muted' };
};

export const pythonForVersion = (state: State) => (state.pythonVersion === 2 ? PYTHON_V2 : PYTHON_V1);

export const activePython = (state: State) => state.livePython ?? pythonForVersion(state);

/** Semantic stage colours used across badges, borders and charts. */
export const STAGE_TONE: Record<StepKey, 'cobalt' | 'violet' | 'emerald' | 'crimson' | 'amber'> = {
  upload: 'cobalt',
  analyse: 'cobalt',
  translate: 'violet',
  tests: 'amber',
  execute: 'cobalt',
  compare: 'crimson',
  repair: 'amber',
  review: 'amber',
  approve: 'emerald',
  evaluate: 'emerald',
};

export type { Settings, Appearance };
export { DEFECT };
