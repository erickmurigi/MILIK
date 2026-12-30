// Shared list-page toolbar — the compact filter/action row standardized on the
// Properties/Units/Tenants pages: h-[22px] controls, text-[10px] labels, no rounded
// corners, a single horizontally-scrollable row. Pairs with MilikTable + PaginationBar.
import React from "react";
import AppSelect from "./AppSelect";
import { DATE_PRESET_OPTIONS, datePresetRanges, matchDatePreset } from "../../utils/dates";

const VARIANTS = {
  primary: "bg-[#0B3B2E] hover:bg-[#0A3127] text-white",
  accent: "bg-[#F85A00] hover:bg-[#D94E00] text-white",
  danger: "bg-red-600 hover:bg-red-700 text-white",
  toggle: "bg-orange-600 hover:bg-orange-700 text-white",
  dark: "border border-[#0B3B2E] text-[#0B3B2E] hover:bg-[#0B3B2E]/5",
  outline: "border border-gray-300 text-gray-600 hover:bg-gray-50",
  outlineOk: "border border-green-300 bg-green-50 text-green-700 hover:bg-green-100",
};

export function ListToolbar({ children, className = "" }) {
  return (
    <div className="flex-none sticky top-0 z-30 border-b border-gray-200 bg-white shadow-sm">
      <div className={`filter-bar flex flex-nowrap items-center gap-1 overflow-x-auto px-2 py-1 ${className}`}>
        {children}
      </div>
    </div>
  );
}

ListToolbar.Divider = function Divider() {
  return <div className="h-3.5 w-px shrink-0 bg-slate-200" />;
};

// Neutral stat chip at the start of the toolbar ("Jobs 52", "Value KES 18,400"). Use `tone` only when
// the number carries real status meaning (e.g. "warn" for unpaid/overdue counts above zero).
const STAT_TONES = {
  neutral: "border-slate-200 bg-white text-slate-700",
  warn: "border-orange-200 bg-orange-50 text-orange-700",
  bad: "border-red-200 bg-red-50 text-red-700",
};
// onClick turns the figure into a quick filter (e.g. "Below cost 3" shows those products); active = that filter is on
ListToolbar.Stat = function Stat({ label, value, tone = "neutral", title, onClick, active = false }) {
  const cls = `shrink-0 whitespace-nowrap border px-1.5 py-0.5 text-[10px] font-bold ${STAT_TONES[tone] || STAT_TONES.neutral}${active ? " ring-1 ring-current" : ""}`;
  if (onClick) {
    return (
      <button type="button" title={title} onClick={onClick} aria-pressed={active} className={`${cls} hover:brightness-95`}>
        {label} <span className="tabular-nums">{value}</span>
      </button>
    );
  }
  return (
    <span title={title} className={cls}>
      {label} <span className="tabular-nums">{value}</span>
    </span>
  );
};

ListToolbar.Input = React.forwardRef(function Input({ className = "", width = "w-24", ...props }, ref) {
  return (
    <input
      ref={ref}
      {...props}
      className={`h-[22px] ${width} shrink-0 border border-slate-200 bg-white px-2 text-[10px] focus:outline-none focus:ring-1 focus:ring-[#0B3B2E] ${className}`}
    />
  );
});

ListToolbar.Button = React.forwardRef(function ToolbarButton({
  icon: Icon,
  children,
  variant = "primary",
  disabled,
  className = "",
  iconSize = 9,
  iconClassName = "",
  ...props
}, ref) {
  const styleClass = disabled ? "border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed" : (VARIANTS[variant] || VARIANTS.primary);
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      className={`h-[22px] shrink-0 flex items-center gap-1 px-2.5 text-[10px] font-semibold ${styleClass} ${className}`}
      {...props}
    >
      {Icon && <Icon size={iconSize} className={iconClassName || undefined} />} {children}
    </button>
  );
});

// Dropdown menu triggered by a ListToolbar.Button — handles the fixed-position
// measure-on-open + click-outside-to-close boilerplate every bulk "Actions" menu repeats.
ListToolbar.Menu = function ToolbarMenu({ open, onClose, anchorRef, children, width = "w-40" }) {
  const menuRef = React.useRef(null);
  const [pos, setPos] = React.useState({ top: 0, left: undefined, right: 0 });

  React.useEffect(() => {
    if (!open) return;
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Anchors near the left edge of the screen (filter-bar buttons) left-align, growing rightward
    // where there's room; anchors near the right edge (toolbar "Actions" buttons) right-align,
    // growing leftward — either way avoids the menu running off the opposite side of the viewport.
    setPos(rect.left < window.innerWidth / 2
      ? { top: rect.bottom + 4, left: rect.left, right: undefined }
      : { top: rect.bottom + 4, left: undefined, right: window.innerWidth - rect.right });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target) && !anchorRef.current?.contains(e.target)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open, onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  return (
    <div
      ref={menuRef}
      style={{ position: "fixed", top: pos.top, left: pos.left, right: pos.right, zIndex: 9999 }}
      className={`${width} bg-white border border-gray-200 shadow-xl overflow-hidden`}
    >
      {children}
    </div>
  );
};

ListToolbar.MenuItem = function ToolbarMenuItem({ icon: Icon, children, disabled, className = "", ...props }) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={`w-full text-left px-3 py-2 text-xs flex items-center gap-2 ${
        disabled ? "cursor-not-allowed bg-gray-50 text-gray-400" : "hover:bg-gray-50"
      } ${className}`}
      {...props}
    >
      {Icon && <Icon className="text-xs text-gray-700" />} {children}
    </button>
  );
};

// Quick pick (Today / This week / …) + From — To date inputs, as one toolbar control.
// from/to are local "YYYY-MM-DD"; onChange({ from, to }) fires with both.
ListToolbar.DateRange = function DateRange({ from = "", to = "", onChange, clearable = true }) {
  const ranges = React.useMemo(() => datePresetRanges(), []);
  const preset = matchDatePreset(from, to, ranges);
  return (
    <>
      <AppSelect
        value={preset}
        onChange={(v) => { const r = ranges[v]; onChange(r ? { from: r.from, to: r.to } : { from: "", to: "" }); }}
        options={DATE_PRESET_OPTIONS}
        placeholder="Any date"
        clearable={clearable}
        compact
      />
      <ListToolbar.Input type="date" title="From" width="w-[110px]" value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to })} />
      <span className="shrink-0 text-[10px] text-slate-400">—</span>
      <ListToolbar.Input type="date" title="To" width="w-[110px]" value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} />
    </>
  );
};

export default ListToolbar;
