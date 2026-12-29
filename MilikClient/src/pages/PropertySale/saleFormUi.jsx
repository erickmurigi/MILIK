// Shared pieces for the Property Sales full-page forms (project, listing / unit, deal, buyer, owner, agent):
// square corners, h-7 fields, one-line section headers, the Cancel / Reset / Save footer buttons and the
// thin summary rows of the side panel. One copy so every sales form looks and behaves the same.
import React from "react";
import { FaLock } from "react-icons/fa";

export const labelClass = "mb-1 block text-xs font-bold text-slate-900";
export const inputClass = "h-7 w-full border bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:ring-1 border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20 disabled:bg-slate-50 disabled:text-slate-500";
export const textareaClass = "w-full border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
export const hintClass = "mt-1 text-[10px] text-slate-500";
export const footerBtn = "h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
export const footerPrimary = "inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60";

export const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;

export const Section = ({ title, right, children, className = "", bodyClass = "p-2.5" }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      {typeof title === "string" ? <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3> : title}
      {right}
    </div>
    <div className={bodyClass}>{children}</div>
  </div>
);

export const Field = ({ label, required, hint, className = "", children }) => (
  <div className={className}>
    {label && <label className={labelClass}>{label}{required && <Required />}</label>}
    {children}
    {hint && <p className={hintClass}>{hint}</p>}
  </div>
);

// Two/three-way choice (e.g. in a Section header in place of its title)
export const Toggle = ({ options, value, onChange, disabled }) => (
  <div className="inline-flex border border-slate-300">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        disabled={disabled}
        title={o.hint}
        onClick={() => onChange(o.value)}
        className={`px-3 py-1 text-[11px] font-bold disabled:cursor-not-allowed ${value === o.value ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-700 hover:bg-slate-50 disabled:hover:bg-white"}`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

export const LockNote = ({ children }) => (
  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500"><FaLock size={8} /> {children}</span>
);

// A one-line checkbox with its label
export const Check = ({ checked, onChange, label, disabled }) => (
  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-slate-800">
    <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-[#0B3B2E]" />
    {label}
  </label>
);

// Side-panel summary line: label left, value right
export const SummaryRow = ({ label, children, strong, tone = "" }) => (
  <div className="flex items-baseline justify-between gap-2 py-0.5 text-xs">
    <span className="text-slate-600">{label}</span>
    <span className={`truncate text-right tabular-nums ${strong ? "font-black text-slate-900" : "font-semibold text-slate-800"} ${tone}`}>{children}</span>
  </div>
);

export const SideNote = ({ children }) => (
  <p className="border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">{children}</p>
);

// Full-page loading / error placeholder inside the shell
export const PageMessage = ({ error, children }) => (
  <div className={`flex flex-1 items-center justify-center border border-slate-200 bg-white p-4 text-xs ${error ? "font-bold text-red-700" : "text-slate-500"}`}>{children}</div>
);
