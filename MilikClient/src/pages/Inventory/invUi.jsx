// Shared form/list pieces for the Inventory & POS pages (Milik UI standard:
// square corners, h-7 fields, one-line section headers, sticky modal footers).
import React from "react";

export const NS_PAGE_SIZE = 50;

export const labelClass = "mb-1 block text-xs font-bold text-slate-900";
export const inputClass =
  "h-7 w-full border bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:ring-1 border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20 disabled:bg-slate-50 disabled:text-slate-500";
export const textareaClass =
  "w-full resize-none border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
// Denser inputs inside line-item tables
export const tableInputClass =
  "h-7 w-full border bg-white px-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none transition focus:ring-1 border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20 disabled:bg-slate-50";

// Table cell + row action conventions
export const cell = "px-3 py-1.5 border-r border-gray-100";
export const cellLast = "px-3 py-1.5";
export const actionBtn = "p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40";
export const actionBtnDanger = "p-1 text-red-600 hover:bg-red-50 hover:text-red-800 disabled:opacity-40";
export const actionBtnOk = "p-1 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-900 disabled:opacity-40";

// Modal footer buttons (h-8, matches every other footer in the app)
export const footerBtn = "inline-flex h-8 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
export const footerPrimary = "inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60";
export const footerDanger = "inline-flex h-8 items-center gap-1.5 bg-red-600 px-4 text-xs font-black text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60";

export const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;

export const Section = ({ title, children, className = "", bodyClass = "p-2.5", right }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      {typeof title === "string"
        ? <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
        : title}
      {right}
    </div>
    <div className={bodyClass}>{children}</div>
  </div>
);

export const Field = ({ label, required, children, className = "", hint }) => (
  <div className={className}>
    <label className={labelClass}>{label}{required && <Required />}</label>
    {children}
    {hint && <p className="mt-0.5 text-[10px] text-slate-500">{hint}</p>}
  </div>
);

/** On/off switch used in forms (a lone checkbox never takes a whole row). */
export const Toggle = ({ checked, onChange, label, title, disabled }) => (
  <label title={title} className={`inline-flex h-7 cursor-pointer select-none items-center gap-2 text-xs font-bold text-slate-800 ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
    <input type="checkbox" className="h-3.5 w-3.5 accent-[#0B3B2E]" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

/** KPI tile — square, neutral, value first. */
export const Kpi = ({ label, value, sub, tone = "text-slate-900", onClick }) => (
  <div onClick={onClick} className={`min-w-0 border border-slate-200 bg-white px-3 py-2 ${onClick ? "cursor-pointer hover:border-[#0B3B2E]/40" : ""}`}>
    <p className="truncate text-[9px] font-black uppercase tracking-widest text-slate-500">{label}</p>
    <p className={`mt-0.5 truncate text-base font-black tabular-nums ${tone}`}>{value}</p>
    {sub && <p className="truncate text-[10px] text-slate-500">{sub}</p>}
  </div>
);

/** Small bordered pill for active/inactive and other plain states. */
const PILL_TONES = {
  green: "border-emerald-200 bg-emerald-50 text-emerald-700",
  slate: "border-slate-200 bg-slate-50 text-slate-600",
  amber: "border-amber-200 bg-amber-50 text-amber-700",
  red: "border-red-200 bg-red-50 text-red-700",
  blue: "border-sky-200 bg-sky-50 text-sky-700",
};
export const Pill = ({ tone = "slate", children, title }) => (
  <span title={title} className={`inline-block whitespace-nowrap border px-1.5 py-px text-[9px] font-bold uppercase tracking-wide ${PILL_TONES[tone] || PILL_TONES.slate}`}>{children}</span>
);
export const ActivePill = ({ active }) => <Pill tone={active ? "green" : "slate"}>{active ? "Active" : "Inactive"}</Pill>;
