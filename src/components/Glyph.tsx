import type { SVGProps } from 'react';

type Props = { name: string; size?: number; className?: string } & SVGProps<SVGSVGElement>;

const paths: Record<string, React.ReactNode> = {
  home: (
    <>
      <path d="M3 9.5 12 3l9 6.5" />
      <path d="M5 10.5V21h14V10.5" />
      <path d="M9.5 21v-6h5v6" />
    </>
  ),
  workspace: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="1.5" />
      <path d="M3 8.5h18M8 8.5V20" />
      <path d="M11 12h6M11 15.5h4" />
    </>
  ),
  code: (
    <>
      <path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5" />
      <path d="M13.5 4.5 10.5 19.5" />
    </>
  ),
  python: (
    <>
      <path d="M12 3.5c-4 0-4 1.6-4 3v2h7v2H6c-1.8 0-3 1.3-3 4s1 4 3 4h1.5v-3c0-1.7 1.3-3 3-3h4c1.7 0 3-1.3 3-3V6.5c0-1.9-2-3-5.5-3Z" />
      <circle cx="10" cy="6" r=".7" />
      <path d="M12 20.5c4 0 4-1.6 4-3v-2h-7v-2h9c1.8 0 3-1.3 3-4s-1-4-3-4h-1.5v3c0 1.7-1.3 3-3 3h-4c-1.7 0-3 1.3-3 3v3.5c0 1.9 2 3 5.5 3Z" />
      <circle cx="14" cy="18" r=".7" />
    </>
  ),
  tests: (
    <>
      <path d="M9 3h6v3.5l4.5 9.8A3.6 3.6 0 0 1 16.3 21H7.7a3.6 3.6 0 0 1-3.2-4.7L9 6.5V3Z" />
      <path d="M6.3 14.5h11.4" />
      <path d="M3 3h8M13 3h5" />
    </>
  ),
  terminal: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="1.5" />
      <path d="M6.5 9.5 9.5 12l-3 2.5M11.5 15h6" />
    </>
  ),
  gate: (
    <>
      <path d="M4 3v18M20 3v18" />
      <path d="M8 12h8" />
      <path d="M8 8h8M8 16h8" />
      <path d="M12 6v12" />
    </>
  ),
  repair: (
    <>
      <path d="M20 5.5a4.5 4.5 0 0 1-6 4.2L6 18l-2-2 8.3-8A4.5 4.5 0 0 1 18.5 3L16 5.5l1.5 1.5L20 5.5Z" />
      <path d="M4 21h9" />
    </>
  ),
  review: (
    <>
      <path d="M12 3 4 6v6c0 4.5 3.3 7.7 8 9 4.7-1.3 8-4.5 8-9V6l-8-3Z" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </>
  ),
  logs: (
    <>
      <path d="M5 3h9l5 5v13H5V3Z" />
      <path d="M14 3v5h5" />
      <path d="M8 12h7M8 15.5h7M8 8.5h3" />
    </>
  ),
  chart: (
    <>
      <path d="M3 21h18" />
      <path d="M6 21V11M11 21V4M16 21v-7M21 21V8" />
    </>
  ),
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5" />
      <path d="M3 4v5h5" />
      <path d="M12 8v4.5l3 1.8" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.2 5.2l2.1 2.1M16.7 16.7l2.1 2.1M18.8 5.2l-2.1 2.1M7.3 16.7l-2.1 2.1" />
    </>
  ),
  launchpad: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1" />
    </>
  ),
  play: <path d="M7 4.5 19 12 7 19.5V4.5Z" />,
  check: <path d="M4 12.5l5 5L20 6" />,
  close: <path d="M5 5l14 14M19 5 5 19" />,
  minus: <path d="M5 12h14" />,
  arrow: <path d="M4 12h16M14 6l6 6-6 6" />,
  back: <path d="M20 12H4M10 6l-6 6 6 6" />,
  upload: (
    <>
      <path d="M12 16V4M7 9l5-5 5 5" />
      <path d="M4 16v4h16v-4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  download: (
    <>
      <path d="M12 4v12M7 11l5 5 5-5" />
      <path d="M4 20h16" />
    </>
  ),
  bell: (
    <>
      <path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9Z" />
      <path d="M10 18a2 2 0 0 0 4 0" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="10" rx="1.5" />
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  warn: (
    <>
      <path d="M12 3.5 22 20H2L12 3.5Z" />
      <path d="M12 9v5M12 17v.5" />
    </>
  ),
  spark: (
    <>
      <path d="M12 2v6M12 16v6M2 12h6M16 12h6M5 5l4 4M15 15l4 4M19 5l-4 4M9 15l-4 4" />
    </>
  ),
  folder: (
    <>
      <path d="M3 7.5 4.5 6h5l2 2.5H20l1 11H3V7.5Z" />
      <path d="M3 11h18" />
    </>
  ),
  about: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 10.5v6M12 7.6v.4" />
    </>
  ),
  roadmap: (
    <>
      <path d="M3 17.5c3-4 5-1 7-4.5s4-7 8-7" />
      <circle cx="6" cy="16" r="1.6" />
      <circle cx="20" cy="6" r="1.6" />
      <path d="M17 20h4M19 18v4" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3 3 7.5 12 12l9-4.5L12 3Z" />
      <path d="M3 12.5 12 17l9-4.5M3 17.5 12 22l9-4.5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2v2.6M12 19.4V22M2 12h2.6M19.4 12H22M4.9 4.9l1.9 1.9M17.2 17.2l1.9 1.9M19.1 4.9l-1.9 1.9M6.8 17.2l-1.9 1.9" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />,
  tile: (
    <>
      <rect x="3" y="5" width="8" height="14" rx="1" />
      <rect x="13" y="5" width="8" height="14" rx="1" />
    </>
  ),
  minimize: <path d="M5 19h14" />,
  maximize: (
    <>
      <rect x="5" y="5" width="14" height="14" rx="1" />
      <path d="M9 5V3h12v12h-2" />
    </>
  ),
  quarantine: (
    <>
      <path d="M12 3 3 7v6c0 4.4 3.6 7.4 9 8 5.4-.6 9-3.6 9-8V7l-9-4Z" />
      <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5.5l3.5 2" />
    </>
  ),
};

export default function Glyph({ name, size = 18, className, ...rest }: Props) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...rest}
    >
      {paths[name] ?? paths.spark}
    </svg>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 28 28" width={size} height={size} aria-hidden="true" className="logo-mark">
      <rect x="0.5" y="0.5" width="27" height="27" fill="#ED1C24" />
      <path d="M6 21V7h7.4c3.2 0 5.1 1.7 5.1 4.4 0 2.4-1.4 4-3.7 4.4L20.5 21h-4.2l-4.6-5.4H9.8V21H6Zm3.8-8.6h3.4c1.3 0 2-.6 2-1.7 0-1.1-.7-1.7-2-1.7h-3.4v3.4Z" fill="#fff" />
      <path d="M21 24h5" stroke="#fff" strokeWidth="2" />
    </svg>
  );
}
