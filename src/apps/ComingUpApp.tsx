import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Eyebrow, SectionHead } from '../components/ui';

const PHASES = [
  {
    id: 'Phase 1',
    title: 'Live MVP',
    tone: 'cobalt',
    status: 'IN BUILD',
    body: 'Fixed-width batch COBOL to typed Python, verified end to end.',
    points: [
      'COMP-3 packed decimal → Decimal',
      'Docker GnuCOBOL verification runner',
      '3-try Gemini repair loop',
      'Byte diff at copybook offsets',
    ],
  },
  {
    id: 'Phase 2',
    title: 'Near-Term',
    tone: 'violet',
    status: 'DESIGNED',
    body: 'Stateful legacy surfaces beyond flat files.',
    points: [
      'Embedded DB2 SQL emulation',
      'VSAM indexed file state emulation',
      'CICS transaction stubs',
      'Automated PIC boundary test generation',
    ],
  },
  {
    id: 'Phase 3',
    title: 'Enterprise Scale',
    tone: 'emerald',
    status: 'PLANNED',
    body: 'Multi-target output for estate-wide modernization.',
    points: [
      'Java Spring Batch codegen',
      'Go codegen for services',
      'Inline VS Code parity extension',
      'Air-gapped on-prem LLM deployment',
    ],
  },
];

export default function ComingUpApp() {
  const { openApp } = usePg();
  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>ROADMAP · THREE PHASES</Eyebrow>
          <h1>From one batch module to an estate.</h1>
          <p className="surface-lede">
            Each phase keeps the same contract: execute both sides, compare bytes, require a human.
          </p>
        </div>
        <div className="surface-head-side">
          <span className="roadmap-note">
            <Glyph name="clock" size={12} /> Scope stated before it ships
          </span>
        </div>
      </header>

      <section className="block">
        <SectionHead title="Phases" right={<span className="showing">MVP → NEAR-TERM → ENTERPRISE</span>} />
        <div className="phase-grid">
          {PHASES.map((phase) => (
            <article className={`phase-card accent-${phase.tone}`} key={phase.id}>
              <header>
                <span className="phase-id">{phase.id}</span>
                <span className="phase-status">{phase.status}</span>
              </header>
              <h3>{phase.title}</h3>
              <p>{phase.body}</p>
              <ul>
                {phase.points.map((point) => (
                  <li key={point}>
                    <Glyph name="arrow" size={11} /> {point}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="block">
        <div className="roadmap-foot">
          <p>
            <Glyph name="warn" size={12} /> Phase 2 and 3 are planned scope, not delivered features.
          </p>
          <button className="link-arrow" onClick={() => openApp('about')}>
            About the team <Glyph name="arrow" size={13} />
          </button>
        </div>
      </section>
    </div>
  );
}
