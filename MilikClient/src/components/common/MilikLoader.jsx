// Milik loader — same as the mobile app's MilikLoader: the Milik mark pulsing
// inside a turning ring (green, orange top arc). Styles live in App.css (.mlk-*).
//   lg  full-page / big panels    ring 76, mark 48
//   md  tables, cards, modals     ring 44, mark 26
//   sm  inline next to text       ring 16, no mark
//   xs  inside buttons            ring 12, no mark, follows the text colour
// onDark: white ring, mark on a white tile (PDF previews, camera)
const SIZES = {
  lg: [76, 3, 48],
  md: [44, 2.5, 26],
  sm: [16, 2, 0],
  xs: [12, 2, 0],
};

// The Milik mark as inline SVG: crisp at any size, nothing to download.
export const MilikMark = ({ size, className = "" }) => (
  <svg width={size} height={size} viewBox="232 232 560 560" className={className} aria-hidden="true">
    <rect x="263.5" y="263.5" width="296" height="296" fill="none" stroke="#F85A00" strokeWidth="47" />
    <rect x="415.5" y="415.5" width="345" height="345" fill="none" stroke="#0B3B2E" strokeWidth="47" />
    {/* orange passes over green where the top edge crosses */}
    <rect x="536" y="392.5" width="47" height="47" fill="#F85A00" />
  </svg>
);

const MilikLoader = ({ size = "md", fullscreen = false, onDark = false, label, className = "" }) => {
  const [ring, border, mark] = SIZES[size] ?? SIZES.md;
  const loader = (
    <span
      role="status"
      aria-label={label || "Loading"}
      className={`mlk-loader mlk-${size}${onDark ? " mlk-dark" : ""} ${className}`}
      style={{ width: ring, height: ring }}
    >
      <span className="mlk-ring" style={{ borderWidth: border }} />
      {mark > 0 && <MilikMark size={mark} className="mlk-mark" />}
    </span>
  );

  if (fullscreen) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50">
        {loader}
      </div>
    );
  }
  return loader;
};

// Centred block loader for a page area, table body or modal while it loads.
export const AreaLoader = ({ size = "md", className = "py-10" }) => (
  <div className={`flex w-full items-center justify-center ${className}`}>
    <MilikLoader size={size} />
  </div>
);

export default MilikLoader;
