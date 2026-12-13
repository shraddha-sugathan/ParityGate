import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import Glyph from './Glyph';

export function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function stamp(date: Date) {
  return {
    time: date.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit' }),
    seconds: date.toLocaleTimeString('en-GB', { hour12: false, second: '2-digit' }),
    date: date
      .toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
      .toUpperCase(),
  };
}

/** OS tray stamp: `Tue, Dec 8 · 5:05:12 PM` — live, second resolution. */
export function osStamp(date: Date) {
  const day = date.toLocaleDateString('en-US', { weekday: 'short' });
  const monthDay = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const time = date.toLocaleTimeString('en-US', {
    hour12: true,
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${day}, ${monthDay} · ${time}`;
}

export function Eyebrow({ children, red }: { children: ReactNode; red?: boolean }) {
  return <p className={`eyebrow${red ? ' is-red' : ''}`}>{children}</p>;
}

export function Chip({
  children,
  tone = 'neutral',
  solid,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'ok' | 'warn' | 'err' | 'red' | 'live' | 'demo';
  solid?: boolean;
}) {
  return (
    <span className={`chip chip-${tone}${solid ? ' is-solid' : ''}`}>
      <span className="chip-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function DemoTag({ children = 'Demonstration data' }: { children?: ReactNode }) {
  return (
    <span className="demo-tag" title="Figures on this screen are illustrative demonstration data, not live measurements.">
      <Glyph name="warn" size={11} /> {children}
    </span>
  );
}

export function SectionHead({
  title,
  index,
  right,
}: {
  title: string;
  index?: string;
  right?: ReactNode;
}) {
  return (
    <div className="section-head">
      <h2>
        {title}
        <span className="pixel-star" aria-hidden="true" />
      </h2>
      {right ?? (index ? <span className="section-index">{index}</span> : null)}
    </div>
  );
}

export function Panel({
  title,
  meta,
  children,
  action,
  className = '',
}: {
  title: string;
  meta?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-h">
        <div className="panel-h-left">
          <h3>{title}</h3>
          {meta ? <span className="panel-meta">{meta}</span> : null}
        </div>
        {action}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: ReactNode;
  note?: string;
  tone?: 'ok' | 'warn' | 'err' | 'red';
}) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value${tone ? ` tone-${tone}` : ''}`}>{value}</span>
      {note ? <span className="stat-note">{note}</span> : null}
    </div>
  );
}

export function GateStamp({
  label,
  tone,
}: {
  label: string;
  tone: 'ok' | 'warn' | 'err' | 'muted' | 'red';
}) {
  return (
    <div className={`gate-stamp gate-${tone}`}>
      <span className="gate-stamp-dot" aria-hidden="true" />
      <div>
        <span className="gate-stamp-label">PARITY GATE</span>
        <strong>{label}</strong>
      </div>
    </div>
  );
}

export function Terminal({
  lines,
  title = 'stdout',
  height,
}: {
  lines: Array<{ at?: string; text: string; tone?: string }>;
  title?: string;
  height?: number;
}) {
  return (
    <div className="terminal">
      <div className="terminal-bar">
        <span>{title}</span>
        <span className="terminal-live">
          <i /> stream
        </span>
      </div>
      <div className="terminal-body" style={height ? { maxHeight: height } : undefined}>
        {lines.map((line, index) => (
          <div className={`term-line${line.tone ? ` t-${line.tone}` : ''}`} key={`${index}-${line.text.slice(0, 12)}`}>
            {line.at ? <span className="term-time">{line.at}</span> : <span className="term-time">$</span>}
            <span className="term-text">{line.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
  style,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  style?: CSSProperties;
}) {
  return (
    <label className="field" style={style}>
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button type="button" className={`toggle-row${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)} aria-pressed={checked}>
      <span className="toggle-track">
        <span className="toggle-knob" />
      </span>
      <span className="toggle-copy">
        <span className="toggle-label">{label}</span>
        {hint ? <span className="toggle-hint">{hint}</span> : null}
      </span>
    </button>
  );
}

export function MetaRow({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="meta-row">
      {items.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
