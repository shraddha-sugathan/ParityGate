import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Eyebrow, SectionHead } from '../components/ui';

const FLOW = [
  {
    n: '01',
    icon: 'terminal',
    tone: 'cobalt',
    title: 'GnuCOBOL Baseline',
    body: 'Captures deterministic output bytes from the untouched program.',
    points: ['Original module never rewritten', '8 records · 640 bytes · sha256'],
  },
  {
    n: '02',
    icon: 'repair',
    tone: 'violet',
    title: 'Byte-Level Diff & 3× Repair',
    body: 'Catches packed-decimal and rounding drift, not syntax errors.',
    points: ['Field offsets from the copybook', 'Repair capped at three attempts'],
  },
  {
    n: '03',
    icon: 'review',
    tone: 'emerald',
    title: 'Human Sign-Off',
    body: 'A named reviewer approves or rejects. Zero blind auto-shipping.',
    points: ['Decision written to audit trail', 'Approval never automatic'],
  },
];

const EDGES = ['Zero Cloud Lock-In', 'Model-Swappable', 'Executable Byte Proof'];

const TEAM = [
  { name: 'Kezia Jose', role: 'Team Lead' },
  { name: 'Ridhyaa Thuppad', role: 'Engineering' },
  { name: 'Shraddha Manjeri Sugathan', role: 'Engineering' },
];

export default function AboutApp() {
  const { openApp } = usePg();
  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>ABOUT · TEAM IGNITE · CODERED’26</Eyebrow>
          <h1>
            Understand legacy code.
            <br />
            Verify every change.
          </h1>
          <p className="surface-lede">
            Translation is a candidate. Parity is proven by executing both implementations on the same
            bytes.
          </p>
        </div>
        <div className="surface-head-side">
          <div className="edge-badges">
            {EDGES.map((edge) => (
              <span className="edge-badge" key={edge}>
                <Glyph name="check" size={11} /> {edge}
              </span>
            ))}
          </div>
        </div>
      </header>

      <section className="block">
        <SectionHead title="The proof chain" right={<span className="showing">3 GATES · 1 HUMAN</span>} />
        <div className="flow-grid">
          {FLOW.map((step) => (
            <article className={`flow-card accent-${step.tone}`} key={step.n}>
              <span className="flow-num">{step.n}</span>
              <span className="flow-icon">
                <Glyph name={step.icon} size={20} />
              </span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
              <ul>
                {step.points.map((point) => (
                  <li key={point}>
                    <Glyph name="check" size={11} /> {point}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <div className="grid-2">
        <section className="block">
          <SectionHead title="Team Ignite" right={<span className="showing">CODERED’26 · PS 01</span>} />
          <ul className="team-list">
            {TEAM.map((member) => (
              <li key={member.name}>
                <span className="team-avatar">{member.name.split(' ').map((part) => part[0]).join('').slice(0, 2)}</span>
                <div>
                  <strong>{member.name}</strong>
                  <em>{member.role}</em>
                </div>
              </li>
            ))}
            <li className="team-host">
              <span className="team-avatar is-host">
                <Glyph name="spark" size={13} />
              </span>
              <div>
                <strong>Niveus Solutions (NTT DATA)</strong>
                <em>Hackathon track PS 01</em>
              </div>
            </li>
          </ul>
        </section>

        <section className="block">
          <SectionHead title="What we refuse to claim" right={<span className="showing">HONESTY CONTRACT</span>} />
          <ul className="rail-list roomy">
            <li>Compilation is not verification.</li>
            <li>Parity holds for executed inputs only.</li>
            <li>No universal equivalence guarantee is made.</li>
            <li>The model never approves its own output.</li>
          </ul>
          <div className="panel-actions">
            <button className="btn btn-red sm" onClick={() => openApp('workspace')}>
              Open workspace <Glyph name="arrow" size={12} />
            </button>
            <button className="btn btn-outline sm" onClick={() => openApp('comingup')}>
              See the roadmap
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
