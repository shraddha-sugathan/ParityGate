import { useMemo, useState } from 'react';

type Pair = { module: string; baseline: number; paritygate: number };

export function PairBars({
  data,
  unit = '%',
  max,
  leftLabel = 'Single-shot baseline',
  rightLabel = 'ParityGate verified',
  height = 240,
}: {
  data: Pair[];
  unit?: string;
  max?: number;
  leftLabel?: string;
  rightLabel?: string;
  height?: number;
}) {
  const safeData = data.length ? data : [{ module: '—', baseline: 0, paritygate: 0 }];
  const rawMax = Math.max(...safeData.map((d) => Math.max(d.baseline, d.paritygate)), 1);
  const ceiling = max ?? rawMax * 1.12;
  const width = 680;
  const plotH = height - 54;
  const [hover, setHover] = useState<number | null>(null);
  const groupW = (width - 60) / safeData.length;

  const ticks = useMemo(() => [0, 0.25, 0.5, 0.75, 1].map((t) => ceiling * t), [ceiling]);

  return (
    <div className="chart-wrap">
      <div className="chart-legend">
        <span>
          <i className="sw sw-base" /> {leftLabel}
        </span>
        <span>
          <i className="sw sw-verified" /> {rightLabel}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label="Grouped bar chart">
        {ticks.map((t) => {
          const y = 18 + plotH - (t / ceiling) * plotH;
          return (
            <g key={t}>
              <line x1="48" x2={width - 8} y1={y} y2={y} className="grid-line" />
              <text x="40" y={y + 3} className="axis-tick" textAnchor="end">
                {Math.round(t)}
                {unit}
              </text>
            </g>
          );
        })}
        {safeData.map((d, i) => {
          const x = 56 + i * groupW;
          const barW = Math.min(26, groupW / 4);
          const h1 = (d.baseline / ceiling) * plotH;
          const h2 = (d.paritygate / ceiling) * plotH;
          return (
            <g key={`${d.module}-${i}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={x - 8} y="14" width={groupW - 4} height={plotH + 8} fill="transparent" />
              <rect
                x={x + groupW / 2 - barW - 4}
                y={18 + plotH - h1}
                width={barW}
                height={h1}
                className="bar-base"
              />
              <rect
                x={x + groupW / 2 + 4}
                y={18 + plotH - h2}
                width={barW}
                height={h2}
                className="bar-verified"
              />
              <text x={x + groupW / 2} y={height - 20} textAnchor="middle" className="axis-label">
                {d.module}
              </text>
              <text x={x + groupW / 2} y={height - 6} textAnchor="middle" className="axis-sub">
                {d.paritygate}
                {unit} verified
              </text>
            </g>
          );
        })}
        {hover !== null && safeData[hover] ? (
          <g>
            <text x={width - 10} y="12" textAnchor="end" className="axis-hover">
              {safeData[hover].module}: {safeData[hover].baseline}
              {unit} vs {safeData[hover].paritygate}
              {unit}
            </text>
          </g>
        ) : null}
      </svg>
    </div>
  );
}

export function CostLines({ data }: { data: Pair[] }) {
  const safeData = data.length ? data : [{ module: '—', baseline: 0, paritygate: 0 }];
  const width = 680;
  const height = 210;
  const max = Math.max(...safeData.map((d) => Math.max(d.baseline, d.paritygate)), 0.001) * 1.2;
  const divisor = Math.max(1, safeData.length - 1);
  const stepX = (width - 70) / divisor;
  const points = (key: 'baseline' | 'paritygate') =>
    safeData
      .map((d, i) => {
        const x = safeData.length === 1 ? width / 2 : 56 + i * stepX;
        const y = 18 + (height - 60) - (d[key] / max) * (height - 60);
        return `${x},${y}`;
      })
      .join(' ');

  return (
    <div className="chart-wrap">
      <div className="chart-legend">
        <span>
          <i className="sw sw-base" /> Single-shot baseline cost
        </span>
        <span>
          <i className="sw sw-cost" /> ParityGate verified cost
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label="Cost per module line chart">
        {[0, 0.5, 1].map((t) => {
          const y = 18 + (height - 60) - t * (height - 60);
          return (
            <g key={t}>
              <line x1="48" x2={width - 8} y1={y} y2={y} className="grid-line" />
              <text x="40" y={y + 3} textAnchor="end" className="axis-tick">
                ${(max * t).toFixed(3)}
              </text>
            </g>
          );
        })}
        {safeData.length > 1 ? (
          <>
            <polyline points={points('baseline')} className="line-base" />
            <polyline points={points('paritygate')} className="line-cost" />
          </>
        ) : null}
        {safeData.map((d, i) => {
          const x = safeData.length === 1 ? width / 2 : 56 + i * stepX;
          return (
            <text key={`${d.module}-${i}`} x={x} y={height - 18} textAnchor="middle" className="axis-label">
              {d.module}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
