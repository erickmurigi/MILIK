// The Milik mark (two linked flat squares) and the app icons built from it.
// Geometry matches the logo: orange square top-left, green bottom-right, orange
// passes over green at the top crossing and under it at the left crossing.
const G = "#0B3B2E";
const O = "#F85A00";
const W = "#fff";

export function Mark({ className, animate = false, title = "Milik", onDark = false }) {
  const g = onDark ? "#fff" : G;
  return (
    <svg className={className} viewBox="0 0 120 120" role="img" aria-label={title}>
      <g className={animate ? "mg" : undefined}>
        <rect x="40" y="40" width="72" height="72" fill="none" stroke={g} strokeWidth="10" />
      </g>
      <g className={animate ? "mo" : undefined}>
        <rect x="8" y="8" width="62" height="62" fill="none" stroke={O} strokeWidth="10" />
      </g>
      <g className={animate ? "mg" : undefined}>
        <rect x="35" y="63" width="10" height="14" fill={g} />
      </g>
    </svg>
  );
}

// Solid app icons from the approved mock-up: green body, one orange accent.
const ICONS = {
  home: <><path d="M6 22 24 8l18 14v18H6z" fill={G} /><rect x="20" y="26" width="8" height="14" fill={O} /></>,
  plot: <><rect x="6" y="10" width="36" height="28" fill={G} /><path d="M6 24h36M24 10v28" stroke="#f4f6f2" strokeWidth="2" /><rect x="26" y="26" width="14" height="10" fill={O} /></>,
  car: <><path d="M8 30l4-10h24l4 10v8H8z" fill={G} /><circle cx="15" cy="38" r="4" fill={O} /><circle cx="33" cy="38" r="4" fill={O} /><path d="M14 8c0 4-3 4-3 7a3 3 0 006 0c0-3-3-3-3-7zM26 6c0 4-3 4-3 7a3 3 0 006 0c0-3-3-3-3-7z" fill="#5fb7a0" /></>,
  hr: <><circle cx="18" cy="16" r="7" fill={G} /><path d="M6 40c0-9 5-14 12-14s12 5 12 14z" fill={G} /><circle cx="34" cy="20" r="6" fill={O} /><path d="M26 40c0-7 3-11 8-11s8 4 8 11z" fill={O} /></>,
  box: <><path d="M24 6 42 15v18L24 42 6 33V15z" fill={G} /><path d="M6 15l18 9 18-9M24 24v18" stroke="#f4f6f2" strokeWidth="2" fill="none" /><rect x="28" y="28" width="8" height="5" fill={O} /></>,
  book: <><rect x="8" y="6" width="32" height="36" fill={G} /><path d="M14 16h20M14 22h20M14 28h12" stroke="#f4f6f2" strokeWidth="2" /><rect x="28" y="30" width="10" height="10" fill={O} /></>,
  doc: <><path d="M10 6h20l8 8v28H10z" fill={G} /><path d="M16 20h16M16 26h16M16 32h10" stroke="#f4f6f2" strokeWidth="2" /><circle cx="34" cy="36" r="6" fill={O} /></>,
  pin: <><path d="M24 4c-8 0-14 6-14 14 0 10 14 26 14 26s14-16 14-26c0-8-6-14-14-14z" fill={G} /><circle cx="24" cy="18" r="6" fill={O} /></>,
};

export function AppIcon({ glyph, size = 56, className }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      {ICONS[glyph]}
    </svg>
  );
}

// A flow drawn as overlapping squares: each step shares an edge region with the next.
export function Chain({ steps, label }) {
  return (
    <ol className="chain" aria-label={label}>
      {steps.map((s) => (
        <li key={s.title}>
          <b>{s.title}</b>
          {s.description ? <span>{s.description}</span> : null}
        </li>
      ))}
    </ol>
  );
}

export function LinkDivider() {
  return (
    <div className="divider" role="presentation">
      <svg viewBox="0 0 48 48" width="34" height="34" aria-hidden="true">
        <rect x="15" y="15" width="30" height="30" fill="none" stroke={G} strokeWidth="4" />
        <rect x="3" y="3" width="24" height="24" fill="none" stroke={O} strokeWidth="4" />
        <rect x="13" y="24" width="4" height="6" fill={G} />
      </svg>
    </div>
  );
}
