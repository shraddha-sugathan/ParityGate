import { Eyebrow, SectionHead } from '../components/ui';

export default function AboutApp() {
  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>TEAM IGNITE · PROBLEM STATEMENT</Eyebrow>
          <h1>
            Modernize legacy systems.
            <br />
            Preserve what matters.
          </h1>
          <p className="surface-lede">
            Legacy conversion should make systems easier to evolve without silently changing the
            business behaviour people rely on.
          </p>
        </div>
      </header>

      <div className="grid-2">
        <section className="block">
          <SectionHead title="The problem" />
          <p>
            Many critical business applications still rely on ageing languages, runtimes, and
            infrastructure. They can be difficult to maintain, integrate, and staff. Rewriting them
            is risky: differences in data formats, precision, rounding, and runtime behaviour can
            cause subtle but serious output changes.
          </p>
        </section>

        <section className="block">
          <SectionHead title="Our solution" />
          <p>
            ParityGate supports legacy-code conversion and verifies the resulting program. It runs
            the original and converted versions with the same inputs, compares their outputs at
            byte level, records mismatches, and supports bounded repair followed by human review.
            A translation is only a candidate until its behaviour has been checked.
          </p>
        </section>

        <section className="block">
          <SectionHead title="Why conversion matters" />
          <p>
            Moving to modern languages and platforms can improve maintainability, integration,
            testing, and long-term support. Careful conversion helps organizations reduce dependence
            on ageing technology while retaining the business rules and outcomes their systems must
            continue to deliver.
          </p>
        </section>
      </div>
    </div>
  );
}
