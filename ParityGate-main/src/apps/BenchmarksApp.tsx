import { BENCHMARK_CHART, BENCHMARK_ROWS, COST_CHART, COSTINGS } from '../data/demo';
import { CostLines, PairBars } from '../components/Charts';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, SectionHead, Stat } from '../components/ui';

export default function BenchmarksApp() {
  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>EVALUATION · ILLUSTRATIVE BENCHMARK</Eyebrow>
          <h1>Measured claims, including the bad ones.</h1>
          <ul className="brief-list">
            <li>Baseline: single-shot Gemini, no execution loop.</li>
            <li>Headline: verified byte parity per module.</li>
            <li>Price: 3.4× tokens, disclosed not buried.</li>
          </ul>
        </div>
        <div className="surface-head-side">
          <DemoTag>Illustrative data · not a production measurement</DemoTag>
          <MetaRow
            items={[
              ['SAMPLE', '12 synthetic modules'],
              ['BASELINE', 'single-shot Gemini'],
              ['MODEL', 'gemini-2.5-flash'],
              ['TARGET', 'Python 3.11 typed'],
            ]}
          />
        </div>
      </header>

      <div className="bench-stats is-wide">
        <Stat label="OUTPUT PARITY" value="100%" note="+31.8 pts vs baseline" tone="ok" />
        <Stat label="TEST PASS RATE" value="96.4%" note="+21.9 pts vs baseline" tone="ok" />
        <Stat label="AVG REPAIR ATTEMPTS" value="1.3" note="bounded at 3" />
        <Stat label="MANUAL FIXES / MODULE" value="0.4" note="−91% vs baseline" tone="ok" />
        <Stat label="TOKENS / MODULE" value="61.9k" note="+236% · higher cost" tone="warn" />
        <Stat label="COST / MODULE" value="$0.046" note="+229% · disclosed" tone="warn" />
      </div>

      <div className="bench-chart-grid">
        <Panel title="Byte parity by module" meta="PARITYGATE VS SINGLE-SHOT">
          <PairBars data={BENCHMARK_CHART} unit="%" max={100} height={252} />
        </Panel>
        <Panel title="Cost per module" meta="USD · ESTIMATED">
          <CostLines data={COST_CHART} />
        </Panel>
      </div>

      <Panel
        title="Full comparison"
        meta="ILLUSTRATIVE · 12 MODULES · SAME PROMPTS"
        action={<Chip tone="demo">SAMPLE DATA</Chip>}
      >
        <div className="bench-table is-full">
          <div className="bt-head">
            <span>METRIC</span>
            <span>SINGLE-SHOT BASELINE</span>
            <span>PARITYGATE</span>
            <span>DELTA</span>
            <span />
          </div>
          {BENCHMARK_ROWS.map((row) => (
            <div className="bt-row" key={row.metric}>
              <span>{row.metric}</span>
              <span className="bt-base">{row.baseline}</span>
              <span className="bt-pg">{row.paritygate}</span>
              <span className={row.better ? 'bt-up' : 'bt-down'}>{row.delta}</span>
              <span className={row.better ? 'bt-flag up' : 'bt-flag down'}>
                {row.better ? <Glyph name="check" size={12} /> : <Glyph name="warn" size={12} />}
              </span>
            </div>
          ))}
        </div>
        <p className="bench-note">
          3.4× tokens because every repair re-executes the suite. More compute, executable confidence.
        </p>
      </Panel>

      <div className="grid-3">
        <Panel title="What was measured" meta="METHOD" className="span-2">
          <ul className="method-list">
            <li>
              <span>01</span>
              <p>
                <strong>Equivalence</strong> — sha256 match on the full output stream. Verified only at byte
                identity.
              </p>
            </li>
            <li>
              <span>02</span>
              <p>
                <strong>Pass rate</strong> — matching records ÷ records executed, across generated and uploaded
                cases.
              </p>
            </li>
            <li>
              <span>03</span>
              <p>
                <strong>Cost</strong> — model-reported tokens × list pricing, repair prompts included.
              </p>
            </li>
            <li>
              <span>04</span>
              <p>
                <strong>Time</strong> — upload to review-ready, including compile, run and compare.
              </p>
            </li>
          </ul>
        </Panel>
        <Panel title="Limitations" meta="READ BEFORE CITING" action={<DemoTag />}>
          <ul className="rail-list roomy">
            <li>The evaluation set is synthetic and small (12 modules).</li>
            <li>All modules are sequential fixed-width batch logic — no CICS or DB2.</li>
            <li>Baseline and ParityGate used the same model and prompts.</li>
            <li>Costs are estimates at published list pricing, not invoices.</li>
            <li>Byte parity on a dataset is not proof of universal equivalence.</li>
          </ul>
          <MetaRow
            items={[
              ['RUN TOKENS', COSTINGS.runTokens.toLocaleString()],
              ['RUN COST', COSTINGS.runCost],
              ['DURATION', COSTINGS.duration],
              ['SAMPLES', '12 / 12'],
            ]}
          />
        </Panel>
      </div>

      <section className="block">
        <SectionHead title="Per-module results" right={<span className="showing">SAMPLE · 6 OF 12 SHOWN</span>} />
        <div className="data-table">
          <div className="dt-head">
            <span>MODULE</span>
            <span>BASELINE PARITY</span>
            <span>VERIFIED PARITY</span>
            <span>REPAIRS</span>
            <span>MANUAL FIXES</span>
            <span>COST</span>
            <span>VERDICT</span>
          </div>
          {BENCHMARK_CHART.map((module, index) => (
            <div className="dt-row" key={module.module}>
              <span className="mono">{module.module}</span>
              <span className="mono">{module.baseline}%</span>
              <span className="mono dt-pass">{module.paritygate === 100 ? '100%' : `${module.paritygate}%`}</span>
              <span className="mono">{index % 3 === 0 ? 2 : 1}</span>
              <span className="mono">{index === 2 ? 1 : 0}</span>
              <span className="mono">${(0.039 + index * 0.004).toFixed(3)}</span>
              <span className={module.paritygate === 100 ? 'dt-pass' : 'dt-warn'}>
                {module.paritygate === 100 ? 'VERIFIED' : 'REVIEW'}
              </span>
            </div>
          ))}
        </div>
        <p className="bench-note">
          Modules under 100% remain in human review; ParityGate does not round a near-match up to parity.
        </p>
      </section>
    </div>
  );
}
