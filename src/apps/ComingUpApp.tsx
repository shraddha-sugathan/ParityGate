import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Eyebrow, SectionHead } from '../components/ui';

const PHASES = [
  {
    id: 'Phase 1',
    title: 'Live MVP',
    tone: 'cobalt',
    status: 'IN BUILD',
    body: 'Current working conversion: COBOL to Python, with output verification. This is the only conversion path implemented today.',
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
    body: 'Broaden conversion support for CLI, RCG, and older Java applications, with modern targets such as C++ and Python.',
    points: [
      'CLI and RCG legacy application conversion',
      'Older Java application modernization',
      'Additional target languages such as C++ and Python',
      'Parity and regression checks for each supported path',
    ],
  },
  {
    id: 'Phase 3',
    title: 'Enterprise Scale',
    tone: 'emerald',
    status: 'PLANNED',
    body: 'Expand language coverage and verification for larger, mixed-language legacy estates.',
    points: [
      'More source and target language combinations',
      'Broader enterprise modernization workflows',
      'IDE-integrated parity and review tools',
      'Deployment options for controlled enterprise environments',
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
            The longer-term goal is to convert CLI, RCG, and older Java systems into modern languages
            such as C++ or Python. At present, only the COBOL-to-Python path is implemented; the other
            conversions are planned, not available yet.
          </p>
        </div>
        <div className="surface-head-side">
          <span className="roadmap-note">
            <Glyph name="clock" size={12} /> Scope stated before it ships
          </span>
        </div>
      </header>

      <section className="block">
        <SectionHead title="Conversion roadmap" right={<span className="showing">CURRENT → NEXT → FUTURE</span>} />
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
            <Glyph name="warn" size={12} /> Only COBOL → Python is currently implemented. CLI, RCG, older Java, C++, and other language paths are future scope.
          </p>
          <button className="link-arrow" onClick={() => openApp('about')}>
            About the problem <Glyph name="arrow" size={13} />
          </button>
        </div>
      </section>
    </div>
  );
}
