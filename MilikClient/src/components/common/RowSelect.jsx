// Thin dropdown for use INSIDE a table row (status, reconciliation …). A native select at h-5 keeps
// the row at the standard one-line height — AppSelect is for toolbars and forms, not rows.
// Put it in a `py-0` cell. `large` is the touch size for mobile cards.
import React from "react";

const RowSelect = React.memo(function RowSelect({ value, onChange, options, large = false, className = "", disabled, title }) {
  return (
    <select
      value={value}
      disabled={disabled}
      title={title}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      className={`${large ? "h-7 text-xs" : "h-5 text-[11px]"} min-w-0 border border-slate-200 bg-white px-1 py-0 font-semibold normal-case text-slate-800 focus:border-[#0B3B2E] focus:outline-none disabled:opacity-50 ${className}`}
    >
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </select>
  );
});

export default RowSelect;
